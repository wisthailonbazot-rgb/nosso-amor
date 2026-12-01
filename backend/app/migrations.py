"""Migracao leve: adiciona coluna nova que apareceu no modelo.

`create_all` cria tabela que nao existe, mas nao mexe em tabela que ja existe. Como
este app vai crescer modulo a modulo, coluna nova em tabela velha e o caso comum —
e sem isso o deploy quebraria com "column does not exist".

O que ela faz: compara o modelo com o banco e roda ALTER TABLE ADD COLUMN pro que
falta. O que ela NAO faz, de proposito: remover coluna, mudar tipo, renomear. Isso
apaga dado, entao continua sendo decisao manual.
"""

from __future__ import annotations

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

from .db import Base


def _sql_type(column, dialect) -> str:
    return column.type.compile(dialect=dialect)


def _default_clause(column) -> str:
    """Coluna nova em tabela com dado precisa de valor pras linhas que ja existem."""
    if column.nullable:
        return ""
    default = column.default
    if default is not None and getattr(default, "is_scalar", False):
        value = default.arg
        if isinstance(value, bool):
            return f" DEFAULT {'true' if value else 'false'}"
        if isinstance(value, (int, float)):
            return f" DEFAULT {value}"
        if isinstance(value, str):
            escaped = value.replace("'", "''")
            return f" DEFAULT '{escaped}'"
    return " DEFAULT NULL"


def _advance_pet_sequence(conn) -> bool:
    # Aguarda também sessões que já escolheram o pet com SELECT FOR UPDATE.
    conn.exec_driver_sql("LOCK TABLE pet IN EXCLUSIVE MODE")
    highest = conn.exec_driver_sql("SELECT max(id) FROM pet").scalar_one()
    if highest is None:
        return False
    # O PostgreSQL devolve o identificador qualificado e escapado da sequência
    # pertencente à coluna, inclusive se alguém a renomeou.
    sequence = conn.exec_driver_sql("SELECT pg_get_serial_sequence('pet', 'id')").scalar_one()
    if sequence is None:
        return False
    behind = text(f"SELECT last_value < :highest OR (last_value = :highest AND NOT is_called) FROM {sequence}")
    if not conn.scalar(behind, {"highest": highest}):
        return False

    # A trava da tabela cobre INSERT. Um cliente também pode reservar nextval
    # diretamente. Reaplicar o CACHE atual trava a sequência até o commit sem
    # consumir um ID. Confira o valor de novo depois de obter essa trava.
    cache = conn.scalar(text("SELECT seqcache FROM pg_sequence WHERE seqrelid = CAST(:seq AS regclass)"),
                        {"seq": sequence})
    conn.exec_driver_sql(f"ALTER SEQUENCE {sequence} CACHE {cache}")
    if not conn.scalar(behind, {"highest": highest}):
        return False
    conn.execute(text("SELECT setval(CAST(:seq AS regclass), :highest, true)"),
                 {"seq": sequence, "highest": highest})
    return True


def run(engine: Engine) -> list[str]:
    inspector = inspect(engine)
    applied: list[str] = []
    existing_tables = set(inspector.get_table_names())

    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue  # create_all cuida das novas
            have = {c["name"] for c in inspector.get_columns(table.name)}
            if table.name == "album_pages":
                # O esquema anterior não guardava o autor. Nunca atribua uma folha
                # antiga ao primeiro perfil que a abrir. DDL e backfill são atômicos.
                if "owner_id" not in have:
                    conn.exec_driver_sql("ALTER TABLE album_pages ADD COLUMN owner_id INTEGER "
                                         "REFERENCES users(id) ON DELETE CASCADE")
                    have.add("owner_id")
                    applied.append("album_pages.owner_id")
                if "shared" not in have:
                    conn.exec_driver_sql("ALTER TABLE album_pages ADD COLUMN shared BOOLEAN NOT NULL DEFAULT FALSE")
                    have.add("shared")
                    applied.append("album_pages.shared")
                conn.exec_driver_sql("UPDATE album_pages SET shared=TRUE WHERE owner_id IS NULL AND shared=FALSE")
            for column in table.columns:
                if column.name in have:
                    continue
                ddl = (
                    f'ALTER TABLE "{table.name}" '
                    f'ADD COLUMN "{column.name}" {_sql_type(column, engine.dialect)}'
                    f"{_default_clause(column)}"
                )
                conn.execute(text(ddl))
                applied.append(f"{table.name}.{column.name}")
        if engine.dialect.name == "postgresql" and "pet" in existing_tables and _advance_pet_sequence(conn):
            applied.append("sequência de pet.id")
    return applied
