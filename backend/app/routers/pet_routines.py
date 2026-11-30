from datetime import timedelta
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from .. import pet_care
from ..clock import utcnow
from ..db import get_db
from ..models import Pet, PetRecreation, PetRoutine, Room, RoomLayout, User
from ..pet_routines import ROUTINES, Corners, activity_out, progress, utc_iso
from ..realtime import publish
from . import house
from .pet import pet_out
from ..security import current_user

router = APIRouter(prefix="/api/pet/routines", tags=["pet"])
Action = Literal["company", "rest", "train", "forage"]


class StartIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pet_id: int = Field(gt=0)
    room_code: str = Field(min_length=1, max_length=40)
    action: Action
    item_code: str | None = Field(default=None, max_length=60)
    col: int = Field(ge=0, le=63)
    row: int = Field(ge=0, le=63)


class CornerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    room_code: str = Field(min_length=1, max_length=40)
    revision: int = Field(ge=1)
    action: Action
    pieces: list[house.ItemIn] = Field(min_length=1, max_length=2)
    move_from: house.ItemIn | None = None


def find_room(db, code):
    room = db.query(Room).filter_by(code=code).one_or_none()
    if room is None:
        raise HTTPException(404, "Esse cômodo não existe.")
    return room


def locked_pet(db, pet_id):
    pet = db.query(Pet).filter_by(id=pet_id).with_for_update().one_or_none()
    if pet is None or not pet.species:
        raise HTTPException(404, "Esse bichinho não mora mais aqui.")
    return pet


@router.get("")
def read(room_code: str | None = None, pet_id: int | None = None,
         user: User = Depends(current_user), db: Session = Depends(get_db)):
    pets = db.query(Pet).filter(Pet.species != "").order_by(Pet.active.desc(), Pet.id).all()
    selected = next((p for p in pets if p.id == pet_id), None)
    if pet_id is not None and selected is None:
        raise HTTPException(404, "Esse bichinho não mora mais aqui.")
    if selected is None:
        selected = next((p for p in pets if not room_code or (p.room_code or "sala") == room_code), None)
    room = find_room(db, room_code or (selected.room_code if selected else None) or "sala")
    corners = Corners(db, room)
    selected_id = selected.id if selected else None
    runs = db.query(PetRoutine)
    current = runs.filter_by(pet_id=selected_id, status="active").one_or_none()
    latest = runs.filter(PetRoutine.pet_id == selected_id, PetRoutine.status != "active").order_by(
        PetRoutine.started_at.desc()).first()
    return {
        "server_now": utc_iso(utcnow()), "pet_id": selected_id,
        "pets": [{"id": p.id, "name": p.name, "species": p.species, "room_code": p.room_code or "sala"} for p in pets],
        "room": {"code": room.code, "name": room.name, "unlocked": room.unlocked, "revision": corners.revision},
        "options": [corners.option(action, spec) for action, spec in ROUTINES.items()],
        "active": [activity_out(s) for s in runs.filter_by(room_code=room.code, status="active")],
        "current": activity_out(current) if current else None,
        "latest": activity_out(latest) if latest else None, "progress": progress(db, selected_id),
    }


def matching_target(corners, action, code, col, row, preferred=None):
    return next((t for t in corners.targets(action, preferred)
                 if (t["item_code"], t["col"], t["row"]) == (code, col, row)), None)


