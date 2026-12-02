"""Photo suggestions: Digi-Key Product Information API v4, then Wikimedia Commons."""

from __future__ import annotations

import os
import re
import time
from typing import Any
import httpx

DIGIKEY_TOKEN_URL = "https://api.digikey.com/v1/oauth2/token"
DIGIKEY_SEARCH_URL = "https://api.digikey.com/products/v4/search/keyword"
COMMONS_API = "https://commons.wikimedia.org/w/api.php"

PHOTO_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
SKIP_TITLE = re.compile(
    r"schema|diagram|schematic|symbol|circuit|cross[- ]section|pinout|waveform|construction|kennlinie",
    re.I,
)

_token_cache: dict[str, Any] = {"value": "", "exp": 0.0}

FALLBACKS: list[tuple[str, re.Pattern[str], dict[str, str]]] = [
    (
        "electrolytic capacitor",
        re.compile(r"electrolytic", re.I),
        {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/f/f6/Electrolytic_capacitors-P1090328.JPG/500px-Electrolytic_capacitors-P1090328.JPG",
            "attribution": "Elcap · CC0",
            "source": "fallback",
        },
    ),
    (
        "optocoupler",
        re.compile(r"optocoupl|\bpc817\b|\b4n35\b", re.I),
        {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/c/cf/Hewlett-Packard_DeskJet_1220C_-_board_1_-_Sharp_PC817-0005.jpg/500px-Hewlett-Packard_DeskJet_1220C_-_board_1_-_Sharp_PC817-0005.jpg",
            "attribution": "Raimond Spekking · CC BY-SA 4.0",
            "source": "fallback",
        },
    ),
    (
        "MOSFET",
        re.compile(r"mosfet|\b2n7000\b|\bbs170\b", re.I),
        {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/7/75/MosFet_Macro.jpg/500px-MosFet_Macro.jpg",
            "attribution": "TipFox · CC BY-SA 4.0",
            "source": "fallback",
        },
    ),
    (
        "ESP32 dev board",
        re.compile(r"esp32", re.I),
        {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/9/9c/ESP32-C3_RISC-V_NodeMCU_board.jpg/500px-ESP32-C3_RISC-V_NodeMCU_board.jpg",
            "attribution": "Popolon · CC BY-SA 4.0",
            "source": "fallback",
        },
    ),
    (
        "LED",
        re.compile(r"\bleds?\b", re.I),
        {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c8/5mm_Red_LED.jpg/500px-5mm_Red_LED.jpg",
            "attribution": "oomlout · CC BY-SA 2.0",
            "source": "fallback",
        },
    ),
    (
        "diode",
        re.compile(r"\bdiode\b|\b1n4148\b|\b1n4007\b", re.I),
        {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/f/f2/Diode_1n4148.jpg/500px-Diode_1n4148.jpg",
            "attribution": "Vonvon · CC BY-SA 3.0",
            "source": "fallback",
        },
    ),
    (
        "transistor TO-92",
        re.compile(r"transistor|\bto-?92\b|\b2n2222|\b2n3904\b|\b2n3906\b", re.I),
        {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/4/4c/2N3904.jpg/500px-2N3904.jpg",
            "attribution": "Windell Oskay · CC BY 2.0",
            "source": "fallback",
        },
    ),
    (
        "capacitor",
        re.compile(r"capacitor|\b\d+(?:\.\d+)?\s*(?:nf|uf|µf|pf)\b", re.I),
        {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/5/50/Soviet_ceramic_disc_capacitors_01.jpg/500px-Soviet_ceramic_disc_capacitors_01.jpg",
            "attribution": "Retired electrician · CC0",
            "source": "fallback",
        },
    ),
    (
        "resistor",
        re.compile(r"resistor|\b\d+(?:\.\d+)?\s*k(?:ohm)?\b|\b\d+\s*r\b", re.I),
        {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/e/e3/3_Resistors.jpg/500px-3_Resistors.jpg",
            "attribution": "Afrank99 · CC BY-SA 2.5",
            "source": "fallback",
        },
    ),
]


def digikey_configured() -> bool:
    return bool(os.environ.get("DIGIKEY_CLIENT_ID", "").strip() and os.environ.get("DIGIKEY_CLIENT_SECRET", "").strip())


def fallback_for(term: str) -> dict[str, str] | None:
    text = (term or "").strip()
    if not text:
        return None
    for _name, pattern, photo in FALLBACKS:
        if pattern.search(text):
            return {"url": photo["url"], "attribution": photo["attribution"], "sourceUrl": "", "source": "fallback"}
    return None


def _strip_html(value: str) -> str:
    text = re.sub(r"<[^>]+>", " ", value or "")
    text = text.replace("&nbsp;", " ").replace("&amp;", "&").replace("&#39;", "'")
    return re.sub(r"\s+", " ", text).strip()


def _commons_attribution(meta: dict[str, Any] | None) -> str:
    if not meta:
        return ""
    artist = _strip_html((meta.get("Artist") or {}).get("value", ""))
    artist = re.sub(r"^by\s+", "", artist, flags=re.I)
    license_name = _strip_html((meta.get("LicenseShortName") or {}).get("value", ""))
    name = artist.split("|")[0].strip()[:80]
    return " · ".join(bit for bit in (name, license_name) if bit)[:160]


