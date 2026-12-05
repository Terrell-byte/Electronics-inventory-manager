// Phone UI. Every stock read and write goes through ./data.js.

import { addDrawer, addPart, checkoutPart, deleteDrawer, getDrawer, listDrawers, listParts, lookupDigiKeyPhoto, returnPart, updateDrawer, updatePart } from "./data.js?v=20261205-3";
import { fallbackFor, lookupPhoto, resizeImageFile } from "./photos.js?v=20261205-3";
import { drawerGrid } from "./drawer-grid.js?v=20261205-3";
import { debounce, filterParts, SEARCH_DELAY_MS } from "./search.js?v=20261205-3";

const app = document.querySelector("#app");
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

let flash = "";
let keepFlash = false;
let sheetOpen = false;
let renderGen = 0;
let searchQuery = "";
let homeParts = null;
let homePartsError = "";
let homePartsGen = 0;

function h(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "hidden") node.hidden = true;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  append(node, children);
  return node;
}

function append(node, child) {
  if (child == null || child === false) return;
  if (Array.isArray(child)) {
    child.forEach((item) => append(node, item));
    return;
  }
  node.append(child instanceof Node ? child : document.createTextNode(String(child)));
}

function icon(pathD, className) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", pathD);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.75");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function chevronLeft() {
  return icon("M12.5 4.5 7 10l5.5 5.5", "chevron");
}

function photoGlyph() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "28");
  svg.setAttribute("height", "28");
  svg.setAttribute("aria-hidden", "true");
  const frame = document.createElementNS("http://www.w3.org/2000/svg", "path");
  frame.setAttribute("d", "M4 6.5h16v11H4z");
  frame.setAttribute("fill", "none");
  frame.setAttribute("stroke", "currentColor");
  frame.setAttribute("stroke-width", "1.6");
  frame.setAttribute("stroke-linejoin", "round");
  const mountain = document.createElementNS("http://www.w3.org/2000/svg", "path");
  mountain.setAttribute("d", "M7 15.2 9.4 12.6l1.8 1.8 2.3-2.6L16.8 15.2");
  mountain.setAttribute("fill", "none");
  mountain.setAttribute("stroke", "currentColor");
  mountain.setAttribute("stroke-width", "1.6");
  mountain.setAttribute("stroke-linecap", "round");
  mountain.setAttribute("stroke-linejoin", "round");
  const sun = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  sun.setAttribute("cx", "9");
  sun.setAttribute("cy", "10");
  sun.setAttribute("r", "1");
  sun.setAttribute("fill", "currentColor");
  svg.append(frame, mountain, sun);
  return svg;
}

function creditLine(part) {
  const credit = String(part.attribution || "").trim();
  if (!credit) return "";
  if (/wikimedia\.org/i.test(part.photo || "") && !/wikimedia/i.test(credit)) {
    return credit + " · Wikimedia Commons";
  }
  return credit;
}

function creditNode(part) {
  const credit = creditLine(part);
  if (!credit && !part.sourceUrl) return null;
  if (!part.sourceUrl) return h("p", { class: "credit" }, credit);
  const link = h(
    "a",
    { href: part.sourceUrl, target: "_blank", rel: "noreferrer" },
    credit || "View on Digi-Key",
  );
  link.addEventListener("click", (event) => event.stopPropagation());
  return h("p", { class: "credit" }, [link]);
}

function openLightbox(part) {
  const dialog = h("dialog", { class: "lightbox" }, [
    h("div", { class: "lightbox-frame" }, [
      h("button", { type: "button", class: "lightbox-close" }, "Close"),
      h("img", { src: part.photo, alt: part.name }),
      creditNode(part),
    ]),
  ]);
  dialog.setAttribute("aria-label", `Photo of ${part.name}`);
  const close = () => dialog.close();
  dialog.addEventListener("click", close);
  dialog.querySelector(".lightbox-close").addEventListener("click", close);
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector(".lightbox-close").focus();
}

function partThumb(part) {
  if (!part.photo) {
    return h("span", { class: "thumb thumb-empty", role: "img", "aria-label": "No photo" }, [photoGlyph()]);
  }
  const image = h("img", { alt: "", src: part.photo });
  const button = h(
    "button",
    {
      type: "button",
      class: "thumb",
      "aria-label": `View photo of ${part.name}`,
      onClick: () => openLightbox(part),
    },
    [image],
  );
  image.addEventListener("error", () => {
    const empty = h("span", { class: "thumb thumb-empty", role: "img", "aria-label": "No photo" }, [photoGlyph()]);
    button.replaceWith(empty);
  });
  return button;
}

