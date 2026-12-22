// Belgian railway geometry, so estimated trains run along the track instead of in
// a straight line between two stops. Source: Infrabel open data (CC0), the
// "station_to_station" dataset (the track between each pair of neighbouring
// stations) and the operational points (to link Infrabel's own station ids to the
// UIC codes of the NMBS timetable). Downloaded once and refreshed monthly.
//
// The graph is small (≈560 stations, ≈1400 sections), so a route between two
// stops is a plain Dijkstra search, cached per pair.

import fs from 'node:fs';
import path from 'node:path';
import { distKm, bearing } from './estimate.js';

const API = 'https://opendata.infrabel.be/api/explore/v2.1/catalog/datasets';
export const RAIL_URLS = {
  sections: `${API}/station_to_station/exports/geojson`,
  points: `${API}/operationele-punten-van-het-netwerk/exports/geojson`
};
const REFRESH_MS = 30 * 24 * 3600 * 1000;
const RETRY_MS = 6 * 3600 * 1000;
const FILE = 'spoor-be-rail.json';

// ------------------------------------------------------------------ pure helpers
export const normName = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Douglas–Peucker on [lat, lon] points, tolerance in km.
export function simplify(pts, tolKm = 0.01) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const A = pts[a], B = pts[b];
    const kx = 111.32 * Math.cos(A[0] * Math.PI / 180), ky = 110.57;
    const bx = (B[1] - A[1]) * kx, by = (B[0] - A[0]) * ky, len2 = bx * bx + by * by;
    let worst = -1, wd = 0;
    for (let i = a + 1; i < b; i++) {
      const px = (pts[i][1] - A[1]) * kx, py = (pts[i][0] - A[0]) * ky;
      const t = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
      const d = Math.hypot(px - t * bx, py - t * by);
      if (d > wd) { wd = d; worst = i; }
    }
    if (worst > 0 && wd > tolKm) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// GeoJSON from Infrabel → the compact form we keep on disk.
export function compactRail(sectionsGeo, pointsGeo) {
  const sections = [];
  for (const f of sectionsGeo?.features || []) {
    const p = f.properties || {}, g = f.geometry;
    if (g?.type !== 'LineString' || !p.stationfrom_id || !p.stationto_id) continue;
    const pts = g.coordinates.filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1])).map((c) => [+c[1].toFixed(6), +c[0].toFixed(6)]);
    if (pts.length < 2) continue;
    sections.push([String(p.stationfrom_id), String(p.stationto_id), simplify(pts)]);
  }
  const points = [];
  for (const f of pointsGeo?.features || []) {
    const p = f.properties || {}, c = f.geometry?.coordinates;
    if (!p.ptcarid || !Array.isArray(c)) continue;
    const names = [...new Set([p.commerciallongnamedutch, p.commerciallongnamefrench, p.commercialmiddlenamedutch, p.commercialmiddlenamefrench,
      p.longnamedutch, p.longnamefrench, p.shortnamedutch, p.shortnamefrench].map(normName).filter(Boolean))];
    points.push([String(p.ptcarid), +c[1].toFixed(6), +c[0].toFixed(6), names]);
  }
  return { sections, points };
}

