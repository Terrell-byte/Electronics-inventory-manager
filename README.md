# Drawer stock

A small parts inventory for a hobby electronics bench. Drawers have numbers. Each drawer holds components (name, value, quantity, photo). Checking a part out records a build (with a project name) or a prototype and decrements the quantity. Returns put parts back.

The phone UI lives in `frontend/` and only talks to `frontend/data.js`. That file calls the JSON API. Sample parts are seeded into SQLite on first run, including the Digi-Key product photos.

There is no login form. The app is meant for a home LAN. See [Authentication](#authentication).

## Run on a Raspberry Pi

The image is `python:3.12-slim`, which Docker publishes for `linux/amd64`, `linux/arm64`, and `linux/arm/v7`. Build on the Pi itself so Docker pulls the matching base image. No extra cross-compile step.

```bash
git clone <this-repo-url>
cd <this-repo>
cp .env.example .env
# Put a long random string in INVENTORY_API_TOKEN
docker compose up -d --build
```

Copying the folder onto the Pi (USB, scp, rsync) works the same way. You still need `.env` and `docker compose up -d --build` in that folder.

Find the Pi's address:

```bash
hostname -I
```

From a phone or laptop on the same Wi-Fi, open `http://<pi-ip>:8080`.

Other commands:

```bash
docker compose logs -f      # follow logs
docker compose stop         # stop
docker compose up -d --build  # update after a git pull
```

The database file is `./data/inventory.db` (the `./data` bind mount). Back it up with:

```bash
cp data/inventory.db data/inventory-$(date +%F).db
```

Stop the app first if you want a perfectly quiet copy. SQLite WAL files (`inventory.db-wal`) can sit next to it; copying the `.db` after `docker compose stop` is enough.

### Change the port

Edit the host side of `ports` in `docker-compose.yml`:

```yaml
ports:
  - "9090:8080"
```

Then `docker compose up -d`. The app inside the container stays on 8080. Open `http://<pi-ip>:9090`.

## Authentication

`INVENTORY_API_TOKEN` is required. If it is missing, the process exits and tells you to set it.

- Opening the site in a browser sets an HttpOnly cookie (`inventory_ui`) for this host. The buttons on the page send that cookie, so you do not type a password.
- `GET /api/...` is open, so another tool can read stock without the token.
- `POST`, `PATCH`, and `DELETE` under `/api` need either that cookie or `Authorization: Bearer <token>`.
- `/mcp` needs the bearer token. The cookie is not accepted there.

This is a LAN convenience, not a lock. Do not publish port 8080 on the public internet. Use HTTPS in front of it (below) if a client outside the house needs it.

## API

| Method | Path | Auth |
| --- | --- | --- |
| GET | `/api/health` | open |
| GET | `/api/drawers` | open |
| GET | `/api/drawers/{number}` | open |
| POST | `/api/drawers` | write |
| PATCH | `/api/drawers/{number}` | write |
| DELETE | `/api/drawers/{number}` | write |
| GET | `/api/parts?search=` | open |
| POST | `/api/drawers/{number}/parts` | write |
| POST | `/api/parts/{id}/checkout` | write |
| POST | `/api/parts/{id}/return` | write |
| GET | `/api/usage` | open |
| GET | `/api/photos/suggest?q=` | open |

Checkout body: `{"qty": 2, "purpose": "build", "projectName": "Amp"}` or `{"qty": 1, "purpose": "prototype"}`. Return body: `{"qty": 1}`.

Parts store `photo_url` and `digikey_url` in SQLite. The JSON uses `photo` and `sourceUrl`.

## Digi-Key photos

Set both in `.env` to turn on Product Information API v4 (OAuth client credentials, `PhotoUrl`):

```
DIGIKEY_CLIENT_ID=
DIGIKEY_CLIENT_SECRET=
```

The server asks Digi-Key when you type a part name, then falls back to Wikimedia Commons if the keys are empty, the search has no photo, or Digi-Key errors. Commons is also the fallback when the network to Digi-Key fails. A small set of known Commons files covers common categories if search returns nothing.

The sample rows already have Digi-Key CDN images and product-page links from when the bench was seeded. Those do not need the API keys.

## Connecting AI models (remote MCP client)

Connecting AI models run off the LAN, so the Pi has to be reachable over HTTPS. Do not port-forward 8080 as plain HTTP.

The MCP endpoint is Streamable HTTP:

```text
https://<your-host>/mcp
```

Same token as `INVENTORY_API_TOKEN`, header `Authorization: Bearer <token>`.

Example client config:

```json
{
  "mcpServers": {
    "drawer-stock": {
      "url": "https://stock.example.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_INVENTORY_API_TOKEN"
      }
    }
  }
}
```

Tools: `list_drawers`, `get_drawer`, `search_parts`, `add_part`, `checkout_part` (`purpose` is `build` with `project_name`, or `prototype`), `return_part`.

A local check, after the tunnel exists:

```bash
curl -sS https://stock.example.com/mcp \
  -H "Authorization: Bearer $INVENTORY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

Without the header the response is 401.

### Cloudflare Tunnel

Create a tunnel in the Cloudflare dashboard that points at `http://inventory:8080` (the compose service name) or `http://127.0.0.1:8080` if cloudflared runs on the host. Put the tunnel token in `.env` as `TUNNEL_TOKEN`, then:

```bash
docker compose --profile tunnel up -d
```

That starts `cloudflare/cloudflared` with `tunnel run`. The published URL is HTTPS. Leave port 8080 unpublished on the router.

### Tailscale Funnel

Install Tailscale on the Pi, then:

```bash
tailscale funnel 8080
```

Use the `https://<machine>.<tailnet>.ts.net/mcp` URL Funnel prints. Funnel serves HTTPS. Still send the bearer token. Do not add a router port forward.

## Develop without Docker

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
export $(grep -v '^#' .env | xargs)
export DATA_DIR=./data
uvicorn server.main:app --host 0.0.0.0 --port 8080
```

Tests:

```bash
PYTHONPATH=. pytest
```

## Layout

On a phone the app is one column: the drawer list, or one open drawer. From about 1100px wide it becomes a sidebar of drawers plus the open drawer, and parts sit in two columns so the photos have room.
