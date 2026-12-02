"""SQLite storage for drawers, parts, and the usage log."""

from __future__ import annotations

import os
import sqlite3
from datetime import datetime, timezone
from typing import Any


class InventoryError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def db_path() -> str:
    data_dir = os.environ.get("DATA_DIR", os.path.join(os.getcwd(), "data"))
    os.makedirs(data_dir, exist_ok=True)
    return os.path.join(data_dir, "inventory.db")


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(db_path(), timeout=5)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def init_db() -> None:
    with connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS drawers (
              id INTEGER PRIMARY KEY,
              number TEXT NOT NULL COLLATE NOCASE UNIQUE,
              label TEXT NOT NULL DEFAULT '',
              notes TEXT NOT NULL DEFAULT '',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );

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
            );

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
            );
            """
        )
        count = conn.execute("SELECT COUNT(*) AS n FROM drawers").fetchone()["n"]
        if count == 0:
            from server.seed import seed

            seed(conn)


def _part(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "value": row["value"],
        "qty": row["quantity"],
        "notes": row["notes"],
        "photo": row["photo_url"],
        "attribution": row["attribution"],
        "sourceUrl": row["digikey_url"],
        "drawerId": row["drawer_id"],
    }


def _usage(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "partId": row["part_id"],
        "partName": row["part_name"],
        "partValue": row["part_value"],
        "drawerNumber": row["drawer_number"],
        "qty": row["qty"],
        "action": row["action"],
        "purpose": row["purpose"],
        "projectName": row["project_name"],
        "at": row["created_at"],
    }


def list_drawers(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT d.id, d.number, d.label, d.notes,
               (SELECT COUNT(*) FROM parts p WHERE p.drawer_id = d.id) AS part_count
        FROM drawers d
        ORDER BY d.number COLLATE NOCASE
        """
    ).fetchall()
    return [
        {
            "id": row["id"],
            "number": row["number"],
            "label": row["label"],
            "notes": row["notes"],
            "partCount": row["part_count"],
        }
        for row in rows
    ]


def get_drawer(conn: sqlite3.Connection, number: str) -> dict[str, Any]:
    drawer = conn.execute(
        "SELECT id, number, label, notes FROM drawers WHERE number = ? COLLATE NOCASE",
        (number,),
    ).fetchone()
    if drawer is None:
        raise InventoryError(f"No drawer {number}.", 404)
    parts = conn.execute(
        "SELECT * FROM parts WHERE drawer_id = ? ORDER BY id",
        (drawer["id"],),
    ).fetchall()
    usage = conn.execute(
        """
        SELECT * FROM usage_log
        WHERE drawer_number = ? COLLATE NOCASE
        ORDER BY created_at DESC, id DESC
        """,
        (drawer["number"],),
    ).fetchall()
    return {
        "id": drawer["id"],
        "number": drawer["number"],
        "label": drawer["label"],
        "notes": drawer["notes"],
        "parts": [_part(row) for row in parts],
        "usage": [_usage(row) for row in usage],
    }


def create_drawer(conn: sqlite3.Connection, number: str, label: str, notes: str = "") -> dict[str, Any]:
    code = number.strip()
    if not code:
        raise InventoryError("Enter the number on the drawer.")
    if len(code) > 16:
        raise InventoryError("Use a drawer number of 16 characters or fewer.")
    if not all(ch.isalnum() or ch in "._-" for ch in code):
        raise InventoryError("Use letters, numbers, dots, or hyphens.")
    name = label.strip()
    if len(name) > 60:
        raise InventoryError("Use a shorter label.")
    stamp = now_iso()
    try:
        cur = conn.execute(
            "INSERT INTO drawers (number, label, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (code, name, notes.strip(), stamp, stamp),
        )
    except sqlite3.IntegrityError as exc:
        raise InventoryError(f"Drawer {code} already exists.", 409) from exc
    conn.commit()
    return {"id": cur.lastrowid, "number": code, "label": name, "notes": notes.strip(), "partCount": 0}


def update_drawer(conn: sqlite3.Connection, number: str, label: str | None, notes: str | None) -> dict[str, Any]:
    current = get_drawer(conn, number)
    new_label = current["label"] if label is None else label.strip()
    new_notes = current["notes"] if notes is None else notes.strip()
    if len(new_label) > 60:
        raise InventoryError("Use a shorter label.")
    conn.execute(
        "UPDATE drawers SET label = ?, notes = ?, updated_at = ? WHERE id = ?",
        (new_label, new_notes, now_iso(), current["id"]),
    )
    conn.commit()
    return get_drawer(conn, current["number"])


def delete_drawer(conn: sqlite3.Connection, number: str) -> None:
    current = get_drawer(conn, number)
    conn.execute("DELETE FROM drawers WHERE id = ?", (current["id"],))
    conn.commit()


def _require_text(raw: str, empty: str, limit: int, too_long: str) -> str:
    text = (raw or "").strip()
    if not text:
        raise InventoryError(empty)
    if len(text) > limit:
        raise InventoryError(too_long)
    return text


def _parse_qty(raw: Any, message: str) -> int:
    text = str(raw if raw is not None else "").strip()
    if not text.isdigit():
        raise InventoryError(message)
    count = int(text)
    if text != str(count) or count < 1 or count > 999999:
        raise InventoryError(message)
    return count


