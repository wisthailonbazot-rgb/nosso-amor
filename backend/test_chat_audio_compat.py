"""Executar no backend com python -m unittest test_chat_audio_compat."""
import asyncio
import errno
import os
import subprocess
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import HTTPException
import httpx
from app import chat_audio_compat as compat


class CompatibleAudioTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.source = Path(temp.name) / "recado.webm"
        self.source.write_bytes(b"original")
        self.cache = self.source.parent / compat.CACHE_DIR

    def read(self, source):
        with compat.compatible_audio(source) as path:
            return path.read_bytes()

    def assert_status(self, status, source=None):
        with self.assertRaises(HTTPException) as error:
            self.read(self.source if source is None else source)
        self.assertEqual(error.exception.status_code, status)
        if status == 507:
            self.assertIn("Retry-After", error.exception.headers)

    def test_atomic_publication_and_concurrent_readers(self):
        entered, release = threading.Event(), threading.Event()

        def encode(_, dest):
            dest.write_bytes(b"incompleto")
            entered.set()
            self.assertTrue(release.wait(5))
            dest.write_bytes(b"completo")

        with patch.object(compat, "_encode", side_effect=encode) as encoder, ThreadPoolExecutor(4) as pool:
            futures = [pool.submit(self.read, self.source) for _ in range(4)]
            self.assertTrue(entered.wait(5))
            self.assertFalse(list(self.cache.glob("*.m4a")))
            release.set()
            for future in futures:
                self.assertEqual(future.result(), b"completo")
            encoder.assert_called_once()
        self.assertEqual(self.source.read_bytes(), b"original")
        self.assertEqual(len(list(self.cache.iterdir())), 1)

    def test_delete_during_conversion(self):
        started, finish = threading.Event(), threading.Event()

        def encode(_, dest):
            started.set()
            self.assertTrue(finish.wait(5))
            dest.write_bytes(b"aac")

        with patch.object(compat, "_encode", side_effect=encode), ThreadPoolExecutor(2) as pool:
            pending = pool.submit(self.read, self.source)
            self.assertTrue(started.wait(5))
            deleted = pool.submit(compat.remove_webm, self.source)
            finish.set()
            pending.result()
            deleted.result()
        self.assert_status(404)
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_failure_timeout_and_retry(self):
        for error, status in [(FileNotFoundError(), 503), (subprocess.TimeoutExpired("ffmpeg", 30), 422)]:
            with patch.object(subprocess, "run", side_effect=error):
                self.assert_status(status)
            self.assertEqual(list(self.cache.iterdir()), [])
        full = subprocess.CalledProcessError(1, "ffmpeg", stderr=b"No space left on device")
        with patch.object(subprocess, "run", side_effect=full):
            self.assert_status(507)
        self.assert_status(422)  # bytes inválidos, ffprobe real
        self.assertEqual(list(self.cache.iterdir()), [])
        self.assertEqual(self.source.read_bytes(), b"original")

    def test_input_output_capacity_and_format(self):
        with patch.object(compat, "MAX_UPLOAD_MB", 0):
            self.assert_status(413)
        with patch.object(compat, "_requests", threading.BoundedSemaphore(0)):
            self.assert_status(503)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                        "sine=frequency=440:duration=2", "-c:a", "libopus", str(self.source)], check=True)
        with patch.object(compat, "MAX_OUTPUT", 1024):
            self.assert_status(413)
        with patch.object(compat, "MAX_CACHE", 1):
            self.assertGreater(len(self.read(self.source)), 1)
        self.assertEqual(list(self.cache.iterdir()), [])
        self.assertTrue(self.read(self.source))
        self.source = self.source.with_suffix(".wav")
        self.assert_status(415)

    def test_small_cache_regenerates_least_recently_used_aac(self):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                        "sine=frequency=520:duration=1", "-c:a", "libopus", str(self.source)], check=True)
        original = self.source.read_bytes()
        sources = [self.source, self.source.with_name("b.webm"), self.source.with_name("c.webm")]
        for source in sources[1:]:
            source.write_bytes(original)
        a, b, c = [compat._cached(source) for source in sources]
        expected = self.read(self.source)
        with patch.object(compat, "MAX_CACHE", 2 * len(expected)), patch.object(
                compat, "_encode", wraps=compat._encode) as encoder:
            self.read(sources[1])
            # Leitura de A torna B o menos recente. O validador de If-Range
            # (mtime + tamanho) de A precisa sobreviver a esse acesso.
            mtime = a.stat().st_mtime_ns
            os.utime(a, ns=(1_000_000_000, mtime))
            os.utime(b, ns=(2_000_000_000, b.stat().st_mtime_ns))
            self.assertEqual(self.read(self.source), expected)
            self.assertEqual(a.stat().st_mtime_ns, mtime)
            self.read(sources[2])
            self.assertEqual(set(self.cache.iterdir()), {a, c})
            self.assertEqual(self.read(sources[1]), expected)
            self.assertEqual(set(self.cache.iterdir()), {b, c})
            self.assertEqual([call.args[0] for call in encoder.call_args_list],
                             [sources[1], sources[2], sources[1]])
        self.assertTrue(all(source.read_bytes() == original for source in sources))

    def test_disk_full_recovers_idle_space_then_allows_retry(self):
        idle = self.source.with_name("outro.webm")
        idle.write_bytes(b"original antigo")

        def encode(source, temp):
            temp.write_bytes(b"parcial")
            if compat._cached(idle).exists():
                raise OSError(errno.ENOSPC, "Disco cheio")
            temp.write_bytes(b"aac")

        with patch.object(compat, "_encode", side_effect=encode):
            self.read(idle)
            with patch.object(os, "utime", side_effect=OSError(errno.ENOSPC, "Disco cheio")):
                self.assertEqual(self.read(idle), b"aac")
            self.assertEqual(self.read(self.source), b"aac")
        self.assertFalse(compat._cached(idle).exists())
        with patch.object(compat, "_encode", side_effect=OSError(errno.ENOSPC, "Disco cheio")):
            self.assert_status(507, idle)
        self.assertEqual(list(self.cache.iterdir()), [])
        with patch.object(compat, "_encode", side_effect=encode):
            self.assertEqual(self.read(idle), b"aac")
        self.assertEqual(idle.read_bytes(), b"original antigo")

    def test_removing_message_protects_active_reader_and_rejects_new_reads(self):
        with patch.object(compat, "_encode", side_effect=lambda src, dst: dst.write_bytes(b"aac")):
            with compat.compatible_audio(self.source) as cached:
                compat.remove_webm(self.source)
                self.assert_status(404)
                self.assertEqual(cached.read_bytes(), b"aac")
            self.assertFalse(cached.exists())

    def test_long_opus_under_upload_limit_converts_to_end(self):
        seconds = 1120  # excede tanto 10 minutos quanto 6 MiB de AAC a 48 kbit/s
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                        f"sine=frequency=440:duration={seconds}", "-c:a", "libopus",
                        "-b:a", "24k", "-live", "1", str(self.source)], check=True)
        self.assertLess(self.source.stat().st_size, 12 * 1024 * 1024)
        with compat.compatible_audio(self.source) as cached:
            self.assertGreater(cached.stat().st_size, 6 * 1024 * 1024)
            duration = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
                                                "format=duration", "-of", "csv=p=0", str(cached)])
            self.assertAlmostEqual(float(duration), seconds, delta=0.1)

    def test_restart_cleans_interrupted_delete_and_encode(self):
        self.cache.mkdir()
        valid = compat._cached(self.source)
        valid.write_bytes(b"aac")
        (self.cache / "apagado.m4a").write_bytes(b"apagado durante a leitura")
        (self.cache / "tmp.part").write_bytes(b"conversao interrompida")
        compat.recover_audio_cache(self.source.parent)
        self.assertEqual(list(self.cache.iterdir()), [valid])
        self.assertEqual(self.source.read_bytes(), b"original")

    def test_slow_http_responses_pin_ranges_until_completion_or_disconnect(self):
        from app import main
        from app.models import User
        from app.security import create_media_token

        user = User(id=5, active=True, token_version=1, slug="bancada")
        db = Mock()
        db.get.return_value = user
        token = create_media_token(user)
        size = 512 * 1024
        sources = [self.source.with_name(letter + ".webm") for letter in "abcd"]
        for source in sources:
            source.write_bytes(source.stem.encode() * size)
        a, b, c, d = sources

        async def exercise():
            def path(source):
                return "/media/" + source.name

            params = {"token": token, "compat": "aac"}
            async def slow(source, byte_range=None):
                # O transporte ASGI segura o envio do primeiro bloco de corpo.
                # A rota, o FileResponse e a leitura do disco são reais.
                started, resume = asyncio.Event(), asyncio.Event()
                status, chunks = [], []
                async def send(message):
                    if message["type"] == "http.response.start":
                        status.append(message["status"])
                    elif message.get("body"):
                        chunks.append(message["body"])
                        started.set()
                        await resume.wait()

                async def receive():
                    await asyncio.Future()

                scope = {"type": "http", "method": "GET", "scheme": "http",
                         "asgi": {"version": "3.0", "spec_version": "2.4"},
                         "http_version": "1.1", "path": path(source), "root_path": "",
                         "query_string": f"token={token}&compat=aac".encode(),
                         "headers": [(b"range", byte_range)] if byte_range else [],
                         "server": ("teste", 80), "client": ("local", 1)}
                task = asyncio.create_task(main.app(scope, receive, send))
                await asyncio.wait_for(started.wait(), 5)
                return resume, task, status, chunks

            transport = httpx.ASGITransport(app=main.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://teste") as client:
                resume1, first, status, chunks = await slow(a, b"bytes=111-400000")
                self.assertEqual(status, [206])
                _, second, _, _ = await slow(a, b"bytes=0-0")  # até o último byte ser entregue
                self.assertEqual((await client.get(path(b), params=params)).status_code, 200)
                resume3, third, _, _ = await slow(c)
                self.assertFalse(compat._cached(b).exists())
                self.assertEqual((await client.get(path(d), params={"compat": "aac"})).status_code, 401)
                resume1.set()
                await first
                self.assertEqual(b"".join(chunks), a.read_bytes()[111:400001])
                busy = await client.get(path(d), params=params)
                self.assertEqual(busy.status_code, 507)
                self.assertIn("retry-after", busy.headers)
                second.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await second
                ready = await client.get(path(d), params=params)
                self.assertEqual(ready.content, d.read_bytes())
                self.assertFalse(compat._cached(a).exists())
                resume3.set()
                await third
                invalid = await client.get(path(d), params=params, headers={"Range": "bytes=900000-"})
                self.assertEqual(invalid.status_code, 416)
                self.assertFalse(compat._readers)

        def copy(source, dest):
            dest.write_bytes(source.read_bytes())

        with patch.object(main, "STORAGE_DIR", self.source.parent), patch.dict(
                main.app.dependency_overrides, {main.get_db: lambda: db}), patch.object(
                compat, "MAX_CACHE", size * 2), patch.object(compat, "_encode", side_effect=copy):
            asyncio.run(asyncio.wait_for(exercise(), 20))
