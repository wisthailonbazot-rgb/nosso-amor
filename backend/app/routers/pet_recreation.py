"""Brincar de buscar e passear pelo bairro nos dois aparelhos do casal."""
from datetime import datetime, timedelta, timezone

from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import pet_care
from ..clock import utcnow
from ..db import get_db
from ..models import Pet, PetDiscovery, PetRecreation, PetRoutine, User
from ..pet_routines import utc_iso
from ..realtime import publish
from ..security import current_user
from .pet import _log, _reserve_care, pet_out

router = APIRouter(prefix="/api/pet", tags=["pet"])
MIN_FETCH_SECONDS = 6
# Ponto de entrada na calçada principal e extensão da passagem até a porta.
# Os dois lados da avenida se conectam somente nas faixas de pedestres.
SIDEWALKS = {
    "casa": (7, 7, 1), "fliperama": (13, 7, 1), "petshop": (6, 10, 2),
    "mercado": (14, 10, 0), "praca": (14, 7, 0), "missoes": (9, 7, 2),
}


def walk_cells(origin, destination):
    ax, az, entry = SIDEWALKS[origin]
    bx, bz, exit_length = SIDEWALKS[destination]
    road = abs(ax - bx) if az == bz else min(abs(ax-x) + abs(az-bz) + abs(bx-x) for x in (9, 12))
    return entry + road + exit_length


class StartIn(BaseModel):
    pet_id: int = Field(gt=0)


class FetchReturnIn(BaseModel):
    returns: int = Field(ge=1, le=3)


class FetchIn(BaseModel):
    returns: Literal[3]


class NextStopIn(BaseModel):
    place: Literal["casa", "fliperama", "petshop", "mercado", "praca", "missoes"]
    revision: int = Field(ge=1)


class ArriveIn(BaseModel):
    revision: int = Field(ge=1)


def now_utc():
    return utcnow().replace(tzinfo=None)


def output(run):
    return {
        "id": run.id, "pet_id": run.pet_id, "kind": run.kind, "status": run.status,
        "started_at": utc_iso(run.started_at), "ends_at": utc_iso(run.expires_at),
        "ready_at": utc_iso(run.started_at + timedelta(seconds=MIN_FETCH_SECONDS)),
        "min_seconds": MIN_FETCH_SECONDS, "revision": run.revision,
        "progress": run.progress or {}, "applied": run.effect or {},
    }


def active_run(db, pet_id, now):
    return db.query(PetRecreation).filter(
        PetRecreation.pet_id == pet_id, PetRecreation.status == "active",
        PetRecreation.expires_at > now,
    ).first()


def pick_pet(db, pet_id, write=False):
    query = db.query(Pet)
    if pet_id is None:
        query = query.filter_by(active=True)
    else:
        query = query.filter_by(id=pet_id)
    if write:
        query = query.with_for_update()
    return query.first()


def begin_write(db):
    # current_user has already read this session. Reserve the SQLite writer
    # before loading any recreation state. PostgreSQL serializes on the pet row.
    db.rollback()
    _reserve_care(db)


def send(db, run, pet=None):
    row = output(run)
    pet_data = pet_out(db, pet) if pet is not None else None
    broadcast_pet = pet is not None and pet.active
    db.commit()
    publish("pet_recreation", row)
    if broadcast_pet:
        publish("pet", pet_data)
    return {**row, **({"pet": pet_data} if pet_data else {})}