def search_parts(conn: sqlite3.Connection, search: str = "") -> list[dict[str, Any]]:
    query = search.strip()
    sql = """
        SELECT p.*, d.number AS drawer_number, d.label AS drawer_label
        FROM parts p
        JOIN drawers d ON d.id = p.drawer_id
    """
    params: tuple[Any, ...] = ()
    if query:
        like = f"%{query}%"
        sql += """
            WHERE p.name LIKE ? OR p.value LIKE ? OR p.notes LIKE ?
               OR d.number LIKE ? OR d.label LIKE ?
        """
        params = (like, like, like, like, like)
    sql += " ORDER BY d.number COLLATE NOCASE, p.name COLLATE NOCASE"
    rows = conn.execute(sql, params).fetchall()
    parts = []
    for row in rows:
        part = _part(row)
        part["drawerNumber"] = row["drawer_number"]
        part["drawerLabel"] = row["drawer_label"]
        parts.append(part)
    return parts


def add_part(
    conn: sqlite3.Connection,
    drawer_number: str,
    name: str,
    value: str,
    qty: Any,
    photo_url: str = "",
    digikey_url: str = "",
    attribution: str = "",
    notes: str = "",
) -> dict[str, Any]:
    drawer = conn.execute(
        "SELECT id, number FROM drawers WHERE number = ? COLLATE NOCASE",
        (drawer_number,),
    ).fetchone()
    if drawer is None:
        raise InventoryError("That drawer is no longer on the bench.", 404)
    part_name = _require_text(name, "Enter a name for this part.", 80, "Use a shorter part name.")
    part_value = _require_text(value, "Enter a value or part number.", 80, "Use a shorter value.")
    count = _parse_qty(qty, "Enter how many are in the drawer.")
    stamp = now_iso()
    cur = conn.execute(
        """
        INSERT INTO parts (
          drawer_id, name, value, quantity, notes, photo_url, digikey_url, attribution, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            drawer["id"],
            part_name,
            part_value,
            count,
            notes.strip(),
            (photo_url or "").strip(),
            (digikey_url or "").strip(),
            (attribution or "").strip()[:180],
            stamp,
            stamp,
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM parts WHERE id = ?", (cur.lastrowid,)).fetchone()
    part = _part(row)
    part["drawerNumber"] = drawer["number"]
    return part


def checkout_part(
    conn: sqlite3.Connection,
    part_id: int,
    qty: Any,
    purpose: str,
    project_name: str = "",
) -> dict[str, Any]:
    if purpose not in ("build", "prototype"):
        raise InventoryError("Purpose must be build or prototype.")
    count = _parse_qty(qty, "Enter how many to take.")
    project = (project_name or "").strip()
    if purpose == "build":
        project = _require_text(project, "Name the build these parts are for.", 80, "Use a shorter project name.")
    else:
        project = ""
    located = _lock_part(conn, part_id)
    if count > located["quantity"]:
        left = located["quantity"]
        noun = "1 left" if left == 1 else f"{left} left"
        raise InventoryError(f"Only {noun} in drawer {located['drawer_number']}.")
    conn.execute(
        "UPDATE parts SET quantity = quantity - ?, updated_at = ? WHERE id = ?",
        (count, now_iso(), part_id),
    )
    entry = _log(
        conn,
        located,
        qty=count,
        action="out",
        purpose=purpose,
        project_name=project,
    )
    conn.commit()
    row = conn.execute("SELECT * FROM parts WHERE id = ?", (part_id,)).fetchone()
    return {"part": _part(row), "entry": entry}


def return_part(conn: sqlite3.Connection, part_id: int, qty: Any) -> dict[str, Any]:
    count = _parse_qty(qty, "Enter how many to put back.")
    located = _lock_part(conn, part_id)
    conn.execute(
        "UPDATE parts SET quantity = quantity + ?, updated_at = ? WHERE id = ?",
        (count, now_iso(), part_id),
    )
    entry = _log(conn, located, qty=count, action="in", purpose="return", project_name="")
    conn.commit()
    row = conn.execute("SELECT * FROM parts WHERE id = ?", (part_id,)).fetchone()
    return {"part": _part(row), "entry": entry}


def list_usage(conn: sqlite3.Connection, limit: int = 200) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM usage_log ORDER BY created_at DESC, id DESC LIMIT ?",
        (max(1, min(limit, 500)),),
    ).fetchall()
    return [_usage(row) for row in rows]


def _lock_part(conn: sqlite3.Connection, part_id: int) -> sqlite3.Row:
    row = conn.execute(
        """
        SELECT p.*, d.number AS drawer_number
        FROM parts p JOIN drawers d ON d.id = p.drawer_id
        WHERE p.id = ?
        """,
        (part_id,),
    ).fetchone()
    if row is None:
        raise InventoryError("That part is no longer in the drawer.", 404)
    return row


def _log(
    conn: sqlite3.Connection,
    part: sqlite3.Row,
    *,
    qty: int,
    action: str,
    purpose: str,
    project_name: str,
) -> dict[str, Any]:
    stamp = now_iso()
    cur = conn.execute(
        """
        INSERT INTO usage_log (
          part_id, drawer_id, part_name, part_value, drawer_number,
          qty, action, purpose, project_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            part["id"],
            part["drawer_id"],
            part["name"],
            part["value"],
            part["drawer_number"],
            qty,
            action,
            purpose,
            project_name,
            stamp,
        ),
    )
    row = conn.execute("SELECT * FROM usage_log WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _usage(row)
