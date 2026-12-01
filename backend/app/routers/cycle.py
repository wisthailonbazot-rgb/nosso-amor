from datetime import date, timedelta
from threading import Lock

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import false, or_, update
from sqlalchemy.orm import Session

from .. import cycle_science, push, settings_store
from ..clock import iso_day, parse_day, today, utcnow
from ..db import get_db
from ..models import CycleDay, CyclePeriod, CyclePrediction, User
from ..realtime import publish
from ..schemas import moment_iso
from ..security import current_user, partner_of

router = APIRouter(prefix="/api/cycle", tags=["ciclo"])

# O que o parceiro enxerga. Quem decide é quem registra, na própria tela de ciclo.
PRIVACY_LEVELS = ("resumo", "completo", "nada")
OPEN_PERIOD_DAYS = 10
_publish_order = Lock()


def _date(value: str) -> date:
    day = parse_day(value)
    if day is None or day.isoformat() != value:
        raise HTTPException(400, "Data inválida")
    return day


class PeriodIn(BaseModel):
    start_day: str = Field(max_length=10)
    end_day: str | None = Field(default=None, max_length=10)


class DayFields(BaseModel, extra="forbid"):
    flow: str | None = None
    symptoms: list[str] | None = None
    mood: str | None = None
    energy: int | None = Field(default=None, ge=1, le=5)
    notes: str | None = Field(default=None, max_length=2000)


class DayIn(DayFields, extra="ignore"):
    expected: DayFields | None = None


class PrivacyIn(BaseModel):
    share: str


def owner(db: Session) -> User | None:
    """Quem registra ciclo. Sem essa pessoa cadastrada, o módulo não existe."""
    return db.query(User).filter(User.tracks_cycle.is_(True), User.active.is_(True)).with_for_update(read=True).first()


def require_owner(user: User = Depends(current_user)) -> User:
    if not user.tracks_cycle:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Só quem registra o ciclo pode mudar isso")
    return user


def writing_owner(user: User = Depends(require_owner), db: Session = Depends(get_db)) -> User:
    user_id = user.id
    if db.get_bind().dialect.name == "sqlite":
        # A autenticação já leu. Reserve o escritor em um snapshot novo.
        db.rollback()
        db.execute(update(User).where(false()).values(active=User.active))
    locked = db.get(User, user_id, with_for_update=True, populate_existing=True)
    if locked is None or not locked.active or not locked.tracks_cycle:
        raise HTTPException(403, "Só quem registra o ciclo pode mudar isso")
    return locked


def _commit_change(db, person, reason, new_start=None):
    share = settings_store.get(db, "cycle_privacy")["share"]
    recipients = [person.id]
    data = {"reason": reason}
    if reason == "privacy":
        data["share"] = share
    if reason == "privacy" or share == "completo" or (share == "resumo" and reason == "period"):
        partner = partner_of(db, person)
        if partner:
            recipients.append(partner.id)
            if new_start:
                push.send_to_user(
                    db, partner.id, title="Ciclo atualizado",
                    body=f"{person.name} registrou o começo da menstruação." if share == "completo" else "",
                    url="/ciclo", kind="ciclo", dedupe_key=f"cycle-start:{person.id}:{new_start}",
                )
    # O hub é local ao worker. Agende na ordem dos commits antes que outra
    # mudança de privacidade possa entregar um valor mais novo ao mesmo shell.
    with _publish_order:
        db.commit()
        for user_id in recipients:
            publish("cycle", data, to_user=user_id)


def _periods(db: Session, person: User) -> list[CyclePeriod]:
    return db.query(CyclePeriod).filter_by(user_id=person.id).order_by(CyclePeriod.start_day).all()


def _analysis(periods: list[CyclePeriod], reference_day: date) -> dict:
    starts = [p.start_day for p in periods]
    ends = {p.start_day: p.end_day for p in periods if p.end_day}
    return cycle_science.analyze(starts, ends, reference_day)


def _store_prediction(db: Session, person: User, data: dict) -> None:
    """Guarda a previsão pra que o job de lembrete não precise recalcular tudo."""
    row = (
        db.query(CyclePrediction).filter(CyclePrediction.user_id == person.id).first()
    )
    if row is None:
        row = CyclePrediction(user_id=person.id)
        db.add(row)
    row.predicted_next_start = data["predicted_next_start"]
    row.fertile_window_start = data["fertile_start"]
    row.fertile_window_end = data["fertile_end"]
    row.ovulation_day = data["ovulation_day"]
    row.current_phase = data["current_phase"]
    row.cycle_length_avg = data["cycle_length"]
    row.cycle_length_std = data["cycle_variation"]
    row.period_length_avg = data["period_length"]
    row.based_on_cycles = data["cycles_recorded"]
    row.confidence = data["confidence"]
    if row in db.new or db.is_modified(row):
        row.calculated_at = utcnow()
        db.flush()


