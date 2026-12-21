// Estimated positions for trains without GPS (Belgium): where should each train be
// right now, from its timetable plus the latest known delay? Between two stops the
// train is placed along the track between them (railgeo.js; the straight line when
// the track is unknown), in proportion to the time elapsed; while it dwells at a
// station it sits on the station. Pure functions.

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

// Where one run is at `now` (epoch seconds), or null when it isn't running.
// pathFor(stationIdxA, stationIdxB) may give the track between two stops.
export function positionOf(run, stations, now, rt = null, pathFor = null) {
  if (rt?.cancelled) return null;
  const st = (i) => stations[run.stops[i][0]];
  const delays = stopDelays(run, (si) => stations[si][0], rt);
  const n = run.stops.length;
  const arr = (i) => run.stops[i][1] + delays[i];
  const dep = (i) => Math.max(run.stops[i][2] + delays[i], arr(i));
  if (now < dep(0) - 60 || now > arr(n - 1) + 60) return null;
  const ll = (i) => [st(i)[2], st(i)[3]];
  for (let i = 0; i < n; i++) {
    if (now <= dep(i)) {
      if (now >= arr(i) || i === 0) {
        // at a station: point onward so the arrow shows where it goes next
        let heading = null;
        if (i < n - 1) { const p = pathFor?.(run.stops[i][0], run.stops[i + 1][0]); heading = p ? along(p, 0).heading : bearing(ll(i), ll(i + 1)); }
        return { lat: ll(i)[0], lon: ll(i)[1], speed: 0, heading, at: i, next: Math.min(i + 1, n - 1), delay: delays[i] };
      }
      // between stop i-1 and stop i
      const a = ll(i - 1), b = ll(i);
      const t0 = dep(i - 1), t1 = arr(i);
      const f = t1 > t0 ? Math.min(1, Math.max(0, (now - t0) / (t1 - t0))) : 1;
      const path = pathFor?.(run.stops[i - 1][0], run.stops[i][0]);
      const km = path ? path.km : distKm(a, b);
      const p = path ? along(path, f) : { lat: a[0] + (b[0] - a[0]) * f, lon: a[1] + (b[1] - a[1]) * f, heading: bearing(a, b) };
      return {
        lat: p.lat, lon: p.lon,
        speed: t1 > t0 ? Math.round(km / ((t1 - t0) / 3600)) : 0,
        heading: p.heading, at: null, next: i, delay: delays[i], onTrack: !!path
      };
    }
  }
  return { lat: ll(n - 1)[0], lon: ll(n - 1)[1], speed: 0, heading: null, at: n - 1, next: n - 1, delay: delays[n - 1] };
}

// All Belgian trains running now, in the same shape as the NS GPS trains.
// nameOf(uic, fallback) gives the station name to show (Dutch names from iRail).
export function estimateTrains(index, nowMs, { rtByNr = new Map(), nameOf = (u, f) => f, pathFor = null } = {}) {
  if (!index?.runs) return [];
  const now = Math.floor(nowMs / 1000);
  const out = new Map();
  for (const run of index.runs) {
    if (run.cat === 'BUS') continue; // replacement buses have no rail position
    const rt = rtByNr.get(run.nr) || null;
    const p = positionOf(run, index.stations, now, rt, pathFor);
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
      nextStop: p.at == null ? name(p.next) : null, atStop: p.at != null ? name(p.at) : null
    });
  }
  return [...out.values()];
}
