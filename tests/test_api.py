import json
import os

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("INVENTORY_API_TOKEN", "test-token")
os.environ.setdefault("DATA_DIR", "/tmp/drawer-stock-pytest")


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("INVENTORY_API_TOKEN", "test-token")
    monkeypatch.delenv("INVENTORY_MCP_TOKEN", raising=False)
    monkeypatch.delenv("INVENTORY_SEED", raising=False)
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




def test_list_drawers_numeric_order(client):
    auth = {"Authorization": "Bearer test-token"}
    # Seed already has 1-6. Creating 10, 32 and a non-numeric drawer would come out as
    # 1, 10, 2, ..., BIN, 32 under a text ORDER BY number.
    for number, label in (("10", "Ten"), ("32", "Thirty-two"), ("BIN", "Loose")):
        created = client.post("/api/drawers", json={"number": number, "label": label}, headers=auth)
        assert created.status_code == 201
    expected = ["1", "2", "3", "4", "5", "6", "10", "32", "BIN"]
    listed = client.get("/api/drawers")
    assert listed.status_code == 200
    assert [drawer["number"] for drawer in listed.json()] == expected

    headers = _mcp_headers(client)
    payload = _mcp_call(client, headers, "list_drawers", {}, call_id=30)
    assert payload.get("error") is None
    result = payload["result"]
    assert not result.get("isError")
    body = result.get("structuredContent", {}).get("result")
    if body is None:
        body = [json.loads(item["text"]) for item in result["content"]]
    assert [drawer["number"] for drawer in body] == expected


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
    assert names == {"list_drawers", "get_drawer", "search_parts", "add_part", "update_part", "checkout_part", "return_part", "create_drawer", "update_drawer", "delete_drawer", "reset_usage"}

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


