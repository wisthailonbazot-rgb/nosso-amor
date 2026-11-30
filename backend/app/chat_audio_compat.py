"""Cópias AAC privadas de recados WebM imutáveis. A aplicação usa um worker."""

import errno
import os
import time
from collections import Counter
from contextlib import contextmanager
from pathlib import Path
import subprocess
import tempfile
from threading import BoundedSemaphore, Lock

from fastapi import HTTPException

from .config import MAX_UPLOAD_MB

MAX_CACHE = 128 * 1024 * 1024
MAX_OUTPUT = MAX_CACHE  # proteção por conversão, inclusive para Opus de baixíssimo bitrate
ENCODER_TIMEOUT = 180
_DISK_FULL = {errno.ENOSPC, getattr(errno, "EDQUOT", errno.ENOSPC)}
_converter = Lock()
_requests = BoundedSemaphore(4)
_cache_lock = Lock()
_readers = Counter()
CACHE_DIR = ".chat-aac-v1"


def _run(args, timeout):
    try:
        return subprocess.run(args, check=True, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              timeout=timeout).stdout
    except FileNotFoundError as exc:
        raise HTTPException(503, "Conversor de áudio indisponível") from exc
    except subprocess.CalledProcessError as exc:
        error = (exc.stderr or b"").lower()
        if b"no space left" in error or b"disk quota exceeded" in error:
            raise OSError(errno.ENOSPC, "Disco cheio") from exc
        raise HTTPException(422, "Não consegui converter este áudio") from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(422, "Não consegui converter este áudio") from exc


def _encode(source, output):
    # MediaRecorder pode entregar WebM sem duração no cabeçalho. O upload só
    # limita bytes. Decodifica até EOF, inclusive para recados longos.
    input_flags = ["-protocol_whitelist", "file", "-max_alloc", "16777216",
                   "-max_streams", "1", "-f", "matroska"]
    codecs = _run(["ffprobe", "-v", "error", *input_flags, "-show_entries",
                   "stream=codec_name", "-of", "csv=p=0", str(source)], 5)
    if codecs.strip() != b"opus":
        raise HTTPException(422, "O recado precisa conter uma faixa Opus")
    _run(["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-y", *input_flags,
          "-threads", "1", "-i", str(source), "-map", "0:a:0", "-map_metadata", "-1",
          "-fs", str(MAX_OUTPUT), "-c:a", "aac",
          "-profile:a", "aac_low", "-ac", "1", "-ar", "32000", "-b:a", "48k",
          "-threads", "1", "-movflags", "+faststart", "-f", "mp4", str(output)], ENCODER_TIMEOUT)
    duration = _run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                     "-of", "csv=p=0", str(output)], 5)
    try:
        seconds = float(duration)
    except ValueError as exc:
        raise HTTPException(422, "Duração do áudio inválida") from exc
    if not seconds > 0:
        raise HTTPException(422, "Duração do áudio inválida")
    if output.stat().st_size >= MAX_OUTPUT:
        raise HTTPException(413, "Este áudio excede o limite para conversão")


def _cached(source):
    return source.parent / CACHE_DIR / source.with_suffix(".m4a").name


def _pin_if_present(source, cached):
    # Chamado sob _cache_lock. Reserva o arquivo ANTES de entregar o caminho
    # ao FileResponse, inclusive antes de ele abrir o descritor do Range.
    if not source.is_file():
        raise HTTPException(404, "Áudio apagado")
    if not cached.is_file():
        return False
    stat = cached.stat()
    try:
        os.utime(cached, ns=(time.time_ns(), stat.st_mtime_ns))  # mantém ETag / If-Range
    except OSError as exc:
        if exc.errno not in _DISK_FULL:
            raise
        # Mesmo com o disco cheio, uma cópia pronta continua legível.
    _readers[cached] += 1
    return True


def _storage_error(detail):
    return HTTPException(507, detail, headers={"Retry-After": "3"})


