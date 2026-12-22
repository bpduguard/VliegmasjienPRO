// Dutch trains get here as a bare GPS fix (number, position, speed). This adds what
// the map needs: the operator, rolling stock and stations of the train (NS Virtual
// Train API, one call for every train of today), its delay and destination (read
// from the NS departure boards in turn), and its place on the track: the fix can be
// off by a hundred metres, so it is put on the nearest track in the direction of
// travel and moved along that track until the next fix.
// Pure functions.
import { operatorFor } from './operators.js';
import { ontoPlatform } from './platforms.js';
import { snapToTrack, walkTrack, routeEdges, nearestOnEdges } from './railgeo.js';

const str = (v) => (v == null ? '' : String(v).trim());

// GET /virtual-train-api/api/v1/trein → nr → { op name, stock, codes: [station codes in order], tracks: { code: platform track } }
export function normalizeNsDay(json) {
  const out = new Map();
  for (const [nr, stops] of Object.entries(json && typeof json === 'object' ? json : {})) {
    if (!/^\d{1,6}$/.test(nr) || !stops || typeof stops !== 'object') continue;
    const list = Object.values(stops).filter((s) => s?.stationCode && s.vertrektijd).sort((a, b) => (a.vertrektijd < b.vertrektijd ? -1 : 1));
    if (!list.length) continue;
    // the last stop with a composition: a train can change on the way
    const parts = [...list].reverse().find((s) => s.treindelen?.length)?.treindelen || [];
    out.set(nr, {
      nsName: str(parts[0]?.vervoerder).slice(0, 30),
      stock: [...new Set(parts.map((p) => str(p.type)).filter(Boolean))].join(' + ').slice(0, 60),
      codes: list.map((s) => str(s.stationCode).toUpperCase()),
      tracks: Object.fromEntries(list.filter((s) => str(s.spoor)).map((s) => [str(s.stationCode).toUpperCase(), str(s.spoor).slice(0, 6)]))
    });
  }
  return out;
}

// Dutch stations with the most departures today (UIC), for the board rotation.
export function busiestNl(day, uicOf, n = 40) {
  const count = new Map();
  for (const t of day.values()) for (const c of t.codes) count.set(c, (count.get(c) || 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(([c]) => uicOf(c)).filter((u) => /^84\d{5}$/.test(u || '')).slice(0, n);
}

// The platform track of this train nearest to a point, when it is close: { lat, lon
// (moved towards it), w (1 = on it), track }. The board (newer) beats the day list.
function platformNear(pt, d, live, platform, uicOf) {
  let best = null;
  for (const [code, planned] of Object.entries(d.tracks)) {
    const uic = uicOf(code), track = live?.stops.find((s) => s.uic === uic && s.track)?.track || planned;
    const pts = uic && platform(uic, track);
    if (!pts || Math.abs(pts[0][0] - pt[0]) > 0.015 || Math.abs(pts[0][1] - pt[1]) > 0.025) continue;
    const q = ontoPlatform(pt, pts);
    if (q.w > 0 && (!best || q.km < best.km)) best = { ...q, track };
  }
  return best;
}

export function enrichNl(trains, { day = null, network = null, platform = null, uicOf = () => null, nameOf = (u, f) => f, delays = new Map(), aheadSec = [], sections = false, nowMs = Date.now() } = {}) {
  return trains.map((t) => {
    const d = day?.get(t.nr);
    const live = delays.get(t.nr);
    const out = { ...t, op: operatorFor({ country: 'NL', category: t.category, stock: d?.stock, nsName: d?.nsName }) };
    if (d) {
      out.stock = d.stock;
      const first = uicOf(d.codes[0]);
      if (first) out.origin = nameOf(first, null) || undefined;
    }
    if (live) {
      // the station nearest in time says how late it is now
      const s = live.stops.reduce((a, b) => (Math.abs(b.dep * 1000 - nowMs) < Math.abs(a.dep * 1000 - nowMs) ? b : a));
      out.realtime = true;
      out.delayMin = Math.round((s.delay || 0) / 60);
      if (live.destination) out.destination = live.destination;
    }
    if (network) {
      if (d && (d.routeFor !== network)) { d.route = routeEdges(network, d.codes.map(uicOf).filter(Boolean)); d.routeFor = network; }
      let snap = snapToTrack(network, t, { route: d?.route });
      if (!snap && d?.route) { // GPS lost (Schiphol tunnel): the nearest point of its own route
        const p = nearestOnEdges(network, [t.lat, t.lon], 4, d.route)?.pt;
        if (p) snap = snapToTrack(network, { ...t, lat: p[0], lon: p[1] }, { route: d.route });
      }
      if (snap) {
        const r5 = (x) => Math.round(x * 1e5) / 1e5;
        out.lat = r5(snap.lat); out.lon = r5(snap.lon); out.onTrack = true;
        const e = network.edges[snap.e];
        if (sections && !e.link) out.sec = [e.a, e.b]; // for the delay map
        if (aheadSec.length && t.heading != null && t.speed >= 3) {
          out.ahead = walkTrack(network, snap, aheadSec.map((k) => (t.speed / 3600) * k), d?.route).map((p) => [r5(p[0]), r5(p[1])]);
        }
        // near a station: over to the track it stops at there
        const at = platform && d?.tracks ? platformNear([out.lat, out.lon], d, live, platform, uicOf) : null;
        if (at) {
          out.lat = r5(at.lat); out.lon = r5(at.lon);
          if (t.speed < 5 && at.w === 1) out.atTrack = at.track;
        }
        if (platform && d?.tracks && out.ahead) out.ahead = out.ahead.map((p) => { const q = platformNear(p, d, live, platform, uicOf); return q ? [r5(q.lat), r5(q.lon)] : p; });
      }
    }
    return out;
  });
}
