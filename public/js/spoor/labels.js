/* Train labels that never overlap. Each label sits on its train; where another one is
 * in the way it moves aside, to the nearest free spot, tied to its train by a line. With
 * no free spot close enough only a dot remains, until there is room (zoom in).
 * Pure functions: spoor.js measures the labels and draws the outcome. */

const GAP = 2; // px between two labels
const CELL = 64;

const hits = (a, b, g = GAP) => a.x0 < b.x1 + g && a.x1 > b.x0 - g && a.y0 < b.y1 + g && a.y1 > b.y0 - g;
const boxAt = (x, y, w, h) => ({ x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2 });

// Distance from the train to the tip of its heading arrow, just outside the label
// (w × h, 0 × 0 for a dot).
export function arrowRadius(w, h, heading) {
  const a = heading * Math.PI / 180, s = Math.abs(Math.sin(a)), c = Math.abs(Math.cos(a));
  return Math.min(s > 1e-6 ? w / 2 / s : Infinity, c > 1e-6 ? h / 2 / c : Infinity) + 11;
}
function arrowBox(x, y, w, h, heading) {
  const r = arrowRadius(w, h, heading) - 5, a = heading * Math.PI / 180;
  return boxAt(x + r * Math.sin(a), y - r * Math.cos(a), 9, 9);
}

// Does the line from (x, y) to (x + dx, y + dy) cross the box?
export function crosses(x, y, dx, dy, b) {
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, x - b.x0], [dx, b.x1 - x], [-dy, y - b.y0], [dy, b.y1 - y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

// Spots around a train, nearest first
function spots(h, max) {
  const out = [], sy = h + GAP + 1;
  for (let j = -Math.floor(max / sy); j * sy <= max; j++) {
    for (let dx = -Math.floor(max / 12) * 12; dx <= max; dx += 12) {
      const dy = j * sy, d = Math.hypot(dx, dy);
      if (d > 0 && d <= max) out.push([dx, dy, d]);
    }
  }
  return out.sort((a, b) => a[2] - b[2]);
}

// items: [{ id, x, y, w, h, heading?, first?, prev? }] in pixels; prev is this label's
// last outcome (a label stays where it was while it can, so it does not jump about).
// → Map id → { dx, dy } or { dot: true }. No two labels in it overlap.
export function placeLabels(items, { max = 110 } = {}) {
  const grid = new Map(), out = new Map(), around = new Map();
  const each = (b, fn) => {
    for (let i = Math.floor((b.x0 - GAP) / CELL); i <= Math.floor((b.x1 + GAP) / CELL); i++) {
      for (let j = Math.floor((b.y0 - GAP) / CELL); j <= Math.floor((b.y1 + GAP) / CELL); j++) if (fn(`${i}|${j}`)) return true;
    }
    return false;
  };
  // arrows may touch each other, not a label
  const add = (b, arrow) => { b.arrow = arrow; each(b, (k) => { if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b); return false; }); };
  const taken = (b, test, g) => each(b, (k) => (grid.get(k) || []).some((o) => test(b, o, g)));
  const free = (b, g = GAP) => !taken(b, hits, g);
  const arrowFree = (b) => !taken(b, (p, o) => !o.arrow && hits(p, o, 0));

  const rank = (t) => (t.first ? 0 : t.prev && !t.prev.dot && !t.prev.dx && !t.prev.dy ? 1 : 2);
  const order = [...items].sort((a, b) => rank(a) - rank(b) || (String(a.id) < String(b.id) ? -1 : 1));
  const lines = [];
  for (const t of order) {
    const at = (dx, dy) => boxAt(t.x + dx, t.y + dy, t.w, t.h);
    const arrow = (dx, dy) => (t.heading == null ? null : arrowBox(t.x + dx, t.y + dy, t.w, t.h, t.heading));
    const fits = (dx, dy, g) => { const a = arrow(dx, dy); return free(at(dx, dy), g) && (!a || arrowFree(a)); };
    const moved = t.prev && (t.prev.dx || t.prev.dy);
    let spot = null;
    // back onto the train only with some room to spare, or it would flip back and forth
    if (t.first || fits(0, 0, moved ? 6 : GAP)) spot = [0, 0];
    else if (moved && Math.hypot(t.prev.dx, t.prev.dy) <= max && fits(t.prev.dx, t.prev.dy)) spot = [t.prev.dx, t.prev.dy];
    else {
      const key = Math.ceil(t.h);
      if (!around.has(key)) around.set(key, spots(key, max));
      for (const [dx, dy] of around.get(key)) {
        if (!fits(dx, dy)) continue;
        spot ||= [dx, dy];
        // rather a spot whose line does not run across another label (one that
        // covers the train itself is no obstacle)
        const line = { x0: Math.min(t.x, t.x + dx), x1: Math.max(t.x, t.x + dx), y0: Math.min(t.y, t.y + dy), y1: Math.max(t.y, t.y + dy) };
        if (!taken(line, (_, o) => !o.arrow && !crosses(t.x, t.y, 0, 0, o) && crosses(t.x, t.y, dx, dy, o))) { spot = [dx, dy]; break; }
      }
    }
    if (!spot) { out.set(t.id, { dot: true }); continue; }
    const [dx, dy] = spot, r = { dx, dy };
    out.set(t.id, r);
    add(at(dx, dy), false);
    const a = arrow(dx, dy);
    if (a) add(a, true);
    if (dx || dy) lines.push([t, r]);
  }
  // Where another label lies over the train itself, its line starts at the edge of that
  // label (`from`: the part of the line to skip) and it has no dot.
  for (const [t, r] of lines) {
    r.from = 0;
    taken({ x0: t.x, x1: t.x, y0: t.y, y1: t.y }, (_, o) => {
      if (o.arrow || !crosses(t.x, t.y, 0, 0, o)) return false;
      const fx = r.dx > 0 ? (o.x1 - t.x) / r.dx : r.dx < 0 ? (o.x0 - t.x) / r.dx : Infinity;
      const fy = r.dy > 0 ? (o.y1 - t.y) / r.dy : r.dy < 0 ? (o.y0 - t.y) / r.dy : Infinity;
      r.from = Math.max(r.from, Math.min(1, fx, fy));
      return false;
    });
  }
  return out;
}
