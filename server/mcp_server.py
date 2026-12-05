"""MCP tools for a remote client. Streamable HTTP at /mcp."""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from server import db

mcp = MCPServer(
    "Drawer stock",
    instructions=(
        "Daniel's parts drawers. list_drawers and get_drawer show stock. "
        "search_parts finds a component. add_part puts a new component in a drawer. "
        "update_part changes a part's name, value, quantity, notes, photo, link, or drawer. "
        "checkout_part takes parts for a build (with a project name) or a prototype. "
        "return_part puts parts back. "
        "create_drawer adds a drawer by the number on the front. "
        "update_drawer changes a drawer's label or notes. "
        "delete_drawer removes a drawer and the parts in it; usage history is kept. "
        "reset_usage deletes usage history (all of it, or for one drawer and/or part) without changing stock quantities."
    ),
)


def _conn():
    return db.connect()


@mcp.tool()
def list_drawers() -> list[dict]:
    """List every drawer with its number, label, and how many different parts are in it."""
    with _conn() as conn:
        return db.list_drawers(conn)


@mcp.tool()
def get_drawer(number: str) -> dict:
    """Return one drawer, including each part's name, value, quantity, photo, and Digi-Key link."""
    with _conn() as conn:
        return db.get_drawer(conn, number)


@mcp.tool()
def search_parts(search: str = "") -> list[dict]:
    """Find parts by name, value, or drawer. An empty search returns the whole bench."""
    with _conn() as conn:
        return db.search_parts(conn, search)


@mcp.tool()
def add_part(
    drawer_number: str,
    name: str,
    value: str,
    qty: int,
    photo_url: str = "",
    digikey_url: str = "",
) -> dict:
    """Add a component to a drawer. qty is how many are going in. photo_url and digikey_url are optional."""
    with _conn() as conn:
        return db.add_part(
            conn,
            drawer_number,
            name,
            value,
            qty,
            photo_url=photo_url,
            digikey_url=digikey_url,
        )


@mcp.tool()
def update_part(
    part_id: int,
    name: str | None = None,
    value: str | None = None,
    qty: int | None = None,
    notes: str | None = None,
    photo_url: str | None = None,
    digikey_url: str | None = None,
    drawer_number: str | None = None,
) -> dict:
    """Update an existing part. Only the fields you pass are changed."""
    with _conn() as conn:
        try:
            return db.update_part(
                conn,
                part_id,
                name=name,
                value=value,
                qty=qty,
                notes=notes,
                photo_url=photo_url,
                digikey_url=digikey_url,
                drawer_number=drawer_number,
            )
        except db.InventoryError as exc:
            raise ToolError(exc.message) from exc


@mcp.tool()
def checkout_part(part_id: int, qty: int, purpose: str, project_name: str = "") -> dict:
    """Take parts out of stock. purpose is 'build' (project_name required) or 'prototype'."""
    with _conn() as conn:
        return db.checkout_part(conn, part_id, qty, purpose, project_name)


@mcp.tool()
def return_part(part_id: int, qty: int) -> dict:
    """Put parts back into the drawer and record the return."""
    with _conn() as conn:
        return db.return_part(conn, part_id, qty)


@mcp.tool()
def create_drawer(number: str, label: str = "") -> dict:
    """Create a drawer with the number on the front. label is optional."""
    with _conn() as conn:
        try:
            return db.create_drawer(conn, number, label)
        except db.InventoryError as exc:
            raise ToolError(exc.message) from exc



@mcp.tool()
def update_drawer(number: str, label: str | None = None, notes: str | None = None) -> dict:
    """Update a drawer's label or notes. Only the fields you pass are changed."""
    with _conn() as conn:
        try:
            return db.update_drawer(conn, number, label, notes)
        except db.InventoryError as exc:
            raise ToolError(exc.message) from exc


@mcp.tool()
def delete_drawer(number: str) -> dict:
    """Delete a drawer and the parts in it. Usage history is kept, with the drawer link cleared."""
    with _conn() as conn:
        try:
            drawer = db.get_drawer(conn, number)
        except db.InventoryError as exc:
            raise ToolError(exc.message) from exc
        parts_deleted = len(drawer["parts"])
        db.delete_drawer(conn, number)
        return {"deleted": True, "number": drawer["number"], "parts_deleted": parts_deleted}

@mcp.tool()
def reset_usage(drawer_number: str | None = None, part_id: int | None = None) -> dict:
    """Reset usage history. With no arguments, clears all usage. Optionally scope to a drawer and/or part. Does not change part quantities."""
    with _conn() as conn:
        try:
            return db.reset_usage(conn, drawer_number, part_id)
        except db.InventoryError as exc:
            raise ToolError(exc.message) from exc


