// Estimated positions for trains without GPS (Belgium): where should each train be
// right now, from its timetable plus the latest known delay? Between two stops the
// train is placed along the track between them (railgeo.js; the straight line when
// the track is unknown), following a pull-away / cruise / brake speed profile over
// the scheduled running time; while it dwells at a station it stands on
// its platform track (platforms.js) or, when that is unknown, on the station. Pure functions.

import { nearness } from './platforms.js';

const R = 6371;
const rad = (d) => d * Math.PI / 180;

export function distKm(a, b) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearing(a, b) {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return (Math.round(Math.atan2(y, x) * 180 / Math.PI) + 360) % 360;
}

// Delay (s) at each stop of a run. Realtime per-stop delays where known; a stop
// without one inherits the delay of the stop before it (a train that is 5 min late
// stays 5 min late until we hear otherwise).
export function stopDelays(run, stationUic, rt) {
  const n = run.stops.length;
  const out = new Array(n).fill(rt?.delay ?? 0);
  if (!rt?.stops?.length) return out;
  const byUic = new Map();
  for (const s of rt.stops) if (s.uic && s.delay != null) byUic.set(s.uic, s.delay);
  let cur = rt.delay ?? 0;
  for (let i = 0; i < n; i++) {
    const d = byUic.get(stationUic(run.stops[i][0]));
    if (d != null) cur = d;
    out[i] = cur;
  }
  return out;
}

// The point at fraction f (0..1) of the way along a path { pts, cum, km }, with the
// local heading.
export function along(path, f) {
  const d = Math.max(0, Math.min(1, f)) * path.km;
  let i = 1;
  while (i < path.pts.length - 1 && path.cum[i] < d) i++;
  const a = path.pts[i - 1], b = path.pts[i], seg = path.cum[i] - path.cum[i - 1];
  const t = seg > 0 ? (d - path.cum[i - 1]) / seg : 0;
  return { lat: a[0] + (b[0] - a[0]) * t, lon: a[1] + (b[1] - a[1]) * t, heading: bearing(a, b) };
}

// A train doesn't run at one speed between two stops: it pulls away, cruises and
// brakes. Trapezoidal profile with typical acceleration/braking for passenger
// trains; when the timetable leaves no room for that (very short hop, padded
// time), it falls back to constant speed. km: distance, sec: running time.
// Returns { at(t) → km travelled, speed(t) → km/h, timeAt(km) → seconds }.
export const ACCEL = 0.5, DECEL = 0.6; // m/s²
export function runProfile(km, sec) {
  const D = km * 1000, T = sec;
  const flat = {
    at: (t) => km * Math.max(0, Math.min(1, T > 0 ? t / T : 1)),
    speed: (t) => (T > 0 && t >= 0 && t <= T ? (D / T) * 3.6 : 0),
    timeAt: (k) => (km > 0 ? T * Math.max(0, Math.min(1, k / km)) : 0)
  };
  if (!(D > 0) || !(T > 0)) return flat;
  const k = 1 / (2 * ACCEL) + 1 / (2 * DECEL);
  const disc = T * T - 4 * k * D;
  if (disc < 0) return flat;
  const v = (T - Math.sqrt(disc)) / (2 * k); // cruising speed, m/s
  const t1 = v / ACCEL, t2 = T - v / DECEL;
  const s1 = 0.5 * ACCEL * t1 * t1, s2 = s1 + v * (t2 - t1);
  const atM = (t) => {
    if (t <= 0) return 0;
    if (t >= T) return D;
    if (t < t1) return 0.5 * ACCEL * t * t;
    if (t < t2) return s1 + v * (t - t1);
    return D - 0.5 * DECEL * (T - t) * (T - t);
  };
  return {
    at: (t) => atM(t) / 1000,
    speed: (t) => (t <= 0 || t >= T ? 0 : t < t1 ? ACCEL * t : t < t2 ? v : DECEL * (T - t)) * 3.6,
    timeAt: (kmAt) => {
      const m = Math.max(0, Math.min(D, kmAt * 1000));
      if (m <= s1) return Math.sqrt(2 * m / ACCEL);
      if (m <= s2) return t1 + (m - s1) / v;
      return T - Math.sqrt(2 * (D - m) / DECEL);
    }
  };
}

// Timetable + delays of one run: arrival/departure per stop, in epoch seconds.
function runTimes(run, stations, rt) {
  const delays = stopDelays(run, (si) => stations[si][0], rt);
  const arr = (i) => run.stops[i][1] + delays[i];
  const dep = (i) => Math.max(run.stops[i][2] + delays[i], arr(i));
  return { delays, arr, dep };
}

// When does a run pass the point at `km` along the section from stop i-1 to stop i?
// Epoch seconds, or null (cancelled run).
export function passageTime(run, stations, i, km, rt = null, pathFor = null) {
  if (rt?.cancelled || i < 1 || i >= run.stops.length) return null;
  const { arr, dep, delays } = runTimes(run, stations, rt);
  const t0 = dep(i - 1), t1 = arr(i);
  const a = stations[run.stops[i - 1][0]], b = stations[run.stops[i][0]];
  const path = pathFor?.(run.stops[i - 1][0], run.stops[i][0]);
  const total = path ? path.km : distKm([a[2], a[3]], [b[2], b[3]]);
  return { at: Math.round(t0 + runProfile(total, t1 - t0).timeAt(km)), delay: delays[i] };
}

// The platform track of stop i: the departure board's when read, else the timetable's.
export const trackAt = (run, stations, i, rt = null) => rt?.stops?.find((s) => s.uic === stations[run.stops[i][0]][0] && s.track)?.track || run.stops[i][3] || null;

