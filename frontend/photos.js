/**
 * Photo lookup for Drawer stock.
 *
 * Typed part names cannot call Digi-Key from this page: that lookup is
 * `lookupDigiKeyPhoto` in data.js and needs a backend with OAuth.
 * Until that returns a photo, this module asks Wikimedia Commons
 * (keyless API, CORS via origin=*). JPEG and PNG beat diagrams and SVG
 * symbols. If the search fails or the network is down, a small curated
 * map of known-good Commons files supplies a photo for common categories.
 *
 * The part record stores `photo` (https URL or a resized data URL) and
 * `attribution` (plain text). A future API can return the same two fields.
 */

const COMMONS_API = "https://commons.wikimedia.org/w/api.php";

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const SKIP_TITLE = /schema|diagram|schematic|symbol|circuit|cross[- ]section|pinout|waveform|construction|kennlinie/i;

const resistor = {
  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/e/e3/3_Resistors.jpg/500px-3_Resistors.jpg",
  attribution: "Afrank99 · CC BY-SA 2.5",
};
const capacitor = {
  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/5/50/Soviet_ceramic_disc_capacitors_01.jpg/500px-Soviet_ceramic_disc_capacitors_01.jpg",
  attribution: "Retired electrician · CC0",
};
const electrolytic = {
  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/f/f6/Electrolytic_capacitors-P1090328.JPG/500px-Electrolytic_capacitors-P1090328.JPG",
  attribution: "Elcap · CC0",
};
const transistor = {
  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/4/4c/2N3904.jpg/500px-2N3904.jpg",
  attribution: "Windell Oskay · CC BY 2.0",
};
const diode = {
  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/f/f2/Diode_1n4148.jpg/500px-Diode_1n4148.jpg",
  attribution: "Vonvon · CC BY-SA 3.0",
};
const led = {
  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c8/5mm_Red_LED.jpg/500px-5mm_Red_LED.jpg",
  attribution: "oomlout · CC BY-SA 2.0",
};
const optocoupler = {
  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/c/cf/Hewlett-Packard_DeskJet_1220C_-_board_1_-_Sharp_PC817-0005.jpg/500px-Hewlett-Packard_DeskJet_1220C_-_board_1_-_Sharp_PC817-0005.jpg",
  attribution: "Raimond Spekking · CC BY-SA 4.0",
};
const mosfet = {
  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/7/75/MosFet_Macro.jpg/500px-MosFet_Macro.jpg",
  attribution: "TipFox · CC BY-SA 4.0",
};
const esp32 = {
  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/9/9c/ESP32-C3_RISC-V_NodeMCU_board.jpg/500px-ESP32-C3_RISC-V_NodeMCU_board.jpg",
  attribution: "Popolon · CC BY-SA 4.0",
};

/** Category id -> known-good Commons file. First match wins. */
const FALLBACKS = [
  { id: "electrolytic capacitor", test: /electrolytic/i, photo: electrolytic },
  { id: "optocoupler", test: /optocoupl|\bpc817\b|\b4n35\b/i, photo: optocoupler },
  { id: "MOSFET", test: /mosfet|\b2n7000\b|\bbs170\b/i, photo: mosfet },
  { id: "ESP32 dev board", test: /esp32/i, photo: esp32 },
  { id: "LED", test: /\bleds?\b/i, photo: led },
  { id: "diode", test: /\bdiode\b|\b1n4148\b|\b1n4007\b/i, photo: diode },
  { id: "transistor TO-92", test: /transistor|\bto-?92\b|\b2n2222|\b2n3904\b|\b2n3906\b/i, photo: transistor },
  { id: "capacitor", test: /capacitor|\b\d+(?:\.\d+)?\s*(?:nf|uf|µf|pf)\b/i, photo: capacitor },
  { id: "resistor", test: /resistor|\b\d+(?:\.\d+)?\s*k(?:ohm)?\b|\b\d+\s*r\b/i, photo: resistor },
];

function stripHtml(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function attributionFrom(meta) {
  if (!meta) return "";
  const artist = stripHtml(meta.Artist?.value).replace(/^by\s+/i, "");
  const license = stripHtml(meta.LicenseShortName?.value);
  const name = artist.split(/[|]/)[0].trim().slice(0, 80);
  return [name, license].filter(Boolean).join(" · ").slice(0, 160);
}

function stripQuery(url) {
  try {
    const parsed = new URL(url);
    // thumb.wikimedia.org and upload.wikimedia.org serve the same thumbnail path.
    const host = parsed.hostname === "thumb.wikimedia.org" ? "upload.wikimedia.org" : parsed.hostname;
    return `${parsed.protocol}//${host}${parsed.pathname}`;
  } catch {
    return url;
  }
}

async function commonsQuery(params, signal) {
  const url = COMMONS_API + "?" + new URLSearchParams(params);
  const headers = { Accept: "application/json" };
  let response = await fetch(url, { signal, headers });
  if (response.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    response = await fetch(url, { signal, headers });
  }
  if (!response.ok) throw new Error("Commons unavailable");
  return response.json();
}

export function fallbackFor(term) {
  const text = String(term || "").trim();
  if (!text) return null;
  const rule = FALLBACKS.find((item) => item.test.test(text));
  if (!rule) return null;
  return { url: rule.photo.url, attribution: rule.photo.attribution, source: "fallback", category: rule.id };
}

/**
 * Search Commons the way the app does when a part name is typed.
 * Returns { url, attribution, source: "commons" } or null.
 */
export async function searchCommons(term, { signal } = {}) {
  const query = String(term || "").trim();
  if (query.length < 2) return null;
  const data = await commonsQuery(
    {
      action: "query",
      generator: "search",
      gsrnamespace: "6",
      gsrsearch: query,
      gsrlimit: "5",
      prop: "imageinfo",
      iiprop: "url|mime|extmetadata",
      iiurlwidth: "400",
      format: "json",
      origin: "*",
    },
    signal,
  );
  const pages = Object.values(data?.query?.pages || {})
    .filter((page) => page.imageinfo && page.imageinfo[0])
    .sort((a, b) => (a.index ?? 99) - (b.index ?? 99));

  const photos = [];
  for (const page of pages) {
    const info = page.imageinfo[0];
    const mime = info.mime || "";
    if (!PHOTO_TYPES.has(mime)) continue;
    if (SKIP_TITLE.test(page.title || "")) continue;
    const raw = info.thumburl || info.url;
    if (!raw) continue;
    photos.push({
      mime,
      url: stripQuery(raw),
      attribution: attributionFrom(info.extmetadata),
    });
  }
  const jpeg = photos.find((photo) => photo.mime === "image/jpeg" || photo.mime === "image/webp");
  const chosen = jpeg || photos[0];
  if (!chosen) return null;
  return { url: chosen.url, attribution: chosen.attribution, source: "commons" };
}

/** Commons search, then the curated file for this kind of part. */
export async function lookupPhoto(term, { signal } = {}) {
  try {
    const hit = await searchCommons(term, { signal });
    if (hit) return hit;
  } catch (error) {
    if (error && error.name === "AbortError") throw error;
  }
  return fallbackFor(term);
}

/** Downscale a chosen photo to about 800px so a data URL fits in localStorage. */
export function resizeImageFile(file) {
  const type = file && file.type ? file.type : "";
  if (!type.startsWith("image/") || type === "image/svg+xml") {
    return Promise.reject(new Error("Use a JPEG, PNG, or WebP photo."));
  }
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const maxEdge = 800;
      const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(objectUrl);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Couldn't read that photo. Try a JPEG or PNG."));
    };
    image.src = objectUrl;
  });
}
