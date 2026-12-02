"""Sample bench inserted the first time the database is empty."""

from __future__ import annotations

import sqlite3

from server.db import now_iso


def _shot(photo: str, attribution: str, source: str) -> dict[str, str]:
    return {"photo": photo, "attribution": attribution, "source": source}


DK = {
    "r10k": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/2466/CF%2010k.jpg",
        "Digi-Key · Stackpole CF14JT10K0",
        "https://www.digikey.dk/en/products/detail/stackpole-electronics-inc/CF14JT10K0/1741265",
    ),
    "r1k": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/2472/CF%201k.jpg",
        "Digi-Key · Stackpole CF14JT1K00",
        "https://www.digikey.com/en/products/detail/stackpole-electronics-inc/CF14JT1K00/1741314",
    ),
    "r4k7": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/2482/CF%204-7k.jpg",
        "Digi-Key · Stackpole CF14JT4K70",
        "https://www.digikey.com/en/products/detail/stackpole-electronics-inc/CF14JT4K70/1741428",
    ),
    "r220": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/2385/CF%20220.jpg",
        "Digi-Key · Stackpole CF14JT220R",
        "https://www.digikey.com/en/products/detail/stackpole-electronics-inc/CF14JT220R/1741346",
    ),
    "r100": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/2367/CF%20100.jpg",
        "Digi-Key · Stackpole CF14JT100R",
        "https://www.digikey.com/en/products/detail/stackpole-electronics-inc/CF14JT100R/1741261",
    ),
    "n2222": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/6157/488%7EMKT-ZA03D%7E%7E3.jpg",
        "Digi-Key · onsemi PN2222ABU",
        "https://www.digikey.dk/en/products/detail/onsemi/PN2222ABU/6534",
    ),
    "n3904": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/6157/488%7EMKT-ZA03D%7E%7E3.jpg",
        "Digi-Key · onsemi 2N3904BU",
        "https://www.digikey.dk/en/products/detail/onsemi/2N3904BU/1413",
    ),
    "n3906": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/6157/488%7EMKT-ZA03D%7E%7E3.jpg",
        "Digi-Key · onsemi 2N3906BU",
        "https://www.digikey.com/en/products/detail/onsemi/2N3906BU/1414",
    ),
    "n7000": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/7962/MFG_4878%7ETO92-FORMED%7E%7E3.jpg",
        "Digi-Key · Diotec 2N7000",
        "https://www.digikey.dk/en/products/detail/diotec-semiconductor/2N7000/13164314",
    ),
    "bs170": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/6157/488%7EMKT-ZA03D%7E%7E3.jpg",
        "Digi-Key · onsemi BS170",
        "https://www.digikey.dk/en/products/detail/onsemi/BS170/244280",
    ),
    "pc817": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/5487/1855%7E4DIP-7%2C62%7E%7E4-Top.jpg",
        "Digi-Key · Sharp PC817X2NSZ9F",
        "https://www.digikey.com/en/products/detail/sharp-socle-technology/PC817X2NSZ9F/7942022",
    ),
    "n4n35": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/6530/160%7E6DIP-7.62%7EV%7E6.jpg",
        "Digi-Key · Lite-On 4N35",
        "https://www.digikey.com/en/products/detail/liteon/4N35/385766",
    ),
    "d4148": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/649/1N5229BFS.jpg",
        "Digi-Key · onsemi 1N4148",
        "https://www.digikey.dk/en/products/detail/onsemi/1N4148/458603",
    ),
    "d4007": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/6164/488%7EMKT-DO41A%7E%7E2.jpg",
        "Digi-Key · onsemi 1N4007",
        "https://www.digikey.com/en/products/detail/onsemi/1N4007/965162",
    ),
    "ledRed": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/2576/WP7113%20RED.JPG",
        "Digi-Key · Kingbright WP7113ID",
        "https://www.digikey.com/en/products/detail/kingbright/WP7113ID/1747663",
    ),
    "ledGreen": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/534/WP7113.JPG",
        "Digi-Key · Kingbright WP7113GD",
        "https://www.digikey.com/en/products/detail/kingbright/WP7113GD/1747662",
    ),
    "ledYellow": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/2591/WP7113%20Yellow.JPG",
        "Digi-Key · Kingbright WP7113YD",
        "https://www.digikey.com/en/products/detail/kingbright/WP7113YD/1747683",
    ),
    "esp32": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/6455/ESP32-C3-DEVKITM-1-N4X.jpg",
        "Digi-Key · Espressif ESP32-C3-DEVKITM-1-N4X",
        "https://www.digikey.dk/en/products/detail/espressif-systems/ESP32-C3-DEVKITM-1-N4X/25587617",
    ),
    "ams": _shot(
        "https://mm.digikey.com/Volume0/opasdata/d220001/medias/images/5001/MFG_AMS1117-3.3.jpg",
        "Digi-Key · UMW AMS1117-3.3",
        "https://www.digikey.com/en/products/detail/umw/AMS1117-3-3/17635254",
    ),
}


