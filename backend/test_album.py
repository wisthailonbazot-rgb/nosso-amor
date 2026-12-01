"""Integridade das fotos e das revisões do álbum em um banco descartável."""
import io
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app import media_store
from app.db import get_db
from app.models import AlbumPage
from app.routers import album
from app.security import current_user


class AlbumTest(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        AlbumPage.__table__.create(engine)
        self.addCleanup(engine.dispose)
        def db():
            with Session(engine) as session:
                yield session
        app = FastAPI()
        app.include_router(album.router)
        app.dependency_overrides[get_db] = db
        app.dependency_overrides[current_user] = lambda: SimpleNamespace(id=1, slug="ele", token_version=1)
        self.client = self.enterContext(TestClient(app))
        self.media = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(media_store, "STORAGE_DIR", str(self.media)))
        self.route = "/api/couple/album/" + str(uuid4())
        self.page = dict(change=str(uuid4()), revision=0, day="2026-12-01", title="Estante",
                         body="Meu bilhete", photos=[], strokes=[])
        buf = io.BytesIO()
        Image.new("RGB", (12, 10), "#314d41").save(buf, "JPEG")
        self.jpg = buf.getvalue()

    def save(self, data, *images):
        return self.client.put(self.route, data={"content": json.dumps(data)}, files=[
            ("files", ("foto.jpg", img, "image/jpeg")) for img in images])

    def test_retry_conflict_and_photo_removal(self):
        first = dict(self.page, photos=["@0"])
        saved = self.save(first, self.jpg).json()
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(self.save(first, self.jpg).json()["revision"], 1)
        self.assertEqual(len(list(self.media.rglob("*.jpg"))), 2)
        ref = saved["photos"][0]["id"]
        second = dict(first, change=str(uuid4()), revision=1, photos=[ref], title="Outro título")
        self.assertEqual(self.save(second).json()["revision"], 2)
        stale = dict(second, change=str(uuid4()), title="Título atrasado")
        self.assertEqual(self.save(stale).status_code, 409)
        self.assertEqual(self.client.get(self.route).json()["title"], "Outro título")
        third = dict(second, change=str(uuid4()), revision=2, photos=[])
        self.assertEqual(self.save(third).json()["revision"], 3)
        self.assertEqual(list(self.media.rglob("*.jpg")), [])

    def test_invalid_photo_rolls_back_the_whole_page(self):
        invalid = dict(self.page, photos=["@0", "@1"])
        self.assertEqual(self.save(invalid, self.jpg, b"not a photo").status_code, 400)
        self.assertEqual(list(self.media.rglob("*.jpg")), [])
        self.assertEqual(self.client.get("/api/couple/album").json()["pages"], [])

    def test_only_own_photo_references_and_valid_strokes(self):
        alien = dict(self.page, photos=["wrong.jpg"])
        self.assertEqual(self.save(alien).status_code, 422)
        invalid = dict(self.page, strokes=[dict(color="#493329", width=3, points=[[4000, 5]])])
        self.assertEqual(self.save(invalid).status_code, 422)
        self.assertEqual(self.client.get(self.route).status_code, 404)