def _public(data: dict) -> dict:
    """Converte o resultado do cálculo pro formato que o app entende.

    Todo dia de calendário sai como texto — é a regra da casa (ver `clock.py`).
    """
    phase = cycle_science.phase_info(data["current_phase"])
    return {
        "has_data": data["has_data"],
        "cycles_recorded": data["cycles_recorded"],
        "cycle_day": data["cycle_day"],
        "cycle_length": data["cycle_length"],
        "cycle_variation": data["cycle_variation"],
        "period_length": data["period_length"],
        "regular": data["regular"],
        "confidence": data["confidence"],
        "last_period_start": iso_day(data["last_period_start"]),
        "predicted_next_start": iso_day(data["predicted_next_start"]),
        "days_until_next": data["days_until_next"],
        "ovulation_day": iso_day(data["ovulation_day"]),
        "fertile_start": iso_day(data["fertile_start"]),
        "fertile_end": iso_day(data["fertile_end"]),
        "phase": {"code": data["current_phase"], **phase},
        "warnings": data["warnings"],
        "disclaimer": cycle_science.DISCLAIMER,
        "sources": cycle_science.sources_for(data["sources"]),
    }


@router.get("")
def cycle_view(user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    person = writing_owner(user, db) if user.tracks_cycle else owner(db)
    if person is None:
        return {"available": False, "reason": "Ninguém está registrando ciclo neste app."}

    privacy = settings_store.get(db, "cycle_privacy")
    is_owner = person.id == user.id

    if not is_owner and privacy["share"] not in ("completo", "resumo"):
        # some de vez pro parceiro: nem fase, nem previsão
        return {"available": False, "reason": "O ciclo está privado."}

    reference_day = today()
    data = _analysis(_periods(db, person), reference_day)

    view = {
        "available": True,
        "today": iso_day(reference_day),
        "is_owner": is_owner,
        "owner_name": person.name,
        "privacy": privacy["share"],
    }

    if is_owner or privacy["share"] == "completo":
        view.update(_public(data))
        view["today_log"] = _day_out(_find_day(db, person, reference_day))
    else:
        # visão de resumo: fase, previsão e "como ajudar" — sem sintoma nem nota
        public = _public(data)
        for key in ("has_data", "phase", "cycle_day", "predicted_next_start", "days_until_next",
                    "fertile_start", "fertile_end", "ovulation_day", "cycle_length", "cycle_variation",
                    "confidence", "sources", "disclaimer"):
            view[key] = public[key]
        view["partner_note"] = _partner_note(data)

    view["options"] = {
        "flow": cycle_science.FLOW_LEVELS,
        "symptoms": cycle_science.SYMPTOMS,
        "moods": cycle_science.MOODS,
    }
    if is_owner:
        _store_prediction(db, person, data)
        db.commit()
    return view


def _partner_note(data: dict) -> str:
    """O texto que ele vê. Fala do que dá pra fazer, não do que ela sente."""
    phase = cycle_science.phase_info(data["current_phase"])
    parts = [phase["help"]]
    days = data.get("days_until_next")
    if days is not None and 0 <= days <= 3:
        parts.append(f"A menstruação deve chegar em {days} dia(s).")
    elif days is not None and days < 0:
        parts.append(f"Está {abs(days)} dia(s) depois do previsto.")
    return " ".join(p for p in parts if p)


# ------------------------------------------------------------------ menstruação
@router.post("/period")
def add_period(
    payload: PeriodIn, user: User = Depends(writing_owner), db: Session = Depends(get_db)
) -> dict:
    start = _date(payload.start_day)
    end = _date(payload.end_day) if payload.end_day is not None else None
    reference_day = today()
    if start > reference_day or (end and end > reference_day):
        raise HTTPException(400, "Não dá pra registrar no futuro")
    if end and end < start:
        raise HTTPException(400, "O fim não pode ser antes do início")

    periods = db.query(CyclePeriod).filter_by(user_id=user.id)
    existing = periods.filter_by(start_day=start).one_or_none()
    if existing and ("end_day" not in payload.model_fields_set or existing.end_day == end):
        return _public(_analysis(periods.all(), reference_day))

    # Preserve a margem já usada para um período sem fim (< 10 dias).
    # Para períodos fechados os dois extremos registrados são inclusivos.
    earliest_open = date.fromordinal(max(date.min.toordinal(), start.toordinal() - (OPEN_PERIOD_DAYS - 1)))
    last = end or start + timedelta(days=OPEN_PERIOD_DAYS - 1)
    clash = periods.filter(
        CyclePeriod.start_day != start, CyclePeriod.start_day <= last,
        or_(CyclePeriod.end_day >= start,
            CyclePeriod.end_day.is_(None) & (CyclePeriod.start_day >= earliest_open)),
    ).first()
    if clash:
        raise HTTPException(409, "O intervalo se sobrepõe a outra menstruação registrada")
    if existing:
        existing.end_day = end
    else:
        db.add(CyclePeriod(user_id=user.id, start_day=start, end_day=end))
    db.flush()
    data = _analysis(periods.all(), reference_day)
    _store_prediction(db, user, data)
    _commit_change(db, user, "period", new_start=None if existing else start)
    return _public(data)


@router.delete("/period/{start_day}")
def remove_period(
    start_day: str, user: User = Depends(writing_owner), db: Session = Depends(get_db)
) -> dict:
    day = _date(start_day)
    removed = (
        db.query(CyclePeriod)
        .filter(CyclePeriod.user_id == user.id, CyclePeriod.start_day == day)
        .delete()
    )
    if not removed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Não havia registro nesse dia")
    db.flush()
    data = _analysis(_periods(db, user), today())
    _store_prediction(db, user, data)
    _commit_change(db, user, "period")
    return _public(data)


def history_reader(user: User = Depends(current_user), db: Session = Depends(get_db)) -> User:
    person = owner(db)
    if person is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Ninguém registra ciclo")
    privacy = settings_store.get(db, "cycle_privacy")
    if person.id != user.id and privacy["share"] != "completo":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "O ciclo está privado")
    return person


