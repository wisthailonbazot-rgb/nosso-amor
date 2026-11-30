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