// Where one run is at `now` (epoch seconds), or null when it isn't running.
// pathFor(stationIdxA, stationIdxB) may give the track between two stops.
// platform(uic, track) may give the points of a platform track: a train stands there,
// and moves over to it on its way in and back on its way out.
export function positionOf(run, stations, now, rt = null, pathFor = null, platform = null) {
  if (rt?.cancelled) return null;
  const st = (i) => stations[run.stops[i][0]];
  const { delays, arr, dep } = runTimes(run, stations, rt);
  const n = run.stops.length;
  if (now < dep(0) - 60 || now > arr(n - 1) + 60) return null;
  const ll = (i) => [st(i)[2], st(i)[3]];
  const spotOf = (i) => { const p = platform?.(st(i)[0], trackAt(run, stations, i, rt)); return p ? p[p.length >> 1] : null; };
  for (let i = 0; i < n; i++) {
    if (now <= dep(i)) {
      if (now >= arr(i) || i === 0) {
        // at a station: point onward so the arrow shows where it goes next
        let heading = null, spot = ll(i);
        if (i < n - 1) { const p = pathFor?.(run.stops[i][0], run.stops[i + 1][0]); heading = p ? along(p, 0).heading : bearing(ll(i), ll(i + 1)); if (p) spot = p.pts[0]; }
        spot = spotOf(i) || spot;
        return { lat: spot[0], lon: spot[1], speed: 0, heading, at: i, next: Math.min(i + 1, n - 1), delay: delays[i] };
      }
      // between stop i-1 and stop i
      const a = ll(i - 1), b = ll(i);
      const t0 = dep(i - 1), t1 = arr(i);
      const path = pathFor?.(run.stops[i - 1][0], run.stops[i][0]);
      const km = path ? path.km : distKm(a, b);
      const prof = runProfile(km, t1 - t0);
      const f = km > 0 ? prof.at(now - t0) / km : 1; // share of the distance, not of the time
      const p = path ? along(path, f) : { lat: a[0] + (b[0] - a[0]) * f, lon: a[1] + (b[1] - a[1]) * f, heading: bearing(a, b) };
      // near a stop: shift by what lies between the line's end and the platform track
      for (const [j, end, left] of [[i - 1, path ? path.pts[0] : a, f * km], [i, path ? path.pts.at(-1) : b, (1 - f) * km]]) {
        const w = platform ? nearness(left) : 0, to = w > 0 ? spotOf(j) : null;
        if (to) { p.lat += (to[0] - end[0]) * w; p.lon += (to[1] - end[1]) * w; }
      }
      return {
        lat: p.lat, lon: p.lon,
        speed: Math.round(prof.speed(now - t0)),
        heading: p.heading, at: null, next: i, prev: i - 1, delay: delays[i], onTrack: !!path
      };
    }
  }
  const end = spotOf(n - 1) || (n > 1 ? pathFor?.(run.stops[n - 2][0], run.stops[n - 1][0])?.pts.at(-1) : null);
  return { lat: (end || ll(n - 1))[0], lon: (end || ll(n - 1))[1], speed: 0, heading: null, at: n - 1, next: n - 1, delay: delays[n - 1] };
}

// The timetable lists border points ("Essen-Grens", "Gouvy-Frontière") as stops, some
// of them kilometres from the track. No train calls there: leave them out, so the
// stretch across the border follows the track. Same index object when there are none.
const BORDER_RE = /(grens|fronti[eè]re)$/i;
export function withoutBorderPoints(index) {
  const border = new Set((index?.stations || []).map((s, i) => (BORDER_RE.test(s[1]) ? i : -1)).filter((i) => i >= 0));
  if (!border.size) return index;
  return { ...index, runs: index.runs.map((r) => {
    const stops = r.stops.filter((s) => !border.has(s[0]));
    return stops.length === r.stops.length || stops.length < 2 ? r : { ...r, stops };
  }) };
}

// All Belgian trains running now, in the same shape as the NS GPS trains.
// nameOf(uic, fallback) gives the station name to show (Dutch names from iRail).
// aheadSec: also give the positions this many seconds ahead ([5, 10, …]), so the
// browser can move the train along the track between two updates.
export function estimateTrains(index, nowMs, { rtByNr = new Map(), nameOf = (u, f) => f, pathFor = null, platform = null, aheadSec = [] } = {}) {
  if (!index?.runs) return [];
  const now = Math.floor(nowMs / 1000);
  const out = new Map();
  for (const run of index.runs) {
    if (run.cat === 'BUS') continue; // replacement buses have no rail position
    const rt = rtByNr.get(run.nr) || null;
    const p = positionOf(run, index.stations, now, rt, pathFor, platform);
    if (!p) continue;
    const id = `be:${run.nr}`;
    if (out.has(id)) continue;
    const name = (i) => { const s = index.stations[run.stops[i][0]]; return nameOf(s[0], s[1]); };
    out.set(id, {
      id, nr: run.nr, country: 'BE', category: run.cat,
      lat: Math.round(p.lat * 1e5) / 1e5, lon: Math.round(p.lon * 1e5) / 1e5,
      speed: p.speed, heading: p.heading, accuracyM: null,
      source: 'estimated', realtime: !!rt,
      delayMin: Math.round((p.delay || 0) / 60),
      origin: name(0), destination: name(run.stops.length - 1),
      nextStop: p.at == null ? name(p.next) : null, atStop: p.at != null ? name(p.at) : null, atTrack: p.at != null ? trackAt(run, index.stations, p.at, rt) : null,
      ...(aheadSec.length ? { ahead: aheadSec.map((k) => {
        const q = positionOf(run, index.stations, now + k, rt, pathFor, platform);
        return q ? [Math.round(q.lat * 1e5) / 1e5, Math.round(q.lon * 1e5) / 1e5] : null;
      }) } : {})
    });
  }
  return [...out.values()];
}
