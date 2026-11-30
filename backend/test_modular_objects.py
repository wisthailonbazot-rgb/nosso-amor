"""Loja e posicionamento dos módulos. Executável sozinho, com SQLite em memória."""

import json
import subprocess
import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app import economy, seed
from app.db import Base, get_db
from app.models import User
from app.routers import house, shop
from app.security import create_token


# Código de compra, forma JS, grupo, preço por unidade e pegada inicial.
MODULES = [
    ("house_divisoria_ripada", "slat_divider", "moveis", 160, 2, 1),
    ("house_cerca_reta", "rail_fence", "quintal", 90, 2, 1),
    ("house_canto_cerca", "fence_corner", "quintal", 55, 1, 1),
    ("house_arco_jardim", "garden_arch", "quintal", 240, 2, 1),
    ("house_floreira_lavanda", "lavender_planter", "quintal", 145, 2, 1),
]


def placed(code, col, row, direction=0):
    return {"code": code, "col": col, "row": row, "dir": direction}


def local_thresholds(room, doors):
    cells = set()
    for door in doors:
        if room["code"] not in (door["a"], door["b"]):
            continue
        x, y = door["x"] - room["x"], door["y"] - room["y"]
        before = (x - 1, y) if door["axis"] == "v" else (x, y - 1)
        for col, row in (before, (x, y)):
            if 0 <= col < room["w"] and 0 <= row < room["h"]:
                cells.add((col, row))
    return cells


class ModularObjectsTest(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://", poolclass=StaticPool,
                               connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            seed._ensure_shop(db)
            seed._ensure_rooms(db)
            user = User(slug="teste", name="Teste", password_hash="inativo")
            db.add(user)
            db.flush()
            economy.earn(db, user.id, 5000, "admin")
            db.commit()
            token = create_token(user)

        def db_em_memoria():
            with Session(engine) as db:
                yield db

        app = FastAPI()
        app.include_router(shop.router)
        app.include_router(house.router)
        app.dependency_overrides[get_db] = db_em_memoria
        self.client = TestClient(app, headers={"Authorization": f"Bearer {token}"})
        self.addCleanup(self.client.close)

    def buy(self, code, quantity=1):
        response = self.client.post("/api/shop/buy", json={"code": code, "quantity": quantity})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def save(self, room, *items):
        return self.client.put(f"/api/house/room/{room['code']}/layout",
                               json={"revision": room["revision"], "items": items})

    def test_workbench_uses_shop_sizes(self):
        groups = self.client.get("/api/shop?category=house").json()["categories"][0]["groups"]
        sizes = {}
        for group in groups:
            for item in group["items"]:
                meta = item["metadata"]
                if ":" not in meta["shape"]:
                    sizes[meta["shape"]] = [meta["width"], meta["height"]]
        script = ("import { FURNITURE_SIZES } from './src/render/furnitureSizes.js';"
                  "console.log(JSON.stringify(FURNITURE_SIZES))")
        output = subprocess.check_output(["node", "--input-type=module", "-e", script],
                                         cwd=Path(__file__).resolve().parents[1] / "web")
        self.assertEqual(json.loads(output), sizes)

    def test_shop_and_four_rotations(self):
        shop_body = self.client.get("/api/shop?category=house").json()
        stock = {item["code"]: item for group in shop_body["categories"][0]["groups"]
                 for item in group["items"]}
        balance = shop_body["balance"]
        for code, shape, group, price, width, depth in MODULES:
            with self.subTest(code=code):
                item = stock[code]
                self.assertTrue(item["repeatable"])
                self.assertEqual((item["subcategory"], item["price"]), (group, price))
                self.assertEqual(item["metadata"], {"width": width, "height": depth, "shape": shape})
                receipt = self.buy(code)
                balance -= price
                self.assertEqual((receipt["spent"], receipt["balance"]), (price, balance))

                plan = self.client.get("/api/house").json()
                spec = next(s for s in plan["catalog"] if s["code"] == code)
                self.assertEqual((spec["owned"], spec["shape"], spec["w"], spec["d"]),
                                 (1, shape, width, depth))
                rooms = {r["code"]: r for r in plan["rooms"]}
                indoor = group == "moveis"
                room = rooms["sala" if indoor else "quintal"]
                wrong_room = rooms["quintal" if indoor else "sala"]
                refused = self.save(wrong_room, placed(code, 2, 2))
                self.assertEqual(refused.status_code, 400, refused.text)

                thresholds = local_thresholds(room, plan["doors"])
                self.assertTrue(thresholds, room["code"])
                for direction in range(4):
                    w, d = (depth, width) if direction % 2 else (width, depth)
                    entry = placed(code, 2, 2, direction)
                    saved = self.save(room, entry)
                    self.assertEqual(saved.status_code, 200, saved.text)
                    room = saved.json()["room"]
                    self.assertEqual(room["items"], [dict(entry, id=1, shape=shape, w=w, d=d)])
                    for col, row in thresholds:
                        on_door = placed(code, max(0, col - w + 1), max(0, row - d + 1), direction)
                        blocked = self.save(room, on_door)
                        self.assertEqual(blocked.status_code, 400, blocked.text)
                        self.assertIn("porta", blocked.json()["detail"])
                    outside = self.save(room, placed(code, room["w"] - w + 1, 2, direction))
                    self.assertEqual(outside.status_code, 400, outside.text)
                    self.assertIn("cabe", outside.json()["detail"])

                reloaded = self.client.get("/api/house").json()
                persisted = next(r for r in reloaded["rooms"] if r["code"] == room["code"])
                self.assertEqual(persisted["items"], room["items"])
                self.assertEqual(persisted["revision"], room["revision"])

    def test_fence_with_corner(self):
        fence, corner = "house_cerca_reta", "house_canto_cerca"
        self.buy(fence)
        self.buy(corner)
        yard = next(r for r in self.client.get("/api/house").json()["rooms"] if r["outdoor"])
        items = [placed(fence, 2, 2), placed(corner, 4, 2), placed(fence, 4, 3, 1)]
        unowned = self.save(yard, *items)
        self.assertEqual(unowned.status_code, 403, unowned.text)
        self.assertEqual(self.buy(fence)["spent"], 90)
        formed = self.save(yard, *items)
        self.assertEqual(formed.status_code, 200, formed.text)
        yard = formed.json()["room"]
        overlap = self.save(yard, items[0], items[1], placed(fence, 3, 2, 1))
        self.assertEqual(overlap.status_code, 400, overlap.text)
        self.assertIn("em cima", overlap.json()["detail"])
        plan = self.client.get("/api/house").json()
        spec = next(s for s in plan["catalog"] if s["code"] == fence)
        self.assertEqual((spec["owned"], spec["placed"]), (2, 2))
        self.assertEqual(next(r for r in plan["rooms"] if r["outdoor"])["items"], yard["items"])


if __name__ == "__main__":
    unittest.main()