// The graph, with Infrabel nodes linked to timetable stations ([uic, name, lat, lon]).
// A station matches the node with the same name within 3 km, else the nearest node
// within 800 m.
export function buildRailGraph(rail, stations) {
  const pos = new Map(rail.points.map(([id, lat, lon, names]) => [id, { lat, lon, names }]));
  const adj = new Map();
  const edges = [];
  for (const [a, b, pts] of rail.sections) {
    // the section's end at node a: orient the points from a to b
    const pa = pos.get(a), first = pts[0], last = pts[pts.length - 1];
    const fwd = !pa || distKm([pa.lat, pa.lon], first) <= distKm([pa.lat, pa.lon], last);
    const p = fwd ? pts : pts.slice().reverse();
    let km = 0; for (let i = 1; i < p.length; i++) km += distKm(p[i - 1], p[i]);
    const e = edges.push({ a, b, pts: p, km }) - 1;
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(e); adj.get(b).push(e);
    // nodes without an operational point: place them at the section end
    if (!pos.has(a)) pos.set(a, { lat: p[0][0], lon: p[0][1], names: [] });
    if (!pos.has(b)) pos.set(b, { lat: p[p.length - 1][0], lon: p[p.length - 1][1], names: [] });
  }
  const nodes = [...adj.keys()].map((id) => ({ id, ...pos.get(id) }));
  const uicToNode = new Map();
  for (const [uic, name, lat, lon] of stations || []) {
    const n = normName(name);
    let best = null, bd = Infinity;
    for (const nd of nodes) {
      const d = distKm([lat, lon], [nd.lat, nd.lon]);
      const named = n && nd.names.includes(n);
      if (named && d < 3 && (!best?.named || d < bd)) { best = { id: nd.id, named: true }; bd = d; }
      else if (!best?.named && d < 0.8 && d < bd) { best = { id: nd.id, named: false }; bd = d; }
    }
    if (best) uicToNode.set(String(uic), best.id);
  }
  const byName = new Map(); // Infrabel's own names (normName) → node
  for (const nd of nodes) for (const n of nd.names) if (!byName.has(n)) byName.set(n, nd.id);
  return { adj, edges, uicToNode, byName, paths: new Map() };
}

// Track between two stations as { pts, cum, km }, or null when there is no sensible
// route (unknown station, or a detour far longer than the straight line).
export function railPath(graph, from, to, ends = null) {
  if (!graph) return null;
  const key = `${from}|${to}`;
  if (graph.paths.has(key)) return graph.paths.get(key);
  const out = nodePath(graph, graph.uicToNode.get(String(from)), graph.uicToNode.get(String(to)), ends);
  graph.paths.set(key, out);
  return out;
}

// The same between two graph nodes (e.g. NS station codes), uncached.
export function nodePath(graph, a, b, ends = null) {
  if (!graph) return null;
  let out = null;
  if (a && b && a !== b) {
    const dist = new Map([[a, 0]]), prev = new Map(), done = new Set();
    const queue = [[0, a]];
    while (queue.length) {
      let mi = 0; for (let i = 1; i < queue.length; i++) if (queue[i][0] < queue[mi][0]) mi = i;
      const [d, u] = queue.splice(mi, 1)[0];
      if (done.has(u)) continue;
      done.add(u);
      if (u === b) break;
      for (const ei of graph.adj.get(u) || []) {
        const e = graph.edges[ei], v = e.a === u ? e.b : e.a;
        const nd = d + (e.w ?? e.km);
        if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, ei); queue.push([nd, v]); }
      }
    }
    if (dist.has(b)) {
      const chain = [];
      for (let v = b; v !== a;) { const ei = prev.get(v); const e = graph.edges[ei]; const u = e.a === v ? e.b : e.a; chain.push({ e, ei, rev: e.a !== u }); v = u; }
      chain.reverse();
      const pts = [];
      for (const { e, rev } of chain) {
        const p = rev ? e.pts.slice().reverse() : e.pts;
        for (const q of p) { const l = pts[pts.length - 1]; if (!l || l[0] !== q[0] || l[1] !== q[1]) pts.push(q); }
      }
      out = { ...withCum(pts), edges: chain.map((c) => c.ei) };
    }
  }
  // a route more than twice as long as the straight line (+3 km) is a wrong match
  if (out && ends && out.km > 2 * distKm(ends[0], ends[1]) + 3) out = null;
  // start and end on the stations themselves (no zero-length segments). In the joined
  // network the stations already lie on the track: nothing to add
  if (out && ends && !graph.onTrack) {
    const pts = out.pts.slice();
    const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
    if (!same(pts[0], ends[0])) pts.unshift(ends[0]);
    if (!same(pts[pts.length - 1], ends[1])) pts.push(ends[1]);
    out = withCum(pts);
  }
  return out;
}

