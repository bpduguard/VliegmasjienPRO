// The delay map: how late trains run on each stretch of track, by hour of the day.
// Belgium: Infrabel's measurements of every train of the day before, at every point it
// passes, so also where on the way the delay grew. The Netherlands: the trains on the
// map with a known delay, counted once per train per stretch (background tracking).
// Sums are kept per month, per stretch (two nodes of the joined track network) and
// per hour (db.js: delay_sections). Pure functions.
import { nodePath } from './railgeo.js';

const LATE_S = 360; // 6 minutes, the Belgian definition of late
export const HOURS = { all: [0, 23], am: [6, 8], mid: [9, 15], pm: [16, 18], eve: [19, 5] };
export const inHours = (h, k) => { const [a, b] = HOURS[k] || HOURS.all; return a <= b ? h >= a && h <= b : h >= a || h <= b; };

// One stretch either way: a < b.
const pair = (a, b) => (a < b ? [a, b] : [b, a]);
function bump(map, a, b, hour, delay, added) {
  const [x, y] = pair(a, b), k = `${x}|${y}|${hour}`;
  let s = map.get(k);
  if (!s) map.set(k, (s = { a: x, b: y, hour, n: 0, delay: 0, added: 0, late: 0 }));
  s.n++; s.delay += Math.max(0, delay); s.added += added || 0; if (delay >= LATE_S) s.late++;
}

// Infrabel's raw punctuality (one row per train per point) → rows per stretch and
// hour, per day. nodeOf(name) gives the network node of a point, or null: such a
// point is skipped and the stretch runs on to the next one.
export function sectionDelays(rows, nodeOf) {
  const runs = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(r?.datdep) ? r.datdep.replace(/-/g, '') : null;
    const node = day && nodeOf(r.ptcar_lg_nm_nl);
    const at = `${r?.planned_date_arr || r?.planned_date_dep || ''}T${r?.planned_time_arr || r?.planned_time_dep || ''}`;
    if (!node || at.length < 13) continue;
    const k = `${day}|${r.train_no}`;
    if (!runs.has(k)) runs.set(k, []);
    runs.get(k).push({ node, at, arr: r.delay_arr ?? r.delay_dep, dep: r.delay_dep ?? r.delay_arr });
  }
  const days = new Map();
  for (const [k, stops] of runs) {
    const day = k.split('|')[0];
    if (!days.has(day)) days.set(day, new Map());
    stops.sort((p, q) => (p.at < q.at ? -1 : p.at > q.at ? 1 : 0));
    for (let i = 1; i < stops.length; i++) {
      const p = stops[i - 1], q = stops[i];
      if (p.node === q.node || !Number.isFinite(p.dep) || !Number.isFinite(q.arr)) continue;
      bump(days.get(day), p.node, q.node, Number(q.at.slice(11, 13)), q.arr, q.arr - p.dep);
    }
  }
  return new Map([...days].map(([d, m]) => [d, [...m.values()]]));
}

// The Dutch trains: each train counts once per stretch it runs over.
export function createSectionCounter() {
  const last = new Map(); // train → the stretch it was on
  return function count(trains, hour) {
    const out = new Map(), now = new Set();
    for (const t of trains) {
      if (!t.sec) continue;
      now.add(t.id);
      const k = t.sec.join('|');
      if (last.get(t.id) === k || t.delayMin == null) continue;
      last.set(t.id, k);
      bump(out, t.sec[0], t.sec[1], hour, t.delayMin * 60, 0);
    }
    for (const id of last.keys()) if (!now.has(id)) last.delete(id);
    return [...out.values()];
  };
}

// Stored rows ({ a, b, n, delay, added, late } summed over the hours asked) → the
// stretches of track to draw. A stretch that spans several pieces of track gives its
// delay to each of them, and what was added on the way in proportion to their length.
export function delayMap(rows, graph, { minTrains = 3 } = {}) {
  if (!graph) return [];
  const per = new Map();
  for (const r of rows) {
    const key = `n:${r.a}|${r.b}`;
    if (!graph.paths.has(key)) graph.paths.set(key, graph.adj.has(r.a) && graph.adj.has(r.b) ? nodePath(graph, r.a, r.b) : null);
    const p = graph.paths.get(key);
    if (!p?.edges?.length || p.km > 60) continue;
    for (const ei of p.edges) {
      const e = graph.edges[ei];
      if (e.link) continue;
      let s = per.get(ei);
      if (!s) per.set(ei, (s = { n: 0, nAdded: 0, delay: 0, added: 0, late: 0 }));
      s.n += r.n; s.delay += r.delay; s.late += r.late;
      if (r.a.startsWith('be:') && r.b.startsWith('be:')) { s.nAdded += r.n; s.added += r.added * (p.km ? e.km / p.km : 0); }
    }
  }
  const out = [];
  for (const [ei, s] of per) {
    if (s.n < minTrains) continue;
    out.push({
      pts: graph.edges[ei].pts.map((q) => [+q[0].toFixed(5), +q[1].toFixed(5)]), n: s.n,
      avg: +(s.delay / s.n / 60).toFixed(1), late: Math.round(s.late / s.n * 100), added: s.nAdded ? Math.round(s.added / s.nAdded) : null // seconds
    });
  }
  return out;
}