@router.get("/periods")
def list_periods(
    before: str | None = None, limit: int = Query(24, ge=1, le=100),
    person: User = Depends(history_reader), db: Session = Depends(get_db),
) -> dict:
    query = db.query(CyclePeriod).filter_by(user_id=person.id)
    if before is not None:
        query = query.filter(CyclePeriod.start_day < _date(before))
    rows = query.order_by(CyclePeriod.start_day.desc()).limit(limit + 1).all()
    page = rows[:limit]
    return {
        "items": [{"start_day": iso_day(r.start_day), "end_day": iso_day(r.end_day)} for r in page],
        "next_before": iso_day(page[-1].start_day) if len(rows) > limit else None,
    }


# ------------------------------------------------------------------ registro do dia
def _find_day(db: Session, person: User, day) -> CycleDay | None:
    return (
        db.query(CycleDay)
        .filter(CycleDay.user_id == person.id, CycleDay.day == day)
        .first()
    )


def _day_out(row: CycleDay | None) -> dict | None:
    if row is None:
        return None
    return {
        "day": iso_day(row.day),
        "flow": row.flow,
        "symptoms": row.symptoms or [],
        "mood": row.mood,
        "energy": row.energy,
        "notes": row.notes,
        "updated_at": moment_iso(row.updated_at),
    }


@router.get("/day/{day}")
def get_day(day: str, person: User = Depends(history_reader), db: Session = Depends(get_db)) -> dict:
    parsed = _date(day)
    return {"day": iso_day(parsed), "log": _day_out(_find_day(db, person, parsed))}


