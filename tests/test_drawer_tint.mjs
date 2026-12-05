import { tintFor, TINTS, TINT_CSS } from "../frontend/drawer-card.js";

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

const numbers = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "22", "25", "26", "28", "32"];
for (const number of numbers) {
  const tint = tintFor({ number, partCount: 1 });
  if (tint !== "smoke") throw new Error(`occupied drawer ${number} tinted ${tint}, expected smoke`);
  if (isYellowGold(TINTS[tint]) || isYellowGold(TINT_CSS[tint])) {
    throw new Error(`occupied drawer ${number} uses a yellow/gold tint ${TINT_CSS[tint]}`);
  }
  const empty = tintFor({ number, partCount: 0 });
  if (empty !== "clear") throw new Error(`empty drawer ${number} tinted ${empty}, expected clear`);
  if (isYellowGold(TINTS[empty]) || isYellowGold(TINT_CSS[empty])) {
    throw new Error(`empty drawer ${number} uses a yellow/gold tint ${TINT_CSS[empty]}`);
  }
}

if (!isYellowGold(0xd98a1c) || !isYellowGold("#ffb02e")) {
  throw new Error("sanity: former amber hexes should count as yellow/gold");
}

console.log("ok: occupied drawers are smoke, empty are clear, none in the yellow/gold hue range");
