// The WebGL cabinet: one renderer and canvas for every drawer, raycast hover/click, a damped
// spring per drawer, render-on-demand and an adaptive pixel-ratio governor. drawer-grid.js loads
// this module (and the vendored three.js subset) lazily, only when WebGL is available.
// Part photos are never loaded here; they stay DOM <img> elements in the contents view.

import * as T from "./vendor/three-subset.module.min.js?v=20261205-2";
import { ATLAS, DIMS, countText, createDrawerCard, createSharedParts, paintAtlasPages, TINTS } from "./drawer-card.js?v=20261205-2";

const { SLOT_W, SLOT_H, GAP, BORDER, CAB_D, FH } = DIMS;
const K = 210, ZETA = 0.72, C = 2 * Math.sqrt(K) * ZETA;
const PULL = 0.42, TILT = T.MathUtils.degToRad(12), DROP = 0.025;
const MIN_PR = 0.75, MAX_CANVAS_PX = 4096;
const GREEN = new T.Color(0x2fbf80), OFF = new T.Color(0x35414c);

export function createCabinetScene({ stage, hitLayer, onOpen }) {
  const lowEnd = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 2;
  const small = Math.min(innerWidth, innerHeight) <= 820;
  let basePR = Math.min(devicePixelRatio || 1, 1.5);
  if (small) basePR = Math.min(basePR, 1.25);
  if (lowEnd) basePR = Math.min(basePR, 1);
  let governorPR = basePR;

  const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  let reduceMotion = motionQuery.matches;
  motionQuery.addEventListener?.("change", (event) => { reduceMotion = event.matches; });

  const renderer = new T.WebGLRenderer({
    antialias: !lowEnd && devicePixelRatio < 2, alpha: true, powerPreference: "low-power", stencil: false,
  });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.shadowMap.enabled = false;
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  stage.prepend(canvas);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(26, 1, 0.1, 400);
  const raycaster = new T.Raycaster();
  const pointer = new T.Vector2();
  scene.add(new T.HemisphereLight(0xdfeaff, 0x1b232b, 1.9));
  const key = new T.DirectionalLight(0xfff2de, 1.7);
  key.position.set(-2.5, 6, 9);
  scene.add(key);

  const blob = blobTexture();
  const shared = createSharedParts(T, T.mergeGeometries, blob);
  const steelMat = new T.MeshLambertMaterial({ color: 0x3a444e });
  const copperMat = new T.MeshLambertMaterial({ color: 0xb8714a, emissive: 0x2b1408 });
  const backMat = new T.MeshBasicMaterial({ color: 0x05080b });
  const wallShadow = new T.Mesh(shared.unitPlane, new T.MeshBasicMaterial({ map: blob, color: 0, transparent: true, depthWrite: false, opacity: 0.55 }));
  wallShadow.renderOrder = -2;
  const floorShadow = new T.Mesh(shared.unitPlane, new T.MeshBasicMaterial({ map: blob, color: 0, transparent: true, depthWrite: false, opacity: 0.6 }));
  floorShadow.rotation.x = -Math.PI / 2;
  floorShadow.renderOrder = -1;
  scene.add(wallShadow, floorShadow);

  let cards = [], fronts = [], pages = [], carcass = null, signature = "";
  let COLS = 0, ROWS = 0, CAB_W = 0, CAB_H = 0;
  let hovered = null, focused = null, opening = null, camAnim = null, dollyOK = true;
  const camBase = { pos: new T.Vector3(), target: new T.Vector3() };
  const tmpColor = new T.Color(), tmpV = new T.Vector3();
  let rafId = 0, lastT = 0, needsRender = true, ema = 16, activeFrames = 0;

  // ---------- data -> meshes ----------
  function setDrawers(drawers) {
    const sig = JSON.stringify(drawers.map((d) => [d.number, d.label, d.partCount]));
    if (sig === signature) return;
    signature = sig;
    for (const card of cards) {
      scene.remove(card.pivot, card.shadow);
      card.hitEl?.remove();
      card.dispose();
    }
    for (const page of pages) {
      page.material.map.dispose();
      page.material.dispose();
    }
    hovered = focused = opening = null;
    pages = paintAtlasPages(drawers).map((canvasEl) => {
      const tex = new T.CanvasTexture(canvasEl);
      tex.colorSpace = T.SRGBColorSpace;
      tex.anisotropy = 4;
      return { material: new T.MeshBasicMaterial({ map: tex, toneMapped: false }), rows: canvasEl.height / ATLAS.CELL_H };
    });
    cards = drawers.map((drawer, i) => {
      const page = pages[Math.floor(i / ATLAS.PER_PAGE)];
      const card = createDrawerCard(T, shared, drawer, i, page.material, page.rows);
      scene.add(card.pivot, card.shadow);
      card.hitEl = hitButton(card);
      hitLayer.append(card.hitEl);
      return card;
    });
    fronts = cards.map((card) => card.front);
    COLS = 0; // force a relayout on the next fit()
    fit();
  }

  function hitButton(card) {
    const d = card.drawer;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cabinet-hit";
    button.setAttribute("role", "listitem");
    button.setAttribute("aria-label", `Drawer ${d.number}, ${d.label || "No label"}, ${countText(d.partCount)}`);
    button.addEventListener("focus", () => { focused = card; refreshTargets(); });
    button.addEventListener("blur", () => { if (focused === card) focused = null; refreshTargets(); });
    button.addEventListener("click", () => open(card));
    return button;
  }

  // ---------- layout: any number of drawers, responsive columns ----------
  function columnsFor(width, count) {
    const cols = width < 520 ? 2 : width < 900 ? 3 : width < 1500 ? 4 : 5;
    return Math.max(1, Math.min(cols, count));
  }

  function layout(cols) {
    COLS = cols;
    ROWS = Math.max(1, Math.ceil(cards.length / COLS));
    CAB_W = COLS * SLOT_W + (COLS - 1) * GAP + 2 * BORDER;
    CAB_H = ROWS * SLOT_H + (ROWS - 1) * GAP + 2 * BORDER;
    buildCarcass();
    cards.forEach((card, i) => {
      const col = i % COLS, row = Math.floor(i / COLS);
      card.cx = -CAB_W / 2 + BORDER + col * (SLOT_W + GAP) + SLOT_W / 2;
      card.by = CAB_H / 2 - BORDER - row * (SLOT_H + GAP) - SLOT_H + 0.02;
      card.center.set(card.cx, card.by + FH / 2, 0.1);
      card.pivot.position.set(card.cx, card.by, 0.035);
      card.shadow.position.set(card.cx, card.by - 0.2, 0.145);
      card.shadow.scale.set(DIMS.FW * 1.18, 0.62, 1);
      applyPose(card);
    });
    wallShadow.scale.set(CAB_W * 1.5, CAB_H * 1.35, 1);
    wallShadow.position.set(0, -0.05, -CAB_D - 0.2);
    floorShadow.scale.set(CAB_W * 1.15, CAB_D * 1.3, 1);
    floorShadow.position.set(0, -CAB_H / 2 - 0.2, -CAB_D / 2);
  }

  function buildCarcass() {
    if (carcass) {
      carcass.children.forEach((mesh) => mesh.geometry.dispose());
      scene.remove(carcass);
    }
    const box = (w, h, d, x, y, z) => {
      const geo = new T.BoxGeometry(w, h, d);
      geo.translate(x, y, z);
      return geo;
    };
    const steel = [], copper = [], bd = 0.1, z0 = -bd / 2 + 0.035;
    steel.push(box(CAB_W, BORDER, bd, 0, CAB_H / 2 - BORDER / 2, z0), box(CAB_W, BORDER, bd, 0, -CAB_H / 2 + BORDER / 2, z0));
    steel.push(box(BORDER, CAB_H, bd, -CAB_W / 2 + BORDER / 2, 0, z0), box(BORDER, CAB_H, bd, CAB_W / 2 - BORDER / 2, 0, z0));
    for (let r = 1; r < ROWS; r++) steel.push(box(CAB_W - 2 * BORDER, GAP, bd, 0, CAB_H / 2 - BORDER - r * SLOT_H - (r - 0.5) * GAP, z0));
    for (let c = 1; c < COLS; c++) steel.push(box(GAP, CAB_H - 2 * BORDER, bd, -CAB_W / 2 + BORDER + c * SLOT_W + (c - 0.5) * GAP, 0, z0));
    for (let i = cards.length; i < ROWS * COLS; i++) { // blanking plates for unused slots
      const col = i % COLS, row = Math.floor(i / COLS);
      steel.push(box(SLOT_W, SLOT_H, 0.05, -CAB_W / 2 + BORDER + col * (SLOT_W + GAP) + SLOT_W / 2, CAB_H / 2 - BORDER - row * (SLOT_H + GAP) - SLOT_H / 2, 0.01));
    }
    steel.push(box(CAB_W + 0.1, 0.07, CAB_D * 0.5, 0, CAB_H / 2 + 0.035, -CAB_D * 0.25 + 0.06));
    steel.push(box(CAB_W - 0.1, 0.14, CAB_D * 0.5, 0, -CAB_H / 2 - 0.07, -CAB_D * 0.25));
    copper.push(box(CAB_W - 0.06, 0.014, 0.012, 0, CAB_H / 2 - 0.02, 0.037), box(CAB_W - 0.06, 0.014, 0.012, 0, -CAB_H / 2 + 0.02, 0.037));
    carcass = new T.Group();
    carcass.add(
      new T.Mesh(T.mergeGeometries(steel), steelMat),
      new T.Mesh(T.mergeGeometries(copper), copperMat),
      new T.Mesh(box(CAB_W - 2 * BORDER + 0.1, CAB_H - 2 * BORDER + 0.1, 0.02, 0, 0, -CAB_D + 0.1), backMat),
    );
    scene.add(carcass);
  }

  // ---------- sizing: fit the viewport when drawers stay big enough, otherwise grow taller ----------
  // The frustum is fitted to the whole cabinet (top cap, plinth, floor shadow) AND to a hovered
  // drawer at full extension: slid out by PULL, drooped by TILT, handle and LED glow included.
  // Nearer points project larger, so the extruded drawer needs its own term (z + x / tan).
  const PAD_X = 0.2, PAD_TOP = 0.25, PAD_BOTTOM = 0.4;
  const HOVER_Z = 0.035 + 1.15 * PULL + FH * Math.sin(TILT) + 0.13;
  function frame() {
    const halfW = CAB_W / 2 + PAD_X;
    const halfH = CAB_H / 2 + Math.max(PAD_TOP, PAD_BOTTOM);
    const innerW = CAB_W / 2 - BORDER + 0.12; // outer edge of an edge drawer + glow
    const innerH = CAB_H / 2 - BORDER + 0.12;
    return { halfW, halfH, innerW, innerH };
  }
  function distanceFor(aspect) {
    const { halfW, halfH, innerW, innerH } = frame();
    const tanV = Math.tan(T.MathUtils.degToRad(camera.fov) / 2), tanH = tanV * aspect;
    return 1.03 * Math.max(halfW / tanH, halfH / tanV, HOVER_Z + innerW / tanH, HOVER_Z + innerH / tanV);
  }
  function fit() {
    const width = stage.clientWidth;
    if (!width || !cards.length) return;
    const cols = columnsFor(width, cards.length);
    if (cols !== COLS) layout(cols);
    const top = stage.getBoundingClientRect().top + scrollY;
    const avail = Math.max(300, innerHeight - top - 88);
    const { halfW, halfH } = frame();
    const needH = width * (halfH / halfW);
    let height = needH;
    if (needH > avail && SLOT_W * (avail / (2 * halfH)) >= 150) height = avail;
    height = Math.round(Math.max(240, height));
    if (Math.abs(stage.clientHeight - height) > 1) stage.style.height = height + "px";
    dollyOK = height <= innerHeight;

    const pr = Math.max(0.5, Math.min(governorPR, MAX_CANVAS_PX / height, MAX_CANVAS_PX / width));
    renderer.setPixelRatio(pr);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const dist = distanceFor(camera.aspect);
    const elev = T.MathUtils.degToRad(9);
    camBase.target.set(0, -(PAD_BOTTOM - PAD_TOP) / 2, 0);
    camBase.pos.set(0, camBase.target.y + Math.sin(elev) * dist, Math.cos(elev) * dist);
    if (!camAnim) {
      camera.position.copy(camBase.pos);
      camera.lookAt(camBase.target);
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    placeHitTargets(width, height);
    invalidate();
  }

  function placeHitTargets(width, height) {
    const v = new T.Vector3();
    for (const card of cards) {
      v.set(card.cx - SLOT_W / 2, card.by, 0.1).project(camera);
      const x0 = (v.x + 1) / 2 * width, y1 = (1 - v.y) / 2 * height;
      v.set(card.cx + SLOT_W / 2, card.by + SLOT_H, 0.1).project(camera);
      const x1 = (v.x + 1) / 2 * width, y0 = (1 - v.y) / 2 * height;
      Object.assign(card.hitEl.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
    }
  }

  // ---------- interaction ----------
  function pick(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(fronts, false)[0];
    return hit ? cards.find((card) => card.front === hit.object) : null;
  }
  function refreshTargets() {
    for (const card of cards) card.target = card === opening ? (dollyOK && !reduceMotion ? 1.6 : 1) : card === hovered || card === focused ? 1 : 0;
    invalidate();
  }
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch" || opening) return;
    const card = pick(event);
    if (card !== hovered) {
      hovered = card;
      canvas.style.cursor = card ? "pointer" : "default";
      refreshTargets();
    }
  });
  canvas.addEventListener("pointerleave", () => {
    hovered = null;
    canvas.style.cursor = "default";
    refreshTargets();
  });
  canvas.addEventListener("click", (event) => {
    const card = pick(event);
    if (card) open(card, event.pointerType === "touch");
  });

  function open(card, isTouch = false) {
    if (opening) return;
    opening = card;
    refreshTargets();
    const done = () => onOpen(card.drawer.number);
    if (reduceMotion || !dollyOK) {
      setTimeout(done, reduceMotion ? 60 : 260);
      return;
    }
    const toTgt = card.center.clone().add(new T.Vector3(0, 0.05, 0.4));
    camAnim = {
      t0: performance.now(), ms: isTouch || small ? 420 : 600,
      fromPos: camera.position.clone(), toPos: toTgt.clone().add(new T.Vector3(0, 0.55, 2.6)),
      fromTgt: camBase.target.clone(), toTgt, done,
    };
    invalidate();
  }

  // Back on the cabinet: camera home, the opened drawer springs shut.
  function reset() {
    camAnim = null;
    camera.position.copy(camBase.pos);
    camera.lookAt(camBase.target);
    opening = null;
    hovered = null;
    refreshTargets();
  }

  // ---------- animation (render on demand; idle = no loop) ----------
  function applyPose(card) {
    const s = card.s, hl = Math.min(Math.max(s, 0), 1);
    card.pivot.position.z = 0.035 + (reduceMotion ? hl * 0.16 : s * PULL);
    card.pivot.position.y = card.by - (reduceMotion ? 0 : hl * DROP);
    card.pivot.rotation.x = reduceMotion ? 0 : Math.min(s, 1.2) * TILT;
    card.glass.emissive.setHex(TINTS[card.tint]).multiplyScalar(0.28 * hl);
    card.glass.opacity = card.baseOpacity + 0.14 * hl;
    // Hover is the slide plus a slight steel emissive on the front, not an amber LED.
    card.led.material.color.copy(card.on ? GREEN : OFF);
    card.halo.material.color.copy(card.on ? GREEN : OFF);
    card.halo.material.opacity = (card.on ? 0.28 : 0) + 0.42 * hl;
    card.halo.scale.setScalar(1 + 0.25 * hl);
    card.shadow.material.opacity = reduceMotion ? 0 : 0.5 * Math.min(s, 1.2);
    card.shadow.visible = card.shadow.material.opacity > 0.01;
    card.halo.visible = card.halo.material.opacity > 0.01;
  }

  function invalidate() {
    needsRender = true;
    if (!rafId) {
      lastT = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    rafId = 0;
    const raw = lastT ? now - lastT : 16;
    const dt = lastT ? Math.min(0.033, raw / 1000) : 1 / 60;
    lastT = now;
    let moving = false;
    for (const card of cards) {
      if (card.s === card.target && card.v === 0) continue;
      for (let i = 0; i < 2; i++) {
        const a = K * (card.target - card.s) - C * card.v;
        card.v += (a * dt) / 2;
        card.s += (card.v * dt) / 2;
      }
      if (Math.abs(card.target - card.s) < 1e-4 && Math.abs(card.v) < 1e-3) {
        card.s = card.target;
        card.v = 0;
      } else moving = true;
      applyPose(card);
    }
    if (camAnim) {
      const t = Math.min(1, (now - camAnim.t0) / camAnim.ms);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      camera.position.lerpVectors(camAnim.fromPos, camAnim.toPos, e);
      camera.lookAt(tmpV.lerpVectors(camAnim.fromTgt, camAnim.toTgt, e));
      if (t >= 1) {
        const done = camAnim.done;
        camAnim = null;
        done();
      } else moving = true;
    }
    if ((needsRender || moving) && canvas.isConnected) {
      renderer.render(scene, camera);
      needsRender = false;
    }
    // Adaptive quality: consistently slow animation frames step the pixel ratio down.
    if (moving && raw < 200) {
      ema = ema * 0.85 + raw * 0.15;
      activeFrames++;
      if (activeFrames > 12 && ema > 26 && governorPR > MIN_PR) {
        governorPR = Math.max(MIN_PR, +(governorPR * 0.8).toFixed(2));
        activeFrames = 0;
        ema = 16;
        fit();
      }
    }
    if (moving) rafId = requestAnimationFrame(tick);
  }

  return { setDrawers, fit, reset, info: () => ({ pr: renderer.getPixelRatio(), cols: COLS, calls: renderer.info.render.calls }) };
}

function blobTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const gradient = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.45, "rgba(255,255,255,.45)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gradient;
  g.fillRect(0, 0, 128, 128);
  return new T.CanvasTexture(c);
}
