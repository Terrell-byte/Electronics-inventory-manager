// DrawerCard: one cabinet drawer.
// The pure helpers (tint, label-strip text, counts) are shared by the WebGL cabinet and the DOM
// fallback, so this file has no static three.js import. createDrawerCard() is the mesh factory and
// hit target; three-scene.js passes the three.js namespace in.

export const TINTS = { amber: 0xd98a1c, blue: 0x3f86d0, green: 0x2fa36b, smoke: 0x59656f, clear: 0x8fa3b3 };
export const TINT_CSS = { amber: "#d98a1c", blue: "#3f86d0", green: "#2fa36b", smoke: "#6b7884", clear: "#8fa3b3" };
// Occupied drawers use the same smoked-neutral plastic; empty drawers use clear. A previous
// FNV-1a cycle included an amber tint (#d98a1c) that made one drawer look yellow.
export function tintFor(drawer) {
  return drawer.partCount ? "smoke" : "clear";
}


export function compareDrawerNumbers(a, b) {
  const key = (n) => {
    const text = String(n ?? "");
    return /^\d+$/.test(text) ? [0, Number(text), text] : [1, Number.POSITIVE_INFINITY, text.toLowerCase()];
  };
  const ka = key(a), kb = key(b);
  if (ka[0] !== kb[0]) return ka[0] - kb[0];
  if (ka[1] !== kb[1]) return ka[1] - kb[1];
  return ka[2] < kb[2] ? -1 : ka[2] > kb[2] ? 1 : 0;
}

export function sortDrawers(drawers) {
  return drawers.slice().sort((a, b) => compareDrawerNumbers(a.number, b.number));
}

export function stripNumber(drawer) {
  const n = String(drawer.number);
  return /^\d$/.test(n) ? "0" + n : n;
}

export function stripText(drawer) {
  return `${stripNumber(drawer)} ${(drawer.label || "Untitled").toUpperCase()}`;
}

export function countText(count) {
  if (!count) return "Empty";
  return count === 1 ? "1 part" : `${count} parts`;
}

// World-space sizes (one unit ~ a drawer width of 1.5).
export const DIMS = (() => {
  const SLOT_W = 1.5, SLOT_H = 0.82, GAP = 0.12, BORDER = 0.2, CAB_D = 1.5;
  const FW = SLOT_W - 0.04, FH = SLOT_H - 0.04, FT = 0.05, BEV = 0.016;
  return { SLOT_W, SLOT_H, GAP, BORDER, CAB_D, FW, FH, FT, BEV };
})();

// Label strips live in texture atlases: 4 x 16 cells of 512 x 128 per 2048 x 2048 page (64 labels).
export const ATLAS = { CELL_W: 512, CELL_H: 128, COLS: 4, ROWS: 16, PER_PAGE: 64 };

export function paintAtlasPages(drawers) {
  const { CELL_W, CELL_H, COLS, PER_PAGE } = ATLAS;
  const pages = [];
  for (let start = 0; start < Math.max(drawers.length, 1); start += PER_PAGE) {
    const slice = drawers.slice(start, start + PER_PAGE);
    const canvas = document.createElement("canvas");
    canvas.width = CELL_W * COLS;
    canvas.height = CELL_H * Math.max(1, Math.ceil(slice.length / COLS));
    const g = canvas.getContext("2d");
    slice.forEach((drawer, k) => paintStrip(g, drawer, (k % COLS) * CELL_W, Math.floor(k / COLS) * CELL_H));
    pages.push(canvas);
  }
  return pages;
}

function paintStrip(g, drawer, ox, oy) {
  const { CELL_W: W, CELL_H: H } = ATLAS;
  const empty = !drawer.partCount;
  g.fillStyle = empty ? "#c9d2d9" : "#e9eef2";
  g.fillRect(ox, oy, W, H);
  g.fillStyle = TINT_CSS[tintFor(drawer)];
  g.fillRect(ox, oy, 14, H);
  g.fillStyle = "#10161c";
  g.textBaseline = "alphabetic";
  const text = stripText(drawer);
  let size = 54;
  g.font = `800 ${size}px 'JetBrains Mono', monospace`;
  while (g.measureText(text).width > W - 52 && size > 26) {
    size -= 2;
    g.font = `800 ${size}px 'JetBrains Mono', monospace`;
  }
  let shown = text;
  if (g.measureText(text).width > W - 52) {
    while (g.measureText(shown + "…").width > W - 52 && shown.length > 4) shown = shown.slice(0, -1);
    shown += "…";
  }
  g.fillText(shown, ox + 34, oy + 62);
  g.font = "600 28px 'JetBrains Mono', monospace";
  g.fillStyle = empty ? "#44525e" : "#7a3d12";
  g.fillText(countText(drawer.partCount).toUpperCase(), ox + 36, oy + 106);
  g.strokeStyle = "#20282f";
  g.lineWidth = 12;
  g.strokeRect(ox + 6, oy + 6, W - 12, H - 12);
}

