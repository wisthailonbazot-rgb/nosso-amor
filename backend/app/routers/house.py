"""A casa: planta com varios comodos, editor e o quintal.

Tres coisas aqui merecem atencao, porque sao onde este modulo pode estragar
progressao em silencio:

1. **O tamanho e a forma do movel vem do CATALOGO, nunca do app.** Se a tela
   pudesse mandar `w` e `d`, um sofa de 3x1 chegaria como 1x1 e caberia em
   qualquer buraco — e a partir dai a casa aceitaria arranjo impossivel.

2. **Cada movel comprado pode estar em um lugar so.** Movel nao e consumivel:
   quem comprou um sofa tem UM sofa. Sem essa conta, copiar o item na lista
   antes de salvar encheria a casa de sofas de graca. E a mesma ideia do
   "esconder o botao nao e seguranca" que ja vale pro avatar.

3. **`revision` e o que impede um apagar o arranjo do outro.** Os dois mexem na
   casa ao mesmo tempo; quem salvar com revisao velha leva 409 e recarrega, em
   vez de sobrescrever calado.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from .. import catalog, economy, missions, pet_care, push
from ..clock import utcnow
from ..db import get_db
from ..models import InventoryItem, PetRoutine, Room, RoomLayout, ShopItem, User
from ..realtime import publish
from ..schemas import moment_iso
from ..security import current_user, partner_of
from .pet import get_pet

router = APIRouter(prefix="/api/house", tags=["casa"])

DEFAULT_FLOOR = {"indoor": "padrao", "outdoor": "grama"}
DEFAULT_WALL = "padrao"
PAVING_MATERIALS = ("saibro", "seixo", "ladrilho")
MAX_ROOM_TILES = 256
ROOM_SWITCHES = {
    "lights": {"house_luminaria", "house_velas"},
    "water": {"house_fonte"},
    "music": {"house_vitrola", "house_som"},
}

# Onde cada tipo de coisa pode ficar. Rede e churrasqueira dentro do quarto — e
# geladeira no meio do quintal — seriam engracado uma vez e chato pra sempre.
OUTDOOR_ONLY = {"quintal"}
INDOOR_ONLY = {"moveis", "decoracao", "eletronicos", "bichinho"}


class SwitchIn(BaseModel):
    enabled: bool = Field(strict=True)
    revision: int = Field(strict=True, ge=0)


class ItemIn(BaseModel):
    """O que a tela manda por movel. Repare no que NAO esta aqui: `w`, `d` e
    `shape`. Essas tres o servidor busca no catalogo."""

    code: str = Field(min_length=1, max_length=60)
    col: int = Field(ge=0, le=63)
    row: int = Field(ge=0, le=63)
    dir: int = Field(default=0, ge=0, le=3)


class TileIn(BaseModel):
    col: int = Field(strict=True, ge=0, le=63)
    row: int = Field(strict=True, ge=0, le=63)
    material: str = Field(min_length=1, max_length=30)


class PartitionIn(BaseModel):
    col: int = Field(strict=True, ge=0, le=63)
    row: int = Field(strict=True, ge=0, le=63)
    axis: Literal["h", "v"]
    kind: Literal["wall", "door", "window"]
    height: Literal["half", "full"] = "full"


class LayoutIn(BaseModel):
    revision: int = Field(ge=0)
    floor: str = Field(default="", max_length=30)
    wall: str = Field(default="", max_length=30)
    items: list[ItemIn] = Field(default_factory=list, max_length=120)
    tiles: list[TileIn] = Field(default_factory=list, max_length=MAX_ROOM_TILES)
    partitions: list[PartitionIn] = Field(default_factory=list, max_length=512)


# ------------------------------------------------------------------ inventario
def _house_items(db: Session) -> dict[str, ShopItem]:
    rows = db.query(ShopItem).filter(ShopItem.category == "house").all()
    return {row.code: row for row in rows}


def _owned_counts(db: Session) -> dict[str, int]:
    """Quantas unidades de cada item de casa o casal tem. Casa e do casal: o
    `user_id` nulo do inventario e o que faz os dois decorarem a mesma sala."""
    rows = (
        db.query(InventoryItem)
        .join(ShopItem, ShopItem.id == InventoryItem.item_id)
        .filter(ShopItem.category == "house", InventoryItem.user_id.is_(None))
        .all()
    )
    return {row.item.code: row.quantity for row in rows}


def _styles_owned(db: Session, kind: str) -> list[str]:
    """Estilos de piso/parede que ja foram comprados, mais o que vem de graca."""
    free = [DEFAULT_FLOOR["indoor"], DEFAULT_FLOOR["outdoor"]] if kind == "floor" else [DEFAULT_WALL]
    owned = set(_owned_counts(db))
    styles = list(dict.fromkeys(free))
    for code, item in _house_items(db).items():
        shape = (item.item_metadata or {}).get("shape", "")
        if shape.startswith(f"{kind}:") and code in owned:
            style = shape.split(":", 1)[1]
            if style not in styles:
                styles.append(style)
    return styles


def _placeable(db: Session) -> dict[str, dict]:
    """Moveis que dao pra posicionar (exclui piso e parede, que sao acabamento)."""
    out = {}
    for code, item in _house_items(db).items():
        meta = item.item_metadata or {}
        shape = meta.get("shape", "")
        if ":" in shape:
            continue  # piso/parede nao se posiciona
        out[code] = {
            "code": code,
            "name": item.name,
            "subcategory": item.subcategory,
            "shape": shape,
            "w": int(meta.get("width", 1)) or 1,
            "d": int(meta.get("height", 1)) or 1,
        }
    return out


# ------------------------------------------------------------------ leitura
def _lock_house(db: Session) -> None:
    """Primeira operação das rotas que podem criar ou alterar layouts."""
    # current_user já leu o usuário. Encerra essa transação de leitura para
    # adquirir a trava antes do primeiro snapshot da operação da casa.
    db.rollback()
    conn = db.connection()
    if conn.dialect.name == "sqlite":
        # app/db.py já emitiu BEGIN. Um UPDATE de zero linhas reserva a escrita
        # até o commit, inclusive quando ainda não existe nenhum layout.
        try:
            conn.exec_driver_sql("UPDATE house_layout SET revision = revision WHERE 0")
        except OperationalError as exc:
            if not getattr(exc.orig, "sqlite_errorname", "").startswith("SQLITE_BUSY"):
                raise
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                                "Casa ocupada. Tente novamente em instantes.") from exc
    else:
        # Há uma casa por banco. A trava cobre também cômodos sem layout e
        # permite SELECTs comuns enquanto o editor valida a posse dos móveis.
        conn.exec_driver_sql("LOCK TABLE house_layout IN SHARE ROW EXCLUSIVE MODE")


def _layout_of(db: Session, room: Room) -> RoomLayout:
    layout = db.query(RoomLayout).filter(RoomLayout.room_id == room.id).first()
    if layout is None:
        layout = RoomLayout(
            room_id=room.id,
            grid_data={
                "floor": DEFAULT_FLOOR["outdoor" if room.outdoor else "indoor"],
                "wall": DEFAULT_WALL,
                "items": [],
                "tiles": [],
                "partitions": [],
            },
            revision=1,
        )
        db.add(layout)
        db.flush()
    return layout


def _switches(grid: dict) -> dict:
    items = grid.get("items", [])
    states = grid.get("ambience", {})
    result = {}
    for control, compatible in ROOM_SWITCHES.items():
        placed = [item["code"] for item in items if item.get("code") in compatible]
        if placed:
            saved = states.get(control, {})
            result[control] = {"enabled": bool(saved.get("enabled")), "revision": saved.get("revision", 0),
                               "codes": sorted(set(placed)), "count": len(placed)}
    return result


def _room_out(db: Session, room: Room, mess_by_room: dict[int, list]) -> dict:
    layout = _layout_of(db, room)
    data = layout.grid_data or {}
    return {
        "code": room.code,
        "name": room.name,
        "x": room.plan_x,
        "y": room.plan_y,
        "w": room.width,
        "h": room.height,
        "outdoor": bool(room.outdoor),
        "unlocked": bool(room.unlocked),
        "unlock_price": room.unlock_price,
        "revision": layout.revision,
        "floor": data.get("floor") or DEFAULT_FLOOR["outdoor" if room.outdoor else "indoor"],
        "wall": data.get("wall") or DEFAULT_WALL,
        "items": data.get("items", []),
        "tiles": data.get("tiles", []),
        "partitions": data.get("partitions", []),
        "ambience": _switches(data),
        "mess": mess_by_room.get(room.id, []),
        "updated_at": moment_iso(layout.updated_at),
    }


@router.get("")
def read(user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    _lock_house(db)
    pet = get_pet(db)
    pet_care.decay_all(db)
    db.flush()
    rooms = db.query(Room).order_by(Room.sort_order, Room.id).all()

    mess_by_room: dict[int, list] = {}
    for m in pet_care.pending_mess(db):
        mess_by_room.setdefault(m.room_id, []).append(
            {"id": m.id, "col": m.col, "row": m.row, "kind": m.kind}
        )

    counts = _owned_counts(db)
    placeable = _placeable(db)
    room_data = [_room_out(db, room, mess_by_room) for room in rooms]
    placed: dict[str, int] = {}
    for room in room_data:
        for entry in room["items"]:
            placed[entry["code"]] = placed.get(entry["code"], 0) + 1
    from ..pet_routines import activity_out
    routines = db.query(PetRoutine).filter_by(status="active").order_by(PetRoutine.pet_id).all()
    floors = _styles_owned(db, "floor")
    body = {
        "rooms": room_data,
        "routines": [activity_out(run) for run in routines],
        "doors": catalog.DOORS,
        "balance": economy.balance(db, user.id),
        "floors": floors,
        "tile_materials": list(dict.fromkeys([*PAVING_MATERIALS, *floors])),
        "walls": _styles_owned(db, "wall"),
        "catalog": [
            {**spec, "owned": counts.get(code, 0), "placed": placed.get(code, 0)}
            for code, spec in sorted(placeable.items())
            if counts.get(code, 0) > 0
        ],
        # TODOS os moradores, e nao so o que esta sendo cuidado.
        #
        # A casa mostrava um bichinho mesmo com quatro adotados — e eles moram
        # todos ali (a sujeira de cada um cai neste mesmo chao). Cada um traz o
        # que o desenho precisa: especie, cores, crescimento, acessorio e o
        # comodo em que esta, que e o que decide quem aparece nesta sala.
        "pets": [
            {
                "id": outro.id,
                "name": outro.name,
                "species": outro.species,
                "room_code": outro.room_code or "sala",
                "mood": pet_care.mood_of(outro, sum(len(v) for v in mess_by_room.values())),
                "stage": pet_care.stage_for(pet_care.level_for(int(outro.xp or 0))),
                "growth": pet_care.growth_of(int(outro.xp or 0)),
                "accessories": outro.accessories or {},
                "colors": (catalog.PET_SPECIES_BY_CODE.get(outro.species) or {}).get("colors", []),
                "sick": bool(outro.sick),
                "stats": {stat: getattr(outro, stat) for stat in pet_care.STATS},
                "active": bool(outro.active),
            }
            for outro in pet_care.all_pets(db)
            if outro.species
        ],
        "pet": {
            "chosen": bool(pet.species),
            "species": pet.species,
            "name": pet.name,
            "room_code": pet.room_code or "sala",
            "mood": pet_care.mood_of(pet, sum(len(v) for v in mess_by_room.values())),
            "stage": pet_care.stage_for(pet_care.level_for(int(pet.xp or 0))),
            "growth": pet_care.growth_of(int(pet.xp or 0)),
            "accessories": pet.accessories or {},
            "colors": (catalog.PET_SPECIES_BY_CODE.get(pet.species) or {}).get("colors", []),
            "sick": bool(pet.sick),
            "mess_count": sum(len(v) for v in mess_by_room.values()),
        },
    }
    db.commit()
    return body


# ------------------------------------------------------------------ escrita
@router.put("/room/{code}/ambience/{control}")
def set_ambience(code: str, control: Literal["lights", "water", "music"], payload: SwitchIn,
                 user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    _lock_house(db)
    room = db.query(Room).filter_by(code=code).first()
    if room is None:
        raise HTTPException(404, "Esse cômodo não existe.")
    if not room.unlocked:
        raise HTTPException(409, "Abra esse cômodo primeiro.")
    layout = _layout_of(db, room)
    grid = layout.grid_data or {}
    current = _switches(grid).get(control)
    if current is None:
        raise HTTPException(409, "Esse objeto já saiu do cômodo.")
    if current["enabled"] == payload.enabled:
        return {"room_code": room.code, "control": control, **current}
    if current["revision"] != payload.revision:
        raise HTTPException(409, "O outro aparelho já mudou esse interruptor.")
    next_state = {"enabled": payload.enabled, "revision": current["revision"] + 1}
    # A posição dos móveis tem sua própria revisão. Uma luminária pode ser
    # acesa enquanto o parceiro arrasta um móvel no editor.
    layout.grid_data = {**grid, "ambience": {**grid.get("ambience", {}), control: next_state}}
    body = {"room_code": room.code, "control": control, **current, **next_state}
    db.commit()
    publish("house_ambience", body)
    return body


@router.post("/room/{code}/unlock")
def unlock(code: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    _lock_house(db)
    room = db.query(Room).filter(Room.code == code).first()
    if room is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Esse cômodo não existe")
    if room.unlocked:
        raise HTTPException(status.HTTP_409_CONFLICT, f"{room.name} já está aberto")

    economy.spend(
        db, user.id, room.unlock_price, "purchase", reference=f"room:{room.code}",
        note=f"Abriu {room.name}",
    )
    room.unlocked = True
    room.unlocked_at = utcnow()
    _layout_of(db, room)

    partner = partner_of(db, user)
    if partner:
        push.send_to_user(
            db, partner.id, title="Cômodo novo!",
            body=f"{user.name} abriu {room.name}", url="/casa", kind="casa",
        )
    db.commit()
    balance = economy.balance(db, user.id)
    publish("wallet", {"balance": balance}, to_user=user.id)
    publish("house", {"reason": "unlock", "room": room.code})
    return {"ok": True, "balance": balance, "room": room.code}


def _neighbors(cell):
    x, y = cell
    return ((x-1, y), (x+1, y), (x, y-1), (x, y+1))


def _reachable(free, starts, blocked):
    reached = free.intersection(starts)
    pending = list(reached)
    while pending:
        cell = pending.pop()
        for other in _neighbors(cell):
            if other in free and other not in reached and (cell, other) not in blocked:
                reached.add(other)
                pending.append(other)
    return reached


def _validate_partitions(room, partitions, items, entrances):
    if not partitions:
        return
    if room.outdoor:
        raise HTTPException(400, "Divisórias só podem ficar em ambientes internos.")
    occupied = {
        (col, row): item["id"] for item in items
        for col in range(item["col"], item["col"] + item["w"])
        for row in range(item["row"], item["row"] + item["d"])
    }
    edges = set()
    blocked = set()
    for part in partitions:
        col, row, axis = part["col"], part["row"], part["axis"]
        left = (col - (axis == "v"), row - (axis == "h"))
        right = (col, row)
        if min(left) < 0 or col >= room.width or row >= room.height:
            raise HTTPException(400, "Escolha uma aresta entre duas células do cômodo.")
        if (axis, col, row) in edges:
            raise HTTPException(400, "Já existe uma divisória nessa aresta.")
        edges.add((axis, col, row))
        if left in occupied and occupied[left] == occupied.get(right):
            raise HTTPException(400, f"A divisória na coluna {col+1}, linha {row+1} corta um móvel.")
        if part["kind"] != "door":
            blocked.update(((left, right), (right, left)))

    free = {(x, y) for x in range(room.width) for y in range(room.height)} - occupied.keys()
    if not free:
        return
    starts = entrances or {min(free)}
    reachable_before = _reachable(free, starts, set())
    reachable_after = _reachable(free, starts, blocked)
    lost = reachable_before - reachable_after
    if lost:
        col, row = min(lost, key=lambda p: (p[1], p[0]))
        raise HTTPException(400, f"A coluna {col+1}, linha {row+1} ficaria sem acesso. "
                                 "Abra uma porta ou deixe uma passagem.")
    # Um móvel pode preencher a área inteira de um pequeno nicho.
    def accessible_items(reached, barriers):
        return {occupied[other] for cell in reached for other in _neighbors(cell)
                if other in occupied and (cell, other) not in barriers}

    sealed = accessible_items(reachable_before, set()) - accessible_items(reachable_after, blocked)
    if sealed:
        item = next(i for i in items if i["id"] in sealed)
        raise HTTPException(400, f"O móvel na coluna {item['col']+1}, linha {item['row']+1} "
                                 "ficaria sem acesso. Deixe uma lateral livre.")


def _validate_connected_rooms(db, target, items, partitions):
    """Uma porta para o vizinho pode desembocar num nicho com saída só por aqui."""
    if not partitions:
        return
    rows = (db.query(Room, RoomLayout.grid_data)
            .outerjoin(RoomLayout, RoomLayout.room_id == Room.id)
            .filter(Room.unlocked.is_(True)).all())
    outdoors = {r.code for r, _ in rows if r.outdoor}
    if not outdoors or sum(not r.outdoor for r, _ in rows) < 2:
        return
    owners, free = {}, set()
    barriers, proposed = set(), set()
    for r, grid in rows:
        if r.outdoor:
            continue
        grid = grid or {}
        pieces = items if r.id == target.id else grid.get("items", [])
        parts = partitions if r.id == target.id else grid.get("partitions", [])
        for x in range(r.plan_x, r.plan_x + r.width):
            for y in range(r.plan_y, r.plan_y + r.height):
                owners[x, y] = r
                free.add((x, y))
        for item in pieces:
            for x in range(item["w"]):
                for y in range(item["d"]):
                    free.discard((r.plan_x + item["col"] + x, r.plan_y + item["row"] + y))
        walls = proposed if r.id == target.id else barriers
        for p in parts:
            if p["kind"] == "door":
                continue
            x, y = r.plan_x + p["col"], r.plan_y + p["row"]
            other = (x - (p["axis"] == "v"), y - (p["axis"] == "h"))
            walls.update((((x, y), other), (other, (x, y))))
    # Sem uma porta da planta aprovada não há passagem entre ambientes.
    for cell in free:
        for other in _neighbors(cell):
            if other in free and owners[other].id != owners[cell].id:
                barriers.add((cell, other))
    starts = set()
    for door in catalog.DOORS:
        pair = {door["a"], door["b"]}
        x, y = door["x"], door["y"]
        before, after = (x - (door["axis"] == "v"), y - (door["axis"] == "h")), (x, y)
        if pair & outdoors:
            starts.update(cell for cell in (before, after) if cell in free and owners[cell].code in pair)
        elif before in free and after in free and {owners[before].code, owners[after].code} == pair:
            barriers.discard((before, after))
            barriers.discard((after, before))
    lost = _reachable(free, starts, barriers) - _reachable(free, starts, barriers | proposed)
    if lost:
        x, y = min(lost, key=lambda cell: (owners[cell].id != target.id, cell[1], cell[0]))
        r = owners[x, y]
        raise HTTPException(400, f"{r.name}, coluna {x-r.plan_x+1}, linha {y-r.plan_y+1}, "
                                 "ficaria sem caminho até o quintal. Abra uma passagem para a área acessível.")


@router.put("/room/{code}/layout")
def save_layout(
    code: str,
    payload: LayoutIn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    _lock_house(db)
    room = db.query(Room).filter(Room.code == code).first()
    if room is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Esse cômodo não existe")
    if not room.unlocked:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{room.name} ainda está trancado")

    layout = _layout_of(db, room)
    if payload.revision != layout.revision:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Alguém mexeu na casa enquanto você arrumava. Abra de novo pra ver como ficou.",
        )

    floor = payload.floor or DEFAULT_FLOOR["outdoor" if room.outdoor else "indoor"]
    wall = payload.wall or DEFAULT_WALL
    floors = _styles_owned(db, "floor")
    if floor not in floors:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Esse piso não é de vocês")
    if wall not in _styles_owned(db, "wall"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Essa parede não é de vocês")

    grid = dict(layout.grid_data or {})
    # Omissão mantém o mosaico para clientes antigos. Uma lista vazia o limpa.
    if "tiles" in payload.model_fields_set:
        allowed = set(floors).union(PAVING_MATERIALS)
        seen = set()
        tiles = []
        for tile in payload.tiles:
            if tile.col >= room.width or tile.row >= room.height:
                raise HTTPException(400, "O revestimento passa do limite do cômodo.")
            cell = (tile.col, tile.row)
            if cell in seen:
                raise HTTPException(400, "Cada célula aceita apenas um revestimento.")
            if tile.material not in allowed:
                raise HTTPException(403, "Esse revestimento não está disponível para vocês.")
            seen.add(cell)
            tiles.append(tile.model_dump())
        grid["tiles"] = tiles

    placeable = _placeable(db)
    owned = _owned_counts(db)
    # Quantos de cada item ja estao nos OUTROS comodos: o limite de "um movel,
    # um lugar" vale na casa inteira, nao por comodo.
    used_elsewhere: dict[str, int] = {}
    for (other_grid,) in db.query(RoomLayout.grid_data).filter(RoomLayout.room_id != room.id):
        for item in (other_grid or {}).get("items", []):
            used_elsewhere[item["code"]] = used_elsewhere.get(item["code"], 0) + 1

    dirty = {(m.col, m.row) for m in pet_care.pending_mess(db, room.id)}
    reserved: set[tuple[int, int]] = set()
    partitions = grid.get("partitions", [])
    if "partitions" in payload.model_fields_set:
        partitions = [p.model_dump(exclude_defaults=True) for p in payload.partitions]
        grid["partitions"] = partitions
    entrances = set()
    unlocked = {code for (code,) in db.query(Room.code).filter(Room.unlocked.is_(True))} if partitions else set()
    for door in catalog.DOORS:
        if room.code not in {door["a"], door["b"]}:
            continue
        before = (door["x"] - 1, door["y"]) if door["axis"] == "v" else (door["x"], door["y"] - 1)
        after = (door["x"], door["y"])
        for col, row in (before, after):
            if room.plan_x <= col < room.plan_x + room.width and room.plan_y <= row < room.plan_y + room.height:
                reserved.add((col - room.plan_x, row - room.plan_y))
                neighbor = door["b"] if door["a"] == room.code else door["a"]
                if neighbor in unlocked:
                    entrances.add((col - room.plan_x, row - room.plan_y))
    taken: dict[tuple[int, int], str] = {}
    here: dict[str, int] = {}
    saved = []

    for index, entry in enumerate(payload.items):
        spec = placeable.get(entry.code)
        if spec is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Item desconhecido: {entry.code}")
        if room.outdoor and spec["subcategory"] in INDOOR_ONLY:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, f"{spec['name']} não fica bem no quintal"
            )
        if not room.outdoor and spec["subcategory"] in OUTDOOR_ONLY:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, f"{spec['name']} é coisa de área externa"
            )

        here[entry.code] = here.get(entry.code, 0) + 1
        total = here[entry.code] + used_elsewhere.get(entry.code, 0)
        if total > owned.get(entry.code, 0):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                f"Vocês só têm {owned.get(entry.code, 0)} de {spec['name']}.",
            )

        # Girar 90 graus troca largura por profundidade — a mesma regra do
        # desenho, senao a conferencia do servidor e a da tela discordariam.
        w, d = (spec["d"], spec["w"]) if entry.dir % 2 == 1 else (spec["w"], spec["d"])
        if entry.col + w > room.width or entry.row + d > room.height:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, f"{spec['name']} não cabe aí — passa da parede."
            )

        for r in range(entry.row, entry.row + d):
            for c in range(entry.col, entry.col + w):
                if (c, r) in taken:
                    raise HTTPException(
                        status.HTTP_400_BAD_REQUEST,
                        f"{spec['name']} está em cima de {placeable[taken[(c, r)]]['name']}.",
                    )
                if (c, r) in dirty:
                    raise HTTPException(
                        status.HTTP_400_BAD_REQUEST,
                        "Tem sujeira do bichinho aí. Limpa primeiro.",
                    )
                if (c, r) in reserved:
                    raise HTTPException(
                        status.HTTP_400_BAD_REQUEST,
                        f"{spec['name']} não pode bloquear uma porta.",
                    )
                taken[(c, r)] = entry.code

        saved.append(
            {
                "id": index + 1,
                "code": entry.code,
                "shape": spec["shape"],
                "col": entry.col,
                "row": entry.row,
                "w": w,
                "d": d,
                "dir": entry.dir,
            }
        )

    _validate_partitions(room, partitions, saved, entrances)
    _validate_connected_rooms(db, room, saved, partitions)
    layout.grid_data = {**grid, "floor": floor, "wall": wall, "items": saved}
    layout.revision += 1
    layout.updated_by = user.id
    missions.record(db, "house_save")
    db.flush()

    mess_by_room: dict[int, list] = {}
    for m in pet_care.pending_mess(db, room.id):
        mess_by_room.setdefault(m.room_id, []).append(
            {"id": m.id, "col": m.col, "row": m.row, "kind": m.kind}
        )
    body = _room_out(db, room, mess_by_room)
    db.commit()
    # Tempo real: o outro ve o movel andar enquanto voce arrasta e solta.
    publish("house", {"reason": "layout", "room": body})
    return {"ok": True, "room": body}