DRAWERS = [
    ("1", "Resistors", [
        ("10k resistor", "1/4 W, 5%, axial", 80, "r10k"),
        ("1k resistor", "1/4 W, 5%, axial", 60, "r1k"),
        ("4.7k resistor", "1/4 W, 5%, axial", 40, "r4k7"),
        ("220R resistor", "1/4 W, 5%, axial", 50, "r220"),
        ("100R resistor", "1/4 W, 5%, axial", 35, "r100"),
    ]),
    ("2", "Transistors", [
        ("2N2222A", "NPN, TO-92", 24, "n2222"),
        ("2N3904", "NPN, TO-92", 18, "n3904"),
        ("2N3906", "PNP, TO-92", 12, "n3906"),
    ]),
    ("3", "MOSFETs", [
        ("2N7000", "N-channel, TO-92", 20, "n7000"),
        ("BS170", "N-channel, TO-92", 8, "bs170"),
    ]),
    ("4", "Optocouplers", [
        ("PC817", "DIP-4, CTR 50-600%", 15, "pc817"),
        ("4N35", "DIP-6", 6, "n4n35"),
    ]),
    ("5", "Diodes & LEDs", [
        ("1N4148", "Switching, DO-35", 100, "d4148"),
        ("1N4007", "1 A, 1000 V, DO-41", 22, "d4007"),
        ("Red LED", "5 mm, 20 mA", 40, "ledRed"),
        ("Green LED", "5 mm, 20 mA", 28, "ledGreen"),
        ("Yellow LED", "5 mm, 20 mA", 16, "ledYellow"),
    ]),
    ("6", "Dev boards", [
        ("ESP32-C3", "DevKitM-1, 4 MB flash", 3, "esp32"),
        ("AMS1117-3.3", "LDO module", 5, "ams"),
    ]),
]


USAGE = [
    ("2", "2N2222A", 4, "Audio preamp", "2026-11-18T12:00:00Z"),
    ("2", "2N3904", 2, "Logic probe", "2026-10-30T12:00:00Z"),
    ("1", "220R resistor", 10, "LED matrix", "2026-11-02T12:00:00Z"),
    ("5", "1N4148", 6, "Logic probe", "2026-10-30T12:00:00Z"),
    ("6", "ESP32-C3", 1, "Plant monitor", "2026-11-28T12:00:00Z"),
]


def seed(conn: sqlite3.Connection) -> None:
    stamp = now_iso()
    for number, label, parts in DRAWERS:
        cur = conn.execute(
            "INSERT INTO drawers (number, label, notes, created_at, updated_at) VALUES (?, ?, '', ?, ?)",
            (number, label, stamp, stamp),
        )
        drawer_id = cur.lastrowid
        for name, value, qty, key in parts:
            shot = DK[key]
            conn.execute(
                """
                INSERT INTO parts (
                  drawer_id, name, value, quantity, notes, photo_url, digikey_url, attribution, created_at, updated_at
                ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?)
                """,
                (drawer_id, name, value, qty, shot["photo"], shot["source"], shot["attribution"], stamp, stamp),
            )
    for number, name, qty, project, when in USAGE:
        part = conn.execute(
            """
            SELECT p.id, p.drawer_id, p.name, p.value, d.number AS drawer_number
            FROM parts p JOIN drawers d ON d.id = p.drawer_id
            WHERE d.number = ? AND p.name = ?
            """,
            (number, name),
        ).fetchone()
        conn.execute(
            """
            INSERT INTO usage_log (
              part_id, drawer_id, part_name, part_value, drawer_number,
              qty, action, purpose, project_name, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'out', 'build', ?, ?)
            """,
            (part["id"], part["drawer_id"], part["name"], part["value"], part["drawer_number"], qty, project, when),
        )
    conn.commit()