// The stops a timetabled train calls at from station index ia to ib (both included,
// in that order): the run with the fewest stops between them. [] when no run serves
// both. Lets a stretch be drawn through its intermediate stations.
export function stopChain(runs, ia, ib) {
  let best = null;
  for (const r of runs || []) {
    const s = r.stops;
    let pa = -1, pb = -1;
    for (let i = 0; i < s.length; i++) {
      if (s[i][0] === ia && pa < 0) pa = i;
      else if (s[i][0] === ib && pb < 0) pb = i;
    }
    if (pa < 0 || pb < 0) continue;
    const n = Math.abs(pb - pa);
    if (!best || n < best.n) best = { s, pa, pb, n };
    if (n === 1) break;
  }
  if (!best) return [];
  const { s, pa, pb } = best;
  const out = [];
  for (let i = pa; ; i += pa < pb ? 1 : -1) { out.push(s[i][0]); if (i === pb) break; }
  return out;
}

// A stretch between two timetable stations (indices into stations) for the map:
// along the track where the graph knows it, else through the intermediate stations
// of a train that runs it (each hop on the track where possible), and only as a
// last resort a straight line.
export function stretchLine({ stations, runs }, graph, ia, ib) {
  const A = stations[ia], B = stations[ib];
  const ends = (P, Q) => [[P[2], P[3]], [Q[2], Q[3]]];
  const direct = graph ? railPath(graph, A[0], B[0], ends(A, B)) : null;
  if (direct) return { pts: direct.pts, onTrack: true };
  const chain = stopChain(runs, ia, ib);
  if (chain.length < 2) return { pts: ends(A, B), onTrack: false };
  const pts = [[A[2], A[3]]];
  let onTrack = !!graph;
  for (let i = 1; i < chain.length; i++) {
    const P = stations[chain[i - 1]], Q = stations[chain[i]];
    const p = graph ? railPath(graph, P[0], Q[0], ends(P, Q)) : null;
    if (!p) onTrack = false;
    for (const q of p ? p.pts.slice(1) : [[Q[2], Q[3]]]) pts.push(q);
  }
  return { pts, onTrack };
}

function withCum(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distKm(pts[i - 1], pts[i]));
  return { pts, cum, km: cum[cum.length - 1] };
}

// The Dutch network from the NS Spoorkaart API: sections between NS station codes
// (lowercase), linked to UIC codes through the merged station list ({ uic, code }).
export function buildNsRailGraph(rail, stations) {
  const pos = new Map();
  const uicToNode = new Map();
  for (const s of stations || []) {
    const code = String(s.code || '').toLowerCase();
    if (!code || !s.uic) continue;
    pos.set(code, [s.lat, s.lon]);
    uicToNode.set(String(s.uic), code);
  }
  const adj = new Map(), edges = [];
  for (const [a, b, pts] of rail.sections) {
    const pa = pos.get(a), first = pts[0], last = pts[pts.length - 1];
    const fwd = !pa || distKm(pa, first) <= distKm(pa, last);
    const p = fwd ? pts : pts.slice().reverse();
    let km = 0; for (let i = 1; i < p.length; i++) km += distKm(p[i - 1], p[i]);
    const e = edges.push({ a, b, pts: p, km }) - 1;
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(e); adj.get(b).push(e);
  }
  for (const [uic, code] of uicToNode) if (!adj.has(code)) uicToNode.delete(uic);
  return { adj, edges, uicToNode, paths: new Map() };
}

