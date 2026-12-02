"""Plain-Python SQLite migrations. Additive only; never drop or rebuild tables."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone

import sqlite3

MigrationFn = Callable[[sqlite3.Connection], None]


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _ensure_migrations_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT,
          applied_at TEXT
        )
        """
    )
    conn.commit()


def apply_0001_initial_schema(conn: sqlite3.Connection) -> None:
    """Current app schema. IF NOT EXISTS makes this a no-op on existing databases."""
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS drawers (
          id INTEGER PRIMARY KEY,
          number TEXT NOT NULL COLLATE NOCASE UNIQUE,
          label TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS parts (
          id INTEGER PRIMARY KEY,
          drawer_id INTEGER NOT NULL REFERENCES drawers(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          value TEXT NOT NULL DEFAULT '',
          quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
          notes TEXT NOT NULL DEFAULT '',
          photo_url TEXT NOT NULL DEFAULT '',
          digikey_url TEXT NOT NULL DEFAULT '',
          attribution TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS usage_log (
          id INTEGER PRIMARY KEY,
          part_id INTEGER REFERENCES parts(id) ON DELETE SET NULL,
          drawer_id INTEGER REFERENCES drawers(id) ON DELETE SET NULL,
          part_name TEXT NOT NULL,
          part_value TEXT NOT NULL DEFAULT '',
          drawer_number TEXT NOT NULL,
          qty INTEGER NOT NULL CHECK (qty > 0),
          action TEXT NOT NULL CHECK (action IN ('out', 'in')),
          purpose TEXT NOT NULL CHECK (purpose IN ('build', 'prototype', 'return')),
          project_name TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          CHECK (
            (action = 'out' AND purpose IN ('build', 'prototype'))
            OR (action = 'in' AND purpose = 'return')
          )
        )
        """
    )


def apply_0002_add_parts_footprint(conn: sqlite3.Connection) -> None:
    """Add parts.footprint if missing. Existing rows get the empty default."""
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(parts)")}
    if "footprint" not in columns:
        conn.execute("ALTER TABLE parts ADD COLUMN footprint TEXT NOT NULL DEFAULT ''")


MIGRATIONS: list[tuple[int, str, MigrationFn]] = [
    (1, "0001_initial_schema", apply_0001_initial_schema),
    (2, "0002_add_parts_footprint", apply_0002_add_parts_footprint),
]


def _table_exists(conn: sqlite3.Connection, name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        (name,),
    ).fetchone()
    return row is not None


def apply_migrations(conn: sqlite3.Connection) -> bool:
    """Apply pending migrations in version order. Already-applied versions are skipped.

    Returns True if this was a brand-new database: neither schema_migrations nor
    drawers existed before migrations ran. Callers may seed only in that case.
    """
    fresh = not _table_exists(conn, "schema_migrations") and not _table_exists(conn, "drawers")
    _ensure_migrations_table(conn)
    applied = {
        row["version"] for row in conn.execute("SELECT version FROM schema_migrations")
    }
    for version, name, apply in MIGRATIONS:
        if version in applied:
            continue
        try:
            apply(conn)
            conn.execute(
                "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                (version, name, _now()),
            )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
    return fresh
