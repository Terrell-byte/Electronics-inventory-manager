/**
 * Client-side part search over data already loaded from GET /api/parts.
 * Matches name, value, notes, item id (#123), drawer number and drawer label.
 * Every whitespace-separated token must appear in at least one of those fields.
 */

export const SEARCH_DELAY_MS = 160;

export function partMatchesQuery(part, rawQuery) {
  const tokens = String(rawQuery || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return true;
  const fields = [
    String(part.name || ""),
    String(part.value || ""),
    String(part.notes || ""),
    String(part.id ?? ""),
    part.id == null || part.id === "" ? "" : `#${part.id}`,
    String(part.drawerNumber || ""),
    String(part.drawerLabel || ""),
  ].map((value) => value.toLowerCase());
  return tokens.every((token) => fields.some((field) => field.includes(token)));
}

export function filterParts(parts, rawQuery) {
  const list = Array.isArray(parts) ? parts : [];
  const query = String(rawQuery || "").trim();
  if (!query) return list.slice();
  return list.filter((part) => partMatchesQuery(part, query));
}

export function debounce(fn, wait) {
  let timer = 0;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => {
    clearTimeout(timer);
    timer = 0;
  };
  return wrapped;
}
