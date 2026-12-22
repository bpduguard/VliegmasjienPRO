// Weather balloons (radiosondes) for the map, from SondeHub: a worldwide network of
// volunteers' receivers (open data, CC BY-SA 2.0; https://sondehub.org).
// SondeHub asks apps not to poll its API, so data is only fetched while someone has the
// layer on, at most once per ten minutes per area, and shared by all viewers; in between,
// the browser lets the balloons drift on. A refusal is respected: no calls for an hour.
// (https://github.com/projecthorus/sondehub-infra/wiki/Rate-Limiting)
// The area asked for is a coarse grid cell of the map view, never the exact
// view, so the request does not give away where the receiver is.
import { extFetch } from './enrich.js';

const API = 'https://api.v2.sondehub.org';
const TTL_MS = 10 * 60000;
const CELL = 3;             // degrees
const RADIUS_M = 600000;
const LAST_SEC = 3 * 3600;
const MIN_GAP_MS = 1500;    // between two calls to SondeHub, whoever asks
const num = (v, d = 1) => (v != null && Number.isFinite(+v) ? +(+v).toFixed(d) : null);

// One telemetry frame -> what the map needs. Callsigns of the volunteers are left out.
export function normalizeFrame(f) {
  if (!f || !f.serial || !Number.isFinite(+f.lat) || !Number.isFinite(+f.lon) || (+f.lat === 0 && +f.lon === 0)) return null;
  const ts = Date.parse(f.datetime || f.time_received);
  if (!Number.isFinite(ts)) return null;
  return {
    serial: String(f.serial).slice(0, 40), type: String(f.subtype || f.type || '').slice(0, 30), maker: String(f.manufacturer || '').slice(0, 30),
    lat: num(f.lat, 5), lon: num(f.lon, 5), alt: num(f.alt, 0), vs: num(f.vel_v), speed: num(f.vel_h), dir: num(f.heading, 0),
    // -273 is how a sonde without a sensor reports "no temperature"
    temp: f.temp != null && +f.temp > -200 ? num(f.temp) : null, hum: f.humidity != null && +f.humidity >= 0 ? num(f.humidity, 0) : null,
    mhz: num(f.frequency, 3), ts
  };
}
export function phaseOf(s, now = Date.now()) {
  if (now - s.ts > 15 * 60000) return 'lost'; // below the horizon of every receiver: landed or nearly
  if (s.vs == null) return 'unknown';
  if (s.vs > 0.5) return 'up';
  if (s.vs < -0.5) return 'down';
  return 'float';
}
export function normalizeSondes(raw) {
  const out = [];
  for (const v of Object.values(raw || {})) {
    // /sondes gives one frame per serial; older versions gave a dictionary of times
    let f = v;
    if (v && typeof v === 'object' && v.lat == null) { const k = Object.keys(v).sort().pop(); f = k ? v[k] : null; }
    const s = normalizeFrame(f);
    if (s) out.push(s);
  }
  return out;
}
// The flown track of one balloon: thinned to at most `max` points.
export function normalizeTrack(raw, serial, max = 400) {
  const pts = Object.values(raw?.[serial] || {}).map(normalizeFrame).filter(Boolean).sort((a, b) => a.ts - b.ts);
  const step = Math.max(1, Math.ceil(pts.length / max));
  const out = pts.filter((p, i) => i % step === 0 || i === pts.length - 1).map((p) => [p.lat, p.lon, p.alt, p.ts]);
  return out;
}
// Air density as a fraction of that at sea level (standard atmosphere): thinner air
// means a faster fall.
const density = (m) => (m < 11000 ? (1 - 2.25577e-5 * m) ** 4.2559 : 0.29708 * Math.exp(-(m - 11000) / 6341.6));
const LAYER_M = 500;
// Where a falling balloon will come down. SondeHub's own prediction service is not open
// to other apps, so this is worked out here: on the way up the balloon measured the wind
// at every height, and it drifts back down through that same wind, slowing as the air
// gets denser. Only for a balloon that is falling; null when there is too little to go on.
export function estimateLanding(track, groundM = 0) {
  if (!track || track.length < 10) return null;
  let top = 0;
  for (let i = 1; i < track.length; i++) if (track[i][2] > track[top][2]) top = i;
  const last = track[track.length - 1];
  if (top === track.length - 1 || last[2] > track[top][2] - 300) return null; // still climbing, or only just burst
  const wind = new Map(); // height layer -> [north m, east m, seconds], from the whole flight
  const fall = [];
  for (let i = 1; i < track.length; i++) {
    const [la0, lo0, h0, t0] = track[i - 1], [la, lo, h, t] = track[i], sec = (t - t0) / 1000;
    if (!(sec > 0) || sec > 300 || h == null || h0 == null) continue;
    const w = wind.get(Math.floor((h + h0) / 2 / LAYER_M)) || [0, 0, 0];
    w[0] += (la - la0) * 111195; w[1] += (lo - lo0) * 111195 * Math.cos(la * Math.PI / 180); w[2] += sec;
    wind.set(Math.floor((h + h0) / 2 / LAYER_M), w);
    if (i > top && h < h0) fall.push((h0 - h) / sec * Math.sqrt(density((h + h0) / 2)));
  }
  if (fall.length < 3) return null;
  const recent = fall.slice(-15).sort((x, y) => x - y), v0 = recent[recent.length >> 1]; // speed at sea level
  if (!(v0 > 0.5 && v0 < 60)) return null;
  let [lat, lon, h, ts] = last, w = null;
  const path = [[lat, lon, h, ts]];
  while (h > groundM && path.length < 200) {
    const step = Math.min(250, h - groundM), sec = step / (v0 / Math.sqrt(density(h - step / 2)));
    w = wind.get(Math.floor((h - step / 2) / LAYER_M)) || w;
    if (w) {
      lat += w[0] / w[2] * sec / 111195;
      lon += w[1] / w[2] * sec / (111195 * Math.cos(lat * Math.PI / 180));
    }
    h -= step; ts += sec * 1000;
    path.push([+lat.toFixed(5), +lon.toFixed(5), Math.round(h), Math.round(ts)]);
  }
  const end = path[path.length - 1];
  return { path, land: { lat: end[0], lon: end[1], ts: end[3] } };
}

