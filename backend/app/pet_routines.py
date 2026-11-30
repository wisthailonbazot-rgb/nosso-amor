"""Cantinhos aproveitam o layout salvo e as unidades compartilhadas da casa."""
from collections import Counter
from dataclasses import dataclass
from datetime import timezone

from sqlalchemy import func
from sqlalchemy.orm import Session

from . import catalog, pet_care
from .models import PetRoutine, Room, RoomLayout
from .routers import house


@dataclass(frozen=True)
class Routine:
    title: str
    seconds: int
    effect: dict
    anchors: tuple[str, ...] = ()
    companions: tuple[str, ...] = ()
    requirement: str = ""


ROUTINES = {
    "company": Routine("Fazer companhia", 8, {"happiness": 3},
                       requirement="Um espaço livre na sala ou no quintal."),
    "rest": Routine("Descansar juntos", 18, {"energy": 8},
                    ("house_caminha_pet", "house_almofada_chao", "house_casinha_pet"),
                    ("house_comedouro", "house_planta"),
                    "Coloque uma caminha, almofada de chão ou casinha em um cômodo interno."),
    "train": Routine("Treinar brincando", 14, {"happiness": 7, "energy": -2},
                     ("house_caixa_brinquedos", "house_arranhador"),
                     ("house_tapete", "house_almofada_chao"),
                     "Coloque uma caixa de brinquedos ou um arranhador em um cômodo interno."),
    "forage": Routine("Explorar os aromas", 22, {"happiness": 5, "hunger": 3},
                      ("house_horta", "house_floreira_lavanda", "house_canteiro_flores"),
                      ("house_banquinho", "house_casa_passarinho"),
                      "Coloque uma horta, floreira ou canteiro no quintal."),
}


def utc_iso(value):
    return value.replace(tzinfo=timezone.utc).isoformat() if value else None


def activity_out(run):
    return {
        "id": run.id, "status": run.status, "pet_id": run.pet_id,
        "room_code": run.room_code, "item_code": run.item_code, "col": run.col, "row": run.row,
        "approach_col": run.approach_col, "approach_row": run.approach_row,
        "action": run.action, "started_at": utc_iso(run.started_at), "ends_at": utc_iso(run.ends_at),
        "started_by": run.started_by, "finished_by": run.finished_by,
        "companion": run.companion, "effect": run.effect or {},
    }


def progress(db, pet_id):
    counts = dict(db.query(PetRoutine.action, func.count(PetRoutine.id)).filter_by(
        pet_id=pet_id, status="completed").group_by(PetRoutine.action).all())
    return {"actions": counts, "bond": sum(counts.values()) + 2 * len(counts),
            "distinct": len(counts), "goal": 3, "achieved": len(counts) >= 3}


def cells(item):
    return {(c, r) for c in range(item["col"], item["col"] + item.get("w", 1))
            for r in range(item["row"], item["row"] + item.get("d", 1))}


def anchor(item):
    return {"item_code": item["code"], "col": item["col"], "row": item["row"]}