def _clean_thumb(url: str) -> str:
    from urllib.parse import urlparse

    parsed = urlparse(url)
    host = "upload.wikimedia.org" if parsed.hostname == "thumb.wikimedia.org" else parsed.hostname
    return f"{parsed.scheme}://{host}{parsed.path}"


async def search_commons(term: str) -> dict[str, str] | None:
    query = (term or "").strip()
    if len(query) < 2:
        return None
    params = {
        "action": "query",
        "generator": "search",
        "gsrnamespace": "6",
        "gsrsearch": query,
        "gsrlimit": "5",
        "prop": "imageinfo",
        "iiprop": "url|mime|extmetadata",
        "iiurlwidth": "400",
        "format": "json",
        "origin": "*",
    }
    async with httpx.AsyncClient(timeout=8.0) as client:
        response = await client.get(COMMONS_API, params=params, headers={"Accept": "application/json"})
        if response.status_code == 429:
            response = await client.get(COMMONS_API, params=params, headers={"Accept": "application/json"})
        response.raise_for_status()
        data = response.json()
    pages = list((data.get("query") or {}).get("pages") or {}.values())
    pages.sort(key=lambda page: page.get("index", 99))
    photos: list[dict[str, str]] = []
    for page in pages:
        info = (page.get("imageinfo") or [None])[0]
        if not info:
            continue
        mime = info.get("mime") or ""
        if mime not in PHOTO_TYPES or SKIP_TITLE.search(page.get("title") or ""):
            continue
        raw = info.get("thumburl") or info.get("url")
        if not raw:
            continue
        photos.append(
            {
                "mime": mime,
                "url": _clean_thumb(raw),
                "attribution": _commons_attribution(info.get("extmetadata")),
            }
        )
    chosen = next((photo for photo in photos if photo["mime"] in ("image/jpeg", "image/webp")), None) or (
        photos[0] if photos else None
    )
    if not chosen:
        return None
    return {
        "url": chosen["url"],
        "attribution": chosen["attribution"],
        "sourceUrl": "",
        "source": "commons",
    }


async def _digikey_token(client: httpx.AsyncClient, client_id: str, secret: str) -> str:
    if _token_cache["value"] and _token_cache["exp"] > time.time() + 30:
        return _token_cache["value"]
    response = await client.post(
        DIGIKEY_TOKEN_URL,
        data={"grant_type": "client_credentials", "client_id": client_id, "client_secret": secret},
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    response.raise_for_status()
    body = response.json()
    _token_cache["value"] = body["access_token"]
    _token_cache["exp"] = time.time() + int(body.get("expires_in") or 600)
    return _token_cache["value"]


async def search_digikey(term: str) -> dict[str, str] | None:
    client_id = os.environ.get("DIGIKEY_CLIENT_ID", "").strip()
    secret = os.environ.get("DIGIKEY_CLIENT_SECRET", "").strip()
    if not client_id or not secret:
        return None
    query = (term or "").strip()
    if len(query) < 2:
        return None
    async with httpx.AsyncClient(timeout=12.0) as client:
        token = await _digikey_token(client, client_id, secret)
        response = await client.post(
            DIGIKEY_SEARCH_URL,
            json={"Keywords": query, "Limit": 5, "Offset": 0},
            headers={
                "Authorization": f"Bearer {token}",
                "X-DIGIKEY-Client-Id": client_id,
                "X-DIGIKEY-Locale-Site": os.environ.get("DIGIKEY_LOCALE_SITE", "US"),
                "X-DIGIKEY-Locale-Language": os.environ.get("DIGIKEY_LOCALE_LANGUAGE", "en"),
                "X-DIGIKEY-Locale-Currency": os.environ.get("DIGIKEY_LOCALE_CURRENCY", "USD"),
                "Accept": "application/json",
            },
        )
        response.raise_for_status()
        body = response.json()
    products = body.get("Products") or body.get("products") or []
    for product in products:
        photo = product.get("PhotoUrl") or product.get("photoUrl") or ""
        if not photo:
            continue
        manufacturer = product.get("Manufacturer") or {}
        maker = manufacturer.get("Name") if isinstance(manufacturer, dict) else ""
        mpn = product.get("ManufacturerProductNumber") or product.get("manufacturerProductNumber") or ""
        page = product.get("ProductUrl") or product.get("productUrl") or ""
        label = " ".join(bit for bit in ("Digi-Key", maker, mpn) if bit).strip()
        return {"url": photo, "attribution": label or "Digi-Key", "sourceUrl": page, "source": "digikey"}
    return None


async def suggest_photo(term: str) -> dict[str, str] | None:
    """Digi-Key when credentials are set, otherwise Wikimedia Commons, then a category photo."""
    if digikey_configured():
        try:
            hit = await search_digikey(term)
            if hit:
                return hit
        except httpx.HTTPError:
            pass
    try:
        hit = await search_commons(term)
        if hit:
            return hit
    except httpx.HTTPError:
        pass
    return fallback_for(term)
