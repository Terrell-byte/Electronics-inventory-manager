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

- Opening the site in a browser sets an HttpOnly cookie (`inventory_ui`) for this host. The cookie value is the API token itself. The buttons on the page send that cookie, so you do not type a password.
- `GET /api/...` is open, so another tool can read stock without the token.
- `POST`, `PATCH`, and `DELETE` under `/api` need either that cookie or `Authorization: Bearer <INVENTORY_API_TOKEN>`.
- `/mcp` needs a bearer token. The cookie is not accepted there.
- If `INVENTORY_MCP_TOKEN` is set, `/mcp` accepts only `Authorization: Bearer <INVENTORY_MCP_TOKEN>`. The API token is rejected there. If `INVENTORY_MCP_TOKEN` is unset, `/mcp` falls back to `INVENTORY_API_TOKEN`.

This is a LAN convenience, not a lock. Do not publish port 8080 on the public internet: a GET of any UI page hands out the API token as the `inventory_ui` cookie, and `GET /api` is unauthenticated. For a client on the public internet, terminate HTTPS on nginx and expose only `/mcp`. A ready-to-use server block is in `deploy/nginx-mcp-public.conf`.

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
| PATCH | `/api/parts/{id}` | write |
| POST | `/api/parts/{id}/checkout` | write |
| POST | `/api/parts/{id}/return` | write |
| GET | `/api/usage` | open |
| GET | `/api/photos/suggest?q=` | open |

PATCH body is a JSON object of fields to change: `name`, `value`, `qty`, `notes`, `photo` (or `photo_url`), `sourceUrl` (or `digikey_url`), `footprint`, and `drawerNumber` (or `drawer_number`) to move the part.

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
https://<your-public-host>/mcp
```

Use a hostname that is not the LAN name (`lab.home`). Header `Authorization: Bearer <token>`, where `<token>` is `INVENTORY_MCP_TOKEN` if you set one, otherwise `INVENTORY_API_TOKEN`.

Example client config:

```json
{
  "mcpServers": {
    "drawer-stock": {
      "url": "https://stock.example.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_INVENTORY_MCP_TOKEN"
      }
    }
  }
}
```

Tools: `list_drawers`, `get_drawer`, `search_parts`, `add_part`, `update_part`, `create_drawer`, `update_drawer`, `checkout_part` (`purpose` is `build` with `project_name`, or `prototype`), `return_part`, `delete_drawer`, `reset_usage`.

A check against the public hostname, once nginx and DNS are in place:

```bash
curl -sS https://stock.example.com/mcp \
  -H "Authorization: Bearer $INVENTORY_MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

Without the header the response is 401.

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

## Database migrations

On startup, `init_db()` applies pending SQLite migrations from `server/migrations.py`. Sample drawers are seeded only when the database is brand-new (no `schema_migrations` or `drawers` table yet). An existing database is never re-seeded, even if every drawer has been deleted. Set `INVENTORY_SEED=0` to skip the sample data on a first run. Existing databases are never wiped; migrations are additive and recorded in `schema_migrations`.

To add a migration, append a new `(version, name, function)` entry to `MIGRATIONS` in `server/migrations.py`. The function should only add tables or columns (for a new column, use `ALTER TABLE ... ADD COLUMN` after checking `PRAGMA table_info` so a retry is safe). Give it the next integer version and a `000N_short_name`. After deploy, Portainer restarts the app and the new step runs once.

## Layout

On a phone the app is one column: the drawer list, or one open drawer. From about 1100px wide it becomes a sidebar of drawers plus the open drawer, and parts sit in two columns so the photos have room.