function createPhotoPicker(initial = {}) {
  const preview = h("div", { class: "photo-preview" }, [photoGlyph()]);
  const note = h("p", { class: "photo-note" }, "A Wikimedia Commons photo is suggested from the part name.");
  const credit = h("p", { class: "photo-credit" });
  const urlInput = textInput("photoUrl", { placeholder: "https://…", maxlength: "2000", value: initial.url || "" });
  const fileInput = h("input", {
    type: "file",
    name: "photoFile",
    accept: "image/*",
    capture: "environment",
  });
  const element = h("div", { class: "photo-block" }, [
    h("span", { class: "photo-label" }, "Photo"),
    preview,
    note,
    credit,
    field("Image URL", urlInput),
    field("Take or choose a photo", fileInput),
  ]);

  let mode = initial.url ? "manual" : "auto";
  let chosen = {
    url: initial.url || "",
    attribution: initial.attribution || "",
    sourceUrl: initial.sourceUrl || "",
  };
  let request = 0;
  let controller = null;

  function showPreview(url) {
    preview.replaceChildren();
    if (!url) {
      preview.append(photoGlyph());
      return;
    }
    const image = h("img", { alt: "" });
    image.addEventListener("error", () => {
      if (preview.firstChild === image) preview.replaceChildren(photoGlyph());
    });
    image.src = url;
    preview.append(image);
  }

  function applyAuto(result, message) {
    chosen = {
      url: result && result.url ? result.url : "",
      attribution: result && result.attribution ? result.attribution : "",
      sourceUrl: result && result.sourceUrl ? result.sourceUrl : "",
    };
    urlInput.value = chosen.url;
    showPreview(chosen.url);
    note.textContent = message;
    credit.textContent = chosen.attribution;
  }

  async function lookup(name) {
    if (mode === "manual") return;
    const token = ++request;
    controller?.abort();
    const text = name.trim();
    if (text.length < 2) {
      applyAuto(null, "A Wikimedia Commons photo is suggested from the part name.");
      return;
    }
    note.textContent = "Looking up a photo on Wikimedia Commons…";
    credit.textContent = "";
    try {
      const digikey = await lookupDigiKeyPhoto(text);
      if (token !== request || mode === "manual") return;
      if (digikey && digikey.url) {
        const message =
          digikey.source === "digikey"
            ? "Suggested from Digi-Key."
            : digikey.source === "fallback"
              ? "Saved Commons photo for this kind of part."
              : "Suggested from Wikimedia Commons.";
        applyAuto(digikey, message);
        return;
      }
    } catch (error) {
      if (token !== request || mode === "manual") return;
    }
    const local = new AbortController();
    controller = local;
    const timer = setTimeout(() => local.abort(), 7000);
    let result = null;
    try {
      result = await lookupPhoto(text, { signal: local.signal });
    } catch (error) {
      if (token !== request || mode === "manual") {
        clearTimeout(timer);
        return;
      }
      result = fallbackFor(text);
    }
    clearTimeout(timer);
    if (token !== request || mode === "manual") return;
    if (!result) {
      applyAuto(null, "No Commons photo found. Add one with the camera or a URL.");
      return;
    }
    const message = result.source === "fallback"
      ? "Saved Commons photo for this kind of part."
      : "Suggested from Wikimedia Commons.";
    applyAuto(result, message);
  }

  if (chosen.url) {
    showPreview(chosen.url);
    note.textContent = "Current photo. Change the URL or pick a new file to replace it.";
    credit.textContent = chosen.attribution;
  }

  let debounceTimer = 0;
  function attach(nameInput, dialog) {
    nameInput.addEventListener("input", () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => lookup(nameInput.value), 400);
    });
    urlInput.addEventListener("input", () => {
      const value = urlInput.value.trim();
      if (value === chosen.url) return;
      controller?.abort();
      request += 1;
      if (!value) {
        mode = "auto";
        chosen = { url: "", attribution: "", sourceUrl: "" };
        showPreview("");
        credit.textContent = "";
        lookup(nameInput.value);
        return;
      }
      mode = "manual";
      chosen = { url: value, attribution: "", sourceUrl: "" };
      showPreview(value);
      note.textContent = "Using this URL instead.";
      credit.textContent = "";
    });
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        const dataUrl = await resizeImageFile(file);
        controller?.abort();
        request += 1;
        mode = "manual";
        chosen = { url: dataUrl, attribution: "", sourceUrl: "" };
        urlInput.value = "";
        showPreview(dataUrl);
        note.textContent = "Using this photo instead.";
        credit.textContent = "";
      } catch (error) {
        note.textContent = error.message || "Couldn't read that photo.";
      }
    });
    dialog.addEventListener("close", () => {
      clearTimeout(debounceTimer);
      controller?.abort();
    });
  }

  return {
    element,
    attach,
    chosen: () => ({ url: chosen.url, attribution: chosen.attribution, sourceUrl: chosen.sourceUrl }),
  };
}

