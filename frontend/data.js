/**
 * Data layer for Drawer stock.
 *
 * The screens call only these functions. This file talks to the JSON API
 * on the same server. Swap it for another client only if the HTTP shape changes.
 *
 *   listDrawers()
 *   getDrawer(number)
 *   addDrawer({ number, label })
 *   updateDrawer(number, { label, notes })
 *   deleteDrawer(number)
 *   listParts(search)
 *     -> parts from GET /api/parts, each with drawerNumber and drawerLabel.
 *        An empty search returns the whole bench.
 *   addPart(drawerNumber, { name, value, qty, photo, attribution, sourceUrl })
 *   updatePart(partId, patch)
 *   checkoutForBuild(partId, { qty, projectName })
 *   checkoutPart(partId, { qty, purpose, projectName })
 *   returnPart(partId, { qty })
 *   lookupDigiKeyPhoto(term)
 *     -> { url, attribution, sourceUrl, source } or null
 *     The server uses Digi-Key Product Information API v4 when
 *     DIGIKEY_CLIENT_ID and DIGIKEY_CLIENT_SECRET are set, and otherwise
 *     Wikimedia Commons.
 */

async function api(path, options = {}) {
  const opts = { credentials: "same-origin", ...options };
  if (opts.body && !(opts.headers && opts.headers["Content-Type"])) {
    opts.headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  }
  const response = await fetch(path, opts);
  if (response.status === 204) return null;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = body && body.detail;
    throw new Error(typeof detail === "string" ? detail : "Request failed");
  }
  return body;
}

export async function listDrawers() {
  return api("/api/drawers");
}

export async function getDrawer(number) {
  return api("/api/drawers/" + encodeURIComponent(number));
}

export async function addDrawer({ number, label }) {
  return api("/api/drawers", {
    method: "POST",
    body: JSON.stringify({ number, label: label || "" }),
  });
}

export async function updateDrawer(number, patch = {}) {
  return api("/api/drawers/" + encodeURIComponent(number), {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function deleteDrawer(number) {
  return api("/api/drawers/" + encodeURIComponent(number), {
    method: "DELETE",
  });
}

export async function listParts(search = "") {
  const query = String(search || "").trim();
  const path = query
    ? "/api/parts?" + new URLSearchParams({ search: query })
    : "/api/parts";
  return api(path);
}

export async function updatePart(partId, patch = {}) {
  return api("/api/parts/" + encodeURIComponent(partId), {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function addPart(drawerNumber, { name, value, qty, photo, attribution, sourceUrl }) {
  return api("/api/drawers/" + encodeURIComponent(drawerNumber) + "/parts", {
    method: "POST",
    body: JSON.stringify({
      name,
      value,
      qty,
      photo: photo || "",
      attribution: attribution || "",
      sourceUrl: sourceUrl || "",
    }),
  });
}

export async function checkoutPart(partId, { qty, purpose, projectName }) {
  return api("/api/parts/" + encodeURIComponent(partId) + "/checkout", {
    method: "POST",
    body: JSON.stringify({
      qty,
      purpose: purpose || "build",
      projectName: projectName || "",
    }),
  });
}

export async function checkoutForBuild(partId, { qty, projectName }) {
  return checkoutPart(partId, { qty, purpose: "build", projectName });
}

export async function returnPart(partId, { qty }) {
  return api("/api/parts/" + encodeURIComponent(partId) + "/return", {
    method: "POST",
    body: JSON.stringify({ qty }),
  });
}

export async function lookupDigiKeyPhoto(term) {
  const query = new URLSearchParams({ q: term || "" });
  return api("/api/photos/suggest?" + query);
}