@router.put("/day/{day}")
def save_day(
    day: str,
    payload: DayIn,
    user: User = Depends(writing_owner),
    db: Session = Depends(get_db),
) -> dict:
    parsed = _date(day)
    if parsed > today():
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Não dá pra registrar no futuro")

    valid_flow = {f["code"] for f in cycle_science.FLOW_LEVELS}
    if payload.flow is not None and payload.flow not in valid_flow:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Fluxo inválido")
    if payload.symptoms is not None:
        unknown = set(payload.symptoms) - set(cycle_science.SYMPTOMS)
        if unknown:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, f"Sintoma desconhecido: {', '.join(sorted(unknown))}"
            )
    if payload.mood is not None and payload.mood and payload.mood not in cycle_science.MOODS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Humor inválido")

    cleared = {"flow": "none", "symptoms": [], "mood": "", "notes": "", "energy": None}
    changes = payload.model_dump(exclude_unset=True, exclude={"expected"})
    for field, value in changes.items():
        if value is None:
            changes[field] = cleared[field]

    row = _find_day(db, user, parsed)
    if payload.expected is not None:
        originals = payload.expected.model_dump(exclude_unset=True)
        if originals.keys() != changes.keys():
            raise HTTPException(422, "expected deve conter os valores originais dos campos enviados")
        # writing_owner mantém o lock desde antes da leitura até o commit.
        for field, original in originals.items():
            current = getattr(row, field) if row is not None else cleared[field]
            original = cleared[field] if original is None else original
            if current != original and current != changes[field]:
                raise HTTPException(409, "Esse campo mudou em outra edição")

    if row is None:
        row = CycleDay(user_id=user.id, day=parsed)
        db.add(row)
    elif all(getattr(row, field) == value for field, value in changes.items()):
        return {"ok": True, "log": _day_out(row)}
    for field, value in changes.items():
        setattr(row, field, value)
    db.flush()
    result = _day_out(row)
    _commit_change(db, user, "day")
    return {"ok": True, "log": result}


@router.delete("/day/{day}")
def remove_day(day: str, user: User = Depends(writing_owner), db: Session = Depends(get_db)) -> dict:
    row = _find_day(db, user, _date(day))
    if row is None:
        raise HTTPException(404, "Não havia registro nesse dia")
    db.delete(row)
    _commit_change(db, user, "day")
    return {"ok": True}


@router.get("/calendar")
def calendar(
    start: str,
    end: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    """Os dias entre duas datas, cada um com a fase e o que houver registrado.

    Uma chamada só monta o mês inteiro — o calendário não faz uma requisição por
    dia, que no celular seria lento e caro.
    """
    person = owner(db)
    if person is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Ninguém registra ciclo")
    privacy = settings_store.get(db, "cycle_privacy")
    is_owner = person.id == user.id
    if not is_owner and privacy["share"] not in ("completo", "resumo"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "O ciclo está privado")

    from_day = _date(start)
    to_day = _date(end)
    if to_day < from_day:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Intervalo inválido")
    if (to_day - from_day).days > 400:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Intervalo grande demais")

    periods = _periods(db, person)
    reference_day = today()
    data = _analysis(periods, reference_day)
    period_days = set()
    starts = set()
    logs = {}
    if is_owner or privacy["share"] == "completo":
        for row in periods:
            starts.add(row.start_day)
            finish = row.end_day or min(reference_day, row.start_day + timedelta(days=OPEN_PERIOD_DAYS - 1))
            first, last = max(row.start_day, from_day), min(finish, to_day)
            period_days.update(first + timedelta(days=i) for i in range((last - first).days + 1))
        rows = (
            db.query(CycleDay)
            .filter(CycleDay.user_id == person.id, CycleDay.day >= from_day, CycleDay.day <= to_day)
            .all()
        )
        logs = {r.day: r for r in rows}

    fertile_start = data["fertile_start"]
    fertile_end = data["fertile_end"]
    predicted = data["predicted_next_start"]
    period_length = int(data["period_length"] or 5)

    days = []
    for offset in range((to_day - from_day).days + 1):
        cursor = from_day + timedelta(days=offset)
        marks = []
        if cursor in period_days:
            marks.append("menstruacao")
        if cursor in starts:
            marks.append("inicio")
        if fertile_start and fertile_start <= cursor <= fertile_end:
            marks.append("fertil")
        if data["ovulation_day"] and cursor == data["ovulation_day"]:
            marks.append("ovulacao")
        if predicted and predicted <= cursor < predicted + timedelta(days=period_length):
            marks.append("previsto")
        log = logs.get(cursor)
        days.append(
            {
                "day": iso_day(cursor),
                "marks": marks,
                "flow": log.flow if log else None,
                "has_log": log is not None,
            }
        )

    return {"days": days, "is_owner": is_owner, "privacy": privacy["share"]}


# ------------------------------------------------------------------ privacidade
@router.put("/privacy")
def set_privacy(
    payload: PrivacyIn, user: User = Depends(writing_owner), db: Session = Depends(get_db)
) -> dict:
    if payload.share not in PRIVACY_LEVELS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Opção inválida")
    result = settings_store.put(db, "cycle_privacy", {"share": payload.share})
    _commit_change(db, user, "privacy")
    return result