def _mcp_headers(client, token="test-token"):
    headers = {
        "Authorization": f"Bearer {token}",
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
    session = init.headers.get("mcp-session-id")
    if session:
        headers = dict(headers)
        headers["mcp-session-id"] = session
        client.post(
            "/mcp",
            headers=headers,
            json={"jsonrpc": "2.0", "method": "notifications/initialized"},
        )
    return headers


def _mcp_call(client, headers, name, arguments, call_id=10):
    response = client.post(
        "/mcp",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": call_id,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_mcp_delete_drawer(client):
    auth = {"Authorization": "Bearer test-token"}
    created = client.post("/api/drawers", json={"number": "12", "label": "Scrap"}, headers=auth)
    assert created.status_code == 201
    part = client.post(
        "/api/drawers/12/parts",
        json={"name": "Junk resistor", "value": "10k", "qty": 3},
        headers=auth,
    )
    assert part.status_code == 201
    part_id = part.json()["id"]
    checked = client.post(
        f"/api/parts/{part_id}/checkout",
        json={"qty": 1, "purpose": "prototype"},
        headers=auth,
    )
    assert checked.status_code == 200

    headers = _mcp_headers(client)
    payload = _mcp_call(client, headers, "delete_drawer", {"number": "12"})
    assert payload.get("error") is None
    result = payload["result"]
    assert not result.get("isError")
    text = result["content"][0]["text"]
    assert "12" in text
    assert "parts_deleted" in text
    # One part row was in the drawer (checkout only reduced quantity).
    assert "1" in text

    missing = client.get("/api/drawers/12")
    assert missing.status_code == 404

    usage = client.get("/api/usage")
    assert usage.status_code == 200
    leftover = [item for item in usage.json() if item["partName"] == "Junk resistor"]
    assert leftover, "usage history should remain after the drawer is deleted"

    again = _mcp_call(client, headers, "delete_drawer", {"number": "12"}, call_id=11)
    # Not found is an anticipated tool error, with the drawer number in the message.
    if again.get("error"):
        message = str(again["error"])
    else:
        result = again["result"]
        message = result["content"][0]["text"]
        assert result.get("isError")
    assert "No drawer 12" in message


def test_patch_part(client):
    auth = {"Authorization": "Bearer test-token"}
    created = client.post(
        "/api/drawers/2/parts",
        json={"name": "BC547", "value": "NPN, TO-92", "qty": 5, "notes": "old note"},
        headers=auth,
    )
    assert created.status_code == 201
    part_id = created.json()["id"]

    denied = client.patch("/api/parts/" + str(part_id), json={"qty": 8})
    assert denied.status_code == 401

    client.cookies.clear()
    still_denied = client.patch(
        "/api/parts/" + str(part_id),
        json={"qty": 8},
        headers={"Authorization": "Bearer wrong"},
    )
    assert still_denied.status_code == 401

    partial = client.patch("/api/parts/" + str(part_id), json={"qty": 8}, headers=auth)
    assert partial.status_code == 200, partial.text
    body = partial.json()
    assert body["id"] == part_id
    assert body["name"] == "BC547"
    assert body["value"] == "NPN, TO-92"
    assert body["qty"] == 8
    assert body["notes"] == "old note"
    assert body["drawerNumber"] == "2"

    updated = client.patch(
        "/api/parts/" + str(part_id),
        json={"name": "BC547B", "value": "NPN", "notes": "matched", "drawerNumber": "3"},
        headers=auth,
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["name"] == "BC547B"
    assert body["value"] == "NPN"
    assert body["qty"] == 8
    assert body["notes"] == "matched"
    assert body["drawerNumber"] == "3"
    assert body["drawerLabel"] == "MOSFETs"

    missing = client.patch("/api/parts/999999", json={"name": "Gone"}, headers=auth)
    assert missing.status_code == 404

    empty_name = client.patch("/api/parts/" + str(part_id), json={"name": "  "}, headers=auth)
    assert empty_name.status_code == 400

    negative = client.patch("/api/parts/" + str(part_id), json={"qty": -1}, headers=auth)
    assert negative.status_code == 400
    assert "negative" in negative.json()["detail"].lower()

    bad_drawer = client.patch(
        "/api/parts/" + str(part_id),
        json={"drawer_number": "does-not-exist"},
        headers=auth,
    )
    assert bad_drawer.status_code in (400, 404)


def test_mcp_update_part(client):
    auth = {"Authorization": "Bearer test-token"}
    created = client.post(
        "/api/drawers/4/parts",
        json={"name": "Edit me", "value": "10k", "qty": 2},
        headers=auth,
    )
    assert created.status_code == 201
    part_id = created.json()["id"]

    headers = _mcp_headers(client)
    payload = _mcp_call(
        client,
        headers,
        "update_part",
        {"part_id": part_id, "name": "Edited resistor", "qty": 12, "drawer_number": "5"},
        call_id=14,
    )
    assert payload.get("error") is None
    result = payload["result"]
    assert not result.get("isError")
    text = result["content"][0]["text"]
    assert "Edited resistor" in text
    assert "12" in text
    fetched = client.get(f"/api/parts?search=Edited resistor")
    assert fetched.status_code == 200
    match = next(item for item in fetched.json() if item["id"] == part_id)
    assert match["name"] == "Edited resistor"
    assert match["qty"] == 12
    assert match["drawerNumber"] == "5"

    missing = _mcp_call(client, headers, "update_part", {"part_id": 999999, "name": "Nope"}, call_id=15)
    if missing.get("error"):
        message = str(missing["error"])
    else:
        result = missing["result"]
        message = result["content"][0]["text"]
        assert result.get("isError")
    assert "no longer in the drawer" in message.lower() or "999999" in message


def test_mcp_create_drawer(client):

    headers = _mcp_headers(client)
    payload = _mcp_call(
        client,
        headers,
        "create_drawer",
        {"number": "21", "label": "Ferrites"},
        call_id=12,
    )
    assert payload.get("error") is None
    result = payload["result"]
    assert not result.get("isError")
    text = result["content"][0]["text"]
    assert "21" in text
    assert "Ferrites" in text
    listed = client.get("/api/drawers/21")
    assert listed.status_code == 200
    assert listed.json()["label"] == "Ferrites"

    again = _mcp_call(
        client,
        headers,
        "create_drawer",
        {"number": "21", "label": "Again"},
        call_id=13,
    )
    if again.get("error"):
        message = str(again["error"])
    else:
        result = again["result"]
        message = result["content"][0]["text"]
        assert result.get("isError")
    assert "already exists" in message




def test_mcp_update_drawer(client):
    auth = {"Authorization": "Bearer test-token"}
    created = client.post("/api/drawers", json={"number": "22", "label": "Old name", "notes": "keep me"}, headers=auth)
    assert created.status_code == 201
    drawer_id = created.json()["id"]

    headers = _mcp_headers(client)
    renamed = _mcp_call(client, headers, "update_drawer", {"number": "22", "label": "potentiometers"}, call_id=20)
    assert renamed.get("error") is None
    result = renamed["result"]
    assert not result.get("isError")
    body = json.loads(result["content"][0]["text"])
    assert body["label"] == "potentiometers"
    assert body["id"] == drawer_id
    assert body["number"] == "22"
    assert body["notes"] == "keep me"

    noted = _mcp_call(client, headers, "update_drawer", {"number": "22", "notes": "shelf 2"}, call_id=21)
    assert noted.get("error") is None
    result = noted["result"]
    assert not result.get("isError")
    body = json.loads(result["content"][0]["text"])
    assert body["notes"] == "shelf 2"
    assert body["label"] == "potentiometers"
    assert body["id"] == drawer_id

    fetched = client.get("/api/drawers/22")
    assert fetched.status_code == 200
    assert fetched.json()["id"] == drawer_id
    assert fetched.json()["number"] == "22"
    assert fetched.json()["label"] == "potentiometers"
    assert fetched.json()["notes"] == "shelf 2"

    missing = _mcp_call(client, headers, "update_drawer", {"number": "999", "label": "Nope"}, call_id=22)
    if missing.get("error"):
        message = str(missing["error"])
    else:
        result = missing["result"]
        message = result["content"][0]["text"]
        assert result.get("isError")
    assert "No drawer 999" in message

    unicode_label = "capacitors 16V 33-470µF"
    uni = _mcp_call(client, headers, "update_drawer", {"number": "22", "label": unicode_label}, call_id=23)
    assert uni.get("error") is None
    result = uni["result"]
    assert not result.get("isError")
    text = result["content"][0]["text"]
    assert "µ" in text
    body = json.loads(text)
    assert body["label"] == unicode_label
    assert body["id"] == drawer_id
    again = client.get("/api/drawers/22")
    assert again.json()["label"] == unicode_label
    assert "µ" in again.json()["label"]
    assert again.json()["id"] == drawer_id




def _mcp_result_payload(payload):
    assert payload.get("error") is None
    result = payload["result"]
    assert not result.get("isError")
    if result.get("structuredContent") and "result" in result["structuredContent"]:
        return result["structuredContent"]["result"]
    return json.loads(result["content"][0]["text"])


def test_mcp_reset_usage(client):
    auth = {"Authorization": "Bearer test-token"}
    # Seed already has usage. Add isolated history on two parts in different drawers.
    part_a = client.post(
        "/api/drawers/2/parts",
        json={"name": "Usage part A", "value": "TO-92", "qty": 10},
        headers=auth,
    )
    part_b = client.post(
        "/api/drawers/3/parts",
        json={"name": "Usage part B", "value": "SOT-23", "qty": 10},
        headers=auth,
    )
    assert part_a.status_code == 201 and part_b.status_code == 201
    id_a, id_b = part_a.json()["id"], part_b.json()["id"]
    assert client.post(f"/api/parts/{id_a}/checkout", json={"qty": 3, "purpose": "prototype"}, headers=auth).status_code == 200
    assert client.post(f"/api/parts/{id_b}/checkout", json={"qty": 2, "purpose": "prototype"}, headers=auth).status_code == 200
    qty_a = client.get(f"/api/parts?search=Usage part A").json()
    qty_b = client.get(f"/api/parts?search=Usage part B").json()
    stock_a = next(item for item in qty_a if item["id"] == id_a)["qty"]
    stock_b = next(item for item in qty_b if item["id"] == id_b)["qty"]
    assert stock_a == 7 and stock_b == 8

    headers = _mcp_headers(client)

    # Clear by part: only that part's history goes, stock stays put.
    by_part = _mcp_result_payload(_mcp_call(client, headers, "reset_usage", {"part_id": id_a}, call_id=40))
    assert by_part["deleted"] >= 1
    usage_a = [item for item in client.get("/api/usage").json() if item["partId"] == id_a]
    usage_b = [item for item in client.get("/api/usage").json() if item["partId"] == id_b]
    assert usage_a == []
    assert usage_b
    assert next(item for item in client.get("/api/parts?search=Usage part A").json() if item["id"] == id_a)["qty"] == stock_a

    # Clear by drawer: drawer 3's remaining history goes, other drawers are left, stock unchanged.
    by_drawer = _mcp_result_payload(_mcp_call(client, headers, "reset_usage", {"drawer_number": "3"}, call_id=41))
    assert by_drawer["deleted"] >= 1
    leftover_b = [item for item in client.get("/api/usage").json() if item["partId"] == id_b]
    assert leftover_b == []
    assert next(item for item in client.get("/api/parts?search=Usage part B").json() if item["id"] == id_b)["qty"] == stock_b
    # Seed usage in other drawers should still be present at this point.
    remaining = client.get("/api/usage").json()
    assert remaining
    assert all(item["drawerNumber"] != "3" for item in remaining)

    before_stock = {item["id"]: item["qty"] for item in client.get("/api/parts").json()}
    before_count = len(client.get("/api/usage").json())
    assert before_count >= 1

    # Clear all: every usage row goes, every quantity stays as it was.
    cleared = _mcp_result_payload(_mcp_call(client, headers, "reset_usage", {}, call_id=42))
    assert cleared["deleted"] == before_count
    assert client.get("/api/usage").json() == []
    after_stock = {item["id"]: item["qty"] for item in client.get("/api/parts").json()}
    assert after_stock == before_stock

    missing_drawer = _mcp_call(client, headers, "reset_usage", {"drawer_number": "999"}, call_id=43)
    if missing_drawer.get("error"):
        message = str(missing_drawer["error"])
    else:
        result = missing_drawer["result"]
        message = result["content"][0]["text"]
        assert result.get("isError")
    assert "No drawer 999" in message

    missing_part = _mcp_call(client, headers, "reset_usage", {"part_id": 999999}, call_id=44)
    if missing_part.get("error"):
        message = str(missing_part["error"])
    else:
        result = missing_part["result"]
        message = result["content"][0]["text"]
        assert result.get("isError")
    assert "no longer in the drawer" in message.lower() or "999999" in message


def test_mcp_token_is_required_when_set(client, monkeypatch):
    monkeypatch.setenv("INVENTORY_MCP_TOKEN", "mcp-secret")
    mcp_body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": {"name": "pytest", "version": "0"},
        },
    }
    accept = {
        "Accept": "application/json, text/event-stream",
        "Content-Type": "application/json",
    }

    denied_api = client.post(
        "/mcp",
        headers={**accept, "Authorization": "Bearer test-token"},
        json=mcp_body,
    )
    assert denied_api.status_code == 401

    client.cookies.set("inventory_ui", "test-token")
    denied_cookie = client.post("/mcp", headers=accept, json=mcp_body)
    assert denied_cookie.status_code == 401
    client.cookies.clear()

    allowed = client.post(
        "/mcp",
        headers={**accept, "Authorization": "Bearer mcp-secret"},
        json=mcp_body,
    )
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["result"]["serverInfo"]["name"] == "Drawer stock"

    # The API token still authorizes ordinary HTTP writes.
    created = client.post(
        "/api/drawers",
        json={"number": "13", "label": "Kept"},
        headers={"Authorization": "Bearer test-token"},
    )
    assert created.status_code == 201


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
