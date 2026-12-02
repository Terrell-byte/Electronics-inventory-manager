import sqlite3

from server import db
from server.migrations import MIGRATIONS

# The schema as it existed before the migration runner, with no schema_migrations
# table and no parts.footprint column.
LEGACY_SCHEMA = """
CREATE TABLE drawers (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL COLLATE NOCASE UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE parts (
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
);

CREATE TABLE usage_log (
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
);
"""


def _versions(conn: sqlite3.Connection) -> list[int]:
    return [row["version"] for row in conn.execute("SELECT version FROM schema_migrations ORDER BY version")]


def _rows(conn: sqlite3.Connection, sql: str) -> list[tuple]:
    return [tuple(row) for row in conn.execute(sql)]


def test_fresh_db_records_all_migrations(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.delenv("INVENTORY_SEED", raising=False)
    db.init_db()
    with db.connect() as conn:
        assert _versions(conn) == [version for version, _name, _fn in MIGRATIONS]
        names = [row["name"] for row in conn.execute("SELECT name FROM schema_migrations ORDER BY version")]
        assert names == [name for _version, name, _fn in MIGRATIONS]
        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        }
        assert {"drawers", "parts", "usage_log", "schema_migrations"} <= tables
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(parts)")}
        assert "footprint" in columns
        assert conn.execute("SELECT COUNT(*) AS n FROM drawers").fetchone()["n"] > 0


def test_legacy_db_is_migrated_with_data_intact(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    path = tmp_path / "inventory.db"
    raw = sqlite3.connect(path)
    raw.executescript(LEGACY_SCHEMA)
    raw.execute(
        "INSERT INTO drawers (number, label, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        ("99", "Legacy drawer", "keep me", "2024-01-01T00:00:00Z", "2024-01-01T00:00:00Z"),
    )
    drawer_id = raw.execute("SELECT id FROM drawers WHERE number = '99'").fetchone()[0]
    raw.execute(
        """
        INSERT INTO parts (
          drawer_id, name, value, quantity, notes, photo_url, digikey_url, attribution, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (drawer_id, "Legacy LED", "5mm red", 7, "old stock", "", "", "", "2024-01-01T00:00:00Z", "2024-01-01T00:00:00Z"),
    )
    raw.commit()
    raw.close()

    db.init_db()

    with db.connect() as conn:
        assert _versions(conn) == [version for version, _name, _fn in MIGRATIONS]
        drawer = conn.execute("SELECT number, label, notes FROM drawers WHERE number = '99'").fetchone()
        assert tuple(drawer) == ("99", "Legacy drawer", "keep me")
        part = conn.execute("SELECT name, value, quantity, footprint FROM parts WHERE name = 'Legacy LED'").fetchone()
        assert tuple(part) == ("Legacy LED", "5mm red", 7, "")
        # Existing rows were kept; the empty bench seed must not have run.
        assert conn.execute("SELECT COUNT(*) AS n FROM drawers").fetchone()["n"] == 1
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(parts)")}
        assert "footprint" in columns


def test_running_migrations_twice_is_a_noop(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    db.init_db()
    with db.connect() as conn:
        before_migrations = _rows(conn, "SELECT version, name, applied_at FROM schema_migrations ORDER BY version")
        before_drawers = _rows(conn, "SELECT id, number, label FROM drawers ORDER BY id")
        before_parts = _rows(conn, "SELECT id, name, quantity, footprint FROM parts ORDER BY id")
        before_usage = _rows(conn, "SELECT id, part_name, qty, action FROM usage_log ORDER BY id")

    db.init_db()

    with db.connect() as conn:
        assert _rows(conn, "SELECT version, name, applied_at FROM schema_migrations ORDER BY version") == before_migrations
        assert _rows(conn, "SELECT id, number, label FROM drawers ORDER BY id") == before_drawers
        assert _rows(conn, "SELECT id, name, quantity, footprint FROM parts ORDER BY id") == before_parts
        assert _rows(conn, "SELECT id, part_name, qty, action FROM usage_log ORDER BY id") == before_usage


def test_emptied_existing_db_is_not_reseeded(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.delenv("INVENTORY_SEED", raising=False)
    db.init_db()
    with db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM drawers").fetchone()["n"] > 0
        conn.execute("DELETE FROM drawers")
        conn.commit()
        assert conn.execute("SELECT COUNT(*) AS n FROM drawers").fetchone()["n"] == 0
        assert _versions(conn)

    db.init_db()

    with db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM drawers").fetchone()["n"] == 0
        assert conn.execute("SELECT COUNT(*) AS n FROM parts").fetchone()["n"] == 0


def test_creating_drawer_1_after_deleting_it_succeeds(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.delenv("INVENTORY_SEED", raising=False)
    db.init_db()
    with db.connect() as conn:
        db.delete_drawer(conn, "1")
        conn.commit()

    db.init_db()

    with db.connect() as conn:
        created = db.create_drawer(conn, "1", "Mine")
        assert created["number"] == "1"
        assert created["label"] == "Mine"
        row = conn.execute("SELECT number, label FROM drawers WHERE number = '1'").fetchone()
        assert tuple(row) == ("1", "Mine")


def test_inventory_seed_zero_skips_sample_data(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("INVENTORY_SEED", "0")
    db.init_db()
    with db.connect() as conn:
        assert _versions(conn) == [version for version, _name, _fn in MIGRATIONS]
        assert conn.execute("SELECT COUNT(*) AS n FROM drawers").fetchone()["n"] == 0

