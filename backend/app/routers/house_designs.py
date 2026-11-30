"""Projetos imutáveis de um cômodo, compartilhados pelos dois perfis."""

from unicodedata import category, normalize
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Room, RoomDesign
from ..realtime import publish
from ..security import current_user
from . import house

router = APIRouter(prefix="/api/house/room/{code}/designs", tags=["casa"],
                   dependencies=[Depends(current_user)])


class DesignIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=60)
    revision: int = Field(strict=True, ge=1)

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value):
        if not isinstance(value, str):
            return value
        name = " ".join(normalize("NFKC", value).split())
        if any(category(char) == "Cc" for char in name):
            raise ValueError("O nome contém um caractere de controle.")
        return name


def _room(db, code):
    room = db.scalar(select(Room).where(Room.code == code))
    if room is None:
        raise HTTPException(404, "Esse cômodo não existe.")
    if not room.unlocked:
        raise HTTPException(409, "Abra o cômodo para usar os projetos.")
    return room


def _design(db, room, design_id):
    design = db.get(RoomDesign, design_id)
    if design is None or design.room_id != room.id:
        raise HTTPException(404, "Esse projeto já não está neste cômodo.")
    return design


def _current_layout(db, room, revision):
    layout = house._layout_of(db, room)
    if layout.revision != revision:
        raise HTTPException(409, "A decoração mudou no outro aparelho. Cancele a reforma e reabra o cômodo.")
    return layout


def _summary(design):
    return {"id": design.id, "name": design.name, "source_revision": design.source_revision}


@router.get("")
def list_designs(code: str, db: Session = Depends(get_db)):
    room = _room(db, code)
    rows = db.execute(select(RoomDesign.id, RoomDesign.name, RoomDesign.source_revision).where(RoomDesign.room_id == room.id)
                      .order_by(RoomDesign.created_at.desc(), RoomDesign.id))
    return {"designs": [_summary(row) for row in rows]}


@router.post("", status_code=201)
def create(code: str, payload: DesignIn, db: Session = Depends(get_db)):
    house._lock_house(db)
    room = _room(db, code)
    layout = _current_layout(db, room, payload.revision)
    name_key = payload.name.casefold()
    if db.scalar(select(RoomDesign.id).where(RoomDesign.room_id == room.id, RoomDesign.name_key == name_key)):
        raise HTTPException(409, "Já existe um projeto com esse nome neste cômodo. Escolha outro nome.")
    grid = layout.grid_data or {}
    decoration = {
        "floor": grid.get("floor") or house.DEFAULT_FLOOR["outdoor" if room.outdoor else "indoor"],
        "wall": grid.get("wall") or house.DEFAULT_WALL,
        "tiles": grid.get("tiles", []), "partitions": grid.get("partitions", []),
        "items": grid.get("items", []),
    }
    design = RoomDesign(id=uuid4().hex, room_id=room.id, name=payload.name, name_key=name_key,
                        source_revision=layout.revision, decoration=decoration)
    db.add(design)
    result = _summary(design)
    db.commit()
    publish("house_design", {"room_code": code})
    return result


@router.get("/{design_id}")
def preview(code: str, design_id: str, revision: int = Query(ge=1), db: Session = Depends(get_db)):
    house._lock_house(db)
    room = _room(db, code)
    _current_layout(db, room, revision)
    design = _design(db, room, design_id)
    return {**_summary(design), "decoration": design.decoration}


@router.delete("/{design_id}", status_code=204)
def delete(code: str, design_id: str, db: Session = Depends(get_db)):
    house._lock_house(db)
    db.delete(_design(db, _room(db, code), design_id))
    db.commit()
    publish("house_design", {"room_code": code})
    return Response(status_code=204)
