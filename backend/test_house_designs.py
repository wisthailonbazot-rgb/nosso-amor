import unittest

from fastapi.testclient import TestClient

import test_house_concurrency as fixtures
from app.models import InventoryItem, Room, RoomLayout, Wallet, WalletTransaction
from app.routers import house_designs


class DesignTests(unittest.TestCase):
    disposable_engine = fixtures.HouseConcurrencyTest.disposable_engine
    race = fixtures.HouseConcurrencyTest.race

    def setUp(self):
        fixtures.HouseConcurrencyTest.setUp(self)
        self.app.include_router(house_designs.router)
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)
        self.base = "/api/house/room/a/designs"
        self.chair = {"code": "cadeira", "col": 1, "row": 1, "dir": 1}

    def request(self, method, path, body=None, profile=0, status=200):
        response = self.client.request(method, path, headers=self.headers[profile], json=body)
        self.assertEqual(response.status_code, status, response.text)
        return response.json() if response.content else None

    def save(self, code, revision, profile=0, status=200, **fields):
        return self.request("PUT", f"/api/house/room/{code}/layout", {"revision": revision, **fields}, profile, status)

    def test_shared_server_snapshot_and_apply_preserve_ambience_and_ownership(self):
        stored = self.save("a", 1, floor="grama", items=[self.chair],
                           tiles=[{"col": 5, "row": 5, "material": "seixo"}],
                           partitions=[{"axis": "v", "row": 3, "col": 3, "kind": "window", "height": "half"}])["room"]
        with self.sessions.begin() as db:
            layout = db.query(RoomLayout).join(Room).filter(Room.code == "a").one()
            layout.grid_data = {**layout.grid_data, "ambience": {"lights": {"enabled": True, "revision": 3}}}
        self.request("POST", self.base, {"name": "Forjado", "revision": 2, "items": []}, status=422)
        project = self.request("POST", self.base, {"name": "  Fim   de semana  ", "revision": 2}, status=201)
        self.assertEqual(project["name"], "Fim de semana")
        self.assertEqual(self.request("GET", self.base, profile=1)["designs"], [project])
        self.request("POST", self.base, {"name": "fim de SEMANA", "revision": 2}, profile=1, status=409)
        path = self.base + "/" + project["id"]
        self.request("GET", path.replace("/a/", "/b/") + "?revision=1", status=404)
        self.save("a", 2, profile=1, items=[], tiles=[], partitions=[])
        self.request("GET", path + "?revision=2", profile=1, status=409)
        self.request("POST", self.base, {"name": "Atrasado", "revision": 2}, status=409)
        preview = self.request("GET", path + "?revision=3", profile=1)["decoration"]
        self.assertEqual(preview, {key: stored[key] for key in ("floor", "wall", "items", "tiles", "partitions")})
        self.assertEqual(self.request("GET", "/api/house")["rooms"][0]["items"], [])
        with self.sessions.begin() as db:
            layout = db.query(RoomLayout).join(Room).filter(Room.code == "a").one()
            layout.grid_data = {**layout.grid_data, "ambience": {"lights": {"enabled": False, "revision": 4}}}
        applied = self.save("a", 3, profile=1, **preview)["room"]
        self.assertEqual({key: applied[key] for key in preview}, preview)
        with self.sessions() as db:
            layout = db.query(RoomLayout).join(Room).filter(Room.code == "a").one()
            self.assertEqual(layout.grid_data["ambience"]["lights"], {"enabled": False, "revision": 4})
            self.assertEqual(db.query(InventoryItem).one().quantity, 1)
            self.assertEqual([w.balance for w in db.query(Wallet)], [100, 100])
            self.assertEqual(db.query(WalletTransaction).count(), 0)

    def test_partner_changes_room_or_uses_last_item_after_preview(self):
        self.save("a", 1, items=[self.chair])
        project = self.request("POST", self.base, {"name": "Com cadeira", "revision": 2}, status=201)
        self.save("a", 2, items=[])
        preview = self.request("GET", self.base + "/" + project["id"] + "?revision=3")["decoration"]
        self.save("b", 1, profile=1, items=[self.chair])
        self.save("a", 3, status=403, **preview)
        self.save("a", 3, profile=1, items=[], tiles=[{"col": 4, "row": 4, "material": "saibro"}])
        self.save("a", 3, status=409, **preview)
        rooms = {r["code"]: r for r in self.request("GET", "/api/house")["rooms"]}
        self.assertEqual((rooms["a"]["revision"], rooms["a"]["items"], rooms["a"]["tiles"][0]["col"]), (4, [], 4))
        self.assertEqual(rooms["b"]["items"][0]["code"], "cadeira")

    def test_competing_names_delete_and_recreate(self):
        responses = self.race([("POST", self.base, {"name": name, "revision": 1}) for name in ("Jardim", "jardim")])
        self.assertCountEqual([response.status_code for response in responses], [201, 409])
        original = next(response.json() for response in responses if response.status_code == 201)
        path = self.base + "/" + original["id"]
        self.request("DELETE", path.replace("/a/", "/b/"), profile=1, status=404)
        self.request("DELETE", path, profile=1, status=204)
        new = self.request("POST", self.base, {"name": "Jardim", "revision": 1}, status=201)
        self.assertNotEqual(original["id"], new["id"])
        self.request("DELETE", path, status=404)
        self.assertEqual(self.request("GET", self.base)["designs"], [new])
        self.request("POST", self.base, {"name": "   ", "revision": 1}, status=422)
        self.request("POST", self.base, {"name": "Sala\0", "revision": 1}, status=422)
