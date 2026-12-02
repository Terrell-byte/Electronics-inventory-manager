import os

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("INVENTORY_API_TOKEN", "test-token")
os.environ.setdefault("DATA_DIR", "/tmp/drawer-stock-pytest")


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("INVENTORY_API_TOKEN", "test-token")
    monkeypatch.delenv("DIGIKEY_CLIENT_ID", raising=False)
    monkeypatch.delenv("DIGIKEY_CLIENT_SECRET", raising=False)
    from server.main import app

    with TestClient(app) as test_client:
        yield test_client


def test_reads_are_open_and_seeded(client):
    health = client.get("/api/health")
    assert health.status_code == 200
    drawers = client.get("/api/drawers")
    assert drawers.status_code == 200
    numbers = [drawer["number"] for drawer in drawers.json()]
    assert numbers == ["1", "2", "3", "4", "5", "6"]
    drawer = client.get("/api/drawers/2")
    body = drawer.json()
    assert body["label"] == "Transistors"
    names = [part["name"] for part in body["parts"]]
    assert "2N2222A" in names
    part = next(item for item in body["parts"] if item["name"] == "2N2222A")
    assert "digikey.com" in part["photo"]
    assert part["sourceUrl"].endswith("/6534")
    assert part["qty"] == 24


def test_writes_require_a_token_or_the_ui_cookie(client):
    denied = client.post("/api/drawers", json={"number": "9", "label": "Caps"})
    assert denied.status_code == 401

    client.cookies.clear()
    denied_again = client.post(
        "/api/drawers",
        json={"number": "9", "label": "Caps"},
        headers={"Authorization": "Bearer wrong"},
    )
    assert denied_again.status_code == 401

    created = client.post(
        "/api/drawers",
        json={"number": "9", "label": "Caps"},
        headers={"Authorization": "Bearer test-token"},
    )
    assert created.status_code == 201
    assert created.json()["number"] == "9"

    page = client.get("/")
    assert page.status_code == 200
    assert client.cookies.get("inventory_ui") == "test-token"
    via_cookie = client.post("/api/drawers", json={"number": "10", "label": "Tape"})
    assert via_cookie.status_code == 201


def test_mcp_requires_the_bearer_token(client):
    denied = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert denied.status_code == 401
    client.cookies.clear()
    still_denied = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
        headers={"Cookie": "inventory_ui=test-token"},
    )
    assert still_denied.status_code == 401


def test_crud_checkout_and_return(client):
    auth = {"Authorization": "Bearer test-token"}
    created = client.post(
        "/api/drawers/2/parts",
        json={"name": "BC547", "value": "NPN, TO-92", "qty": 5, "photo": "https://example.com/bc547.jpg"},
        headers=auth,
    )
    assert created.status_code == 201
    part_id = created.json()["id"]

    missing_project = client.post(
        f"/api/parts/{part_id}/checkout",
        json={"qty": 1, "purpose": "build"},
        headers=auth,
    )
    assert missing_project.status_code == 400

    built = client.post(
        f"/api/parts/{part_id}/checkout",
        json={"qty": 2, "purpose": "build", "projectName": "Blinker"},
        headers=auth,
    )
    assert built.status_code == 200
    assert built.json()["part"]["qty"] == 3
    assert built.json()["entry"]["purpose"] == "build"

    proto = client.post(
        f"/api/parts/{part_id}/checkout",
        json={"qty": 1, "purpose": "prototype"},
        headers=auth,
    )
    assert proto.status_code == 200
    assert proto.json()["part"]["qty"] == 2
    assert proto.json()["entry"]["purpose"] == "prototype"

    too_many = client.post(
        f"/api/parts/{part_id}/checkout",
        json={"qty": 9, "purpose": "prototype"},
        headers=auth,
    )
    assert too_many.status_code == 400

    returned = client.post(f"/api/parts/{part_id}/return", json={"qty": 2}, headers=auth)
    assert returned.status_code == 200
    assert returned.json()["part"]["qty"] == 4
    assert returned.json()["entry"]["action"] == "in"

    found = client.get("/api/parts", params={"search": "BC547"})
    assert found.status_code == 200
    assert found.json()[0]["name"] == "BC547"

    usage = client.get("/api/usage")
    purposes = {item["purpose"] for item in usage.json() if item["partName"] == "BC547"}
    assert purposes == {"build", "prototype", "return"}

    duplicate = client.post("/api/drawers", json={"number": "2", "label": "Again"}, headers=auth)
    assert duplicate.status_code == 409

    created_drawer = client.post("/api/drawers", json={"number": "11", "label": "Tape"}, headers=auth)
    assert created_drawer.status_code == 201
    removed = client.delete("/api/drawers/11", headers=auth)
    assert removed.status_code == 204


def test_mcp_tools_round_trip(client):
    headers = {
        "Authorization": "Bearer test-token",
        "Accept": "application/json, text/event-stream",
        "Content-Type": "application/json",
    }
    init = client.post(
        "/mcp",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "pytest", "version": "0"},
            },
        },
    )
    assert init.status_code == 200, init.text
    body = init.json()
    assert body["result"]["serverInfo"]["name"] == "Drawer stock"
    session = init.headers.get("mcp-session-id")
    call_headers = dict(headers)
    if session:
        call_headers["mcp-session-id"] = session
        client.post(
            "/mcp",
            headers=call_headers,
            json={"jsonrpc": "2.0", "method": "notifications/initialized"},
        )

    listed = client.post(
        "/mcp",
        headers=call_headers,
        json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
    )
    assert listed.status_code == 200, listed.text
    names = {tool["name"] for tool in listed.json()["result"]["tools"]}
    assert names == {"list_drawers", "get_drawer", "search_parts", "add_part", "checkout_part", "return_part"}

    added = client.post(
        "/mcp",
        headers=call_headers,
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "add_part",
                "arguments": {
                    "drawer_number": "3",
                    "name": "BS170 extra",
                    "value": "TO-92",
                    "qty": 4,
                },
            },
        },
    )
    assert added.status_code == 200, added.text
    payload = added.json()
    assert payload.get("error") is None
    text = payload["result"]["content"][0]["text"]
    assert "BS170 extra" in text

    searched = client.post(
        "/mcp",
        headers=call_headers,
        json={
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {"name": "search_parts", "arguments": {"search": "BS170 extra"}},
        },
    )
    assert "BS170 extra" in searched.json()["result"]["content"][0]["text"]


def test_photo_suggest_uses_commons_without_digikey_keys(client, monkeypatch):
    async def fake_commons(term):
        return {
            "url": "https://upload.wikimedia.org/example.jpg",
            "attribution": "Ada · CC BY 4.0",
            "sourceUrl": "",
            "source": "commons",
        }

    async def fail_digikey(term):
        raise AssertionError("Digi-Key should not be called without keys")

    monkeypatch.setattr("server.photos.search_commons", fake_commons)
    monkeypatch.setattr("server.photos.search_digikey", fail_digikey)
    response = client.get("/api/photos/suggest", params={"q": "2N2222A"})
    assert response.status_code == 200
    body = response.json()
    assert body["source"] == "commons"
    assert body["url"].endswith("example.jpg")
