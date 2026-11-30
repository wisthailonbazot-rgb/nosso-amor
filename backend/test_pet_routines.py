"""python -m unittest -v test_pet_routines (HOUSE_TEST_POSTGRES_URL opcional)."""
import multiprocessing
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Event
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

import test_house_concurrency
from app import migrations, seed
from app.clock import utcnow
from app.db import Base, get_db
from app.models import InventoryItem, Pet, PetRecreation, PetRoutine, Room, RoomLayout, ShopItem, User, Wallet
from app.routers import house, pet_recreation, pet_routines as api
from app.security import create_token

BASE = "/api/pet/routines"


def finish_in_process(url, run_id, user_id, barrier, queue):
    # Each spawned Python process owns its pool, transaction, and publisher.
    engine = create_engine(url)
    try:
        with Session(engine) as db, patch.object(api, "publish") as broadcast:
            user = db.get(User, user_id)
            barrier.wait(timeout=30)
            result = api.complete(run_id, user, db)
            queue.put((result["finished_by"], sum(c.args[0] == "pet_routine" for c in broadcast.call_args_list)))
    finally:
        engine.dispose()


class RoutineTests(unittest.TestCase):
    disposable_engine = test_house_concurrency.HouseConcurrencyTest.disposable_engine
    race = test_house_concurrency.HouseConcurrencyTest.race

    def setUp(self):
        self.engine = self.disposable_engine()
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(self.engine, autoflush=False)
        self.headers = []
        with self.sessions.begin() as db:
            seed._ensure_rooms(db)
            seed._ensure_shop(db)
            for name in ("Lia", "Rui"):
                user = User(slug=name.lower(), name=name, password_hash="teste")
                db.add(user)
                db.flush()
                db.add(Wallet(user_id=user.id, balance=77))
                self.headers.append({"Authorization": "Bearer " + create_token(user)})
            for i, room in enumerate(("sala", "sala", "quintal"), start=1):
                db.add(Pet(id=i, species="gato", name=f"Gato {i}", room_code=room,
                           energy=55, hunger=60, happiness=60, active=i == 1,
                           last_decay_at=utcnow().replace(tzinfo=None)))

        # A instalação antiga já confirmou esses IDs explícitos. Ao reabrir,
        # todos os perfis passam pela mesma migração usada no startup da API.
        migrations.run(self.engine)

        def test_db():
            with self.sessions() as db:
                yield db
        self.app = FastAPI()
        self.app.include_router(api.router)
        self.app.include_router(pet_recreation.router)
        self.app.include_router(house.router)
        self.app.dependency_overrides[get_db] = test_db
        self.client = TestClient(self.app, headers=self.headers[0])
        self.addCleanup(self.client.close)

    def read(self, room="sala", pet=1):
        r = self.client.get(BASE, params={"room_code": room, "pet_id": pet})
        r.raise_for_status()
        return r.json()

    def own(self, *codes):
        with self.sessions.begin() as db:
            for code in codes:
                item = db.query(ShopItem).filter_by(code="house_" + code).one()
                db.add(InventoryItem(item_id=item.id, quantity=1))

    def option(self, action, room="sala", pet=1):
        return next(o for o in self.read(room, pet)["options"] if o["action"] == action)

    def request_for(self, action, room="sala", pet=1):
        target = self.option(action, room, pet)["targets"][0]
        return {"pet_id": pet, "room_code": room, "action": action,
                **{k: target[k] for k in ("item_code", "col", "row")}}

    def corner(self, action, room="sala"):
        return {"room_code": room, "action": action, "revision": self.read(room)["room"]["revision"],
                "pieces": self.option(action, room)["pieces"]}

    def start(self, action, room="sala", pet=1):
        r = self.client.post(BASE + "/start", json=self.request_for(action, room, pet))
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()

    def make_due(self, run):
        with self.sessions.begin() as db:
            session = db.get(PetRoutine, run["id"])
            session.started_at -= timedelta(seconds=30)
            session.ends_at -= timedelta(seconds=30)

    def test_real_targets_early_finish_and_replay(self):
        self.own("caminha_pet", "comedouro")
        draft = self.corner("rest")
        self.assertEqual(len(draft["pieces"]), 2)
        self.assertEqual(self.client.post(BASE + "/corner", json=draft).status_code, 200)
        self.assertEqual(self.client.post(BASE + "/corner", json=draft).status_code, 409)
        run = self.start("rest", pet=2)
        self.assertEqual(run["item_code"], "house_caminha_pet")
        self.assertEqual(run["companion"]["item_code"], "house_comedouro")
        self.assertTrue(run["ends_at"].endswith("+00:00"))
        self.assertEqual(self.read(pet=2)["current"]["id"], run["id"])
        self.assertEqual(self.client.get(BASE, params={"room_code": "sala"}, headers=self.headers[1]).json()["active"], [run])
        path = BASE + "/" + run["id"] + "/complete"
        self.assertEqual(self.client.post(path).status_code, 409)
        self.make_due(run)
        with patch.object(api, "publish") as broadcasts:
            responses = self.race([("POST", path, None)] * 2)
            self.assertEqual([r.status_code for r in responses], [200, 200])
            self.assertEqual(responses[0].json(), responses[1].json())
            self.assertEqual(broadcasts.call_count, 1)  # pet 2 is not the global active pet
        effect = responses[0].json()["effect"]
        self.assertEqual(effect, {"applied": {"energy": 8, "happiness": 2}, "bond": 3, "corner_bonus": True})
        self.assertEqual(self.client.post(path).json(), responses[0].json())
        state = self.read(pet=2)
        self.assertEqual(state["progress"]["bond"], 3)
        self.assertEqual(state["latest"]["id"], run["id"])
        self.assertFalse(state["active"])
        with self.sessions() as db:
            self.assertEqual((db.get(Pet, 1).energy, db.get(Pet, 2).energy), (55, 63))
            self.assertEqual([w.balance for w in db.query(Wallet)], [77, 77])
            self.assertEqual([i.quantity for i in db.query(InventoryItem)], [1, 1])

    def test_two_processes_apply_once(self):
        run = self.start("company")
        self.make_due(run)
        ctx = multiprocessing.get_context("spawn")
        barrier, queue = ctx.Barrier(2), ctx.Queue()
        url = self.engine.url.render_as_string(hide_password=False)
        processes = [ctx.Process(target=finish_in_process, args=(url, run["id"], user, barrier, queue))
                     for user in (1, 2)]
        try:
            for process in processes:
                process.start()
            for process in processes:
                process.join(45)
                self.assertEqual(process.exitcode, 0)
            results = [queue.get(timeout=3) for _ in processes]
            self.assertEqual(results[0][0], results[1][0])
            self.assertEqual(sum(n for _, n in results), 1)
        finally:
            for process in processes:
                if process.is_alive():
                    process.terminate()
                    process.join()
            queue.close()
        with self.sessions() as db:
            self.assertEqual(db.get(Pet, 1).happiness, 63)
            self.assertEqual(db.query(PetRoutine).filter_by(status="completed").count(), 1)

    def test_parallel_starts_and_exclusive_target(self):
        target = self.request_for("company")
        responses = self.race([("POST", BASE + "/start", target),
                               ("POST", BASE + "/start", {**target, "pet_id": 2})])
        self.assertCountEqual([r.status_code for r in responses], [201, 409])
        winner = next(r.json() for r in responses if r.status_code == 201)
        other = 3 - winner["pet_id"]
        next_target = self.request_for("company", pet=other)
        self.assertNotEqual((next_target["col"], next_target["row"]), (target["col"], target["row"]))
        self.assertEqual(self.client.post(BASE + "/start", json={**next_target, "pet_id": winner["pet_id"]}).status_code, 409)
        self.assertEqual(self.client.post(BASE + "/start", json=next_target).status_code, 201)

    def test_ownership_changes_locked_room_and_stale_targets(self):
        self.assertEqual(TestClient(self.app).get(BASE).status_code, 401)
        self.own("caixa_brinquedos")
        draft = self.corner("train")
        invented = {**draft, "pieces": [{**draft["pieces"][0], "code": "house_caminha_pet"}]}
        self.assertEqual(self.client.post(BASE + "/corner", json=invented).status_code, 409)
        self.client.post(BASE + "/corner", json=draft).raise_for_status()
        target = self.request_for("train")
        for change in ({"col": 63}, {"item_code": "house_arranhador"}, {"room_code": "quarto"},
                       {"pet_id": 3}, {"action": "rest"}):
            self.assertEqual(self.client.post(BASE + "/start", json={**target, **change}).status_code, 409)
        self.assertEqual(self.client.post(BASE + "/start", json={**target, "duration": 0}).status_code, 422)
        self.assertFalse(self.option("train", "quarto")["pieces"])
        run = self.start("train")
        with self.sessions.begin() as db:
            db.query(InventoryItem).one().quantity = 0
        result = self.client.post(BASE + "/" + run["id"] + "/complete").json()
        self.assertEqual(result["status"], "interrupted")
        self.assertEqual(self.read()["progress"]["bond"], 0)
        self.assertFalse(self.option("train")["targets"])

    def test_layout_move_interrupts_and_preserves_finishes(self):
        self.own("horta", "banquinho")
        draft = self.corner("forage", "quintal")
        self.client.post(BASE + "/corner", json=draft).raise_for_status()
        run = self.start("forage", "quintal", 3)
        state = self.read("quintal", 3)
        response = self.client.put("/api/house/room/quintal/layout", json={"revision": state["room"]["revision"], "items": []})
        response.raise_for_status()
        finish = self.client.post(BASE + "/" + run["id"] + "/complete")
        self.assertEqual(finish.json()["status"], "interrupted")
        self.assertEqual(self.read("quintal", 3)["progress"]["actions"], {})

    def test_distinct_routines_unlock_shared_bond(self):
        self.own("caminha_pet", "caixa_brinquedos")
        for action in ("rest", "train"):
            self.client.post(BASE + "/corner", json=self.corner(action)).raise_for_status()
        for action in ("rest", "rest", "company", "train"):
            run = self.start(action)
            self.make_due(run)
            self.client.post(BASE + "/" + run["id"] + "/complete", headers=self.headers[1]).raise_for_status()
        self.assertEqual(self.read()["progress"], {"actions": {"rest": 2, "train": 1, "company": 1},
                                                    "bond": 10, "distinct": 3, "goal": 3, "achieved": True})
        self.assertEqual(self.read(pet=2)["progress"]["bond"], 0)

    def test_recreation_commit_blocks_same_pet_until_expiry(self):
        now = utcnow().replace(tzinfo=None)
        target = self.request_for("company")
        attempted = Event()
        lock = house._lock_house

        def competing_lock(db):
            attempted.set()
            lock(db)

        with ThreadPoolExecutor(1) as worker, patch.object(house, "_lock_house", competing_lock):
            with self.sessions.begin() as db:
                db.query(Pet).filter_by(id=1).with_for_update().one()
                db.add(PetRecreation(id="fixture", pet_id=1, kind="ball", started_by=2,
                                     status="active", started_at=now, expires_at=now + timedelta(minutes=5)))
                db.flush()
                response = worker.submit(self.client.post, BASE + "/start", json=target)
                self.assertTrue(attempted.wait(5))
            self.assertEqual(response.result(timeout=10).status_code, 409)
        other = self.start("company", pet=2)
        self.client.post(BASE + "/" + other["id"] + "/cancel").raise_for_status()
        with self.sessions.begin() as db:
            db.get(PetRecreation, "fixture").expires_at = now
        self.start("company")

    def test_competing_real_start_routes(self):
        for other in ("/api/pet/play-session", "/api/pet/walk"):
            with self.subTest(other=other):
                target = self.request_for("company")
                results = self.race([("POST", BASE + "/start", target),
                                     ("POST", other + "/start", {"pet_id": 1})])
                self.assertEqual(sum(r.is_success for r in results), 1, [r.text for r in results])
                self.assertIn(409, [r.status_code for r in results])
                with self.sessions() as db:
                    self.assertEqual(sum(db.query(cls).filter_by(pet_id=1, status="active").count()
                                         for cls in (PetRoutine, PetRecreation)), 1)
                winner = 0 if results[0].is_success else 1
                prefix = (BASE, other)[winner]
                self.client.post(prefix + "/" + results[winner].json()["id"] + "/cancel").raise_for_status()
                # O fluxo que perdeu a corrida já pode tentar de novo.
                if winner == 0:
                    retry = self.client.post(other + "/start", json={"pet_id": 1})
                else:
                    retry = self.client.post(BASE + "/start", json=target)
                retry.raise_for_status()
                self.client.post((other if winner == 0 else BASE) + "/" + retry.json()["id"] + "/cancel").raise_for_status()

    def test_cancel_due_and_compete_with_completion(self):
        run = self.start("company")
        self.make_due(run)
        path = BASE + "/" + run["id"]
        cancelled = self.client.post(path + "/cancel", headers=self.headers[1]).json()
        self.assertEqual(cancelled["status"], "interrupted")
        self.assertEqual(cancelled["effect"], {})
        self.assertEqual(self.client.post(path + "/complete").json(), cancelled)
        self.assertEqual(self.read()["progress"]["bond"], 0)
        next_run = self.start("company")
        self.make_due(next_run)
        path = BASE + "/" + next_run["id"]
        with patch.object(api, "publish") as broadcast:
            res = self.race([("POST", path + "/cancel", None), ("POST", path + "/complete", None)])
            self.assertEqual([r.status_code for r in res], [200, 200])
            self.assertEqual(res[0].json(), res[1].json())
            self.assertEqual(sum(c.args[0] == "pet_routine" for c in broadcast.call_args_list), 1)
        expected = 3 if res[0].json()["status"] == "completed" else 0
        self.assertEqual(self.read()["progress"]["bond"], expected)

    def test_approach_uses_doors_and_rechecks_windows(self):
        self.own("caminha_pet")
        bed = {"id": 1, "code": "house_caminha_pet", "shape": "petbed",
               "col": 1, "row": 1, "w": 2, "d": 2, "dir": 0}
        ring = []
        for i in (1, 2):
            for boundary in (1, 3):
                ring.extend([{"axis": "h", "col": i, "row": boundary, "kind": "window"},
                             {"axis": "v", "col": boundary, "row": i, "kind": "wall"}])
        door = next(p for p in ring if (p["axis"], p["col"], p["row"]) == ("v", 3, 1))
        def save(parts):
            with self.sessions.begin() as db:
                room = db.query(Room).filter_by(code="sala").one()
                layout = db.query(RoomLayout).filter_by(room_id=room.id).first()
                if not layout:
                    layout = RoomLayout(room_id=room.id)
                    db.add(layout)
                layout.grid_data = {"items": [bed], "partitions": parts}
        # Mesmo um legado com esta configuração não vira alvo fantasma.
        save(ring)
        self.assertFalse(self.option("rest")["targets"])
        door["kind"] = "door"
        save(ring)
        run = self.start("rest")
        self.assertEqual((run["col"], run["row"]), (1, 1))
        self.assertEqual((run["approach_col"], run["approach_row"]), (3, 1))
        basic = {"pet_id": 2, "room_code": "sala", "item_code": None,
                 "col": 3, "row": 1, "action": "company"}
        self.assertEqual(self.client.post(BASE + "/start", json=basic).status_code, 409)
        door["kind"] = "window"
        save(ring)
        self.make_due(run)
        path = BASE + "/" + run["id"] + "/complete"
        self.assertEqual(self.client.post(path).json()["status"], "interrupted")
        self.assertEqual(self.client.post(path).json()["effect"], {})
        self.assertEqual(self.read()["progress"]["bond"], 0)

        # Uma lateral vazia não basta quando o centro do cômodo está isolado.
        divider = [{"axis": "v", "col": 3, "row": y, "kind": "wall"} for y in range(8)]
        save(divider)
        self.assertFalse(self.option("rest")["targets"])
        divider[-1]["kind"] = "door"
        save(divider)
        self.assertTrue(self.option("rest")["targets"])

    def test_bonus_needs_open_face_and_preserves_existing_room(self):
        with self.sessions.begin() as db:
            seed._ensure_starter_room(db)
            layout = db.query(RoomLayout).one()
            layout.grid_data = {**layout.grid_data, "tiles": [{"col": 0, "row": 0, "material": "saibro"}],
                                "partitions": [{"col": 9, "row": 7, "axis": "v", "kind": "door"}]}
        option = self.option("rest")
        draft = {**self.corner("rest"), "move_from": option["move_from"]}
        self.assertEqual(draft["move_from"]["code"], "house_comedouro")
        missing_origin = {**draft, "move_from": None}
        self.assertEqual(self.client.post(BASE + "/corner", json=missing_origin).status_code, 409)
        saved = self.client.post(BASE + "/corner", json=draft).json()["room"]
        self.assertEqual(len(saved["items"]), 4)
        self.assertEqual(len(saved["tiles"]), 1)
        self.assertEqual(len(saved["partitions"]), 1)
        run = self.start("rest")
        self.assertTrue(run["companion"])
        # Retirar a peça complementar deixa o descanso válido, sem bônus.
        self.client.put("/api/house/room/sala/layout", json={"revision": saved["revision"],
                        "items": [i for i in saved["items"] if i["code"] != "house_comedouro"]}).raise_for_status()
        self.make_due(run)
        done = self.client.post(BASE + "/" + run["id"] + "/complete").json()
        self.assertEqual(done["effect"], {"applied": {"energy": 8}, "bond": 3, "corner_bonus": False})



if __name__ == "__main__":
    unittest.main()
