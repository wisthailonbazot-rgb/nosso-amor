"""Contrato HTTP do livro e migração de folhas antigas; somente bancos descartáveis."""
import io
import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from threading import Barrier
from unittest.mock import call, patch
from uuid import uuid4

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import MetaData, Table, inspect
from sqlalchemy.orm import sessionmaker

import test_house_concurrency as fixtures
from app import main, media_store, migrations
from app.db import get_db
from app.models import AlbumPage, User
from app.routers import album
from app.security import bearer, create_media_token, create_token, current_user


class AlbumPrivacyTests(unittest.TestCase):
    disposable_engine = fixtures.HouseConcurrencyTest.disposable_engine

    def setUp(self):
        self.engine = self.disposable_engine()
        self.addCleanup(self.engine.dispose)
        User.__table__.create(self.engine)
        AlbumPage.__table__.create(self.engine)
        self.sessions = sessionmaker(self.engine)
        self.headers, self.tokens = [], []
        with self.sessions.begin() as db:
            for name in ("lia", "rui"):
                person = User(name=name, slug=name, password_hash="teste")
                db.add(person)
                db.flush()
                self.headers.append({"Authorization": "Bearer " + create_token(person)})
                self.tokens.append(create_media_token(person))

        def test_db():
            with self.sessions() as db:
                yield db

        self.app = FastAPI()
        self.app.include_router(album.router)
        self.app.add_api_route("/media/{name}", main.media)
        self.app.add_middleware(main.SecurityHeaders)
        self.app.dependency_overrides[get_db] = test_db
        self.client = self.enterContext(TestClient(self.app))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(main, "STORAGE_DIR", str(self.root)))
        self.enterContext(patch.object(media_store, "STORAGE_DIR", str(self.root)))
        self.events = self.enterContext(patch.object(album, "publish"))
        self.base = "/api/couple/album"
        self.key = str(uuid4())
        self.url = self.base + "/" + self.key
        self.content = {"revision": 0, "change": str(uuid4()), "title": "Bilhete",
                        "body": "Página pessoal", "day": "2026-06-10", "photos": [], "strokes": []}

    def save(self, who, data, files=None):
        return self.client.put(self.url, headers=self.headers[who], data={"content": json.dumps(data)}, files=files)

    def share(self, who, value, revision):
        return self.client.put(self.url + "/sharing", headers=self.headers[who],
                               json={"shared": value, "revision": revision})

    def index(self, who):
        response = self.client.get(self.base, headers=self.headers[who])
        response.raise_for_status()
        return response.json()["pages"]

    def test_creator_ownership_visibility_revocation_and_replays(self):
        # Campos de propriedade enviados pelo cliente não concedem autorização.
        data = dict(self.content, owner_id=2, shared=True)
        saved = self.save(0, data).json()
        self.assertEqual((saved["owner_id"], saved["is_owner"], saved["shared"]), (1, True, False))
        self.assertEqual(self.index(1), [])
        self.assertEqual(self.client.get(self.url, headers=self.headers[1]).status_code, 404)
        self.assertEqual(self.share(1, True, 1).status_code, 404)
        self.assertEqual(self.save(1, data).status_code, 404)  # inclusive o change exato
        self.assertEqual(self.save(0, data).json()["revision"], 1)
        self.assertEqual(self.events.call_args_list, [call("album", {}, to_user=1)])
        self.assertEqual(self.share(0, True, 7).status_code, 409)
        self.assertEqual(self.share(0, True, 1).json()["revision"], 2)
        self.assertEqual(self.share(0, True, 1).json()["revision"], 2)
        self.assertEqual(self.index(1), [dict(key=self.key, title="Bilhete", revision=2,
                                             owner_id=1, is_owner=False, shared=True)])
        detail = self.client.get(self.url, headers=self.headers[1])
        self.assertEqual(detail.json()["body"], self.content["body"])
        self.assertIn("no-store", detail.headers["cache-control"])
        self.assertEqual(self.save(1, data).status_code, 403)
        self.assertEqual(self.save(1, dict(data, change=str(uuid4()), revision=2)).status_code, 403)
        self.assertEqual(self.share(1, False, 2).status_code, 403)
        self.assertEqual(self.share(0, False, 2).json()["revision"], 3)
        self.assertEqual(self.share(0, True, 1).status_code, 409)
        self.assertEqual(self.index(1), [])
        self.assertEqual(self.save(1, data).status_code, 404)
        self.assertEqual(self.save(0, dict(data, revision=3, change=str(uuid4()))).json()["revision"], 4)
        self.assertEqual(self.events.call_args_list, [call("album", {}, to_user=i) for i in [1,1,2,1,2,1]])

    def test_media_and_thumbnail_follow_grants_and_removed_references(self):
        image = io.BytesIO()
        Image.new("RGB", (12, 10), "#314d41").save(image, "JPEG")
        data = dict(self.content, photos=["@0"])
        files = [("files", ("foto.jpg", image.getvalue(), "image/jpeg"))]
        photo = self.save(0, data, files).json()["photos"][0]
        original, thumb = photo["id"], "thumb_" + photo["id"]

        def read(who, name):
            return self.client.get("/media/" + name, params={"token": self.tokens[who]})

        for name in (original, thumb):
            self.assertEqual(read(1, name).status_code, 404)
            self.assertEqual(read(0, name).content[:2], b"\xff\xd8")
        self.share(0, True, 1).raise_for_status()
        shared = self.client.get(self.url, headers=self.headers[1]).json()["photos"][0]
        self.assertNotEqual(photo["url"], shared["url"])
        for url in (shared["url"], shared["thumb_url"]):
            response = self.client.get(url)
            self.assertEqual(response.status_code, 200)
            self.assertIn("no-store", response.headers["cache-control"])
        self.share(0, False, 2).raise_for_status()
        for url in (shared["url"], shared["thumb_url"]):
            self.assertEqual(self.client.get(url).status_code, 404)
        # Mesmo um arquivo órfão em disco não pode voltar a ser servido.
        with patch.object(album, "_remove"):
            self.save(0, dict(self.content, change=str(uuid4()), revision=3)).raise_for_status()
        for name in (original, thumb):
            self.assertTrue((self.root / media_store.ALBUM_DIRECTORY / name).is_file())
            self.assertEqual(read(0, name).status_code, 404)
            self.assertEqual(read(1, name).status_code, 404)

    def test_simultaneous_creation_same_change_cannot_borrow_ownership(self):
        barrier = Barrier(2, timeout=10)
        def authenticated(creds=Depends(bearer), db=Depends(get_db)):
            person = current_user(creds, db)
            barrier.wait()
            return person
        self.app.dependency_overrides[current_user] = authenticated
        with ThreadPoolExecutor(max_workers=2) as workers:
            responses = list(workers.map(lambda who: self.save(who, self.content), (0, 1)))
        self.app.dependency_overrides.pop(current_user)
        self.assertCountEqual([r.status_code for r in responses], [200, 404])
        winner = next(i for i, r in enumerate(responses) if r.status_code == 200)
        self.assertEqual(self.index(winner)[0]["owner_id"], winner + 1)
        self.assertEqual(self.index(1 - winner), [])
        self.assertEqual(self.events.call_args_list, [call("album", {}, to_user=winner + 1)])

    def test_migrate_populated_schema_twice_keep_legacy_read_only(self):
        # Reconstrói apenas a tabela descartável usando o esquema pré-autoria.
        AlbumPage.__table__.drop(self.engine)
        pk = "SERIAL" if self.engine.dialect.name == "postgresql" else "INTEGER"
        with self.engine.begin() as conn:
            conn.exec_driver_sql(f"""CREATE TABLE album_pages (
                id {pk} PRIMARY KEY, page_key VARCHAR(36) NOT NULL UNIQUE, revision INTEGER NOT NULL,
                last_change VARCHAR(36) NOT NULL, title VARCHAR(80) NOT NULL, body TEXT NOT NULL,
                day DATE NOT NULL, photos JSON NOT NULL, strokes JSON NOT NULL)""")
            legacy = Table("album_pages", MetaData(), autoload_with=conn)
            conn.execute(legacy.insert().values(page_key=self.key, revision=4, last_change=self.content["change"],
                         title="Antiga", body="Memória", day=date(2026, 5, 3), strokes=[],
                         photos=[{"path":"antiga.jpg","thumb":"thumb_antiga.jpg"}]))
        for name in ("antiga.jpg", "thumb_antiga.jpg"):
            (self.root / name).write_bytes(b"foto antiga")
        self.assertCountEqual(migrations.run(self.engine), ["album_pages.owner_id", "album_pages.shared"])
        fk = next(fk for fk in inspect(self.engine).get_foreign_keys("album_pages")
                  if fk["constrained_columns"] == ["owner_id"])
        self.assertEqual(fk["referred_table"], "users")
        for who in (0, 1):
            row = self.client.get(self.url, headers=self.headers[who]).json()
            self.assertEqual((row["owner_id"],row["shared"],row["is_owner"],row["revision"]), (None,True,False,4))
            self.assertEqual(self.index(who)[0]["title"], "Antiga")
            for field in ("url", "thumb_url"):
                self.assertEqual(self.client.get(row["photos"][0][field]).content, b"foto antiga")
            self.assertEqual(self.save(who, self.content).status_code, 403)
            self.assertEqual(self.share(who, False, 4).status_code, 403)
        self.url = self.base + "/" + str(uuid4())
        self.assertFalse(self.save(1, self.content).json()["shared"])
        self.assertEqual(migrations.run(self.engine), [])
        self.assertEqual(len(self.index(0)), 1)
        self.assertEqual(len(self.index(1)), 2)
