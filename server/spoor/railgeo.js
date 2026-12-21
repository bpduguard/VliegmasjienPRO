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
  return { adj, edges, uicToNode, paths: new Map() };
}

// Track between two stations as { pts, cum, km }, or null when there is no sensible
// route (unknown station, or a detour far longer than the straight line).
export function railPath(graph, from, to, ends = null) {
  if (!graph) return null;
  const key = `${from}|${to}`;
  if (graph.paths.has(key)) return graph.paths.get(key);
  const a = graph.uicToNode.get(String(from)), b = graph.uicToNode.get(String(to));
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
        const nd = d + e.km;
        if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, ei); queue.push([nd, v]); }
      }
    }
    if (dist.has(b)) {
      const chain = [];
      for (let v = b; v !== a;) { const ei = prev.get(v); const e = graph.edges[ei]; const u = e.a === v ? e.b : e.a; chain.push({ e, rev: e.a !== u }); v = u; }
      chain.reverse();
      const pts = [];
      for (const { e, rev } of chain) {
        const p = rev ? e.pts.slice().reverse() : e.pts;
        for (const q of p) { const l = pts[pts.length - 1]; if (!l || l[0] !== q[0] || l[1] !== q[1]) pts.push(q); }
      }
      out = withCum(pts);
    }
  }
  // a route more than twice as long as the straight line (+3 km) is a wrong match
  if (out && ends && out.km > 2 * distKm(ends[0], ends[1]) + 3) out = null;
  if (out && ends) { // start and end on the stations themselves (no zero-length segments)
    const pts = out.pts.slice();
    const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
    if (!same(pts[0], ends[0])) pts.unshift(ends[0]);
    if (!same(pts[pts.length - 1], ends[1])) pts.push(ends[1]);
    out = withCum(pts);
  }
  graph.paths.set(key, out);
  return out;
}

function withCum(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distKm(pts[i - 1], pts[i]));
  return { pts, cum, km: cum[cum.length - 1] };
}

// ------------------------------------------------------------------ download + cache
export function createRailGeo({ dataDir, log = console, fetchImpl = fetch, now = () => Date.now() }) {
  const file = path.join(dataDir, FILE);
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
      const [s, p] = await Promise.all([getGeo(RAIL_URLS.sections), getGeo(RAIL_URLS.points)]);
      const c = compactRail(s, p);
      if (c.sections.length < 100) throw new Error(`only ${c.sections.length} track sections`);
      rail = { ...c, fetchedAt: now() }; fetchedAt = rail.fetchedAt; lastError = null;
      graph = null; graphFor = null;
      try { fs.writeFileSync(file, JSON.stringify(rail)); } catch { /* read-only: memory only */ }
      log.log?.(`[spoor] Infrabel track geometry loaded (${c.sections.length} sections)`);
    } catch (e) {
      lastError = `track geometry: ${e.message}`;
      log.warn?.(`[spoor] ${lastError}`);
    }
  }
  // Non-blocking: the graph for this station list, or null while it loads.
  function get(stations) {
    const stale = !rail || now() - fetchedAt > REFRESH_MS;
    if (stale && !loading && now() - lastTry > (rail ? RETRY_MS : 60000)) loading = refresh().finally(() => { loading = null; });
    if (!rail || !stations) return null;
    if (graphFor !== stations) { graph = buildRailGraph(rail, stations); graphFor = stations; }
    return graph;
  }
  const status = () => ({ ready: !!rail, sections: rail?.sections.length || 0, linked: graph?.uicToNode.size || 0, fetchedAt, lastError });
  return { get, status, refresh };
}
