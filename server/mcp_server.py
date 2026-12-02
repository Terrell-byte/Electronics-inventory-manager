"""MCP tools for a remote client such as Richard. Streamable HTTP at /mcp."""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer

from server import db

mcp = MCPServer(
    "Drawer stock",
    instructions=(
        "Daniel's parts drawers. list_drawers and get_drawer show stock. "
        "search_parts finds a component. add_part puts a new component in a drawer. "
        "checkout_part takes parts for a build (with a project name) or a prototype. "
        "return_part puts parts back."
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
def checkout_part(part_id: int, qty: int, purpose: str, project_name: str = "") -> dict:
    """Take parts out of stock. purpose is 'build' (project_name required) or 'prototype'."""
    with _conn() as conn:
        return db.checkout_part(conn, part_id, qty, purpose, project_name)


@mcp.tool()
def return_part(part_id: int, qty: int) -> dict:
    """Put parts back into the drawer and record the return."""
    with _conn() as conn:
        return db.return_part(conn, part_id, qty)
