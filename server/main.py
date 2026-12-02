"""Drawer stock HTTP API, phone UI, and MCP endpoint."""

from __future__ import annotations

import hmac
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from server import db
from server.mcp_server import mcp
from server.photos import suggest_photo

TOKEN_ENV = "INVENTORY_API_TOKEN"
MCP_TOKEN_ENV = "INVENTORY_MCP_TOKEN"
UI_COOKIE = "inventory_ui"
FRONTEND = Path(__file__).resolve().parent.parent / "frontend"

def build_mcp_app():
    # A new session manager is required each time the process starts the app.
    # The SDK refuses to run the same manager twice.
    return mcp.streamable_http_app(
        streamable_http_path="/",
        stateless_http=True,
        json_response=True,
        host="0.0.0.0",
    )


_mcp_app = {"asgi": None}


def token() -> str:
    return os.environ.get(TOKEN_ENV, "").strip()


def mcp_token() -> str:
    return os.environ.get(MCP_TOKEN_ENV, "").strip()


def require_token() -> str:
    value = token()
    if not value:
        raise RuntimeError(
            "INVENTORY_API_TOKEN is not set. Copy .env.example to .env, set a long random token, and start again."
        )
    return value


def _bearer_value(request: Request) -> str:
    header = request.headers.get("authorization", "")
    prefix = "Bearer "
    if header.startswith(prefix):
        return header[len(prefix):]
    return ""


def _digest_equals(provided: str, expected: str) -> bool:
    if not provided or not expected:
        return False
    return hmac.compare_digest(provided, expected)


def bearer_ok(request: Request) -> bool:
    return _digest_equals(_bearer_value(request), token())


def mcp_bearer_ok(request: Request) -> bool:
    # A dedicated MCP token, when set, is the only secret that unlocks /mcp.
    # Otherwise /mcp uses the same bearer token as the HTTP API.
    expected = mcp_token() or token()
    return _digest_equals(_bearer_value(request), expected)


def ui_cookie_ok(request: Request) -> bool:
    return _digest_equals(request.cookies.get(UI_COOKIE, ""), token())


class DrawerIn(BaseModel):
    number: str
    label: str = ""
    notes: str = ""


class DrawerPatch(BaseModel):
    label: str | None = None
    notes: str | None = None


class PartIn(BaseModel):
    name: str
    value: str
    qty: int | str
    photo: str = ""
    attribution: str = ""
    sourceUrl: str = ""
    notes: str = ""


class PartPatch(BaseModel):
    name: str | None = None
    value: str | None = None
    qty: int | str | None = None
    notes: str | None = None
    photo: str | None = None
    photo_url: str | None = None
    sourceUrl: str | None = None
    digikey_url: str | None = None
    attribution: str | None = None
    footprint: str | None = None
    drawer_number: str | None = None
    drawerNumber: str | None = None


class CheckoutIn(BaseModel):
    qty: int | str
    purpose: str = "build"
    projectName: str = ""


class ReturnIn(BaseModel):
    qty: int | str


@asynccontextmanager
async def lifespan(app: FastAPI):
    require_token()
    db.init_db()
    mcp_asgi = build_mcp_app()
    _mcp_app["asgi"] = mcp_asgi
    async with mcp_asgi.router.lifespan_context(mcp_asgi):
        yield
    _mcp_app["asgi"] = None


class McpGateway:
    """Forward /mcp to the live Streamable HTTP app."""

    async def __call__(self, scope, receive, send):
        mcp_asgi = _mcp_app["asgi"]
        if mcp_asgi is None:
            response = JSONResponse({"detail": "MCP is not ready"}, status_code=503)
            await response(scope, receive, send)
            return
        scope = dict(scope)
        scope["path"] = "/"
        scope["raw_path"] = b"/"
        await mcp_asgi(scope, receive, send)


app = FastAPI(title="Drawer stock", lifespan=lifespan)


@app.middleware("http")
async def authorize(request: Request, call_next):
    path = request.url.path
    method = request.method.upper()
    if path == "/mcp" or path.startswith("/mcp/"):
        if method != "OPTIONS" and not mcp_bearer_ok(request):
            return JSONResponse({"detail": "Unauthorized"}, status_code=401)
    elif path.startswith("/api") and method not in ("GET", "HEAD", "OPTIONS"):
        if not (bearer_ok(request) or ui_cookie_ok(request)):
            return JSONResponse({"detail": "Unauthorized"}, status_code=401)
    response = await call_next(request)
    if method == "GET" and not path.startswith("/api") and not path.startswith("/mcp"):
        response.set_cookie(
            UI_COOKIE,
            token(),
            httponly=True,
            samesite="lax",
            path="/",
            secure=False,
        )
    return response


@app.exception_handler(db.InventoryError)
async def inventory_error(_request: Request, exc: db.InventoryError):
    return JSONResponse({"detail": exc.message}, status_code=exc.status)


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/drawers")
def api_list_drawers():
    with db.connect() as conn:
        return db.list_drawers(conn)


@app.get("/api/drawers/{number}")
def api_get_drawer(number: str):
    with db.connect() as conn:
        return db.get_drawer(conn, number)


@app.post("/api/drawers", status_code=201)
def api_create_drawer(body: DrawerIn):
    with db.connect() as conn:
        return db.create_drawer(conn, body.number, body.label, body.notes)


@app.patch("/api/drawers/{number}")
def api_update_drawer(number: str, body: DrawerPatch):
    with db.connect() as conn:
        return db.update_drawer(conn, number, body.label, body.notes)


@app.delete("/api/drawers/{number}", status_code=204)
def api_delete_drawer(number: str):
    with db.connect() as conn:
        db.delete_drawer(conn, number)


@app.get("/api/parts")
def api_search_parts(search: str = ""):
    with db.connect() as conn:
        return db.search_parts(conn, search)


@app.post("/api/drawers/{number}/parts", status_code=201)
def api_add_part(number: str, body: PartIn):
    with db.connect() as conn:
        return db.add_part(
            conn,
            number,
            body.name,
            body.value,
            body.qty,
            photo_url=body.photo,
            digikey_url=body.sourceUrl,
            attribution=body.attribution,
            notes=body.notes,
        )


@app.patch("/api/parts/{part_id}")
def api_update_part(part_id: int, body: PartPatch):
    with db.connect() as conn:
        return db.update_part(
            conn,
            part_id,
            name=body.name,
            value=body.value,
            qty=body.qty,
            notes=body.notes,
            photo=body.photo,
            photo_url=body.photo_url,
            sourceUrl=body.sourceUrl,
            digikey_url=body.digikey_url,
            attribution=body.attribution,
            footprint=body.footprint,
            drawer_number=body.drawer_number,
            drawerNumber=body.drawerNumber,
        )


@app.post("/api/parts/{part_id}/checkout")
def api_checkout(part_id: int, body: CheckoutIn):
    with db.connect() as conn:
        return db.checkout_part(conn, part_id, body.qty, body.purpose, body.projectName)


@app.post("/api/parts/{part_id}/return")
def api_return(part_id: int, body: ReturnIn):
    with db.connect() as conn:
        return db.return_part(conn, part_id, body.qty)


@app.get("/api/usage")
def api_usage(limit: int = 200):
    with db.connect() as conn:
        return db.list_usage(conn, limit)


@app.get("/api/photos/suggest")
async def api_suggest(q: str = ""):
    return await suggest_photo(q)


_gateway = McpGateway()
app.add_route("/mcp", _gateway, methods=["GET", "POST", "DELETE"])
app.add_route("/mcp/", _gateway, methods=["GET", "POST", "DELETE"])
app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="frontend")
