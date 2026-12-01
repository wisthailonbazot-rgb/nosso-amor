"""Livro do casal: folhas privadas, com compartilhamento explícito pelo autor."""
import json
import logging
import os
import subprocess
from pathlib import Path
from threading import BoundedSemaphore
from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field, StrictBool, ValidationError
from sqlalchemy import false, or_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import media_store
from ..db import get_db
from ..models import AlbumPage, User
from ..realtime import publish
from ..security import create_media_token, current_user, partner_of

router = APIRouter(prefix="/api/couple/album", tags=["casal"])
Coord = Annotated[int, Field(ge=0, le=1000)]


class Stroke(BaseModel):
    color: Literal["#493329", "#b44740", "#326d70", "#bd852c", "#75608b"]
    width: Literal[3, 6, 10]
    points: list[tuple[Coord, Coord]] = Field(min_length=1, max_length=900)


class PageInput(BaseModel):
    revision: int = Field(ge=0)
    change: UUID
    title: str = Field(max_length=80)
    body: str = Field(max_length=1600)
    day: date
    photos: list[str] = Field(max_length=4)
    strokes: list[Stroke] = Field(max_length=180)


class SharingInput(BaseModel):
    revision: int = Field(ge=1)
    shared: StrictBool


def _meta(row, user):
    return {"key": row.page_key, "revision": row.revision, "title": row.title,
            "owner_id": row.owner_id, "is_owner": row.owner_id == user.id, "shared": row.shared}


def _view(row, user):
    token = create_media_token(user)
    return {**_meta(row, user), "body": row.body, "day": row.day, "strokes": row.strokes,
            "photos": [{"id": p["path"], "url": f"/media/{p['path']}?token={token}",
                        "thumb_url": f"/media/{p['thumb']}?token={token}"}
                       for p in row.photos]}


def _visible(user):
    return or_(AlbumPage.owner_id == user.id, AlbumPage.shared.is_(True))


def _require_writer(row, user):
    if row.owner_id != user.id:
        if not row.shared:
            raise HTTPException(404, "Folha não encontrada.")
        raise HTTPException(403, "Esta folha é somente para leitura.")


def _locked_page(db, key):
    if db.get_bind().dialect.name == "sqlite":
        # A autenticação abriu um snapshot de leitura. Reserve o escritor
        # antes de decidir sobre autoria, revisão ou repetição de uma gravação.
        db.rollback()
        db.execute(update(AlbumPage).where(false()).values(revision=AlbumPage.revision))
    return db.query(AlbumPage).filter_by(page_key=key).with_for_update().one_or_none()


def _remove(photos):
    directory = Path(media_store.STORAGE_DIR) / media_store.ALBUM_DIRECTORY
    for photo in photos:
        for name in (photo["path"], photo["thumb"]):
            try:
                (directory / name).unlink(missing_ok=True)
            except OSError:
                # A autorização já exige referência na revisão publicada.
                # No Windows a remoção pode coincidir com uma leitura em curso.
                pass


def media_file(name, root, user, db):
    """Os arquivos do livro ficam fora do diretório servido por nome genérico."""
    base = name.removeprefix("thumb_")
    if not base.startswith("album_"):
        return root / name
    try:
        key = str(UUID(hex=base.split("_", 2)[1]))
    except ValueError:
        raise HTTPException(404, "Arquivo nao encontrado")
    row = db.query(AlbumPage).filter(AlbumPage.page_key == key, _visible(user)).one_or_none()
    if row is None or not any(name in (p["path"], p["thumb"]) for p in row.photos):
        raise HTTPException(404, "Arquivo nao encontrado")
    return root / media_store.ALBUM_DIRECTORY / name


def _commit(db, row, user, *, notify_partner):
    result = _view(row, user)
    recipients = [user.id]
    if notify_partner:
        partner = partner_of(db, user)
        if partner:
            recipients.append(partner.id)
    db.commit()
    for uid in recipients:
        try:
            publish("album", {}, to_user=uid)
        except Exception:
            # A gravação já está confirmada, inclusive os arquivos da revisão.
            logging.getLogger(__name__).exception("Falha ao agendar atualização do álbum")
    return result


_dictation_slot = BoundedSemaphore(1)