def start(kind, payload, user, db):
    user_id = user.id
    begin_write(db)
    pet = pick_pet(db, payload.pet_id, write=True)
    if pet is None or not pet.species or not pet.active:
        raise HTTPException(409, "O bichinho ativo mudou. Abra a atividade de novo.")
    now = now_utc()
    run = active_run(db, pet.id, now)
    if run is not None:
        if run.kind == kind:
            return output(run)
        raise HTTPException(409, "Conclua a brincadeira ou o passeio atual primeiro.")
    if db.query(PetRoutine.id).filter_by(pet_id=pet.id, status="active").first():
        raise HTTPException(409, "Conclua primeiro a atividade que está acontecendo na casa.")
    pet_care.apply_decay(db, pet, now)
    if pet.sick or pet.energy < 10:
        raise HTTPException(409, "Seu bichinho precisa descansar antes desta atividade.")
    db.query(PetRecreation).filter_by(pet_id=pet.id, status="active").update(
        {"status": "expired", "finished_at": now}, synchronize_session=False
    )
    initial = {"at": "casa", "at_since": utc_iso(now), "visits": [], "leg": None} if kind == "walk" else {"returns": 0}
    run = PetRecreation(
        id=str(uuid4()), pet_id=pet.id, started_by=user_id, kind=kind, status="active",
        started_at=now, expires_at=now + timedelta(minutes=30), progress=initial, revision=1,
    )
    db.add(run)
    db.flush()
    return send(db, run)


def mutation_target(db, session_id, kind):
    begin_write(db)
    # Lock the same pet first as start(), including concurrent operations on
    # different sessions of one animal. A fresh SELECT sees the winner's status.
    ref = db.query(PetRecreation.pet_id).filter_by(id=session_id, kind=kind).scalar()
    if ref is None:
        raise HTTPException(404, "Atividade não encontrada.")
    pet = pick_pet(db, ref, write=True)
    run = db.query(PetRecreation).filter_by(id=session_id).with_for_update().one()
    if run.status == "active" and now_utc() >= run.expires_at:
        run.status = "expired"
        run.finished_at = now_utc()
        run.revision += 1
        send(db, run)
        raise HTTPException(410, "O tempo desta atividade terminou. Vocês podem começar outra.")
    return pet, run


def finish_run(db, user, pet, run, changes):
    if run.status == "completed":
        return {**output(run), "pet": pet_out(db, pet)}
    if run.status != "active":
        raise HTTPException(409, "Essa atividade já terminou.")
    now = now_utc()
    pet_care.apply_decay(db, pet, now)
    result = pet_care.touch(db, pet, changes, "fetch" if run.kind == "fetch" else "walk", now)
    run.effect = result["applied"]
    run.status = "completed"
    run.finished_at = now
    run.revision += 1
    if run.kind == "walk":
        for place in run.progress["visits"]:
            note = db.get(PetDiscovery, (pet.id, place))
            if note is None:
                db.add(PetDiscovery(pet_id=pet.id, place=place, first_at=now, last_at=now, visits=1))
            else:
                note.last_at = now
                note.visits += 1
    _log(db, pet, user, "buscar" if run.kind == "fetch" else "passear", "", run.effect)
    db.flush()
    return send(db, run, pet)


def cancel_run(db, session_id, kind):
    _, run = mutation_target(db, session_id, kind)
    if run.status != "active":
        return output(run)
    run.status = "cancelled"
    run.finished_at = now_utc()
    run.revision += 1
    return send(db, run)


