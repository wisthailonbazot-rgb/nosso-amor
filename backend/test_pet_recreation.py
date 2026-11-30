"""Contratos de passeio e busca para um casal em dois aparelhos."""

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import test_pet_routines as fixtures
from app.models import Pet, PetDiscovery, PetRecreation, Wallet
from app.routers import pet as pet_routes, pet_recreation as recreation


class RecreationTests(unittest.TestCase):
    disposable_engine = fixtures.RoutineTests.disposable_engine
    race = fixtures.RoutineTests.race
    setUp = fixtures.RoutineTests.setUp

    def post(self, path, body=None, profile=0, status=200):
        result = self.client.post("/api/pet/" + path, json=body, headers=self.headers[profile])
        self.assertEqual(result.status_code, status, result.text)
        return result.json()

    def backdate(self, run, *, leg=False, expired=False):
        with self.sessions.begin() as db:
            session = db.get(PetRecreation, run["id"])
            if leg:
                old = session.progress["leg"]
                arrived = datetime.now(timezone.utc) - timedelta(seconds=1)
                session.progress = {**session.progress, "leg": {**old, "arrives_at": arrived.isoformat()}}
            elif expired:
                session.expires_at -= timedelta(hours=1)
            else:
                session.started_at -= timedelta(seconds=10)

    def travel(self, run, place, profile=0):
        path = "walk/" + run["id"]
        return self.post(path + "/go", {"place": place, "revision": run["revision"]}, profile)

    def arrive(self, run, profile=0):
        self.backdate(run, leg=True)
        return self.post("walk/" + run["id"] + "/arrive", {"revision": run["revision"]}, profile)

    def test_shared_returns_resume_from_either_profile_and_finish_once(self):
        start = self.post("play-session/start", {"pet_id": 1})
        self.assertEqual(self.post("play-session/start", {"pet_id": 1}, 1), start)
        path = "play-session/" + start["id"]
        self.post(path + "/return", {"returns": 3}, status=409)
        self.post(path + "/finish", {"returns": 3}, status=409)
        for number in (1, 2, 3):
            with patch.object(recreation, "publish") as broadcast:
                args = ("POST", "/api/pet/" + path + "/return", {"returns": number})
                first, second = self.race([args, args])
                self.assertEqual(first.status_code, 200, first.text)
                self.assertEqual(first.json(), second.json())
                self.assertEqual(broadcast.call_count, 1)
            shared = self.client.get("/api/pet/play-session", headers=self.headers[1]).json()["active"]
            self.assertEqual(shared["progress"]["returns"], number)
        self.backdate(start)
        with patch.object(recreation, "publish") as broadcast:
            args = ("POST", "/api/pet/" + path + "/finish", {"returns": 3})
            first, second = self.race([args, args])
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(first.json(), second.json())
            self.assertCountEqual([call.args[0] for call in broadcast.call_args_list], ["pet", "pet_recreation"])
        self.assertEqual(first.json()["applied"], {"happiness": 6, "energy": -3})
        with self.sessions() as db:
            self.assertEqual(db.get(Pet, 1).happiness, 66)
            self.assertCountEqual([w.balance for w in db.query(Wallet)], [77, 77])

    def test_walk_competing_destinations_early_arrival_and_cancel(self):
        start = self.post("walk/start", {"pet_id": 1})
        path = "walk/" + start["id"]
        self.post("play-session/start", {"pet_id": 1}, status=409)
        requests = [("POST", "/api/pet/" + path + "/go", {"place": p, "revision": 1}) for p in ("praca", "mercado")]
        responses = self.race(requests)
        self.assertCountEqual([r.status_code for r in responses], [200, 409])
        leg = next(r.json() for r in responses if r.status_code == 200)
        self.post(path + "/arrive", {"revision": leg["revision"]}, status=409)
        self.post(path + "/arrive", {"revision": 1}, status=409)
        reached = self.arrive(leg, 1)
        self.assertEqual(len(reached["progress"]["visits"]), 1)
        self.post(path + "/go", {"place": reached["progress"]["at"], "revision": reached["revision"]}, status=400)
        self.assertEqual(self.post(path + "/cancel", profile=1)["status"], "cancelled")
        data = self.client.get("/api/pet/walk").json()
        self.assertIsNone(data["active"])
        self.assertFalse(data["album"])
        with self.sessions() as db:
            self.assertEqual(db.get(Pet, 1).energy, 55)

    def test_two_returning_walks_update_same_album_once_each(self):
        for count in (1, 2):
            start = self.post("walk/start", {"pet_id": 1})
            self.assertEqual(start["progress"]["at"], "casa")
            stop = self.arrive(self.travel(start, "praca"), 1)
            last = self.travel(stop, "casa", 1)
            self.backdate(last, leg=True)
            with patch.object(recreation, "publish") as broadcast:
                args = ("POST", "/api/pet/walk/" + start["id"] + "/arrive", {"revision": last["revision"]})
                a, b = self.race([args, args])
                self.assertEqual(a.status_code, 200, a.text)
                self.assertEqual(a.json(), b.json())
                self.assertEqual(a.json()["status"], "completed")
                self.assertCountEqual([c.args[0] for c in broadcast.call_args_list], ["pet", "pet_recreation"])
            album = self.client.get("/api/pet/walk", headers=self.headers[1]).json()["album"]
            self.assertEqual([(n["place"], n["visits"]) for n in album], [("praca", count)])
        with self.sessions() as db:
            self.assertEqual(db.query(PetDiscovery).count(), 1)
            self.assertEqual(db.get(Pet, 1).happiness, 68)
            self.assertEqual(db.get(Pet, 1).energy, 51)

    def test_changing_the_active_pet_does_not_call_or_reward_the_wrong_resident(self):
        self.app.include_router(pet_routes.router)
        run = self.post("walk/start", {"pet_id": 1})
        self.post("2/select", profile=1)
        self.post("move?pet_id=1", {"room_code": "quintal"}, status=409)
        self.post("cuddle?pet_id=1", status=409)
        self.post("move?pet_id=2", {"room_code": "quintal"})
        self.assertIsNone(self.client.get("/api/pet/walk").json()["active"])
        specific = self.client.get("/api/pet/walk?pet_id=1").json()["active"]
        self.assertEqual(specific["id"], run["id"])
        with self.sessions() as db:
            self.assertEqual(db.get(Pet, 1).room_code, "sala")
            self.assertEqual(db.get(Pet, 2).room_code, "quintal")
        # Removing a pet releases its sessions along with its other records.
        self.post("1/soltar", profile=1)
        self.assertIsNone(self.client.get("/api/pet/walk?pet_id=1").json()["pet"])
        self.post("walk/" + run["id"] + "/cancel", status=404)

    def test_expired_runs_are_replaced_and_old_actions_do_not_affect_new_pet(self):
        run = self.post("play-session/start", {"pet_id": 1})
        self.backdate(run, expired=True)
        self.assertIsNone(self.client.get("/api/pet/play-session").json()["active"])
        self.post("play-session/" + run["id"] + "/return", {"returns": 1}, status=410)
        other = self.post("walk/start", {"pet_id": 1}, 1)
        self.assertNotEqual(run["id"], other["id"])
        self.assertEqual(self.post("play-session/" + run["id"] + "/cancel")["status"], "expired")
        self.assertIsNone(self.client.get("/api/pet/walk?pet_id=2").json()["active"])
        self.post("walk/start", {"pet_id": 2}, status=409)
        self.post("walk/" + other["id"] + "/go", {"place": "casa", "revision": 1}, status=400)


if __name__ == "__main__":
    unittest.main()