@router.post("/start", status_code=201)
def start(payload: StartIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    # Mesma ordem de travas que o editor: primeiro a casa, depois o pet.
    house._lock_house(db)
    pet = locked_pet(db, payload.pet_id)
    room = find_room(db, payload.room_code)
    if (pet.room_code or "sala") != room.code or not room.unlocked:
        raise HTTPException(409, "Leve o bichinho até esse cômodo aberto primeiro.")
    if db.query(PetRoutine).filter_by(pet_id=pet.id, status="active").first():
        raise HTTPException(409, "Esse bichinho já está em uma atividade.")
    # As colunas DateTime existentes guardam UTC sem offset.
    now = utcnow().replace(tzinfo=None)
    if db.query(PetRecreation.id).filter(
        PetRecreation.pet_id == pet.id, PetRecreation.status == "active", PetRecreation.expires_at > now
    ).first():
        raise HTTPException(409, "Esse bichinho já está em uma recreação. Encerre a recreação para começar a rotina.")
    pet_care.apply_decay(db, pet, now)
    db.flush()
    if payload.action == "train":
        blocked = pet_care.care_blocked(pet, "brincar")
        if blocked:
            raise HTTPException(409, blocked)
    corners = Corners(db, room)
    target = matching_target(corners, payload.action, payload.item_code, payload.col, payload.row)
    if target is None or (payload.col, payload.row) in corners.busy:
        raise HTTPException(409, "Esse lugar mudou ou já está ocupado. Escolha outro.")
    session = PetRoutine(id=str(uuid4()), pet_id=pet.id, room_code=room.code,
                         item_code=payload.item_code, col=payload.col, row=payload.row,
                         action=payload.action, started_by=user.id, status="active",
                         approach_col=target["approach_col"], approach_row=target["approach_row"],
                         started_at=now, ends_at=now + timedelta(seconds=ROUTINES[payload.action].seconds),
                         companion=target["companion"])
    db.add(session)
    db.flush()
    data = activity_out(session)
    db.commit()
    publish("pet_routine", data)
    return data


def locked_session(db, session_id):
    house._lock_house(db)
    # A trava da casa já serializa os dois finalizadores. Evite travar uma
    # sessão antes do pet: a soltura do bichinho apaga as sessões em cascata.
    run = db.get(PetRoutine, session_id)
    if run is None:
        raise HTTPException(404, "Essa atividade não existe.")
    return run


@router.post("/{session_id}/cancel")
def cancel(session_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    run = locked_session(db, session_id)
    if run.status != "active":
        return activity_out(run)
    locked_pet(db, run.pet_id)
    run.status = "interrupted"
    run.finished_by = user.id
    data = activity_out(run)
    db.commit()
    publish("pet_routine", data)
    return data


@router.post("/{session_id}/complete")
def complete(session_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    run = locked_session(db, session_id)
    if run.status != "active":
        return activity_out(run)
    pet = locked_pet(db, run.pet_id)
    room = find_room(db, run.room_code)
    now = utcnow().replace(tzinfo=None)
    pet_care.apply_decay(db, pet, now)
    db.flush()
    corners = Corners(db, room, ignore_session=run.id)
    approach = (run.approach_col, run.approach_row)
    target = matching_target(corners, run.action, run.item_code, run.col, run.row, approach)
    if target and run.approach_col is not None and (target["approach_col"], target["approach_row"]) != approach:
        target = None
    pet_data = None
    if target is None or (pet.room_code or "sala") != room.code:
        run.status = "interrupted"
    else:
        if now < run.ends_at:
            raise HTTPException(409, "A atividade ainda está acontecendo.")
        changes = dict(ROUTINES[run.action].effect)
        together = bool(run.companion and run.companion == target["companion"])
        if together:
            changes["happiness"] = changes.get("happiness", 0) + 2
        bond_gain = 1 if run.action in progress(db, pet.id)["actions"] else 3
        result = pet_care.touch(db, pet, changes, "routine", now)
        run.effect = {"applied": result["applied"], "bond": bond_gain, "corner_bonus": together}
        run.status = "completed"
        db.flush()
        # O evento legado 'pet' identifica o pet ativo na tela de cuidado.
        if pet.active:
            pet_data = pet_out(db, pet)
    run.finished_by = user.id
    data = activity_out(run)
    db.commit()
    publish("pet_routine", data)
    if pet_data:
        publish("pet", pet_data)
    return data


@router.post("/corner")
def build_corner(payload: CornerIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    room = find_room(db, payload.room_code)
    corners = Corners(db, room)
    if not room.unlocked or corners.revision != payload.revision:
        raise HTTPException(409, "O cômodo mudou. Confira a nova montagem.")
    option = corners.option(payload.action, ROUTINES[payload.action])
    origin = payload.move_from.model_dump() if payload.move_from else None
    proposal = option["pieces"]
    if proposal != [p.model_dump() for p in payload.pieces] or origin != option["move_from"]:
        raise HTTPException(409, "As peças ou o espaço disponíveis mudaram.")
    layout = db.query(RoomLayout).filter_by(room_id=room.id).one_or_none()
    grid = (layout.grid_data if layout else {}) or {}
    # O editor revalida a revisão, as posses da casa inteira e as colisões sob
    # a trava de escrita. Preserva também o piso, a parede e todos os móveis.
    keep = [item for item in corners.items if not origin or
            any(item.get(k, 0) != v for k, v in origin.items())]
    draft = house.LayoutIn(revision=payload.revision, floor=grid.get("floor") or "",
                           wall=grid.get("wall") or "", items=[*keep, *proposal])
    return house.save_layout(room.code, draft, user, db)
