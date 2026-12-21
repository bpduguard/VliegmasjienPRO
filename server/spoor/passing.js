// Passing alarm: which trains will pass a point the owner picked (a level
// crossing, the garden, a photo spot), and when. Works for the Belgian trains,
// whose position comes from the timetable along the track: the point is matched to
// the track sections it lies on, and for every run over such a section the moment
// it reaches the point follows from the same speed profile as the map.
// Pure functions.

import { distKm, passageTime } from './estimate.js';

// Distance from a point to a path { pts, cum, km }, and how far along it the
// nearest spot is (km).
export function projectOnPath(path, pt) {
  let best = { dKm: Infinity, atKm: 0 };
  const kx = 111.32 * Math.cos(pt[0] * Math.PI / 180), ky = 110.57;
  for (let i = 1; i < path.pts.length; i++) {
    const a = path.pts[i - 1], b = path.pts[i];
    const bx = (b[1] - a[1]) * kx, by = (b[0] - a[0]) * ky;
    const px = (pt[1] - a[1]) * kx, py = (pt[0] - a[0]) * ky;
    const len2 = bx * bx + by * by;
    const t = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
    const d = Math.hypot(px - t * bx, py - t * by);
    if (d < best.dKm) best = { dKm: d, atKm: path.cum[i - 1] + (path.cum[i] - path.cum[i - 1]) * t };
  }
  return best;
}

// The timetable sections (pairs of consecutive stops) that run past the point:
// Map "siA|siB" → km along that section. The straight line stands in for the track
// where it is unknown.
export function spotSections(index, spot, pathFor = null, maxKm = 0.25) {
  const out = new Map();
  if (!index?.runs) return out;
  const pt = [spot.lat, spot.lon];
  const seen = new Set();
  for (const r of index.runs) {
    if (r.cat === 'BUS') continue;
    for (let i = 1; i < r.stops.length; i++) {
      const a = r.stops[i - 1][0], b = r.stops[i][0], key = `${a}|${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const A = index.stations[a], B = index.stations[b];
      // cheap reject: the point is far from both ends and outside their box
      const lat0 = Math.min(A[2], B[2]) - 0.05, lat1 = Math.max(A[2], B[2]) + 0.05;
      const lon0 = Math.min(A[3], B[3]) - 0.08, lon1 = Math.max(A[3], B[3]) + 0.08;
      if (pt[0] < lat0 || pt[0] > lat1 || pt[1] < lon0 || pt[1] > lon1) continue;
      const path = pathFor?.(a, b) || straight([A[2], A[3]], [B[2], B[3]]);
      const p = projectOnPath(path, pt);
      if (p.dKm <= maxKm) out.set(key, p.atKm);
    }
  }
  return out;
}
function straight(a, b) { const km = distKm(a, b); return { pts: [a, b], cum: [0, km], km }; }

// Upcoming passages at the point: [{ nr, category, origin, destination, towards,
// at (epoch s), delayMin, realtime }], soonest first.
export function upcomingPassages(index, sections, nowS, { rtByNr = new Map(), pathFor = null, nameOf = (u, f) => f, horizonS = 3600, pastS = 60 } = {}) {
  if (!index?.runs || !sections?.size) return [];
  const out = [];
  for (const r of index.runs) {
    if (r.cat === 'BUS') continue;
    // the run's time span: skip runs far from the window without looking closer
    const first = r.stops[0][2], last = r.stops[r.stops.length - 1][1];
    if (last < nowS - pastS - 3600 || first > nowS + horizonS + 3600) continue;
    for (let i = 1; i < r.stops.length; i++) {
      const km = sections.get(`${r.stops[i - 1][0]}|${r.stops[i][0]}`);
      if (km == null) continue;
      const rt = rtByNr.get(r.nr) || null;
      const p = passageTime(r, index.stations, i, km, rt, pathFor);
      if (!p || p.at < nowS - pastS || p.at > nowS + horizonS) continue;
      const name = (k) => { const s = index.stations[r.stops[k][0]]; return nameOf(s[0], s[1]); };
      out.push({
        nr: r.nr, category: r.cat, origin: name(0), destination: name(r.stops.length - 1), towards: name(i),
        at: p.at, delayMin: Math.round((p.delay || 0) / 60), realtime: !!rt
      });
    }
  }
  // a point on a station matches the section in and the section out: keep the
  // first time, but the direction of the section out ("towards" the next stop,
  // not the station the point is at)
  out.sort((a, b) => a.at - b.at);
  const seen = new Map();
  return out.filter((x) => {
    const prev = seen.get(x.nr);
    if (prev && x.at - prev.at < 600) { prev.towards = x.towards; return false; }
    seen.set(x.nr, x);
    return true;
  });
}
