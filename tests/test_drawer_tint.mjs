import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tintFor, TINTS, TINT_CSS } from "../frontend/drawer-card.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function hueDeg(hex) {
  const n = typeof hex === "number" ? hex : parseInt(String(hex).replace("#", ""), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return h;
}

function isYellowGold(hex) {
  const n = typeof hex === "number" ? hex : parseInt(String(hex).replace("#", ""), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const s = max === 0 ? 0 : (max - min) / max;
  const h = hueDeg(n);
  return s > 0.25 && h >= 20 && h <= 70;
}

if (TINTS.amber !== undefined || TINT_CSS.amber !== undefined) {
  throw new Error("amber must not remain in the tint maps");
}
if (TINTS.smoke !== 0x59656f || TINT_CSS.smoke !== "#59656f") {
  throw new Error(`smoke must be #59656f, got ${TINTS.smoke} ${TINT_CSS.smoke}`);
}
if (TINTS.clear !== 0x8fa3b3 || TINT_CSS.clear !== "#8fa3b3") {
  throw new Error(`clear must be #8fa3b3, got ${TINTS.clear} ${TINT_CSS.clear}`);
}

// Live occupied drawers 2 and 4 used to hash to amber (#d98a1c) and looked orange.
for (const number of ["1", "2", "3", "4", "5", "6", "8", "10", "17", "22", "28", "32"]) {
  const tint = tintFor({ number, partCount: number === "6" ? 2 : 1 });
  if (tint !== "smoke") throw new Error(`occupied drawer ${number} tinted ${tint}, expected smoke`);
  if (TINTS[tint] !== 0x59656f || TINT_CSS[tint] !== "#59656f") {
    throw new Error(`occupied drawer ${number} colour is not #59656f`);
  }
  if (isYellowGold(TINTS[tint]) || isYellowGold(TINT_CSS[tint])) {
    throw new Error(`occupied drawer ${number} uses a yellow/gold tint`);
  }
  const empty = tintFor({ number, partCount: 0 });
  if (empty !== "clear") throw new Error(`empty drawer ${number} tinted ${empty}, expected clear`);
  if (TINTS[empty] !== 0x8fa3b3 || isYellowGold(TINTS[empty])) {
    throw new Error(`empty drawer ${number} is not clear #8fa3b3`);
  }
}

if (!isYellowGold(0xd98a1c) || !isYellowGold("#ffb02e")) {
  throw new Error("sanity: former amber hexes should count as yellow/gold");
}

// Cache-busting: index.html and every frontend module import must carry a version query
// so a stale drawer-card.js cannot keep serving the old hashed amber tint.
const versionedImport = /(?:from\s+|import\()(["'])\.\/[^"']+\.(?:js|css)\?v=[^"']+\1/;
const files = [
  "frontend/index.html",
  "frontend/app.js",
  "frontend/drawer-grid.js",
  "frontend/three-scene.js",
];
for (const rel of files) {
  const text = readFileSync(join(root, rel), "utf8");
  const imports = [...text.matchAll(/from\s+"(\.\/[^"]+)"/g), ...text.matchAll(/import\("(\.\/[^"]+)"\)/g), ...text.matchAll(/(?:href|src)="([^"]+\.(?:js|css))"/g)];
  const moduleRefs = imports.map((m) => m[1]).filter((u) => /\.(js|css)$/.test(u.split("?")[0]) && !u.startsWith("data:"));
  // index.html also has stylesheet hrefs without "./"
  const needed = rel.endsWith("index.html")
    ? [...text.matchAll(/(?:href|src)="((?:styles|drawer-grid|app)\.[^"]+)"/g)].map((m) => m[1])
    : [...text.matchAll(/from\s+"(\.\/[^"]+)"/g), ...text.matchAll(/import\("(\.\/[^"]+)"\)/g)].map((m) => m[1]);
  if (!needed.length) throw new Error(`${rel} has no module/asset refs to version`);
  for (const ref of needed) {
    if (!/\?v=\d{8}-/.test(ref)) throw new Error(`${rel} missing cache-busting query on ${ref}`);
  }
}

console.log("ok: occupied drawers (incl. 2 and 4) are smoke #59656f, empty are clear #8fa3b3, imports are cache-busted");