// The lines just across the borders (borders.json, shipped with the app): Luxembourg,
// Lille, Maubeuge, Paris, Aachen and Cologne, which neither national source covers.
// Every line is a network part of its own, so a station where several lines meet
// connects them all (joinNetworks finds the stations by their distance to the track).
export function lineParts({ lines }, cost = 1.5) {
  return lines.map(([, , pts], i) => {
    let km = 0; for (let k = 1; k < pts.length; k++) km += distKm(pts[k - 1], pts[k]);
    return { id: `line${i}`, cost, loose: true, graph: { adj: new Map([['a', [0]], ['b', [0]]]), edges: [{ a: 'a', b: 'b', pts, km }], uicToNode: new Map(), paths: new Map() } };
  });
}
export const borderParts = () => (borders ||= lineParts(JSON.parse(fs.readFileSync(new URL('./borders.json', import.meta.url), 'utf8'))));
let borders = null;

// ------------------------------------------------------------------ one network
// Nearest point of the track to pt within maxKm, looking only at `edgeIds` (all
// edges without it): { e, km (along the edge), dKm, pt }, or null.
export function nearestOnEdges(graph, pt, maxKm, edgeIds = null) {
  const kx = 111.32 * Math.cos(pt[0] * Math.PI / 180), ky = 110.57;
  let best = null;
  const ids = edgeIds || graph.edges.keys();
  for (const ei of ids) {
    const e = graph.edges[ei];
    const b = (e.box ||= boxOf(e.pts));
    if (pt[0] < b[0] - maxKm / ky || pt[0] > b[1] + maxKm / ky || pt[1] < b[2] - maxKm / kx || pt[1] > b[3] + maxKm / kx) continue;
    let km = 0;
    for (let i = 1; i < e.pts.length; i++) {
      const A = e.pts[i - 1], B = e.pts[i];
      const bx = (B[1] - A[1]) * kx, by = (B[0] - A[0]) * ky, px = (pt[1] - A[1]) * kx, py = (pt[0] - A[0]) * ky;
      const len2 = bx * bx + by * by, seg = Math.sqrt(len2);
      const t = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
      const d = Math.hypot(px - t * bx, py - t * by);
      if (d <= maxKm && (!best || d < best.dKm)) best = { e: ei, km: km + seg * t, dKm: d, pt: [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t] };
      km += seg;
    }
  }
  return best;
}
function boxOf(pts) {
  let a = 90, b = -90, c = 180, d = -180;
  for (const p of pts) { if (p[0] < a) a = p[0]; if (p[0] > b) b = p[0]; if (p[1] < c) c = p[1]; if (p[1] > d) d = p[1]; }
  return [a, b, c, d];
}