@router.post("/dictation")
def dictate(file: UploadFile = File(...), user: User = Depends(current_user)):
    python = os.environ.get("ALBUM_DICTATION_PYTHON")
    if not python:
        raise HTTPException(503, "Ditado local indisponível.")
    if not _dictation_slot.acquire(blocking=False):
        raise HTTPException(429, "O outro perfil está transcrevendo. Tente novamente em instantes.")
    try:
        limit = 6 * 1024 * 1024
        data = file.file.read(limit + 1)
        if len(data) > limit:
            raise HTTPException(413, "Dite em trechos de até 45 segundos.")
        pcm = subprocess.run(["ffmpeg", "-v", "error", "-protocol_whitelist", "pipe",
                              "-i", "pipe:0", "-t", "47", "-ac", "1", "-ar", "16000",
                              "-f", "s16le", "pipe:1"], input=data, capture_output=True, timeout=15)
        if pcm.returncode or not pcm.stdout:
            raise HTTPException(422, "Não consegui abrir a gravação.")
        if len(pcm.stdout) > 46 * 32000:
            raise HTTPException(413, "Dite em trechos de até 45 segundos.")
        worker = Path(__file__).resolve().parents[1] / "album_dictation.py"
        result = subprocess.run([python, str(worker)], input=pcm.stdout, capture_output=True,
                                timeout=95, env={**os.environ, "HF_HUB_OFFLINE": "1"})
        if result.returncode:
            raise HTTPException(503, "O modelo de português não está disponível neste computador.")
        text = json.loads(result.stdout)
        if not text:
            raise HTTPException(422, "Não ouvi palavras. Tente de novo mais perto do microfone.")
        return {"text": text}
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise HTTPException(503, "O ditado local não conseguiu terminar.") from exc
    finally:
        _dictation_slot.release()


@router.get("")
def index(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(AlbumPage.page_key, AlbumPage.title, AlbumPage.revision, AlbumPage.owner_id,
                    AlbumPage.shared).filter(_visible(user)).order_by(AlbumPage.id)
    return {"pages": [_meta(r, user) for r in rows],
            "dictation": bool(os.environ.get("ALBUM_DICTATION_PYTHON"))}


@router.get("/{page_key}")
def page(page_key: UUID, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.query(AlbumPage).filter(AlbumPage.page_key == str(page_key), _visible(user)).first()
    if not row:
        raise HTTPException(404, "Folha não encontrada.")
    return _view(row, user)


@router.put("/{page_key}")
def save(page_key: UUID, content: str = Form(max_length=700000),
         files: list[UploadFile] = File(default=[]), user: User = Depends(current_user),
         db: Session = Depends(get_db)):
    try:
        data = PageInput.model_validate_json(content)
    except ValidationError:
        raise HTTPException(422, "Confira o texto, a data e os traços da folha.")
    key, change = str(page_key), str(data.change)
    row = _locked_page(db, key)
    if row:
        _require_writer(row, user)
        if row.last_change == change:
            return _view(row, user)
    conflict = HTTPException(409, "Esta folha mudou. Reabra a versão atual ou guarde uma cópia.")
    if (row.revision if row else 0) != data.revision:
        raise conflict
    old = {p["path"]: p for p in (row.photos if row else [])}
    refs = data.photos
    incoming = {f"@{i}" for i in range(len(files))}
    if len(set(refs)) != len(refs) or set(refs) - old.keys() != incoming:
        raise HTTPException(422, "Seleção de fotos inválida.")
    if not (data.title.strip() or data.body.strip() or refs or data.strokes):
        raise HTTPException(422, "Escreva, desenhe ou cole uma foto antes de guardar.")
    new = {}
    try:
        for i, file in enumerate(files):
            new[f"@{i}"] = media_store.save_image(file, album_key=page_key)
        photos = {**old, **new}
        values = dict(title=data.title.strip(), body=data.body.strip(), day=data.day,
                      strokes=[s.model_dump() for s in data.strokes],
                      photos=[photos[ref] for ref in refs], last_change=change,
                      revision=data.revision + 1)
        if row is None:
            row = AlbumPage(page_key=key, owner_id=user.id, shared=False, **values)
            db.add(row)
        else:
            for field, value in values.items():
                setattr(row, field, value)
        db.flush()
        result = _commit(db, row, user, notify_partner=row.shared)
    except IntegrityError as exc:
        # Dois INSERTs podem disputar uma chave que ainda não tinha linha
        # para travar no PostgreSQL. Confira o autor antes de aceitar um replay.
        db.rollback()
        _remove(new.values())
        winner = db.query(AlbumPage).filter_by(page_key=key).first()
        if winner is None:
            raise
        _require_writer(winner, user)
        if winner.last_change == change:
            return _view(winner, user)
        raise conflict from exc
    except Exception:
        db.rollback()
        _remove(new.values())
        raise
    _remove([p for ref, p in old.items() if ref not in refs])
    return result


@router.put("/{page_key}/sharing")
def sharing(page_key: UUID, data: SharingInput, user: User = Depends(current_user),
            db: Session = Depends(get_db)):
    row = _locked_page(db, str(page_key))
    if row is None:
        raise HTTPException(404, "Folha não encontrada.")
    _require_writer(row, user)
    if row.shared == data.shared:
        return _view(row, user)
    if row.revision != data.revision:
        raise HTTPException(409, "Esta folha mudou. Reabra a versão atual.")
    row.shared = data.shared
    row.revision += 1
    return _commit(db, row, user, notify_partner=True)
