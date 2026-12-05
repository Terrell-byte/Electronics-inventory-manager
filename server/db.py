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


def seed_enabled() -> bool:
    return os.environ.get("INVENTORY_SEED", "1").strip() != "0"


def init_db() -> None:
    with connect() as conn:
        from server.migrations import apply_migrations

        fresh = apply_migrations(conn)
        if fresh and seed_enabled():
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



def drawer_sort_key(number: str) -> tuple:
    """Numeric drawers first (1, 2, 10), then any non-numeric numbers as text."""
    text = "" if number is None else str(number)
    if text.isdigit():
        return (0, int(text), text.casefold())
    return (1, 0, text.casefold())


def list_drawers(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT d.id, d.number, d.label, d.notes,
               (SELECT COUNT(*) FROM parts p WHERE p.drawer_id = d.id) AS part_count
        FROM drawers d
        ORDER BY d.number COLLATE NOCASE
        """
    ).fetchall()
    items = [
        {
            "id": row["id"],
            "number": row["number"],
            "label": row["label"],
            "notes": row["notes"],
            "partCount": row["part_count"],
        }
        for row in rows
    ]
    items.sort(key=lambda item: drawer_sort_key(item["number"]))
    return items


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


def _parse_stock_qty(raw: Any) -> int:
    text = str(raw if raw is not None else "").strip()
    if text.startswith("-") and text[1:].isdigit():
        raise InventoryError("Quantity cannot be negative.")
    if not text.isdigit():
        raise InventoryError("Enter how many are in the drawer.")
    count = int(text)
    if text != str(count) or count > 999999:
        raise InventoryError("Enter how many are in the drawer.")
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


_FIELD_ALIASES = {
    "photo": "photo_url",
    "sourceUrl": "digikey_url",
    "source_url": "digikey_url",
    "drawerNumber": "drawer_number",
    "quantity": "qty",
}


def get_part(conn: sqlite3.Connection, part_id: int) -> dict[str, Any]:
    row = conn.execute(
        """
        SELECT p.*, d.number AS drawer_number, d.label AS drawer_label
        FROM parts p JOIN drawers d ON d.id = p.drawer_id
        WHERE p.id = ?
        """,
        (part_id,),
    ).fetchone()
    if row is None:
        raise InventoryError("That part is no longer in the drawer.", 404)
    part = _part(row)
    part["drawerNumber"] = row["drawer_number"]
    part["drawerLabel"] = row["drawer_label"]
    return part


def update_part(conn: sqlite3.Connection, part_id: int, **fields: Any) -> dict[str, Any]:
    """Partially update a part. Omitted or None fields are left unchanged."""
    _lock_part(conn, part_id)

    normalized: dict[str, Any] = {}
    for key, value in fields.items():
        if value is None:
            continue
        dest = _FIELD_ALIASES.get(key, key)
        if key in _FIELD_ALIASES and dest in normalized:
            continue
        normalized[dest] = value
    changes = normalized

    assignments: list[str] = []
    params: list[Any] = []

    if "name" in changes:
        assignments.append("name = ?")
        params.append(_require_text(changes["name"], "Enter a name for this part.", 80, "Use a shorter part name."))
    if "value" in changes:
        assignments.append("value = ?")
        params.append(_require_text(changes["value"], "Enter a value or part number.", 80, "Use a shorter value."))
    if "qty" in changes:
        assignments.append("quantity = ?")
        params.append(_parse_stock_qty(changes["qty"]))
    if "notes" in changes:
        assignments.append("notes = ?")
        params.append(str(changes["notes"]).strip())
    if "photo_url" in changes:
        assignments.append("photo_url = ?")
        params.append(str(changes["photo_url"]).strip())
    if "digikey_url" in changes:
        assignments.append("digikey_url = ?")
        params.append(str(changes["digikey_url"]).strip())
    if "attribution" in changes:
        assignments.append("attribution = ?")
        params.append(str(changes["attribution"]).strip()[:180])
    if "footprint" in changes:
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(parts)")}
        if "footprint" in columns:
            assignments.append("footprint = ?")
            params.append(str(changes["footprint"]).strip())
    if "drawer_number" in changes:
        code = str(changes["drawer_number"]).strip()
        if not code:
            raise InventoryError("Enter the number on the drawer.")
        drawer = conn.execute(
            "SELECT id, number FROM drawers WHERE number = ? COLLATE NOCASE",
            (code,),
        ).fetchone()
        if drawer is None:
            raise InventoryError("That drawer is no longer on the bench.", 404)
        assignments.append("drawer_id = ?")
        params.append(drawer["id"])

    if assignments:
        assignments.append("updated_at = ?")
        params.append(now_iso())
        params.append(part_id)
        conn.execute(f"UPDATE parts SET {', '.join(assignments)} WHERE id = ?", params)
        conn.commit()

    return get_part(conn, part_id)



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



def reset_usage(
    conn: sqlite3.Connection,
    drawer_number: str | None = None,
    part_id: int | None = None,
) -> dict[str, Any]:
    """Delete usage history rows. Part quantities are left untouched.

    With no filters, every usage_log row is removed. drawer_number and part_id
    can be combined to narrow the delete. Unknown drawer or part is an error.
    """
    clauses: list[str] = []
    params: list[Any] = []
    if drawer_number is not None:
        code = drawer_number.strip()
        if not code:
            raise InventoryError("Enter the number on the drawer.")
        get_drawer(conn, code)
        clauses.append("drawer_number = ? COLLATE NOCASE")
        params.append(code)
    if part_id is not None:
        row = conn.execute("SELECT id FROM parts WHERE id = ?", (part_id,)).fetchone()
        if row is None:
            raise InventoryError("That part is no longer in the drawer.", 404)
        clauses.append("part_id = ?")
        params.append(part_id)
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    deleted = conn.execute(f"SELECT COUNT(*) FROM usage_log{where}", params).fetchone()[0]
    conn.execute(f"DELETE FROM usage_log{where}", params)
    conn.commit()
    return {"deleted": int(deleted)}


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