// Several track graphs (Infrabel, NS) as one network, so a cross-border train stays
// on the track: `parts` is [{ id, graph, cost }], best source first (a cost above 1
// makes a route prefer the other sources where they overlap). `stations` are
// [uic, name, lat, lon]. Every station sits exactly on its track: the section it
// lies along is split there. Stations known in two networks connect them.
export function joinNetworks(parts, stations) {
  const edges = [], links = new Map(); // uic → [node]
  const cuts = new Map(); // edge → [{ km, pt, node }]
  const nodeOf = [];
  let base = 0;
  for (const { id, graph, cost = 1, loose = false } of parts) {
    for (const e of graph.edges) edges.push({ a: `${id}:${e.a}`, b: `${id}:${e.b}`, pts: e.pts, km: e.km, w: e.km * cost });
    nodeOf.push({ id, graph, loose, base });
    base = edges.length;
  }
  for (const [uic, , lat, lon] of stations) {
    if (links.has(uic)) continue;
    const mine = [];
    // a foreign station in the Belgian timetable can be up to 800 m off its track
    const home = nodeOf.some((p) => p.graph.uicToNode.has(String(uic)));
    for (const { id, graph, loose, base: b0 } of nodeOf) {
      const n = graph.uicToNode.get(String(uic));
      // the station's own node knows which lines it is on; without one take the nearest track
      let hit = n ? nearestOnEdges(graph, [lat, lon], 1.5, graph.adj.get(n)) : nearestOnEdges(graph, [lat, lon], loose ? 0.8 : 0.2);
      // a home station further off belongs to a border line only at the end of that line
      if (hit && loose && home && hit.dKm > 0.2 && hit.km > 0.03 && hit.km < graph.edges[hit.e].km - 0.03) hit = null;
      if (!hit) { if (n) mine.push({ node: `${id}:${n}`, d: 9 }); continue; }
      const e = graph.edges[hit.e];
      if (hit.km < 0.03) mine.push({ node: `${id}:${e.a}`, d: hit.dKm });
      else if (hit.km > e.km - 0.03) mine.push({ node: `${id}:${e.b}`, d: hit.dKm });
      else {
        const node = `${id}:st${uic}`, k = b0 + hit.e;
        if (!cuts.has(k)) cuts.set(k, []);
        cuts.get(k).push({ km: hit.km, pt: hit.pt, node });
        mine.push({ node, d: hit.dKm });
      }
    }
    // the first one is where trains start: not a match half a kilometre away when
    // another line runs right past the station (Hergenrath)
    if (mine[0]?.d > 0.5) { const i = mine.findIndex((m) => m.d < 0.1); if (i > 0) mine.unshift(...mine.splice(i, 1)); }
    if (mine.length) links.set(String(uic), mine.map((m) => m.node));
  }
  const out = [];
  const add = (a, b, pts, f) => { let km = 0; for (let i = 1; i < pts.length; i++) km += distKm(pts[i - 1], pts[i]); if (pts.length > 1) out.push({ a, b, pts, km, w: km * f }); };
  edges.forEach((e, i) => {
    const cs = (cuts.get(i) || []).sort((x, y) => x.km - y.km);
    if (!cs.length) { out.push(e); return; }
    const f = e.km ? e.w / e.km : 1;
    let from = e.a, pts = [e.pts[0]], at = 0, k = 0;
    for (let j = 1; j < e.pts.length; j++) {
      const len = distKm(e.pts[j - 1], e.pts[j]);
      while (k < cs.length && (cs[k].km <= at + len || j === e.pts.length - 1)) {
        pts.push(cs[k].pt); add(from, cs[k].node, pts, f);
        from = cs[k].node; pts = [cs[k].pt]; k++;
      }
      pts.push(e.pts[j]); at += len;
    }
    add(from, e.b, pts, f);
  });
  // where two networks share a station, a short connection between them
  const pos = new Map();
  for (const e of out) { pos.set(e.a, e.pts[0]); pos.set(e.b, e.pts[e.pts.length - 1]); }
  for (const mine of links.values()) {
    for (let i = 1; i < mine.length; i++) {
      const p = pos.get(mine[0]), q = pos.get(mine[i]);
      if (p && q && distKm(p, q) < 1) { const km = distKm(p, q); out.push({ a: mine[0], b: mine[i], pts: [p, q], km, w: km, link: true }); }
    }
  }
  const adj = new Map();
  out.forEach((e, i) => { for (const n of [e.a, e.b]) { if (!adj.has(n)) adj.set(n, []); adj.get(n).push(i); } });
  const uicToNode = new Map([...links].map(([uic, m]) => [uic, m[0]]));
  return { adj, edges: out, uicToNode, pos, paths: new Map(), onTrack: true };
}