function partCountLabel(count) {
  return count === 1 ? "1 part" : `${count} parts`;
}

function drawerCountLabel(count) {
  if (count === 0) return "No drawers yet.";
  if (count === 1) return "1 drawer on the bench.";
  return `${count} drawers on the bench.`;
}

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return dateFormat.format(date);
}

function parseRoute() {
  const hash = location.hash || "#/";
  const match = hash.match(/^#\/drawer\/(.+)$/);
  if (!match) return { name: "home" };
  return { name: "drawer", number: decodeURIComponent(match[1]) };
}

function goHome() {
  location.hash = "#/";
}

function goDrawer(number) {
  location.hash = "#/drawer/" + encodeURIComponent(number);
}

function field(label, input) {
  return h("label", { class: "field" }, [h("span", {}, label), input]);
}

function textInput(name, options = {}) {
  return h("input", {
    name,
    type: "text",
    value: options.value,
    placeholder: options.placeholder,
    maxlength: options.maxlength,
    inputmode: options.inputmode,
    autocomplete: "off",
    spellcheck: "false",
    required: options.required || false,
  });
}

function openSheet({ title, intro, fields, submitLabel, onSubmit }) {
  if (sheetOpen) return;
  sheetOpen = true;
  const titleId = "sheet-title-" + Math.random().toString(36).slice(2, 8);
  const error = h("p", { class: "form-error", role: "alert", hidden: true });
  const submit = h("button", { class: "primary", type: "submit" }, submitLabel);
  const dialog = h("dialog", { class: "sheet", "aria-labelledby": titleId }, [
    h("form", { class: "sheet-form", method: "post", action: "#", autocomplete: "off" }, [
      h("div", { class: "handle", "aria-hidden": "true" }),
      h("div", { class: "sheet-head" }, [
        h("h2", { id: titleId }, title),
        h("button", { type: "button", class: "text", onClick: () => dialog.close() }, "Cancel"),
      ]),
      intro ? h("p", { class: "sheet-intro" }, intro) : null,
      fields,
      error,
      submit,
    ]),
  ]);

  const form = dialog.querySelector("form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;
    submit.disabled = true;
    try {
      await onSubmit(new FormData(form));
      dialog.close();
    } catch (err) {
      error.textContent = err && err.message ? err.message : "Something went wrong.";
      error.hidden = false;
      submit.disabled = false;
    }
  });

  dialog.addEventListener("close", () => {
    sheetOpen = false;
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  const first = dialog.querySelector("input[type='text'], input:not([type])");
  if (first) first.focus();
  return dialog;
}

function openAddDrawer() {
  openSheet({
    title: "Add drawer",
    intro: "Use the number written on the drawer front.",
    fields: [
      field("Drawer number", textInput("number", { placeholder: "7", maxlength: "16", required: true })),
      field("Label", textInput("label", { placeholder: "Ceramic capacitors", maxlength: "60" })),
    ],
    submitLabel: "Add drawer",
    onSubmit: async (data) => {
      const created = await addDrawer({
        number: data.get("number"),
        label: data.get("label"),
      });
      goDrawer(created.number);
    },
  });
}

function drawerTitle(drawer) {
  return drawer.label ? `drawer ${drawer.number} (${drawer.label})` : `drawer ${drawer.number}`;
}

function openRenameDrawer(drawer) {
  openSheet({
    title: "Rename drawer",
    intro: `Drawer ${drawer.number}`,
    fields: [
      field("Label", textInput("label", { value: drawer.label || "", placeholder: "Ceramic capacitors", maxlength: "60" })),
      field("Notes", textInput("notes", { value: drawer.notes || "", placeholder: "Optional notes" })),
    ],
    submitLabel: "Save",
    onSubmit: async (data) => {
      const updated = await updateDrawer(drawer.number, {
        label: data.get("label"),
        notes: data.get("notes"),
      });
      flash = `Updated ${drawerTitle(updated)}.`;
      await render();
    },
  });
}

async function confirmDeleteDrawer(drawer) {
  const title = drawerTitle(drawer);
  const count = Array.isArray(drawer.parts) ? drawer.parts.length : 0;
  const extra = count ? ` This will also delete ${partCountLabel(count)} in it.` : "";
  if (!confirm(`Delete ${title}?${extra}`)) return;
  try {
    await deleteDrawer(drawer.number);
    flash = `Deleted ${title}.`;
    keepFlash = true;
    goHome();
  } catch (err) {
    flash = err && err.message ? err.message : "Could not delete that drawer.";
    await render();
  }
}

function openAddPart(drawer) {
  const nameInput = textInput("name", { placeholder: "2N2222A", maxlength: "80", required: true });
  const picker = createPhotoPicker();
  const dialog = openSheet({
    title: "Add part",
    intro: `Drawer ${drawer.number}${drawer.label ? " · " + drawer.label : ""}`,
    fields: [
      field("Name", nameInput),
      picker.element,
      field(
        "Value or part number",
        textInput("value", { placeholder: "50V X7R 0805", maxlength: "80", required: true }),
      ),
      field(
        "Quantity",
        textInput("qty", { value: "1", inputmode: "numeric", maxlength: "6", required: true }),
      ),
    ],
    submitLabel: "Add part",
    onSubmit: async (data) => {
      const photo = picker.chosen();
      const created = await addPart(drawer.number, {
        name: data.get("name"),
        value: data.get("value"),
        qty: data.get("qty"),
        photo: photo.url,
        attribution: photo.attribution,
        sourceUrl: photo.sourceUrl,
      });
      flash = `Added ${created.name} to drawer ${drawer.number}.`;
      await render();
    },
  });
  picker.attach(nameInput, dialog);
}

function openEditPart(drawer, part) {
  const nameInput = textInput("name", { value: part.name || "", placeholder: "2N2222A", maxlength: "80", required: true });
  const picker = createPhotoPicker({
    url: part.photo || "",
    attribution: part.attribution || "",
    sourceUrl: part.sourceUrl || "",
  });
  const dialog = openSheet({
    title: "Edit part",
    intro: part.name,
    fields: [
      field("Name", nameInput),
      picker.element,
      field(
        "Value or part number",
        textInput("value", { value: part.value || "", placeholder: "50V X7R 0805", maxlength: "80", required: true }),
      ),
      field(
        "Quantity",
        textInput("qty", { value: String(part.qty ?? ""), inputmode: "numeric", maxlength: "6", required: true }),
      ),
      field("Notes", textInput("notes", { value: part.notes || "", placeholder: "Optional notes" })),
      field(
        "Drawer number",
        textInput("drawerNumber", { value: drawer.number || "", placeholder: drawer.number, maxlength: "16", required: true }),
      ),
    ],
    submitLabel: "Save",
    onSubmit: async (data) => {
      const photo = picker.chosen();
      const updated = await updatePart(part.id, {
        name: data.get("name"),
        value: data.get("value"),
        qty: data.get("qty"),
        notes: data.get("notes"),
        photo: photo.url,
        attribution: photo.attribution,
        sourceUrl: photo.sourceUrl || part.sourceUrl || "",
        drawerNumber: data.get("drawerNumber"),
      });
      flash = `Updated ${updated.name}.`;
      await render();
    },
  });
  picker.attach(nameInput, dialog);
}

function purposeField() {
  return h("fieldset", { class: "purpose" }, [
    h("legend", {}, "Used for"),
    h("label", { class: "choice" }, [
      h("input", { type: "radio", name: "purpose", value: "build", checked: true }),
      "A build",
    ]),
    h("label", { class: "choice" }, [
      h("input", { type: "radio", name: "purpose", value: "prototype" }),
      "Prototyping",
    ]),
  ]);
}

function openCheckout(drawer, part) {
  openSheet({
    title: "Check out",
    intro: `${part.name} · ${part.qty} in drawer ${drawer.number}`,
    fields: [
      field("Quantity", textInput("qty", { value: "1", inputmode: "numeric", maxlength: "6", required: true })),
      purposeField(),
      field("Project name", textInput("project", { placeholder: "Audio preamp", maxlength: "80" })),
    ],
    submitLabel: "Check out",
    onSubmit: async (data) => {
      const purpose = data.get("purpose") || "build";
      const projectName = data.get("project");
      if (purpose === "build" && !String(projectName || "").trim()) {
        throw new Error("Name the build these parts are for.");
      }
      const { entry } = await checkoutPart(part.id, { qty: data.get("qty"), purpose, projectName });
      const where = entry.purpose === "prototype" ? "a prototype" : entry.projectName;
      flash = `Took ${entry.qty} × ${entry.partName} for ${where}.`;
      await render();
    },
  });
}

function openReturn(drawer, part) {
  openSheet({
    title: "Return parts",
    intro: `${part.name} · ${part.qty} in drawer ${drawer.number}`,
    fields: [field("Quantity", textInput("qty", { value: "1", inputmode: "numeric", maxlength: "6", required: true }))],
    submitLabel: "Return",
    onSubmit: async (data) => {
      const { entry } = await returnPart(part.id, { qty: data.get("qty") });
      flash = `Returned ${entry.qty} × ${entry.partName} to drawer ${drawer.number}.`;
      await render();
    },
  });
}

function usageCaption(item) {
  if (item.purpose === "return" || item.action === "in") return "Returned";
  if (item.purpose === "prototype") return "Prototype";
  return item.projectName || "Build";
}

function banner() {
  if (!flash) return null;
  return h("p", { class: "flash", role: "status" }, flash);
}

function drawerPlace(part) {
  const number = part.drawerNumber == null ? "" : String(part.drawerNumber);
  const label = String(part.drawerLabel || "").trim();
  if (number && label) return `Drawer ${number} · ${label}`;
  if (number) return `Drawer ${number}`;
  return label || "Unknown drawer";
}

function searchResult(part) {
  const out = part.qty < 1;
  return h("li", {}, [
    h(
      "button",
      {
        type: "button",
        class: "search-hit",
        onClick: () => goDrawer(part.drawerNumber),
      },
      [
        h("p", { class: "search-id" }, `#${part.id}`),
        h("div", { class: "search-copy" }, [
          h("p", { class: "part-name" }, part.name),
          part.value ? h("p", { class: "value" }, part.value) : null,
          h("p", { class: "search-drawer" }, drawerPlace(part)),
        ]),
        h("p", { class: out ? "qty is-out" : "qty" }, [
          h("span", { class: "qty-num" }, String(part.qty)),
          h("span", { class: "qty-unit" }, "qty"),
        ]),
      ],
    ),
  ]);
}

function fillSearchResults(container, { parts, error, query }) {
  const q = String(query || "").trim();
  container.replaceChildren();
  if (!q) return;
  if (error) {
    container.append(h("p", { class: "empty" }, error));
    return;
  }
  if (!parts) {
    container.append(h("p", { class: "empty" }, "Loading parts…"));
    return;
  }
  const hits = filterParts(parts, q);
  if (!hits.length) {
    container.append(h("p", { class: "empty" }, `No parts match “${q}”.`));
    return;
  }
  const count = hits.length === 1 ? "1 part" : `${hits.length} parts`;
  container.append(
    h("h2", { class: "section" }, `${count} matching`),
    h("ul", { class: "search-results", "aria-label": "Matching parts" }, hits.map(searchResult)),
  );
}

function createPartSearch({ cabinet, results }) {
  const input = h("input", {
    id: "part-search",
    type: "search",
    class: "part-search-input",
    placeholder: "Search parts by name, value, #, or drawer",
    value: searchQuery,
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": "Search parts",
  });
  const clear = h(
    "button",
    {
      type: "button",
      class: "part-search-clear",
      "aria-label": "Clear search",
      hidden: !String(searchQuery).trim(),
    },
    "Clear",
  );

  function showQuery(query) {
    const active = Boolean(String(query).trim());
    cabinet.hidden = active;
    results.hidden = !active;
    clear.hidden = !active;
    if (active) fillSearchResults(results, { parts: homeParts, error: homePartsError, query });
    else results.replaceChildren();
  }

  const apply = debounce((query) => {
    searchQuery = query;
    showQuery(query);
  }, SEARCH_DELAY_MS);

  input.addEventListener("input", () => {
    const query = input.value;
    searchQuery = query;
    clear.hidden = !String(query).trim();
    apply(query);
  });
  input.addEventListener("search", () => {
    const query = input.value;
    searchQuery = query;
    apply.cancel();
    showQuery(query);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !String(input.value).trim()) return;
    event.preventDefault();
    clear.click();
  });
  clear.addEventListener("click", () => {
    input.value = "";
    searchQuery = "";
    apply.cancel();
    showQuery("");
    input.focus();
  });

  const form = h("form", { class: "part-search", role: "search" }, [input, clear]);
  form.addEventListener("submit", (event) => event.preventDefault());
  return { form, showQuery };
}

function viewHome(drawers) {
  const cabinet = h("div", { class: "cabinet-wrap" }, [
    drawers.length
      ? drawerGrid(drawers, { onOpen: goDrawer })
      : h("p", { class: "empty" }, "No drawers yet. Add one with the number on the drawer front."),
  ]);
  const results = h("div", { class: "search-panel", "aria-live": "polite" });
  const search = createPartSearch({ cabinet, results });
  search.showQuery(searchQuery);

  const request = ++homePartsGen;
  listParts()
    .then((parts) => {
      if (request !== homePartsGen) return;
      homeParts = parts;
      homePartsError = "";
      if (String(searchQuery).trim()) search.showQuery(searchQuery);
    })
    .catch((err) => {
      if (request !== homePartsGen) return;
      homePartsError = err && err.message ? err.message : "Could not load parts.";
      if (String(searchQuery).trim()) search.showQuery(searchQuery);
    });

  return h("div", { class: "app app-cabinet" }, [
    h("header", { class: "bar" }, [
      h("p", { class: "eyebrow" }, "Bench inventory"),
      h("h1", {}, "Drawer stock"),
      h("p", { class: "sub" }, drawerCountLabel(drawers.length)),
      search.form,
    ]),
    h("main", {}, [banner(), results, cabinet]),
    h("div", { class: "dock" }, [
      h("button", { type: "button", class: "primary", onClick: openAddDrawer }, "Add drawer"),
    ]),
  ]);
}

function viewDrawer(drawer) {
  const parts = drawer.parts.map((part) => {
    const out = part.qty < 1;
    return h("li", { class: "part" }, [
      h("div", { class: "part-top" }, [
        partThumb(part),
        h("div", { class: "part-copy" }, [h("p", { class: "part-name" }, part.name), h("p", { class: "value" }, part.value)]),
        h("p", { class: out ? "qty is-out" : "qty" }, [
          h("span", { class: "qty-num" }, String(part.qty)),
          h("span", { class: "qty-unit" }, "in stock"),
        ]),
      ]),
      h("div", { class: "part-actions" }, [
        out
          ? h("button", { type: "button", class: "ghost", disabled: true }, "None in stock")
          : h(
              "button",
              {
                type: "button",
                class: "ghost",
                "aria-label": `Check out ${part.name}`,
                onClick: () => openCheckout(drawer, part),
              },
              "Check out",
            ),
        h(
          "button",
          {
            type: "button",
            class: "ghost",
            "aria-label": `Return ${part.name}`,
            onClick: () => openReturn(drawer, part),
          },
          "Return",
        ),
        h(
          "button",
          {
            type: "button",
            class: "ghost",
            "aria-label": `Edit ${part.name}`,
            onClick: () => openEditPart(drawer, part),
          },
          "Edit",
        ),
      ]),
    ]);
  });

  const usage = drawer.usage.map((item) =>
    h("li", { class: "log-item" }, [
      h("p", { class: "log-title" }, `${item.qty}× ${item.partName}`),
      h("p", { class: "log-project" }, usageCaption(item)),
      h("time", { datetime: item.at }, formatDate(item.at)),
    ]),
  );

  const totalQty = drawer.parts.reduce((sum, part) => sum + (Number(part.qty) || 0), 0);
  const outOfStock = drawer.parts.filter((part) => part.qty < 1).length;
  const sidePanel = h("aside", { class: "drawer-side", "aria-label": "Drawer info and usage" }, [
    h("section", { class: "side-card" }, [
      h("h2", { class: "section" }, "Drawer info"),
      h("dl", { class: "facts" }, [
        h("div", {}, [h("dt", {}, "Parts"), h("dd", {}, String(drawer.parts.length))]),
        h("div", {}, [h("dt", {}, "Pieces in stock"), h("dd", {}, String(totalQty))]),
        outOfStock ? h("div", {}, [h("dt", {}, "Out of stock"), h("dd", { class: "is-out" }, String(outOfStock))]) : null,
      ]),
      drawer.notes ? h("p", { class: "drawer-notes" }, drawer.notes) : null,
    ]),
    h("section", { class: "side-card" }, [
      h("h2", { class: "section" }, "Usage"),
      usage.length
        ? h("ul", { class: "log", "aria-label": "Usage" }, usage)
        : h("p", { class: "empty" }, "Nothing from this drawer has been checked out yet."),
    ]),
  ]);

  return h("div", { class: "app app-drawer" }, [
    h("header", { class: "bar drawer-bar" }, [
      h(
        "button",
        { type: "button", class: "back", "aria-label": "Back to the cabinet", onClick: goHome },
        [chevronLeft(), "Cabinet"],
      ),
      h("div", { class: "drawer-id" }, [
        h("span", { class: "badge" }, drawer.number),
        h("div", {}, [
          h("h1", {}, drawer.label || "Untitled drawer"),
          h("p", { class: "sub" }, partCountLabel(drawer.parts.length)),
        ]),
      ]),
    ]),
    h("main", {}, [
      banner(),
      h("div", { class: "drawer-actions" }, [
        h(
          "button",
          {
            type: "button",
            class: "ghost",
            "aria-label": `Rename ${drawerTitle(drawer)}`,
            onClick: () => openRenameDrawer(drawer),
          },
          "Rename",
        ),
        h(
          "button",
          {
            type: "button",
            class: "ghost",
            "aria-label": `Delete ${drawerTitle(drawer)}`,
            onClick: () => confirmDeleteDrawer(drawer),
          },
          "Delete",
        ),
      ]),
      h("div", { class: "drawer-layout" }, [
        h("section", { class: "drawer-main", "aria-label": "Parts in this drawer" }, [
          h("h2", { class: "section" }, "In this drawer"),
          parts.length
            ? h("ul", { class: "parts", "aria-label": "Parts" }, parts)
            : h("p", { class: "empty" }, "Nothing in this drawer yet."),
        ]),
        sidePanel,
      ]),
    ]),
    h("div", { class: "dock" }, [
      h("button", { type: "button", class: "primary", onClick: () => openAddPart(drawer) }, "Add part"),
    ]),
  ]);
}

function viewMissing(message) {
  return h("div", { class: "app" }, [
    h("header", { class: "bar" }, [
      h("button", { type: "button", class: "back", onClick: goHome }, [chevronLeft(), "Cabinet"]),
    ]),
    h("main", { class: "missing" }, [h("h1", {}, "Drawer not found"), h("p", { class: "sub" }, message)]),
  ]);
}

async function render() {
  const gen = ++renderGen;
  const route = parseRoute();
  let view;
  if (route.name === "drawer") {
    try {
      view = viewDrawer(await getDrawer(route.number));
    } catch (err) {
      view = viewMissing(err.message || "That drawer is not on the bench.");
    }
  } else {
    view = viewHome(await listDrawers());
  }
  if (gen !== renderGen) return;
  app.replaceChildren(view);
}

window.addEventListener("hashchange", () => {
  document.querySelector("dialog.lightbox")?.close();
  if (keepFlash) keepFlash = false;
  else flash = "";
  window.scrollTo(0, 0);
  render();
});

// Escape inside an open drawer goes back to the cabinet. An open sheet, dialog or lightbox
// gets Escape first (the browser closes it), so it is left alone here.
window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
  if (parseRoute().name !== "drawer" || document.querySelector("dialog[open]")) return;
  goHome();
});

render();