// Geometry and materials shared by every drawer (low-poly, cheap materials, no real-time shadows).
export function createSharedParts(T, mergeGeometries, blobTexture) {
  const { FW, FH, FT, BEV, CAB_D } = DIMS;
  const box = (w, h, d, x, y, z) => {
    const geo = new T.BoxGeometry(w, h, d);
    geo.translate(x, y, z);
    return geo;
  };
  const shape = new T.Shape();
  const w = FW - 2 * BEV, hgt = FH - 2 * BEV, r = 0.05, x = -w / 2, y = -hgt / 2;
  shape.moveTo(x + r, y); shape.lineTo(x + w - r, y); shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + hgt - r); shape.quadraticCurveTo(x + w, y + hgt, x + w - r, y + hgt);
  shape.lineTo(x + r, y + hgt); shape.quadraticCurveTo(x, y + hgt, x, y + hgt - r);
  shape.lineTo(x, y + r); shape.quadraticCurveTo(x, y, x + r, y);
  const frontGeo = new T.ExtrudeGeometry(shape, {
    depth: FT, bevelEnabled: true, bevelThickness: BEV, bevelSize: BEV, bevelSegments: 2, curveSegments: 4,
  });
  frontGeo.translate(0, FH / 2, -FT - BEV); // pivot = bottom-front edge, so the drawer droops forward

  const BOX_D = CAB_D - 0.25, BW = FW - 0.12, BH = FH * 0.72, WALL = 0.025;
  const trayGeo = mergeGeometries([
    box(WALL, BH, BOX_D, -BW / 2, BH / 2, -BOX_D / 2),
    box(WALL, BH, BOX_D, BW / 2, BH / 2, -BOX_D / 2),
    box(BW, WALL, BOX_D, 0, WALL / 2, -BOX_D / 2),
    box(BW, WALL, WALL, 0, BH / 2, -BOX_D + WALL / 2),
  ]);
  trayGeo.translate(0, 0.03, -FT - 2 * BEV);

  const bar = new T.CapsuleGeometry(0.024, 0.34, 2, 8);
  bar.rotateZ(Math.PI / 2);
  bar.translate(0, FH * 0.2, 0.075);
  const handleGeo = mergeGeometries([bar, box(0.03, 0.03, 0.06, -0.17, FH * 0.2, 0.035), box(0.03, 0.03, 0.06, 0.17, FH * 0.2, 0.035)]);

  return {
    frontGeo, trayGeo, handleGeo,
    ledGeo: new T.CircleGeometry(0.03, 10),
    haloGeo: new T.PlaneGeometry(0.4, 0.4),
    unitPlane: new T.PlaneGeometry(1, 1),
    trayMat: new T.MeshLambertMaterial({ color: 0x9fb0be, side: T.DoubleSide }),
    handleMat: new T.MeshPhongMaterial({ color: 0xc27b4d, specular: 0xffd9bd, shininess: 60 }),
    blob: blobTexture,
    labelW: FW * 0.9,
    dispose() {
      [frontGeo, trayGeo, handleGeo, this.ledGeo, this.haloGeo, this.unitPlane, this.trayMat, this.handleMat].forEach((o) => o.dispose());
    },
  };
}

// Mesh factory + hit target for one drawer. `front` is what the raycaster hits.
export function createDrawerCard(T, shared, drawer, index, labelMaterial, pageRows) {
  const { FW, FH } = DIMS;
  const { COLS, PER_PAGE } = ATLAS;
  const tint = tintFor(drawer);
  const on = drawer.partCount > 0;
  const pivot = new T.Group();

  const baseOpacity = tint === "clear" ? 0.42 : 0.7;
  const glass = new T.MeshPhongMaterial({
    color: TINTS[tint], specular: 0x9fb0c0, shininess: 70, transparent: true, opacity: baseOpacity, emissive: 0x000000,
  });
  const front = new T.Mesh(shared.frontGeo, glass);
  front.renderOrder = 1;
  front.userData.number = String(drawer.number);
  pivot.add(front, new T.Mesh(shared.trayGeo, shared.trayMat));

  // Label strip: its own tiny plane whose UVs point at this drawer's atlas cell.
  const LW = shared.labelW, LH = LW / 4;
  const labelGeo = new T.PlaneGeometry(LW, LH);
  const uv = labelGeo.attributes.uv;
  const cell = index % PER_PAGE, c = cell % COLS, r = Math.floor(cell / COLS);
  for (let k = 0; k < uv.count; k++) {
    uv.setXY(k, (c + uv.getX(k)) / COLS, 1 - (r + 1 - uv.getY(k)) / pageRows);
  }
  const label = new T.Mesh(labelGeo, labelMaterial);
  label.position.set(0, FH * 0.64, 0.006);
  pivot.add(label, new T.Mesh(shared.handleGeo, shared.handleMat));

  const led = new T.Mesh(shared.ledGeo, new T.MeshBasicMaterial({ color: on ? 0x2fbf80 : 0x35414c }));
  led.position.set(FW / 2 - 0.1, FH * 0.2, 0.012);
  const halo = new T.Mesh(shared.haloGeo, new T.MeshBasicMaterial({
    map: shared.blob, color: 0x3ddc97, transparent: true, opacity: on ? 0.28 : 0, blending: T.AdditiveBlending, depthWrite: false,
  }));
  halo.position.copy(led.position);
  halo.position.z += 0.003;
  halo.renderOrder = 3;
  pivot.add(led, halo);

  // Baked contact shadow cast on the drawers below when this one is pulled out.
  const shadow = new T.Mesh(shared.unitPlane, new T.MeshBasicMaterial({
    map: shared.blob, color: 0x000000, transparent: true, depthWrite: false, opacity: 0,
  }));
  shadow.renderOrder = 2;
  shadow.visible = false;

  return {
    drawer, tint, on, pivot, front, glass, led, halo, shadow, baseOpacity,
    s: 0, v: 0, target: 0, cx: 0, by: 0, center: new T.Vector3(), hitEl: null,
    dispose() {
      labelGeo.dispose();
      glass.dispose();
      led.material.dispose();
      halo.material.dispose();
      shadow.material.dispose();
    },
  };
}