export function cellOf(lat, lon) {
  const c = (v) => Math.floor(v / CELL) * CELL + CELL / 2;
  return { lat: Math.max(-88.5, Math.min(88.5, c(lat))), lon: Math.max(-178.5, Math.min(178.5, c(lon))) };
}

const cache = new Map(); // url -> { ts, data, busy }
let nextAt = 0, pausedUntil = 0;
// How long to leave SondeHub alone after an answer: refused (403) or too busy (429).
export const pauseMs = (status) => (status === 403 ? 3600000 : status === 429 ? 15 * 60000 : 0);
async function cached(url, map) {
  const c = cache.get(url);
  if (c?.busy) return c.busy;
  if (c && Date.now() - c.ts < TTL_MS) return { data: c.data, ts: c.ts };
  const busy = (async () => {
    try {
      if (Date.now() < pausedUntil) throw new Error('SondeHub is limiting requests; trying again later');
      const wait = nextAt - Date.now();
      if (wait > 10000) throw new Error('too many requests; try again shortly');
      nextAt = Math.max(Date.now(), nextAt) + MIN_GAP_MS;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const res = await extFetch(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) { pausedUntil = Date.now() + pauseMs(res.status); throw new Error(`SondeHub: HTTP ${res.status}`); }
      const v = { ts: Date.now(), data: map(await res.json()) };
      cache.delete(url);
      cache.set(url, v);
      while (cache.size > 40) cache.delete(cache.keys().next().value);
      return v;
    } catch (e) {
      // keep showing what we had, and do not hammer a service that has a problem
      cache.set(url, { ts: Date.now() - TTL_MS / 2, data: c?.data ?? null });
      if (c?.data) return { data: c.data, ts: c.ts };
      throw e;
    }
  })();
  cache.set(url, { ...(c || { ts: 0, data: null }), busy });
  return busy;
}

export async function sondesNear(lat, lon) {
  const c = cellOf(lat, lon);
  const { data, ts } = await cached(`${API}/sondes?lat=${c.lat}&lon=${c.lon}&distance=${RADIUS_M}&last=${LAST_SEC}`, normalizeSondes);
  if (!data) throw new Error('SondeHub is not reachable at the moment');
  const now = Date.now();
  return { ts, sondes: data.map((s) => ({ ...s, phase: phaseOf(s, now) })) };
}
export const validSerial = (s) => /^[A-Za-z0-9_-]{3,40}$/.test(String(s || ''));
export async function sondeDetail(serial) {
  let track = [];
  try { track = (await cached(`${API}/sondes/telemetry?duration=3h&serial=${encodeURIComponent(serial)}`, (r) => normalizeTrack(r, serial))).data || []; } catch { /* shown without a track */ }
  // the ground is at least as high as where it took off from, roughly
  const ground = track.length && track[0][2] < 2000 ? Math.max(0, track[0][2] - 50) : 0;
  return { serial, track, prediction: estimateLanding(track, ground) };
}
