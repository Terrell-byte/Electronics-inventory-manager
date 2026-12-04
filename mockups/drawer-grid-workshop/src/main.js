import {
  WebGLRenderer, Scene, PerspectiveCamera, HemisphereLight, DirectionalLight, Raycaster, Vector2, Vector3, MathUtils,
  Mesh, Group, BoxGeometry, ExtrudeGeometry, Shape, PlaneGeometry, CapsuleGeometry, CircleGeometry,
  MeshLambertMaterial, MeshPhongMaterial, MeshBasicMaterial, CanvasTexture, SRGBColorSpace, AdditiveBlending, DoubleSide, Color,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// ---------- Sample data (same as before; real model = number, label, parts[]); `tint` is just a drawer-front colour ----------
const P = (name, value, qty, footprint, notes) => ({ name, value, qty, footprint, notes });
const DRAWERS = [
  { number: "1", label: "Terminals", tint: "amber", parts: [
    P("Dual screw terminal block", "732-10955-ND", 8, "5.08 mm", "2-pos, 16 A"),
    P("Wago 221-412 splice", "221-412", 20, "", "2-conductor lever nut"),
    P("Barrel jack 2.1 mm", "CP-002A-ND", 6, "THT", "Panel mount") ] },
  { number: "2", label: "Resistors", tint: "blue", parts: [
    P("Resistor 10k", "10kΩ 1%", 120, "0805", ""), P("Resistor 4.7k", "4.7kΩ 1%", 80, "0805", "I²C pull-ups"),
    P("Resistor 220", "220Ω 5%", 60, "THT", "LED limiters"), P("Resistor 1k", "1kΩ 1%", 100, "0603", ""),
    P("Resistor 100k", "100kΩ 1%", 50, "0805", "") ] },
  { number: "3", label: "Capacitors", tint: "blue", parts: [
    P("Ceramic cap 100n", "100nF X7R", 200, "0805", "Decoupling"), P("Electrolytic 100µ", "100µF 25V", 15, "Radial", ""),
    P("Ceramic cap 10µ", "10µF X5R", 40, "0805", ""), P("Tantalum 22µ", "22µF 16V", 10, "1206", "") ] },
  { number: "4", label: "Connectors", tint: "smoke", parts: [
    P("JST-XH 2-pin", "B2B-XH-A", 30, "2.5 mm", ""), P("Pin header 1×40", "2.54 mm", 12, "THT", "Breakable"),
    P("USB-C receptacle", "USB4105-GF-A", 6, "SMD", "") ] },
  { number: "5", label: "ICs", tint: "smoke", parts: [
    P("ESP32-C3 module", "ESP32-C3-MINI-1", 4, "Module", ""), P("LM1117 3.3 V", "LM1117-3.3", 10, "SOT-223", "LDO"),
    P("NE555 timer", "NE555P", 8, "DIP-8", ""), P("ATtiny85", "ATTINY85-20PU", 5, "DIP-8", "") ] },
  { number: "6", label: "LEDs", tint: "green", parts: [
    P("LED red 5 mm", "Red 2 V", 50, "THT", ""), P("LED green 5 mm", "Green 2.1 V", 50, "THT", ""),
    P("WS2812B", "Addressable RGB", 30, "5050", ""), P("LED white 3 mm", "White 3 V", 40, "THT", ""),
    P("LED blue 0805", "Blue 3 V", 60, "0805", "") ] },
  { number: "7", label: "Transistors", tint: "smoke", parts: [
    P("2N2222A", "NPN 40 V", 25, "TO-92", ""), P("BC557", "PNP 45 V", 20, "TO-92", ""), P("BC547", "NPN 45 V", 30, "TO-92", "") ] },
  { number: "8", label: "MOSFETs", tint: "smoke", parts: [ P("IRLZ44N", "55 V 47 A logic", 6, "TO-220", ""), P("AO3400", "30 V 5.7 A", 20, "SOT-23", "") ] },
  { number: "9", label: "Optocouplers", tint: "green", parts: [ P("PC817", "PC817C", 12, "DIP-4", ""), P("6N137", "High-speed", 4, "DIP-8", "") ] },
  { number: "10", label: "Dev boards", tint: "amber", parts: [ P("Raspberry Pi Pico", "RP2040", 3, "Module", ""), P("ESP32 DevKitC", "ESP32-WROOM-32E", 2, "Module", "") ] },
  { number: "11", label: "Crystals", tint: "smoke", parts: [ P("Crystal 16 MHz", "HC-49S", 10, "THT", ""), P("Crystal 32.768 kHz", "Watch crystal", 8, "THT", "") ] },
  { number: "12", label: "Hardware", tint: "smoke", parts: [ P("M3 standoff 10 mm", "Brass M-F", 40, "", "") ] },
  { number: "13", label: "Jumpers", tint: "clear", parts: [] },
  { number: "14", label: "Heatshrink", tint: "clear", parts: [] },
  { number: "15", label: "Fuses", tint: "clear", parts: [] },
  { number: "16", label: "Wire", tint: "clear", parts: [] },
];
const TINTS = { amber: 0xd98a1c, blue: 0x3f86d0, green: 0x2fa36b, smoke: 0x59656f, clear: 0x8fa3b3 };
const TINT_CSS = { amber: "#d98a1c", blue: "#3f86d0", green: "#2fa36b", smoke: "#6b7884", clear: "#8fa3b3" };
const byNumber = new Map(DRAWERS.map((d) => [d.number, d]));
const countText = (d) => (d.parts.length === 0 ? "Empty" : d.parts.length === 1 ? "1 part" : `${d.parts.length} parts`);
const pad2 = (n) => String(n).padStart(2, "0");

const reduceMotionMq = matchMedia("(prefers-reduced-motion: reduce)");
let reduceMotion = reduceMotionMq.matches;
reduceMotionMq.addEventListener?.("change", (e) => { reduceMotion = e.matches; });

const $ = (s) => document.querySelector(s);
const gridView = $("#grid-view"), contentsView = $("#contents-view"), stage = $("#stage"), hitLayer = $("#hit-layer"), fader = $("#fader");
const qs = new URLSearchParams(location.search);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

// ---------- DrawerContents (stays DOM) ----------
const GLYPH = `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#ffb02e" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 3v3M12 3v3M15 3v3M9 18v3M12 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/></svg>`;
function renderContents(d) {
  contentsView.replaceChildren(
    h("header", { class: "top is-detail" },
      h("div", {},
        h("nav", { class: "crumbs", "aria-label": "Breadcrumb" },
          h("a", { href: "#/" }, "Cabinet"), h("span", { "aria-hidden": "true" }, "/"), h("span", {}, `Drawer ${pad2(d.number)}`)),
        h("div", { class: "dhead" },
          h("span", { class: "dnum" }, pad2(d.number)),
          h("div", {}, h("h1", { style: "margin:0" }, d.label), h("p", { class: "sub" }, countText(d))))),
      h("div", { class: "acts" },
        h("button", { class: "btn", type: "button", id: "back-btn", onclick: () => { location.hash = "#/"; } }, "← Back to cabinet"),
        h("button", { class: "btn primary", type: "button" }, "+ Add part"))),
    h("div", { class: "panel", role: "list" },
      d.parts.length === 0 ? h("p", { class: "empty-note" }, "This drawer is empty.") :
      d.parts.map((p) => h("article", { class: "part", role: "listitem" },
        h("div", { class: "thumb", html: GLYPH }),
        h("div", {}, h("p", { class: "pname" }, p.name), h("p", { class: "pval" }, p.value + (p.footprint ? ` · ${p.footprint}` : "")),
          p.notes ? h("p", { class: "pnotes" }, p.notes) : null),
        h("div", { class: "qty" }, h("b", {}, String(p.qty)), h("span", {}, "in stock")),
        h("div", { class: "acts" }, h("button", { class: "btn", type: "button" }, "Edit"), h("button", { class: "btn", type: "button" }, "Checkout"))))));
}

// ---------- DOM fallback grid (no WebGL), same theme ----------
function buildFallback() {
  $("#fallback").replaceChildren(...DRAWERS.map((d) =>
    h("button", { class: "fb-card" + (d.parts.length ? "" : " empty"), style: `--tint:${TINT_CSS[d.tint]}`, type: "button", role: "listitem",
      onclick: () => { location.hash = `#/drawer/${d.number}`; } },
      h("span", { class: "l" }, `${pad2(d.number)} ${d.label}`), h("span", { class: "c" }, h("i", {}), countText(d)))));
}

// ---------- Quality tiers: pixel ratio + AA picked from device hints; adaptive governor lowers it further ----------
const lowEnd = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 2;
const small = Math.min(innerWidth, innerHeight) <= 820;
let pixelRatio = Math.min(devicePixelRatio || 1, 1.5);
if (small) pixelRatio = Math.min(pixelRatio, 1.25);
if (lowEnd) pixelRatio = Math.min(pixelRatio, 1);
if (qs.has("pr")) pixelRatio = +qs.get("pr");
const adaptive = qs.get("adapt") !== "0";
const MIN_PR = 0.75;

let renderer = null;
try {
  const t = document.createElement("canvas");
  if (!(t.getContext("webgl2") || t.getContext("webgl"))) throw new Error("no webgl");
  renderer = new WebGLRenderer({ antialias: !lowEnd && devicePixelRatio < 2, alpha: true, powerPreference: "low-power", stencil: false, depth: true });
} catch { document.body.classList.add("no-webgl"); buildFallback(); }

// ---------- Geometry constants ----------
const SLOT_W = 1.5, SLOT_H = 0.82, GAP = 0.12, BORDER = 0.2, CAB_D = 1.5;
const FW = SLOT_W - 0.04, FH = SLOT_H - 0.04, FT = 0.05, BEV = 0.016;
const N = DRAWERS.length;
let COLS = 4, ROWS = 4, CAB_W = 0, CAB_H = 0;

let scene, camera, raycaster, pointer, drawers = [], fronts = [], hovered = null, focused = null, opening = null;
let needsRender = true, rafId = 0, lastT = 0, camAnim = null, carcass = null;
const camBase = { pos: new Vector3(), target: new Vector3() };

function roundRect(g, x, y, w, h2, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h2, r); g.arcTo(x + w, y + h2, x, y + h2, r); g.arcTo(x, y + h2, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function roundedRectShape(w, h2, r) {
  const s = new Shape(), x = -w / 2, y = -h2 / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h2 - r); s.quadraticCurveTo(x + w, y + h2, x + w - r, y + h2);
  s.lineTo(x + r, y + h2); s.quadraticCurveTo(x, y + h2, x, y + h2 - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

// One 2048×512 atlas holds all 16 label strips (4×4 cells of 512×128): one texture, one material, one upload.
const ATLAS_COLS = 4, ATLAS_ROWS = 4;
function buildAtlas() {
  const CW = 512, CH = 128, c = document.createElement("canvas");
  c.width = CW * ATLAS_COLS; c.height = CH * ATLAS_ROWS;
  const g = c.getContext("2d");
  DRAWERS.forEach((d, i) => {
    const ox = (i % ATLAS_COLS) * CW, oy = Math.floor(i / ATLAS_COLS) * CH, empty = d.parts.length === 0;
    g.fillStyle = empty ? "#c9d2d9" : "#e9eef2"; g.fillRect(ox, oy, CW, CH);
    g.fillStyle = TINT_CSS[d.tint]; g.fillRect(ox, oy, 14, CH);       // tinted edge of the label strip
    g.fillStyle = "#10161c"; g.textBaseline = "alphabetic";
    let size = 54; g.font = `800 ${size}px 'JetBrains Mono', monospace`;
    const text = `${pad2(d.number)} ${d.label.toUpperCase()}`;
    while (g.measureText(text).width > CW - 52 && size > 30) { size -= 2; g.font = `800 ${size}px 'JetBrains Mono', monospace`; }
    g.fillText(text, ox + 34, oy + 62);
    g.font = "600 28px 'JetBrains Mono', monospace"; g.fillStyle = empty ? "#44525e" : "#7a3d12";
    g.fillText(countText(d).toUpperCase(), ox + 36, oy + 106);
    g.strokeStyle = "#20282f"; g.lineWidth = 12; g.strokeRect(ox + 6, oy + 6, CW - 12, CH - 12); // printed-in holder frame (saves a mesh per drawer)
  });
  const tex = new CanvasTexture(c); tex.colorSpace = SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}
// Soft radial blob: baked "shadow" and LED-glow sprite texture (128×128, shared).
function buildBlob() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.45, "rgba(255,255,255,.45)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

const box = (w, h2, d, x, y, z) => { const g = new BoxGeometry(w, h2, d); g.translate(x, y, z); return g; };

function buildCarcass() {
  if (carcass) { carcass.children.forEach((m) => m.geometry.dispose()); scene.remove(carcass); }
  carcass = new Group();
  const steel = [], copperBits = [], bd = 0.1;
  const bar = (w, h2, x, y, d = bd, z = -bd / 2 + 0.035) => steel.push(box(w, h2, d, x, y, z));
  bar(CAB_W, BORDER, 0, CAB_H / 2 - BORDER / 2); bar(CAB_W, BORDER, 0, -CAB_H / 2 + BORDER / 2);
  bar(BORDER, CAB_H, -CAB_W / 2 + BORDER / 2, 0); bar(BORDER, CAB_H, CAB_W / 2 - BORDER / 2, 0);
  for (let r = 1; r < ROWS; r++) bar(CAB_W - 2 * BORDER, GAP, 0, CAB_H / 2 - BORDER - r * SLOT_H - (r - 0.5) * GAP);
  for (let c = 1; c < COLS; c++) bar(GAP, CAB_H - 2 * BORDER, -CAB_W / 2 + BORDER + c * SLOT_W + (c - 0.5) * GAP, 0);
  for (let i = N; i < ROWS * COLS; i++) {   // blanking plates for unused slots (e.g. 16 drawers in 3 columns)
    const col = i % COLS, row = Math.floor(i / COLS);
    steel.push(box(SLOT_W, SLOT_H, 0.05, -CAB_W / 2 + BORDER + col * (SLOT_W + GAP) + SLOT_W / 2, CAB_H / 2 - BORDER - row * (SLOT_H + GAP) - SLOT_H / 2, 0.01));
  }
  steel.push(box(CAB_W + 0.1, 0.07, CAB_D * 0.5, 0, CAB_H / 2 + 0.035, -CAB_D * 0.25 + 0.06));      // top cap
  steel.push(box(CAB_W - 0.1, 0.14, CAB_D * 0.5, 0, -CAB_H / 2 - 0.07, -CAB_D * 0.25));              // plinth
  steel.push(box(0.16, 0.05, CAB_D * 0.5, -CAB_W / 2 + 0.2, -CAB_H / 2 - 0.165, -CAB_D * 0.25), box(0.16, 0.05, CAB_D * 0.5, CAB_W / 2 - 0.2, -CAB_H / 2 - 0.165, -CAB_D * 0.25));
  copperBits.push(box(CAB_W - 0.06, 0.014, 0.012, 0, CAB_H / 2 - 0.02, 0.037));                       // thin copper "trace" inlay on the frame
  copperBits.push(box(CAB_W - 0.06, 0.014, 0.012, 0, -CAB_H / 2 + 0.02, 0.037));
  const back = new Mesh(box(CAB_W - 2 * BORDER + 0.1, CAB_H - 2 * BORDER + 0.1, 0.02, 0, 0, -CAB_D + 0.1), new MeshBasicMaterial({ color: 0x05080b }));
  carcass.add(new Mesh(mergeGeometries(steel), mats.steel), new Mesh(mergeGeometries(copperBits), mats.copperFlat), back);
  scene.add(carcass);
}

// Per-layout drawer positions, soft wall/floor shadows and carcass.
let wallShadow, floorShadow;
function layout(cols) {
  COLS = cols; ROWS = Math.ceil(N / COLS);
  CAB_W = COLS * SLOT_W + (COLS - 1) * GAP + 2 * BORDER; CAB_H = ROWS * SLOT_H + (ROWS - 1) * GAP + 2 * BORDER;
  buildCarcass();
  drawers.forEach((dr, i) => {
    const col = i % COLS, row = Math.floor(i / COLS);
    dr.cx = -CAB_W / 2 + BORDER + col * (SLOT_W + GAP) + SLOT_W / 2;
    dr.by = CAB_H / 2 - BORDER - row * (SLOT_H + GAP) - SLOT_H + 0.02;
    dr.center.set(dr.cx, dr.by + FH / 2, 0.1);
    dr.pivot.position.set(dr.cx, dr.by, 0.035);
    dr.shadow.position.set(dr.cx, dr.by - 0.2, 0.145);
    dr.shadow.scale.set(FW * 1.18, 0.62, 1);
    applyPose(dr);
  });
  wallShadow.scale.set(CAB_W * 1.5, CAB_H * 1.35, 1); wallShadow.position.set(0, -0.05, -CAB_D - 0.2);
  floorShadow.scale.set(CAB_W * 1.15, CAB_D * 1.3, 1); floorShadow.position.set(0, -CAB_H / 2 - 0.2, -CAB_D / 2);
}

const mats = {};
function buildScene() {
  scene = new Scene();
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.shadowMap.enabled = false;           // no real-time shadows: baked blobs instead
  stage.prepend(renderer.domElement);
  renderer.domElement.setAttribute("aria-hidden", "true");
  camera = new PerspectiveCamera(26, 1, 0.1, 60);
  raycaster = new Raycaster(); pointer = new Vector2();

  scene.add(new HemisphereLight(0xdfeaff, 0x1b232b, 1.9));
  const key = new DirectionalLight(0xfff2de, 1.7); key.position.set(-2.5, 6, 9); scene.add(key);

  const blob = buildBlob(), atlas = buildAtlas();
  mats.steel = new MeshLambertMaterial({ color: 0x3a444e });
  mats.copperFlat = new MeshLambertMaterial({ color: 0xb8714a, emissive: 0x2b1408 });
  mats.tray = new MeshLambertMaterial({ color: 0x9fb0be, side: DoubleSide });
  mats.handle = new MeshPhongMaterial({ color: 0xc27b4d, specular: 0xffd9bd, shininess: 60 });
  mats.label = new MeshBasicMaterial({ map: atlas, toneMapped: false });
  const shadowMatBase = new MeshBasicMaterial({ map: blob, color: 0x000000, transparent: true, depthWrite: false, opacity: 0 });

  // Soft contact shadows (baked blob): behind the cabinet and on the floor
  wallShadow = new Mesh(new PlaneGeometry(1, 1), shadowMatBase.clone()); wallShadow.material.opacity = 0.55; wallShadow.renderOrder = -2; scene.add(wallShadow);
  floorShadow = new Mesh(new PlaneGeometry(1, 1), shadowMatBase.clone()); floorShadow.material.opacity = 0.6; floorShadow.rotation.x = -Math.PI / 2; floorShadow.renderOrder = -1; scene.add(floorShadow);

  // Shared low-poly geometry
  const frontGeo = new ExtrudeGeometry(roundedRectShape(FW - 2 * BEV, FH - 2 * BEV, 0.05), { depth: FT, bevelEnabled: true, bevelThickness: BEV, bevelSize: BEV, bevelSegments: 2, curveSegments: 4 });
  frontGeo.translate(0, FH / 2, -FT - BEV);  // pivot = bottom-front edge
  const BOX_D = CAB_D - 0.25, BW = FW - 0.12, BH = FH * 0.72, WALL = 0.025;
  const trayGeo = mergeGeometries([
    box(WALL, BH, BOX_D, -BW / 2, BH / 2, -BOX_D / 2), box(WALL, BH, BOX_D, BW / 2, BH / 2, -BOX_D / 2),
    box(BW, WALL, BOX_D, 0, WALL / 2, -BOX_D / 2), box(BW, WALL, WALL, 0, BH / 2, -BOX_D + WALL / 2)]);
  trayGeo.translate(0, 0.03, -FT - 2 * BEV);
  const bar = new CapsuleGeometry(0.024, 0.34, 2, 8); bar.rotateZ(Math.PI / 2); bar.translate(0, FH * 0.2, 0.075);
  const posts = [box(0.03, 0.03, 0.06, -0.17, FH * 0.2, 0.035), box(0.03, 0.03, 0.06, 0.17, FH * 0.2, 0.035)];
  const handleGeo = mergeGeometries([bar, ...posts]);
  const LW = FW * 0.9, LH = LW / 4, ledGeo = new CircleGeometry(0.03, 10), haloGeo = new PlaneGeometry(0.4, 0.4);
  const glassCache = {};

  DRAWERS.forEach((d, i) => {
    const pivot = new Group();
    const glass = new MeshPhongMaterial({ color: TINTS[d.tint], specular: 0x9fb0c0, shininess: 70, transparent: true, opacity: d.tint === "clear" ? 0.42 : 0.7, emissive: 0x000000 });
    const front = new Mesh(frontGeo, glass); front.renderOrder = 1; front.userData.number = d.number; pivot.add(front); fronts.push(front);
    pivot.add(new Mesh(trayGeo, mats.tray));
    // label strip UVs → this drawer's atlas cell
    const lg = new PlaneGeometry(LW, LH), uv = lg.attributes.uv, c = i % ATLAS_COLS, r = Math.floor(i / ATLAS_COLS);
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (c + uv.getX(k)) / ATLAS_COLS, 1 - (r + 1 - uv.getY(k)) / ATLAS_ROWS);
    const ly = FH * 0.64;
    const label = new Mesh(lg, mats.label); label.position.set(0, ly, 0.006);
    pivot.add(label, new Mesh(handleGeo, mats.handle));
    const on = d.parts.length > 0;
    const led = new Mesh(ledGeo, new MeshBasicMaterial({ color: on ? 0x2fbf80 : 0x35414c })); led.position.set(FW / 2 - 0.1, FH * 0.2, 0.012);
    const halo = new Mesh(haloGeo, new MeshBasicMaterial({ map: blob, color: 0x3ddc97, transparent: true, opacity: on ? 0.28 : 0, blending: AdditiveBlending, depthWrite: false }));
    halo.position.copy(led.position); halo.position.z += 0.003; halo.renderOrder = 3;
    pivot.add(led, halo);
    const shadow = new Mesh(new PlaneGeometry(1, 1), shadowMatBase.clone()); shadow.renderOrder = 2;
    scene.add(pivot, shadow);
    drawers.push({ d, pivot, glass, led, halo, shadow, on, s: 0, v: 0, target: 0, hitEl: null, center: new Vector3(), cx: 0, by: 0 });
  });
  layout(4);
}

// ---------- Accessible overlay ----------
function buildHitLayer() {
  for (const dr of drawers) {
    const b = h("button", { class: "hit", type: "button", role: "listitem", "aria-label": `Drawer ${dr.d.number}, ${dr.d.label}, ${countText(dr.d)}`,
      onfocus: () => { focused = dr; refreshTargets(); }, onblur: () => { if (focused === dr) focused = null; refreshTargets(); },
      onclick: () => openDrawer(dr) });
    hitLayer.append(b); dr.hitEl = b;
  }
}
function placeHitTargets() {
  const r = stage.getBoundingClientRect(), v = new Vector3();
  for (const dr of drawers) {
    const corners = [[-SLOT_W / 2, 0], [SLOT_W / 2, SLOT_H]].map(([x, y]) => {
      v.set(dr.cx + x, dr.by + y, 0.1).project(camera);
      return [(v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height];
    });
    Object.assign(dr.hitEl.style, { left: `${corners[0][0]}px`, top: `${corners[1][1]}px`, width: `${corners[1][0] - corners[0][0]}px`, height: `${corners[0][1] - corners[1][1]}px` });
  }
}
const colsFor = (w, hgt) => { const a = w / hgt; return a < 0.75 ? 2 : a < 1.25 ? 3 : 4; };
function setPR(v) { pixelRatio = v; renderer.setPixelRatio(v); renderer.setSize(stage.clientWidth, stage.clientHeight, false); }
function fitCamera() {
  const w = stage.clientWidth, hgt = stage.clientHeight;
  if (!w || !hgt) return;
  const cols = colsFor(w, hgt);
  if (cols !== COLS) layout(cols);
  renderer.setSize(w, hgt, false);
  camera.aspect = w / hgt;
  const tan = Math.tan(MathUtils.degToRad(camera.fov) / 2);
  const needW = CAB_W + 0.4, needH = CAB_H + 0.75;
  const dist = Math.max(needH / 2 / tan, needW / 2 / (tan * camera.aspect));
  const elev = MathUtils.degToRad(9);
  camBase.target.set(0, -0.08, 0);
  camBase.pos.set(0, camBase.target.y + Math.sin(elev) * dist, Math.cos(elev) * dist);
  if (!camAnim) { camera.position.copy(camBase.pos); camera.lookAt(camBase.target); }
  camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  placeHitTargets(); invalidate();
}

// ---------- Interaction (pointer = mouse/pen hover; touch = tap only, no hover dependency) ----------
function pick(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects(fronts, false)[0];
  return hit ? drawers.find((x) => x.d.number === hit.object.userData.number) : null;
}
function refreshTargets() {
  for (const dr of drawers) dr.target = dr === opening ? 1.6 : (dr === hovered || dr === focused) ? 1 : 0;
  invalidate();
}
function bindPointer() {
  const cv = renderer.domElement;
  cv.addEventListener("pointermove", (ev) => {
    if (ev.pointerType === "touch" || opening) return;
    const dr = pick(ev);
    if (dr !== hovered) { hovered = dr; cv.style.cursor = dr ? "pointer" : "default"; refreshTargets(); }
  });
  cv.addEventListener("pointerleave", () => { hovered = null; cv.style.cursor = "default"; refreshTargets(); });
  cv.addEventListener("click", (ev) => { const dr = pick(ev); if (dr) openDrawer(dr, ev.pointerType === "touch"); });
}

// ---------- Animation: damped spring per drawer, render on demand, adaptive pixel-ratio governor ----------
const K = 210, ZETA = 0.72, C = 2 * Math.sqrt(K) * ZETA;
const PULL = 0.42, TILT = MathUtils.degToRad(12), DROP = 0.025;
const GREEN = new Color(0x2fbf80), AMBER = new Color(0xffb02e), OFF = new Color(0x35414c), tmp = new Color();
function applyPose(dr) {
  const s = dr.s, hl = Math.min(Math.max(s, 0), 1);
  dr.pivot.position.z = 0.035 + (reduceMotion ? hl * 0.16 : s * PULL);
  dr.pivot.position.y = dr.by - (reduceMotion ? 0 : hl * DROP);
  dr.pivot.rotation.x = reduceMotion ? 0 : Math.min(s, 1.2) * TILT;
  const tint = TINTS[dr.d.tint];
  dr.glass.emissive.setHex(tint).multiplyScalar(0.28 * hl);
  dr.glass.opacity = (dr.d.tint === "clear" ? 0.42 : 0.7) + 0.14 * hl;
  tmp.copy(dr.on ? GREEN : OFF).lerp(AMBER, hl); dr.led.material.color.copy(tmp);
  dr.halo.material.color.copy(tmp); dr.halo.material.opacity = (dr.on ? 0.28 : 0) + 0.42 * hl;
  dr.halo.scale.setScalar(1 + 0.25 * hl);
  dr.shadow.material.opacity = reduceMotion ? 0 : 0.5 * Math.min(s, 1.2);
  dr.shadow.visible = dr.shadow.material.opacity > 0.01; dr.halo.visible = dr.halo.material.opacity > 0.01;   // skip draw calls for idle drawers
}
function invalidate() { needsRender = true; if (!rafId) { lastT = 0; rafId = requestAnimationFrame(tick); } }
let ema = 16, slowFrames = 0, activeFrames = 0;
function tick(now) {
  rafId = 0;
  const dt = lastT ? Math.min(0.033, (now - lastT) / 1000) : 1 / 60, raw = lastT ? now - lastT : 16; lastT = now;
  let moving = false;
  for (const dr of drawers) {
    if (dr.s === dr.target && dr.v === 0) continue;
    for (let i = 0; i < 2; i++) { const a = K * (dr.target - dr.s) - C * dr.v; dr.v += a * dt / 2; dr.s += dr.v * dt / 2; }
    if (Math.abs(dr.target - dr.s) < 1e-4 && Math.abs(dr.v) < 1e-3) { dr.s = dr.target; dr.v = 0; } else moving = true;
    applyPose(dr);
  }
  if (camAnim) {
    const t = Math.min(1, (now - camAnim.t0) / camAnim.ms), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    camera.position.lerpVectors(camAnim.fromPos, camAnim.toPos, e);
    camera.lookAt(tmpV.lerpVectors(camAnim.fromTgt, camAnim.toTgt, e));
    if (t >= 1) { const done = camAnim.done; camAnim = null; done?.(); } else moving = true;
  }
  if (needsRender || moving) { renderer.render(scene, camera); needsRender = false; }
  // adaptive quality: if animation frames are consistently slow, step the pixel ratio down
  if (moving && lastT && raw < 200) {
    ema = ema * 0.85 + raw * 0.15; activeFrames++;
    if (adaptive && activeFrames > 12 && ema > 26 && pixelRatio > MIN_PR) { setPR(Math.max(MIN_PR, +(pixelRatio * 0.8).toFixed(2))); needsRender = true; activeFrames = 0; ema = 16; }
  }
  if (moving) rafId = requestAnimationFrame(tick);
}
const tmpV = new Vector3();

// ---------- Click → dolly → fade → #/drawer/<n> ----------
function openDrawer(dr, isTouch = false) {
  if (opening) return;
  opening = dr; refreshTargets();
  const go = () => { fader.classList.add("on"); setTimeout(() => { location.hash = `#/drawer/${dr.d.number}`; }, 180); };
  if (reduceMotion) { setTimeout(go, 60); return; }
  const toTgt = dr.center.clone().add(new Vector3(0, 0.05, 0.4));
  const toPos = toTgt.clone().add(new Vector3(0, 0.55, 2.6));
  camAnim = { t0: performance.now(), ms: isTouch || small ? 420 : 600, fromPos: camera.position.clone(), toPos, fromTgt: camBase.target.clone(), toTgt, done: go };
  invalidate();
}
function resetGrid() {
  camAnim = null; camera.position.copy(camBase.pos); camera.lookAt(camBase.target);
  opening = null; hovered = null; refreshTargets();
}

// Only restore focus to the drawer after keyboard use (a tap shouldn't leave a focus ring behind)
let keyboardNav = false;
addEventListener("keydown", () => { keyboardNav = true; }, true);
addEventListener("pointerdown", () => { keyboardNav = false; }, true);

// ---------- Hash router ----------
function route() {
  const m = location.hash.match(/^#\/drawer\/([^/]+)$/);
  const d = m && byNumber.get(decodeURIComponent(m[1]));
  if (d) {
    renderContents(d);
    gridView.hidden = true; contentsView.hidden = false; contentsView.scrollTop = 0;
    requestAnimationFrame(() => { fader.classList.remove("on"); $("#back-btn")?.focus({ preventScroll: true }); });
  } else {
    const prev = opening;
    contentsView.hidden = true; gridView.hidden = false; fader.classList.remove("on");
    if (renderer) { fitCamera(); resetGrid(); if (keyboardNav) prev?.hitEl?.focus({ preventScroll: true }); }
  }
}
async function start() {
  if (renderer) {
    try { await Promise.all([document.fonts.load("800 54px 'JetBrains Mono'"), document.fonts.load("600 28px 'JetBrains Mono'")]); } catch {}
    buildScene(); buildHitLayer(); bindPointer();
    new ResizeObserver(() => { if (!gridView.hidden) fitCamera(); }).observe(stage);
  }
  addEventListener("hashchange", route);
  route();
  window.__cab = renderer ? { state: () => ({ hovered: hovered?.d.number, opening: opening?.d.number, s: drawers.map((x) => +x.s.toFixed(3)) }),
    info: () => ({ pr: pixelRatio, cols: COLS, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, geoms: renderer.info.memory.geometries, tex: renderer.info.memory.textures, programs: renderer.info.programs.length }) } : {};
  window.__mockupReady = true;
}
start();