@router.get("/play-session")
def fetch_state(pet_id: int | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    pet = pick_pet(db, pet_id)
    run = active_run(db, pet.id, now_utc()) if pet and pet.species else None
    return {"active": output(run) if run and run.kind == "fetch" else None}


@router.post("/play-session/start")
def fetch_start(payload: StartIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return start("fetch", payload, user, db)


@router.post("/play-session/{session_id}/return")
def fetch_return(session_id: str, payload: FetchReturnIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _, run = mutation_target(db, session_id, "fetch")
    if run.status not in ("active", "completed"):
        raise HTTPException(409, "Essa brincadeira já terminou.")
    previous = run.progress.get("returns", 0)
    if payload.returns <= previous:
        return output(run)
    if payload.returns != previous + 1 or run.status != "active":
        raise HTTPException(409, "Confira quantas vezes a bolinha já voltou.")
    run.progress = {"returns": payload.returns}
    run.revision += 1
    return send(db, run)


@router.post("/play-session/{session_id}/finish")
def fetch_finish(session_id: str, payload: FetchIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    pet, run = mutation_target(db, session_id, "fetch")
    if run.status == "active":
        if now_utc() < run.started_at + timedelta(seconds=MIN_FETCH_SECONDS):
            raise HTTPException(409, "Espere a bolinha voltar antes de concluir.")
        if run.progress.get("returns", 0) != payload.returns:
            raise HTTPException(409, "Devolva a bolinha três vezes para concluir.")
    return finish_run(db, user, pet, run, {"happiness": 6, "energy": -3})


@router.post("/play-session/{session_id}/cancel")
def fetch_cancel(session_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return cancel_run(db, session_id, "fetch")


@router.get("/walk")
def walk_state(pet_id: int | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    pet = pick_pet(db, pet_id)
    if pet is None or not pet.species:
        return {"pet": None, "active": None, "discoveries": [], "album": [], "server_now": utc_iso(now_utc())}
    run = active_run(db, pet.id, now_utc())
    notes = db.query(PetDiscovery).filter_by(pet_id=pet.id).order_by(PetDiscovery.first_at).all()
    return {
        "pet": {"id": pet.id, "species": pet.species, "name": pet.name, "energy": pet.energy,
                "stage": pet_care.stage_for(pet.level), "growth": pet_care.growth_of(pet.xp),
                "colors": pet_care.species_of(pet).get("colors", []), "accessories": pet.accessories or {}},
        "active": output(run) if run and run.kind == "walk" else None,
        "discoveries": [n.place for n in notes], "server_now": utc_iso(now_utc()),
        "album": [{"place": n.place, "first_at": utc_iso(n.first_at), "visits": n.visits} for n in notes],
    }


@router.post("/walk/start")
def walk_start(payload: StartIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return start("walk", payload, user, db)


@router.post("/walk/{session_id}/go")
def walk_go(session_id: str, payload: NextStopIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _, run = mutation_target(db, session_id, "walk")
    progress = run.progress
    if run.status != "active":
        raise HTTPException(409, "Esse passeio terminou.")
    if progress["leg"] and progress["leg"]["to"] == payload.place:
        return output(run)
    if run.revision != payload.revision or progress["leg"]:
        raise HTTPException(409, "O percurso mudou no outro aparelho.")
    if payload.place == progress["at"] or payload.place in progress["visits"]:
        raise HTTPException(400, "Escolha um lugar novo para explorar.")
    if payload.place == "casa" and not progress["visits"]:
        raise HTTPException(400, "Visite pelo menos um lugar antes de voltar.")
    seconds = max(3, round(walk_cells(progress["at"], payload.place) / 1.45))
    now = now_utc()
    leg = {"from": progress["at"], "to": payload.place, "departed_at": utc_iso(now),
           "arrives_at": utc_iso(now + timedelta(seconds=seconds))}
    run.progress = {**progress, "leg": leg}
    run.revision += 1
    return send(db, run)


@router.post("/walk/{session_id}/arrive")
def walk_arrive(session_id: str, payload: ArriveIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    pet, run = mutation_target(db, session_id, "walk")
    if run.status == "completed":
        return {**output(run), "pet": pet_out(db, pet)}
    progress = run.progress
    if run.status != "active":
        raise HTTPException(409, "Esse passeio terminou.")
    leg = progress["leg"]
    if leg is None:
        return output(run)
    if run.revision != payload.revision:
        raise HTTPException(409, "O percurso mudou no outro aparelho.")
    if now_utc().replace(tzinfo=timezone.utc) < datetime.fromisoformat(leg["arrives_at"]):
        raise HTTPException(409, "Seu bichinho ainda está caminhando.")
    place = leg["to"]
    visits = list(progress["visits"])
    if place != "casa":
        visits.append(place)
    run.progress = {"at": place, "at_since": utc_iso(now_utc()), "visits": visits, "leg": None}
    if place == "casa":
        return finish_run(db, user, pet, run, {"happiness": min(8, 2+len(visits)*2), "energy": -min(6, 1+len(visits))})
    run.revision += 1
    return send(db, run)


@router.post("/walk/{session_id}/cancel")
def walk_cancel(session_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return cancel_run(db, session_id, "walk")