// ------------------------------------------------------------------ GPS → track
const kmXY = (lat) => [111.32 * Math.cos(lat * Math.PI / 180), 110.57];
const CELL = 0.02; // degrees; ~1.4 × 2.2 km
const angle = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// Segments of the network by map cell, built once per graph.
function segIndex(graph) {
  if (graph.cells) return graph.cells;
  const cells = new Map();
  graph.edges.forEach((e, ei) => {
    if (e.link) return;
    for (let i = 1; i < e.pts.length; i++) {
      const A = e.pts[i - 1], B = e.pts[i];
      const n = Math.ceil(Math.max(Math.abs(B[0] - A[0]), Math.abs(B[1] - A[1])) / (CELL / 2)) || 1;
      const keys = new Set();
      for (let k = 0; k <= n; k++) keys.add(`${Math.floor((A[0] + (B[0] - A[0]) * k / n) / CELL)}|${Math.floor((A[1] + (B[1] - A[1]) * k / n) / CELL)}`);
      for (const k of keys) { if (!cells.has(k)) cells.set(k, []); cells.get(k).push([ei, i]); }
    }
  });
  return (graph.cells = cells);
}

// Put a GPS fix on the track: the nearest piece of track that also runs in the
// direction of travel (parallel and crossing lines are common), preferring the
// edges in `route` (a Set). Returns { e, i, t, lat, lon, dKm, dir } with dir = 1 when the train
// moves from the edge's a to its b, or null when no track is near.
export function snapToTrack(graph, { lat, lon, heading = null, speed = 0 }, { maxKm = 0.4, route = null } = {}) {
  const cells = segIndex(graph);
  const [kx, ky] = kmXY(lat);
  const c0 = Math.floor(lat / CELL), c1 = Math.floor(lon / CELL);
  const moving = heading != null && speed >= 8;
  let best = null;
  for (let x = c0 - 1; x <= c0 + 1; x++) for (let y = c1 - 1; y <= c1 + 1; y++) {
    for (const [ei, i] of cells.get(`${x}|${y}`) || []) {
      const A = graph.edges[ei].pts[i - 1], B = graph.edges[ei].pts[i];
      const bx = (B[1] - A[1]) * kx, by = (B[0] - A[0]) * ky, px = (lon - A[1]) * kx, py = (lat - A[0]) * ky;
      const len2 = bx * bx + by * by;
      if (!len2) continue;
      const t = Math.max(0, Math.min(1, (px * bx + py * by) / len2));
      const d = Math.hypot(px - t * bx, py - t * by);
      if (d > maxKm) continue;
      const br = (Math.atan2(bx, by) * 180 / Math.PI + 360) % 360;
      const off = heading == null ? 0 : angle(br, heading);
      const wrong = moving ? Math.min(off, 180 - off) : 0; // 0 = along the track, 90 = across it
      const score = d + (wrong > 35 ? 0.15 : wrong * 0.0005) + (route && !route.has(ei) ? 0.08 : 0);
      if (!best || score < best.score) best = { e: ei, i, t, lat: A[0] + (B[0] - A[0]) * t, lon: A[1] + (B[1] - A[1]) * t, dKm: d, dir: off <= 90 ? 1 : -1, score };
    }
  }
  return best;
}

// The points a train reaches along the track after each distance in `kms` (rising),
// from a snapped position. At a junction it takes the edge in `route`, else the one
// that bends least. Stops at a dead end.
export function walkTrack(graph, snap, kms, route = null) {
  let { e: ei, i, dir } = snap;
  let cur = [snap.lat, snap.lon], done = 0, k = 0, hops = 0;
  const out = [];
  const used = new Set([ei]);
  while (k < kms.length) {
    const e = graph.edges[ei];
    const nextI = dir > 0 ? i : i - 1;
    const B = e.pts[nextI];
    const len = B ? distKm(cur, B) : 0;
    if (B && done + len >= kms[k]) {
      const f = len ? (kms[k] - done) / len : 0;
      out.push([cur[0] + (B[0] - cur[0]) * f, cur[1] + (B[1] - cur[1]) * f]);
      k++;
      continue;
    }
    if (B) {
      done += len;
      const came = len > 0 ? bearing(cur, B) : snap.last ?? null;
      if (came != null) snap = { ...snap, last: came };
      cur = B; i += dir;
      if (dir > 0 ? i < e.pts.length : i > 0) continue;
    }
    // end of this edge: choose the next one
    const node = dir > 0 ? e.b : e.a;
    let pick = null;
    for (const ni of graph.adj.get(node) || []) {
      if (used.has(ni)) continue;
      const n = graph.edges[ni], fwd = n.a === node;
      const p = fwd ? n.pts : [n.pts[n.pts.length - 1], n.pts[n.pts.length - 2]];
      const turn = n.link || snap.last == null ? 0 : angle(bearing(p[0], p[1]), snap.last);
      if (turn > 100 && !n.link) continue; // no U-turns
      const s = turn + (route && !route.has(ni) ? 200 : 0) + (n.link ? 60 : 0);
      if (!pick || s < pick.s) pick = { s, ni, fwd };
    }
    if (!pick || ++hops > 60) { while (k < kms.length) { out.push(cur.slice()); k++; } break; }
    ei = pick.ni; used.add(ei);
    dir = pick.fwd ? 1 : -1;
    i = pick.fwd ? 1 : graph.edges[ei].pts.length - 1;
  }
  return out;
}