class Corners:
    def __init__(self, db: Session, room: Room, ignore_session=None):
        self.room = room
        self.catalog = house._placeable(db)
        self.owned = house._owned_counts(db)
        self.placed = Counter()
        self.items = []
        partitions = []
        self.revision = 1
        for layout in db.query(RoomLayout).all():
            items = (layout.grid_data or {}).get("items", [])
            self.placed.update(i["code"] for i in items)
            if layout.room_id == room.id:
                self.items = items
                partitions = (layout.grid_data or {}).get("partitions", [])
                self.revision = layout.revision
        self.valid = [i for i in self.items if self.allowed(i["code"])
                      and self.placed[i["code"]] <= self.owned.get(i["code"], 0)]
        self.blocked = {(m.col, m.row) for m in pet_care.pending_mess(db, room.id)}
        for i in self.items:
            self.blocked.update(cells(i))
        self.edges = set()
        self.walls = set()
        for part in partitions:
            right = (part["col"], part["row"])
            left = (right[0] - (part["axis"] == "v"), right[1] - (part["axis"] == "h"))
            self.edges.add((left, right))
            if part["kind"] != "door":
                self.walls.update(((left, right), (right, left)))
        self.entrances = set()
        self.doorways = set()
        unlocked = {code for (code,) in db.query(Room.code).filter(Room.unlocked.is_(True))}
        for door in catalog.DOORS:
            if room.code in (door["a"], door["b"]):
                x, y = door["x"] - room.plan_x, door["y"] - room.plan_y
                sides = ((x, y), (x - 1, y) if door["axis"] == "v" else (x, y - 1))
                local = {(c, r) for c, r in sides if 0 <= c < room.width and 0 <= r < room.height}
                self.doorways.update(local)
                if door["a"] in unlocked and door["b"] in unlocked:
                    self.entrances.update(local)
        active = [s for s in db.query(PetRoutine).filter_by(room_code=room.code, status="active")
                  if s.id != ignore_session]
        self.busy = {(s.col, s.row) for s in active}
        self.busy.update((s.approach_col, s.approach_row) for s in active if s.approach_col is not None)
        self.used_companions = {(s.companion["col"], s.companion["row"]) for s in active if s.companion}
        # Comece pelo centro para a atividade básica ficar visível mesmo numa sala vazia.
        self.positions = sorted(((x, y) for y in range(room.height) for x in range(room.width)),
                                key=lambda p: abs(2*p[0]+1-room.width) + abs(2*p[1]+1-room.height))
        self.free = set(self.positions) - self.blocked
        self.reached = self.reachable(self.free)

    def reachable(self, free):
        # Mesma célula inicial de freeCell() da cena, em coordenadas locais.
        spawn = next((pos for pos in self.positions if pos in free), None)
        if spawn is None:
            return set()
        reached = house._reachable(free, {spawn}, self.walls)
        if self.entrances and not self.room.outdoor and reached.isdisjoint(self.entrances):
            return set()
        return reached

    def sides(self, item):
        footprint = cells(item)
        return {other for cell in footprint for other in house._neighbors(cell)
                if other not in footprint and (cell, other) not in self.walls}

    def allowed(self, code):
        spec = self.catalog.get(code)
        excluded = house.INDOOR_ONLY if self.room.outdoor else house.OUTDOOR_ONLY
        return spec is not None and spec["subcategory"] not in excluded

    def available_codes(self, codes):
        return [c for c in codes if self.allowed(c) and self.owned.get(c, 0) > self.placed[c]]

    def find_piece(self, code, beside=None):
        spec = self.catalog[code]
        blocked = self.blocked | self.busy | self.doorways
        beside_cells = cells(beside) if beside else set()
        beside_sides = self.sides(beside) if beside else set()
        if beside:
            blocked = blocked | cells(beside)
        for x, y in self.positions:
            for rotation in range(1 if spec["w"] == spec["d"] else 2):
                w, d = (spec["d"], spec["w"]) if rotation else (spec["w"], spec["d"])
                if x + w > self.room.width or y + d > self.room.height:
                    continue
                item = {"code": code, "col": x, "row": y, "dir": rotation, "w": w, "d": d}
                footprint = cells(item)
                if blocked & footprint or (beside and not beside_sides.intersection(footprint)):
                    continue
                if any(a in footprint and b in footprint for a, b in self.edges):
                    continue
                reached = self.reachable(self.free - footprint - beside_cells)
                if self.sides(item).intersection(reached) and (not beside or beside_sides.intersection(reached)):
                    return item
        return None

    def companion(self, item, routine):
        sides = self.sides(item)
        return next((other for other in self.valid if other["code"] in routine.companions
                     and sides.intersection(cells(other)) and self.sides(other).intersection(self.reached)), None)

    def targets(self, action, preferred=None):
        routine = ROUTINES[action]
        if not self.room.unlocked:
            return []
        if action == "company":
            if self.room.code not in ("sala", "quintal"):
                return []
            return [{"item_code": None, "name": "Espaço livre", "col": x, "row": y,
                     "approach_col": x, "approach_row": y, "companion": None}
                    for x, y in self.positions if (x, y) in self.reached and (x, y) not in self.doorways | self.busy]
        targets = []
        for item in self.valid:
            if item["code"] in routine.anchors:
                sides = self.sides(item) & self.reached - self.busy
                approach = preferred if preferred in sides else next((p for p in self.positions if p in sides), None)
                if approach is None:
                    continue
                helper = self.companion(item, routine)
                spec = self.catalog[item["code"]]
                targets.append({**anchor(item), "name": spec["name"],
                                "approach_col": approach[0], "approach_row": approach[1],
                                "preview": {"shape": spec["shape"], "width": spec["w"], "height": spec["d"]},
                                "companion": anchor(helper) if helper else None})
        return targets

    def proposal(self, routine):
        anchors = [i for i in self.valid if i["code"] in routine.anchors]
        extras = self.available_codes(routine.companions)
        for item in anchors:
            if self.companion(item, routine) is None:
                for code in extras:
                    extra = self.find_piece(code, beside=item)
                    if extra:
                        return [extra], None
                # A sala inicial já vem mobiliada. O casal pode aproximar uma
                # peça que já está aqui, com origem explícita na confirmação.
                for other in self.valid:
                    if other["code"] not in routine.companions:
                        continue
                    if (other["col"], other["row"]) in self.busy | self.used_companions:
                        continue
                    if any(self.companion(a, routine) == other for a in anchors):
                        continue
                    extra = self.find_piece(other["code"], beside=item)
                    if extra:
                        return [extra], {k: other.get(k, 0) for k in ("code", "col", "row", "dir")}
        for code in self.available_codes(routine.anchors):
            item = self.find_piece(code)
            if item:
                for extra_code in extras:
                    extra = self.find_piece(extra_code, beside=item)
                    if extra:
                        return [item, extra], None
                return [item], None
        return [], None

    def option(self, action, routine):
        candidates = self.targets(action)
        targets = [t for t in candidates if (t["col"], t["row"]) not in self.busy]
        pieces, origin = self.proposal(routine) if self.room.unlocked else ([], None)
        if origin is None:
            pieces = pieces[:max(0, 120 - len(self.items))]
        requirement = routine.requirement
        if candidates and not targets:
            requirement = "O lugar está em uso."
        elif not candidates and any(i["code"] in routine.anchors for i in self.valid):
            requirement = "Deixe uma lateral livre e um caminho até o móvel. Uma porta pode abrir a passagem."
        return {
            "action": action, "title": routine.title, "duration": routine.seconds,
            "effect": routine.effect, "requirement": requirement,
            "targets": targets[:1] if action == "company" else targets,
            "pieces": [{k: i[k] for k in ("code", "col", "row", "dir")} for i in pieces],
            "piece_names": [self.catalog[i["code"]]["name"] for i in pieces], "move_from": origin,
            "companion_names": [self.catalog[c]["name"] for c in routine.companions if c in self.catalog],
        }
