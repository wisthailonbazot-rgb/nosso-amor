"""Primeiros resgates após atualizar um banco PostgreSQL, pelo endpoint real."""

import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from time import monotonic, sleep
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

import test_house_concurrency as fixtures
from app import migrations, seed
from app.db import Base, get_db
from app.models import InventoryItem, Pet, ShopItem, User
from app.routers import pet
from app.security import create_token


class PetIdMigrationTests(unittest.TestCase):
    disposable_engine = fixtures.HouseConcurrencyTest.disposable_engine

    def setUp(self):
        self.engine = self.disposable_engine()
        self.addCleanup(self.engine.dispose)
        if self.engine.dialect.name != "postgresql":
            self.skipTest("Sequência SERIAL: execute pelo qa_postgres.py")
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(self.engine)
        with self.sessions.begin() as db:
            user = User(slug="qa", name="QA", password_hash="teste")
            db.add(user)
            seed._ensure_shop(db)
            license_item = db.query(ShopItem).filter_by(code="pet_especie_gato").one()
            db.add(InventoryItem(item_id=license_item.id, quantity=4))
            headers = {"Authorization": "Bearer " + create_token(user)}

        def test_db():
            with self.sessions() as db:
                yield db

        app = FastAPI()
        app.include_router(pet.router)
        app.dependency_overrides[get_db] = test_db
        self.client = TestClient(app, headers=headers)
        self.addCleanup(self.client.close)
        broadcast = patch.object(pet, "publish")
        broadcast.start()
        self.addCleanup(broadcast.stop)

    def restart(self):
        # Mesma ordem do startup; a instalação antiga já gravou e confirmou seus dados.
        Base.metadata.create_all(self.engine)
        migrations.run(self.engine)
        with self.sessions.begin() as db:
            seed._ensure_pet(db)

    def adopt(self):
        response = self.client.post("/api/pet/adopt", json={"species": "gato"})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["pet"]["id"]

    def test_first_extra_pet_after_legacy_placeholder(self):
        with self.sessions.begin() as db:
            db.add(Pet(id=1, species="", name=""))
        self.restart()
        self.assertEqual(self.adopt(), 1)
        self.assertEqual(self.adopt(), 2)

    def test_first_adoption_after_saved_residents_with_higher_ids(self):
        with self.sessions.begin() as db:
            db.execute(text('ALTER SEQUENCE pet_id_seq RENAME TO "IDs dos residentes"'))
            self.assertEqual(db.scalar(text("SELECT nextval(pg_get_serial_sequence('pet','id'))")), 1)
            db.add_all([Pet(id=7, species="gato", name="Lua", active=True),
                        Pet(id=41, species="coelho", name="Sol", xp=117,
                            accessories={"neck": "lenco"}, room_code="quintal")])
        self.restart()
        self.restart()
        self.assertEqual(self.adopt(), 42)
        with self.sessions() as db:
            saved = db.get(Pet, 41)
            self.assertEqual((saved.name, saved.xp, saved.accessories, saved.room_code),
                             ("Sol", 117, {"neck": "lenco"}, "quintal"))
            self.assertEqual(db.get(Pet, 7).name, "Lua")
            self.assertEqual(db.query(InventoryItem).one().quantity, 3)

    def test_release_then_restart_keeps_high_water_mark(self):
        self.restart()
        self.assertEqual(self.adopt(), 1)
        released = self.adopt()
        response = self.client.post(f"/api/pet/{released}/soltar")
        self.assertEqual(response.status_code, 200, response.text)
        self.restart()
        self.assertEqual(self.adopt(), released + 1)

    def test_future_uncalled_sequence_is_preserved(self):
        with self.sessions.begin() as db:
            db.add(Pet(id=9, species="gato", name="Lua", active=True))
            db.execute(text("ALTER SEQUENCE pet_id_seq RESTART WITH 80"))
        self.restart()
        self.assertEqual(self.adopt(), 80)

    def test_seed_and_empty_table_fallback_use_the_database_default(self):
        with self.sessions.begin() as db:
            db.execute(text("ALTER SEQUENCE pet_id_seq RESTART WITH 80"))
        self.restart()
        with self.sessions.begin() as db:
            first = db.query(Pet).one()
            self.assertEqual(first.id, 80)
            db.delete(first)
        with self.sessions.begin() as db:
            self.assertEqual(pet.get_pet(db).id, 81)

    def test_two_first_accesses_create_one_placeholder(self):
        ready = Barrier(2, timeout=10)

        def open_pet():
            with self.sessions.begin() as db:
                self.assertIsNone(db.query(Pet.id).first())
                ready.wait()
                return pet.get_pet(db).id

        with ThreadPoolExecutor(max_workers=2) as workers:
            first, second = [workers.submit(open_pet) for _ in range(2)]
            self.assertEqual(first.result(timeout=10), second.result(timeout=10))
        with self.sessions() as db:
            self.assertTrue(db.query(Pet).one().active)

    def test_external_reservation_advancing_during_migration_is_not_rewound(self):
        with self.sessions.begin() as db:
            db.add(Pet(id=7, name="Lua", species="gato", active=True))
        with ThreadPoolExecutor(max_workers=1) as worker:
            with self.engine.begin() as reserve:
                self.assertEqual(reserve.exec_driver_sql("SELECT nextval('pet_id_seq')").scalar_one(), 1)
                migration = worker.submit(migrations.run, self.engine)
                # A outra conexão detectou o atraso e aguarda a sequência. A
                # reserva original ainda pode tirar números antes de confirmar.
                deadline = monotonic() + 10
                while not reserve.exec_driver_sql("""
                    SELECT EXISTS (SELECT 1 FROM pg_locks
                                    WHERE relation = 'pet_id_seq'::regclass AND NOT granted
                                      AND pg_backend_pid() = ANY(pg_blocking_pids(pid)))
                """).scalar_one():
                    self.assertLess(monotonic(), deadline, "A migração não aguardou a reserva")
                    sleep(.02)
                values = reserve.exec_driver_sql("SELECT nextval('pet_id_seq') FROM generate_series(1, 10)").scalars().all()
                self.assertEqual(values[-1], 11)
            migration.result(timeout=10)
        self.assertEqual(self.adopt(), 12)
