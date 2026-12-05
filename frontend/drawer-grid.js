// DrawerGrid: the cabinet overview that replaces the drawer list on the home route.
// app.js calls drawerGrid(drawers, { onOpen }) on every home render; the same element and
// WebGL renderer are reused across renders and only rebuilt when drawers change.
// With WebGL it lazy-loads three-scene.js (and the vendored three.js subset); without it, or if
// that import fails, it shows a DOM card grid in the same theme.

import { countText, sortDrawers, stripText, tintFor, TINT_CSS } from "./drawer-card.js?v=20261205-2";

let grid = null;

export function drawerGrid(drawers, { onOpen }) {
  if (!grid) grid = createGrid();
  grid.onOpen = onOpen;
  grid.update(drawers);
  return grid.element;
}

function hasWebGL() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function createGrid() {
  const stage = document.createElement("div");
  stage.className = "cabinet-stage";
  const hitLayer = document.createElement("div");
  hitLayer.className = "cabinet-hits";
  hitLayer.setAttribute("role", "list");
  hitLayer.setAttribute("aria-label", "Drawers");
  const hint = document.createElement("p");
  hint.className = "cabinet-hint";
  hint.innerHTML = '<span class="fine">Hover to pull a drawer · click or press Enter to open</span><span class="coarse">Tap a drawer to open it</span>';
  stage.append(hitLayer, hint);

  const fallback = document.createElement("ul");
  fallback.className = "cabinet-fallback";
  fallback.setAttribute("aria-label", "Drawers");
  fallback.hidden = true;

  const element = document.createElement("div");
  element.className = "cabinet";
  element.append(stage, fallback);

  const state = { element, onOpen: () => {}, update, scene: null, drawers: [] };
  let mode = hasWebGL() ? "loading" : "fallback";

  const openDrawer = (number) => {
    fadeOut();
    state.onOpen(number);
  };

  if (mode === "loading") {
    import("./three-scene.js?v=20261205-2")
      .then(async (mod) => {
        try {
          await Promise.all([document.fonts.load("800 54px 'JetBrains Mono'"), document.fonts.load("600 28px 'JetBrains Mono'")]);
        } catch {}
        state.scene = mod.createCabinetScene({ stage, hitLayer, onOpen: openDrawer });
        mode = "webgl";
        update(state.drawers);
        new ResizeObserver(() => { if (stage.isConnected) state.scene.fit(); }).observe(stage);
        window.addEventListener("resize", () => { if (stage.isConnected) state.scene.fit(); });
      })
      .catch(() => {
        mode = "fallback";
        update(state.drawers);
      });
  }

  function update(drawers) {
    drawers = sortDrawers(drawers);
    state.drawers = drawers;
    stage.hidden = mode === "fallback";
    fallback.hidden = mode !== "fallback";
    if (mode === "fallback") {
      renderFallback(drawers);
    } else if (mode === "webgl") {
      state.scene.setDrawers(drawers);
      state.scene.reset();
      requestAnimationFrame(() => state.scene.fit());
    }
  }

  function renderFallback(drawers) {
    fallback.replaceChildren(
      ...drawers.map((drawer) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = drawer.partCount ? "cabinet-card" : "cabinet-card is-empty";
        button.style.setProperty("--tint", TINT_CSS[tintFor(drawer)]);
        button.setAttribute("aria-label", `Drawer ${drawer.number}, ${drawer.label || "No label"}, ${countText(drawer.partCount)}`);
        const strip = document.createElement("span");
        strip.className = "strip";
        strip.textContent = stripText(drawer);
        const count = document.createElement("span");
        count.className = "count";
        count.append(document.createElement("i"), countText(drawer.partCount));
        button.append(strip, count);
        button.addEventListener("click", () => state.onOpen(drawer.number));
        const item = document.createElement("li");
        item.append(button);
        return item;
      }),
    );
  }

  return state;
}

// Brief fade so the camera dolly hands over to the parts list without a flash.
function fadeOut() {
  let fade = document.querySelector(".cabinet-fade");
  if (!fade) {
    fade = document.createElement("div");
    fade.className = "cabinet-fade";
    document.body.append(fade);
  }
  fade.classList.add("on");
  setTimeout(() => fade.classList.remove("on"), 260);
}
