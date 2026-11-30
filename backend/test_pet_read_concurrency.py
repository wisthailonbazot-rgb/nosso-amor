"""GET /api/pet com duas autenticações e transações reais, SQLite ou PostgreSQL descartável."""
import unittest
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from datetime import timedelta
from threading import Event

from fastapi.testclient import TestClient
from sqlalchemy import event

import test_house_concurrency
from app.clock import utcnow
from app.models import Pet, PetInteraction, Wallet, WalletTransaction
from app.routers import pet


class PetReadConcurrency(unittest.TestCase):
    disposable_engine = test_house_concurrency.HouseConcurrencyTest.disposable_engine
    race = test_house_concurrency.HouseConcurrencyTest.race

    def setUp(self):
        test_house_concurrency.HouseConcurrencyTest.setUp(self)
        self.app.include_router(pet.router)

    def test_waiting_pet_is_read_only_and_choice_starts_the_clock(self):
        with self.sessions() as db:
            before = db.get(Pet, 1).last_decay_at
        for reply in self.race([("GET", "/api/pet", None)] * 2):
            self.assertEqual(reply.status_code, 200, reply.text)
            self.assertFalse(reply.json()["pet"]["chosen"])
        with self.sessions() as db:
            self.assertEqual(db.get(Pet, 1).last_decay_at, before)
        with TestClient(self.app) as client:
            chosen = client.post("/api/pet/choose", json={"species": "gato", "name": "Nuvem"},
                                 headers=self.headers[0])
            self.assertEqual(chosen.status_code, 200, chosen.text)
            reopened = client.get("/api/pet", headers=self.headers[1])
            self.assertEqual(reopened.status_code, 200, reopened.text)
            self.assertEqual(reopened.json()["since"]["hours"], 0)
            selected = chosen.json()["pet"]
            self.assertEqual(reopened.json()["pets"], selected.pop("household"))
            self.assertEqual(reopened.json()["pet"], selected)

    def test_two_profiles_after_elapsed_time(self):
        with self.sessions.begin() as db:
            p = db.get(Pet, 1)
            p.species, p.name = "gato", "Nuvem"
            p.last_decay_at = utcnow().replace(tzinfo=None) - timedelta(hours=2)
        replies = self.race([("GET", "/api/pet", None)] * 2)
        for reply in replies:
            self.assertEqual(reply.status_code, 200, reply.text)
        bodies = [r.json() for r in replies]
        self.assertEqual(bodies[0]["pet"], bodies[1]["pet"])
        self.assertEqual(sum(b["since"]["hours"] > 0 for b in bodies), 1)
        self.assertAlmostEqual(sum(b["since"]["hours"] for b in bodies), 2, delta=0.01)
        with self.sessions() as db:
            self.assertEqual(db.get(Pet, 1).hunger, bodies[0]["pet"]["stats"]["hunger"])

    def test_cuddle_while_other_profile_opens_pet(self):
        with self.sessions.begin() as db:
            p = db.get(Pet, 1)
            p.species, p.name = "gato", "Nuvem"
            p.last_decay_at = utcnow().replace(tzinfo=None) - timedelta(hours=2)
        gravando, lendo, liberar = Event(), Event(), Event()

        @event.listens_for(self.sessions, "after_flush")
        def segurar_cuidado(db, _ctx):
            if any(isinstance(obj, PetInteraction) for obj in db.new):
                gravando.set()
                if not liberar.wait(10):
                    raise AssertionError("O leitor não chegou durante o carinho")

        with self.sessions() as db:
            engine = db.get_bind()

        @event.listens_for(engine, "before_cursor_execute")
        def observar_leitura(_conn, _cur, stmt, _params, _ctx, _many):
            if gravando.is_set() and stmt.lstrip().upper().startswith("SELECT"):
                lendo.set()

        def enviar(method, path, perfil):
            with TestClient(self.app, raise_server_exceptions=False) as client:
                return client.request(method, path, headers=self.headers[perfil])

        with ThreadPoolExecutor(max_workers=2) as pool:
            cuidado = pool.submit(enviar, "POST", "/api/pet/cuddle?pet_id=1", 0)
            try:
                self.assertTrue(gravando.wait(5))
                leitura = pool.submit(enviar, "GET", "/api/pet", 1)
                self.assertTrue(lendo.wait(5))
                # A interação fica aberta além do antigo orçamento de cinco
                # tentativas. A leitura válida volta assim que o commit ocorre.
                try:
                    leitura.result(timeout=0.85)
                except TimeoutError:
                    pass
            finally:
                liberar.set()
            escrita, lida = cuidado.result(), leitura.result()
        self.assertEqual(escrita.status_code, 200, escrita.text)
        self.assertEqual(lida.status_code, 200, lida.text)
        self.assertEqual(lida.json()["pet"], escrita.json()["pet"])
        self.assertEqual(lida.json()["since"]["hours"], 0)
        with self.sessions() as db:
            self.assertEqual(db.query(PetInteraction).filter_by(action="pet").count(), 1)
            self.assertEqual(db.query(WalletTransaction).filter_by(reference="cuddle").count(), 1)
            self.assertEqual(sorted(w.balance for w in db.query(Wallet)), [100, 100 + escrita.json()["coins"]])
