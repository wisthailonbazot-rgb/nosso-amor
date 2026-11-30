"""Interruptores do cômodo enquanto os dois perfis usam a casa."""

import unittest
from unittest.mock import patch

import test_pet_routines as fixtures
from app.models import Room, RoomLayout
from app.routers import house


class RoomFixtureTests(unittest.TestCase):
    disposable_engine = fixtures.RoutineTests.disposable_engine
    race = fixtures.RoutineTests.race
    setUp = fixtures.RoutineTests.setUp
    own = fixtures.RoutineTests.own

    def room(self):
        return next(room for room in self.client.get("/api/house").json()["rooms"] if room["code"] == "sala")

    def save(self, items):
        room = self.room()
        result = self.client.put("/api/house/room/sala/layout", json={"revision": room["revision"], "items": items})
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()["room"]

    def test_installed_objects_enable_controls_and_preserve_decoration_revision(self):
        path = "/api/house/room/sala/ambience/lights"
        self.assertEqual(self.client.put(path, json={"enabled": True, "revision": 0}).status_code, 409)
        self.own("luminaria", "velas", "vitrola")
        items = [{"code": "house_luminaria", "col": 0, "row": 0, "dir": 0},
                 {"code": "house_velas", "col": 2, "row": 1, "dir": 0},
                 {"code": "house_vitrola", "col": 2, "row": 2, "dir": 0}]
        saved = self.save(items)
        self.assertEqual(saved["ambience"]["lights"]["count"], 2)
        self.assertEqual(set(saved["ambience"]), {"lights", "music"})
        with patch.object(house, "publish") as publish:
            operation = ("PUT", path, {"enabled": True, "revision": 0})
            a, b = self.race([operation, operation])
            self.assertEqual(a.status_code, 200, a.text)
            self.assertEqual(a.json(), b.json())
            self.assertEqual(publish.call_count, 1)
        self.assertEqual(self.room()["revision"], saved["revision"])
        self.assertEqual(self.client.put(path, json={"enabled": False, "revision": 0}).status_code, 409)
        self.assertEqual(self.client.put(path, json={"enabled": False, "revision": 1}).json()["revision"], 2)
        self.assertEqual(self.room()["items"], saved["items"])
        self.assertEqual(self.save(items[:1])["ambience"]["lights"]["count"], 1)
        self.assertFalse(self.save([])["ambience"])
        self.assertEqual(self.client.put(path, json={"enabled": True, "revision": 2}).status_code, 409)
        self.assertEqual(self.save(items[2:])["ambience"]["music"]["revision"], 0)

    def test_simultaneous_furniture_move_and_switch_keep_both_changes(self):
        self.own("luminaria")
        item = {"code": "house_luminaria", "col": 0, "row": 0, "dir": 0}
        initial = self.save([item])
        switch = ("PUT", "/api/house/room/sala/ambience/lights", {"enabled": True, "revision": 0})
        move = ("PUT", "/api/house/room/sala/layout", {"revision": initial["revision"],
                                                       "items": [{**item, "col": 2, "dir": 1}]})
        results = self.race([switch, move])
        self.assertEqual([r.status_code for r in results], [200, 200], [r.text for r in results])
        room = self.room()
        self.assertTrue(room["ambience"]["lights"]["enabled"])
        self.assertEqual(room["revision"], initial["revision"]+1)
        self.assertEqual((room["items"][0]["col"], room["items"][0]["dir"]), (2, 1))
        with self.sessions() as db:
            sala = db.query(Room).filter_by(code="sala").one()
            layout = db.query(RoomLayout).filter_by(room_id=sala.id).one()
            self.assertEqual(layout.grid_data["ambience"]["lights"], {"enabled": True, "revision": 1})


if __name__ == "__main__":
    unittest.main()