// The edges of the network a train runs over, from the stations it calls at.
export function routeEdges(graph, uics) {
  const out = new Set();
  for (let i = 1; i < uics.length; i++) {
    const p = railPath(graph, uics[i - 1], uics[i]);
    for (const e of p?.edges || []) out.add(e);
  }
  return out.size ? out : null;
}

// ------------------------------------------------------------------ download + cache
// Infrabel by default; `load` (returning { sections, points }), `build` and `file`
// let the same cache serve another network (the Dutch one, from NS).
export function createRailGeo({ dataDir, log = console, fetchImpl = fetch, now = () => Date.now(), load = null, build = buildRailGraph, file: fileName = FILE, label = 'Infrabel', firstRetryMs = 60000 }) {
  const file = path.join(dataDir, fileName);
  let rail = null, fetchedAt = 0, lastError = null, lastTry = 0, loading = null;
  let graph = null, graphFor = null;
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(j.sections) && Array.isArray(j.points)) { rail = j; fetchedAt = j.fetchedAt || 0; }
  } catch { /* first run */ }

  async function getGeo(url) {
    const res = await fetchImpl(url, {
      headers: { accept: 'application/geo+json, application/json', 'user-agent': 'SpoormasjienPRO (self-hosted train map; part of VliegmasjienPRO)' },
      redirect: 'error', signal: AbortSignal.timeout(120000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  async function refresh() {
    lastTry = now();
    try {
      const c = load ? await load() : compactRail(...await Promise.all([getGeo(RAIL_URLS.sections), getGeo(RAIL_URLS.points)]));
      if (c.sections.length < 100) throw new Error(`only ${c.sections.length} track sections`);
      rail = { ...c, fetchedAt: now() }; fetchedAt = rail.fetchedAt; lastError = null;
      graph = null; graphFor = null;
      try { fs.writeFileSync(file, JSON.stringify(rail)); } catch { /* read-only: memory only */ }
      log.log?.(`[spoor] ${label} track geometry loaded (${c.sections.length} sections)`);
    } catch (e) {
      lastError = `track geometry: ${e.message}`;
      log.warn?.(`[spoor] ${lastError}`);
    }
  }
  // Non-blocking: the graph for this station list, or null while it loads.
  function get(stations) {
    const stale = !rail || now() - fetchedAt > REFRESH_MS;
    if (stale && !loading && now() - lastTry > (rail ? RETRY_MS : firstRetryMs)) loading = refresh().finally(() => { loading = null; });
    if (!rail || !stations) return null;
    if (graphFor !== stations) { graph = build(rail, stations); graphFor = stations; }
    return graph;
  }
  const status = () => ({ ready: !!rail, sections: rail?.sections.length || 0, linked: graph?.uicToNode.size || 0, fetchedAt, lastError });
  return { get, status, refresh };
}