def _evict(directory, incoming=0, disk_bytes=0):
    """Sob _cache_lock. Libera espaço da cota ou recupera disco após ENOSPC."""
    idle = []
    total = 0
    reclaimable = 0
    for path in directory.glob("*.m4a"):
        stat = path.stat()
        total += stat.st_size
        if not _readers[path]:
            idle.append((stat.st_atime_ns, path, stat.st_size))
            reclaimable += stat.st_size
    # Uma cópia maior que a cota só pode ocupar o diretório sozinha.
    # Nesse caso ela é temporária até terminar o último leitor.
    needed = total + incoming - max(MAX_CACHE, incoming)
    if needed > reclaimable:
        raise _storage_error("Cópias de áudio em uso. Tente novamente.")
    needed = max(needed, disk_bytes)
    if needed <= 0:
        return 0
    freed = 0
    for _, path, size in sorted(idle):
        if freed >= needed:
            break
        path.unlink()
        freed += size
    return freed


def _publish(source, cached):
    with tempfile.NamedTemporaryFile(dir=cached.parent, suffix=".part", delete=False) as f:
        temp = Path(f.name)
    try:
        _encode(source, temp)
        with _cache_lock:
            _evict(cached.parent, temp.stat().st_size)
            os.replace(temp, cached)
            _readers[cached] += 1
    finally:
        temp.unlink(missing_ok=True)


def _prepare(source, cached):
    with _cache_lock:
        if _pin_if_present(source, cached):
            return
    busy = HTTPException(503, "Conversor ocupado. Tente novamente.", headers={"Retry-After": "3"})
    if not _requests.acquire(blocking=False):
        raise busy
    try:
        if not _converter.acquire(timeout=ENCODER_TIMEOUT + 15):
            raise busy
        try:
            with _cache_lock:
                if _pin_if_present(source, cached):
                    return
            if source.stat().st_size > MAX_UPLOAD_MB * 1024 * 1024:
                raise HTTPException(413, "Áudio grande demais para conversão")
            cached.parent.mkdir(mode=0o700, exist_ok=True)
            # Em ENOSPC, só sabemos quanto faltou depois que o muxer termina.
            # Começa pelo espaço de uma entrada e amplia por etapas se preciso.
            disk_bytes = max(1024 * 1024, source.stat().st_size)
            while True:
                try:
                    _publish(source, cached)
                    return
                except OSError as exc:
                    if exc.errno not in _DISK_FULL:
                        raise
                    with _cache_lock:
                        if not _evict(cached.parent, disk_bytes=disk_bytes):
                            raise
                    disk_bytes *= 2
        finally:
            _converter.release()
    finally:
        _requests.release()


@contextmanager
def compatible_audio(source: Path):
    if source.suffix != ".webm":
        raise HTTPException(415, "A conversão atende recados WebM")
    cached = _cached(source)
    try:
        _prepare(source, cached)
    except OSError as exc:
        if exc.errno in _DISK_FULL:
            raise _storage_error("Disco sem espaço para preparar o áudio. Tente novamente.") from exc
        raise
    try:
        yield cached
    finally:
        with _cache_lock:
            _readers[cached] -= 1
            if not _readers[cached]:
                del _readers[cached]
                if not source.exists() or cached.stat().st_size > MAX_CACHE:
                    cached.unlink(missing_ok=True)


def remove_webm(source: Path):
    with _converter, _cache_lock:
        cached = _cached(source)
        if not _readers[cached]:
            cached.unlink(missing_ok=True)
        # Bloqueia novos pedidos imediatamente. Se houver uma transferência,
        # o último leitor apaga a cópia já inacessível ao restante do chat.
        source.unlink(missing_ok=True)


def recover_audio_cache(storage):
    """Na inicialização não há leitores da execução anterior."""
    directory = Path(storage) / CACHE_DIR
    if directory.is_dir():
        for temp in directory.glob("*.part"):
            temp.unlink()
        for cached in directory.glob("*.m4a"):
            if not (directory.parent / cached.with_suffix(".webm").name).is_file():
                cached.unlink()
