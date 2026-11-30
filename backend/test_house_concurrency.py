"""Execute com python -m unittest -v test_house_concurrency.

Por padrão cada caso usa um arquivo SQLite temporário. Para PostgreSQL, aponte
HOUSE_TEST_POSTGRES_URL para um servidor de testes com permissão de criar
bancos. Cada caso cria e remove seu próprio banco, com nome aleatório.
"""

import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import uuid4

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.clock import today
from app.db import Base, get_db
from app.models import (
    DailyMission, InventoryItem, Pet, Room, RoomLayout, ShopItem, User, Wallet, WalletTransaction,
)
from app.routers import house
from app.security import bearer, create_token, current_user


class HouseConcurrencyTest(unittest.TestCase):
    def disposable_engine(self):
        postgres_url = os.environ.get("HOUSE_TEST_POSTGRES_URL")
        if postgres_url:
            url = make_url(postgres_url).set(drivername="postgresql+psycopg")
            name = "house_test_" + uuid4().hex
            admin = create_engine(url, isolation_level="AUTOCOMMIT")
            self.addCleanup(admin.dispose)
            with admin.connect() as conn:
                conn.exec_driver_sql(f"CREATE DATABASE {name}")

            def drop_database():
                with admin.connect() as conn:
                    conn.exec_driver_sql(f"DROP DATABASE {name}")

            self.addCleanup(drop_database)
            return create_engine(url.set(database=name))

        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        engine = create_engine(f"sqlite:///{Path(directory.name) / 'house.db'}")

        # Mesmo BEGIN explícito e WAL usados pela API em app/db.py. Assim a
        # autenticação já estabelece um snapshot antes de a rota ser chamada.
        @event.listens_for(engine, "connect")
        def configure(connection, _):
            connection.isolation_level = None
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("PRAGMA foreign_keys=ON")

        @event.listens_for(engine, "begin")
        def begin(connection):
            connection.exec_driver_sql("BEGIN")

        return engine

    def setUp(self):
        engine = self.disposable_engine()
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(engine, autoflush=False)
        self.headers = []
        with self.sessions.begin() as db:
            for slug in ("ele", "ela"):
                user = User(slug=slug, name=slug, password_hash="teste")
                db.add(user)
                db.flush()
                self.headers.append({"Authorization": f"Bearer {create_token(user)}"})
                db.add(Wallet(user_id=user.id, balance=100))
            db.add(Pet(id=1, name="", species="", active=True))
            db.add(DailyMission(day=today(), code="decorar", action="house_save",
                                title="Decorar", goal=5, reward_coins=1))
            db.add_all([Room(code=code, name=code, unlocked=True) for code in ("a", "b")])
            chair = ShopItem(code="cadeira", name="Cadeira", category="house",
                             subcategory="moveis", item_metadata={"shape": "cadeira"})
            db.add(chair)
            db.flush()
            db.add(InventoryItem(item_id=chair.id, quantity=1))

        def test_db():
            with self.sessions() as session:
                yield session

        self.app = FastAPI()
        self.app.include_router(house.router)
        self.app.dependency_overrides[get_db] = test_db

    def race(self, requests):
        # Cada participante já autenticou em sua própria conexão quando os
        # dois entram na rota. Não há sleep nem sessão SQLAlchemy compartilhada.
        ready = Barrier(2, timeout=10)

        def authenticated(creds=Depends(bearer), db=Depends(get_db)):
            user = current_user(creds, db)
            ready.wait()
            return user

        def send(index):
            method, path, body = requests[index]
            with TestClient(self.app) as client:
                return client.request(method, path, headers=self.headers[index], json=body)

        self.app.dependency_overrides[current_user] = authenticated
        try:
            with ThreadPoolExecutor(max_workers=2) as workers:
                return list(workers.map(send, range(2)))
        finally:
            del self.app.dependency_overrides[current_user]

    def test_parallel_first_open(self):
        responses = self.race([("GET", "/api/house", None)] * 2)
        for response in responses:
            self.assertEqual(response.status_code, 200, response.text)
            rooms = response.json()["rooms"]
            self.assertEqual([(r["code"], r["revision"], r["items"]) for r in rooms],
                             [("a", 1, []), ("b", 1, [])])
        with self.sessions() as db:
            room_ids = {r.id for r in db.query(Room)}
            self.assertCountEqual([layout.room_id for layout in db.query(RoomLayout)], room_ids)

    def competing_saves(self, codes, expected):
        with TestClient(self.app) as client:
            client.get("/api/house", headers=self.headers[0]).raise_for_status()
        requests = [
            ("PUT", f"/api/house/room/{code}/layout",
             {"revision": 1, "items": [{"code": "cadeira", "col": index, "row": 1}]})
            for index, code in enumerate(codes)
        ]
        responses = self.race(requests)
        self.assertCountEqual([r.status_code for r in responses], expected,
                              [r.text for r in responses])
        with self.sessions() as db:
            for index, response in enumerate(responses):
                if response.status_code != 200:
                    continue
                room = response.json()["room"]
                self.assertEqual((room["code"], room["revision"]), (codes[index], 2))
                self.assertEqual([item["col"] for item in room["items"]], [index])
                layout = db.query(RoomLayout).join(Room).filter(Room.code == codes[index]).one()
                self.assertEqual(layout.grid_data["items"], room["items"])
                self.assertEqual(layout.revision, 2)
                slug = ("ele", "ela")[index]
                self.assertEqual(db.get(User, layout.updated_by).slug, slug)
            layouts = db.query(RoomLayout).all()
            successes = expected.count(200)
            self.assertEqual(sum(len(row.grid_data["items"]) for row in layouts), successes)
            self.assertEqual(sum(row.revision - 1 for row in layouts), successes)
            self.assertEqual(db.query(DailyMission).one().progress, successes)

    def test_same_revision(self):
        self.competing_saves(("a", "a"), [200, 409])

    def test_legacy_layout_and_clients(self):
        old_grid = {"floor": "padrao", "wall": "padrao", "items": []}
        tile = {"col": 1, "row": 2, "material": "saibro"}
        with self.sessions.begin() as db:
            room_id = db.query(Room).filter_by(code="a").one().id
            db.add(RoomLayout(room_id=room_id, grid_data=old_grid, revision=7))
        with TestClient(self.app) as client:
            def read(profile):
                res = client.get("/api/house", headers=self.headers[profile])
                res.raise_for_status()
                return next(r for r in res.json()["rooms"] if r["code"] == "a")

            def save(profile, revision, **fields):
                res = client.put("/api/house/room/a/layout", headers=self.headers[profile],
                                 json={"revision": revision, "items": [], **fields})
                res.raise_for_status()
                return res.json()["room"]

            self.assertEqual(read(0)["tiles"], [])
            self.assertEqual(read(0)["partitions"], [])
            self.assertEqual(read(1)["revision"], 7)
            with self.sessions() as db:
                self.assertEqual(db.query(RoomLayout).filter_by(room_id=room_id).one().grid_data, old_grid)
            self.assertEqual(save(0, 7, tiles=[tile])["tiles"], [tile])
            self.assertEqual(read(1)["tiles"], [tile])
            self.assertEqual(save(1, 8, floor="grama")["tiles"], [tile])
            self.assertEqual(read(0)["floor"], "grama")
            self.assertEqual(save(0, 9, tiles=[])["tiles"], [])
            self.assertEqual(read(1)["tiles"], [])

    def test_paving_payload_limits_and_permissions(self):
        tile = {"col": 0, "row": 0, "material": "seixo"}
        cases = [
            ([tile, tile], 400), ([{**tile, "col": 10}], 400),
            ([{**tile, "row": -1}], 422), ([{**tile, "col": 0.5}], 422),
            ([{**tile, "col": True}], 422), ([tile] * 257, 422), (None, 422),
            ([{**tile, "material": "inventado"}], 403), ([{**tile, "material": "madeira"}], 403),
        ]
        with TestClient(self.app) as client:
            for tiles, expected in cases:
                with self.subTest(tiles=str(tiles)[:110]):
                    res = client.put("/api/house/room/a/layout", headers=self.headers[0],
                                     json={"revision": 1, "tiles": tiles})
                    self.assertEqual(res.status_code, expected, res.text)
            res = client.get("/api/house", headers=self.headers[0]).json()
            self.assertNotIn("madeira", res["tile_materials"])
            self.assertEqual(res["rooms"][0]["revision"], 1)
            self.assertEqual(res["rooms"][0]["tiles"], [])

    def test_concurrent_tile_edits(self):
        requests = [
            ("PUT", "/api/house/room/a/layout", {"revision": 1, "tiles": [
                {"col": index, "row": 0, "material": material}]})
            for index, material in enumerate(("saibro", "ladrilho"))
        ]
        responses = self.race(requests)
        self.assertCountEqual([r.status_code for r in responses], [200, 409])
        winner = next(i for i, r in enumerate(responses) if r.status_code == 200)
        winning = responses[winner].json()["room"]
        self.assertEqual(winning["tiles"], requests[winner][2]["tiles"])
        with TestClient(self.app) as client:
            for headers in self.headers:
                rooms = client.get("/api/house", headers=headers).json()["rooms"]
                self.assertEqual(rooms[0]["tiles"], winning["tiles"])
                self.assertEqual(rooms[0]["revision"], 2)

    def test_initial_room_access_and_partition_roundtrip(self):
        with self.sessions.begin() as db:
            room = db.query(Room).filter_by(code="a").one()
            room.code, room.plan_x, room.plan_y, room.height = "sala", 8, 18, 8
            yard = db.query(Room).filter_by(code="b").one()
            yard.code, yard.outdoor = "quintal", True
        line = [{"axis":"v", "row":r, "col":5, "kind":"wall"} for r in range(8)]
        with TestClient(self.app) as client:
            def save(revision, **fields):
                return client.put("/api/house/room/sala/layout", headers=self.headers[0],
                                  json={"revision":revision, **fields})

            for kind in ("wall", "window"):
                sealed = save(1, partitions=[{**edge, "kind":kind, "height":"half"} for edge in line])
                self.assertEqual(sealed.status_code, 400, sealed.text)
                self.assertIn("coluna 6, linha 1 ficaria sem acesso", sealed.json()["detail"])
            opened = [*line[:5], {**line[5],"kind":"door"}, {**line[6],"kind":"window","height":"half"}, line[7]]
            tile = {"col":1, "row":2, "material":"seixo"}
            accepted = save(1, partitions=opened, tiles=[tile])
            self.assertEqual(accepted.status_code, 200, accepted.text)
            self.assertEqual(accepted.json()["room"]["partitions"], opened)
            self.assertEqual(save(1, partitions=[]).status_code, 409)
            legacy = save(2, floor="grama")
            self.assertEqual(legacy.json()["room"]["partitions"], opened)
            shared = client.get("/api/house", headers=self.headers[1]).json()["rooms"][0]
            self.assertEqual(shared["partitions"], opened)
            self.assertEqual(shared["tiles"], [tile])
            cleared = save(3, partitions=[])
            self.assertEqual(cleared.json()["room"]["partitions"], [])
            self.assertEqual(cleared.json()["room"]["tiles"], [tile])

    def test_invalid_partitions_and_existing_furniture(self):
        with self.sessions.begin() as db:
            db.query(ShopItem).filter_by(code="cadeira").one().item_metadata = {"shape":"cadeira","width":2}
            db.query(Room).filter_by(code="b").one().outdoor = True
        wall = {"col":1,"row":0,"axis":"v","kind":"wall"}
        chair = {"col":0,"row":0,"code":"cadeira"}
        with TestClient(self.app) as client:
            def save(revision=1, room="a", **fields):
                return client.put(f"/api/house/room/{room}/layout", headers=self.headers[0],
                                  json={"revision":revision, **fields})

            cases = [([wall,wall],400), ([{**wall,"col":0}],400), ([{**wall,"axis":"h"}],400),
                     ([{**wall,"col":10}],400), ([{**wall,"row":10}],400),
                     ([{**wall,"axis":"x"}],422), ([{**wall,"kind":"erase"}],422),
                     ([{**wall,"height":"tall"}],422), ([wall]*513,422), (None,422)]
            for parts, code in cases:
                self.assertEqual(save(partitions=parts).status_code, code)
            self.assertEqual(save(room="b", partitions=[wall]).status_code, 400)
            for kind in ("wall","door","window"):
                cut = save(items=[chair], partitions=[{**wall,"kind":kind}])
                self.assertIn("corta um móvel", cut.json()["detail"])
            self.assertEqual(save(partitions=[wall]).status_code, 200)
            # Cliente antigo move o objeto sem saber das arestas.
            self.assertEqual(save(2, items=[chair]).status_code, 400)
            enclosure = [{"col":x,"row":1,"axis":"h","kind":"wall"} for x in (0,1)]
            enclosure.append({**wall,"col":2})
            sealed = save(2, items=[chair], partitions=enclosure)
            self.assertIn("móvel na coluna 1, linha 1 ficaria sem acesso", sealed.json()["detail"])

    def test_two_rooms_cannot_trap_each_other_behind_a_shared_door(self):
        with self.sessions.begin() as db:
            sala = db.query(Room).filter_by(code="a").one()
            quarto = db.query(Room).filter_by(code="b").one()
            sala.code, sala.plan_x, sala.plan_y, sala.height = "sala", 8, 18, 8
            quarto.code, quarto.plan_x, quarto.plan_y, quarto.height = "quarto", 18, 18, 8
            db.add(Room(code="quintal", name="Quintal", unlocked=True, outdoor=True))
        alcove = [{"axis":"h","col":0,"row":y,"kind":"wall"} for y in (3,4)]
        alcove.append({"axis":"v","col":1,"row":3,"kind":"wall"})
        wall = [{"axis":"v","col":8,"row":y,"kind":"wall"} for y in range(8)]
        with TestClient(self.app) as client:
            def save(code, parts, profile):
                return client.put(f"/api/house/room/{code}/layout", headers=self.headers[profile],
                                  json={"revision":1,"partitions":parts})

            self.assertEqual(save("quarto",alcove,0).status_code, 200)
            blocked = save("sala",wall,1)
            self.assertEqual(blocked.status_code, 400, blocked.text)
            self.assertIn("sem caminho até o quintal", blocked.json()["detail"])
            wall[2]["kind"] = "door"
            self.assertEqual(save("sala",wall,1).status_code, 200)

    def test_one_unit_two_rooms(self):
        self.competing_saves(("a", "b"), [200, 403])

    def test_two_units_two_rooms(self):
        with self.sessions.begin() as db:
            db.query(InventoryItem).one().quantity = 2
        self.competing_saves(("a", "b"), [200, 200])

    def test_parallel_unlock(self):
        with self.sessions.begin() as db:
            room = db.query(Room).filter_by(code="a").one()
            room.unlocked = False
            room.unlock_price = 60
        responses = self.race([("POST", "/api/house/room/a/unlock", None)] * 2)
        self.assertCountEqual([r.status_code for r in responses], [200, 409])
        with self.sessions() as db:
            room = db.query(Room).filter_by(code="a").one()
            self.assertTrue(room.unlocked)
            self.assertEqual(db.query(RoomLayout).one().room_id, room.id)
            charge = db.query(WalletTransaction).one()
            self.assertEqual((charge.direction, charge.amount), ("spend", 60))
            self.assertCountEqual([wallet.balance for wallet in db.query(Wallet)], [40, 100])


if __name__ == "__main__":
    unittest.main()
