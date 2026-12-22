// "Look up": where an aircraft stands in the sky as seen from the receiver, which
// aircraft is about to pass (nearly) overhead, and which one is about to cross the
// Sun or the Moon. Everything is computed here from the live positions; nothing
// leaves the device. The results depend on the receiver location, so they are for
// the logged-in owner only.
//
// Accuracy: the Sun and Moon are only about half a degree wide, so this needs the
// *geometric* altitude (GPS height) where an aircraft sends it; barometric altitude
// can be hundreds of metres off. For aircraft without it, the ratio seen on the
// other traffic corrects the barometric value. A prediction also assumes that the
// aircraft keeps flying straight, so it only gets reliable a minute or two ahead.
import { sunAzEl, moonAzEl } from './skywatch.js';
import { azToCompass } from './passes.js';
import { notify } from './notify.js';
import { getConfig } from './config.js';

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const FT = 0.3048;
const KT = 0.514444; // m/s
const R_EARTH = 6371008.8;
const WGS_A = 6378137, WGS_E2 = 6.69437999014e-3;

const AHEAD_SEC = 150;      // how far ahead a pass is predicted
const STEP_SEC = 3;
const MAX_KM = 80;          // beyond this even an airliner is under 10° high
const MIN_BODY_EL = 5;      // lower than this it is behind trees and houses
const LIST_MIN_EL = 10;
const WANTED_MS = 30000;    // keep computing this long after the page last asked

function ecef(latDeg, lonDeg, h) {
  const la = latDeg * RAD, lo = lonDeg * RAD, s = Math.sin(la), c = Math.cos(la);
  const n = WGS_A / Math.sqrt(1 - WGS_E2 * s * s);
  return [(n + h) * c * Math.cos(lo), (n + h) * c * Math.sin(lo), (n * (1 - WGS_E2) + h) * s];
}

// Direction (azimuth from north), height above the horizon and straight-line
// distance of a point seen from an observer. Heights in metres above the ellipsoid.
export function lookAngle(obs, lat, lon, altM) {
  const o = ecef(obs.lat, obs.lon, obs.h || 0), p = ecef(lat, lon, altM);
  const dx = p[0] - o[0], dy = p[1] - o[1], dz = p[2] - o[2];
  const la = obs.lat * RAD, lo = obs.lon * RAD;
  const e = -Math.sin(lo) * dx + Math.cos(lo) * dy;
  const n = -Math.sin(la) * Math.cos(lo) * dx - Math.sin(la) * Math.sin(lo) * dy + Math.cos(la) * dz;
  const u = Math.cos(la) * Math.cos(lo) * dx + Math.cos(la) * Math.sin(lo) * dy + Math.sin(la) * dz;
  const flat = Math.hypot(e, n);
  return { az: (Math.atan2(e, n) * DEG + 360) % 360, el: Math.atan2(u, flat) * DEG, km: Math.hypot(flat, u) / 1000 };
}

// Angle between two directions in the sky (deg).
export function separation(a, b) {
  const c = Math.sin(a.el * RAD) * Math.sin(b.el * RAD)
    + Math.cos(a.el * RAD) * Math.cos(b.el * RAD) * Math.cos((a.az - b.az) * RAD);
  return Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
}

// The point `m` metres further along a course.
export function ahead(lat, lon, courseDeg, m) {
  const d = m / R_EARTH, la = lat * RAD, c = courseDeg * RAD;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(c));
  const lo2 = lon * RAD + Math.atan2(Math.sin(c) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return { lat: la2 * DEG, lon: lo2 * DEG };
}

// Geometric/barometric altitude ratio of the traffic now (median), to correct the
// aircraft that only send barometric altitude. 1 when nothing can be said.
export function geomRatio(list) {
  const r = [];
  for (const a of list) {
    if (Number.isFinite(a.alt_geom) && Number.isFinite(a.alt_baro) && a.alt_baro > 8000) {
      const q = a.alt_geom / a.alt_baro;
      if (q > 0.85 && q < 1.15) r.push(q);
    }
  }
  if (!r.length) return 1;
  r.sort((x, y) => x - y);
  return r[r.length >> 1];
}

// Height in metres above the ellipsoid, or null. `exact` tells whether it is GPS height.
export function altitudeM(ac, ratio = 1) {
  if (Number.isFinite(ac.alt_geom)) return { m: ac.alt_geom * FT, exact: true };
  if (Number.isFinite(ac.alt_baro)) return { m: ac.alt_baro * ratio * FT, exact: false };
  return null;
}

// Fly an aircraft straight on and find (a) its highest point in the sky and (b) its
// closest approach to each body. bodies: [{ id, at(ms) -> {az, el} }].
export function predictPass(ac, obs, bodies, now, { ratio = 1, aheadSec = AHEAD_SEC } = {}) {
  const alt = altitudeM(ac, ratio);
  if (!alt || ac.lat == null || !Number.isFinite(ac.gs) || !Number.isFinite(ac.track)) return null;
  const t0 = Number.isFinite(ac.posTs) ? ac.posTs : now;
  const climb = Number.isFinite(ac.baro_rate) ? ac.baro_rate * FT / 60 : 0;
  const at = (ms) => {
    const s = (ms - t0) / 1000;
    const p = ahead(ac.lat, ac.lon, ac.track, ac.gs * KT * s);
    return lookAngle(obs, p.lat, p.lon, Math.max(0, alt.m + climb * s));
  };
  // coarse steps over the window, then narrow down around the best one
  const best = (score) => {
    let bt = now, bs = Infinity;
    for (let s = 0; s <= aheadSec; s += STEP_SEC) {
      const v = score(now + s * 1000);
      if (v < bs) { bs = v; bt = now + s * 1000; }
    }
    for (let step = STEP_SEC * 500; step >= 40; step /= 2) {
      for (const t of [bt - step, bt + step]) {
        if (t < now || t > now + aheadSec * 1000) continue;
        const v = score(t);
        if (v < bs) { bs = v; bt = t; }
      }
    }
    return { ts: Math.round(bt), v: bs };
  };
  const peak = best((t) => -at(t).el);
  const top = at(peak.ts);
  const out = { look: at(now), peak: { ts: peak.ts, el: top.el, az: top.az }, exact: alt.exact, close: [] };
  for (const b of bodies) {
    const c = best((t) => separation(at(t), b.at(t)));
    const l = b.at(c.ts);
    out.close.push({ body: b.id, ts: c.ts, sep: c.v, az: l.az, el: l.el, km: at(c.ts).km });
  }
  return out;
}

// The ellipsoid lies about 45 m below sea level in and around the Benelux; GPS
// altitudes count from the ellipsoid, a height from a map from sea level.
const geoidM = (lat, lon) => (lat > 35 && lat < 62 && lon > -12 && lon < 25 ? 45 : 0);
function observer(cfg) {
  const r = cfg.receiver;
  if (r?.lat == null || r?.lon == null) return null;
  return { lat: r.lat, lon: r.lon, h: (Number(cfg.skyAlerts?.heightM) || 0) + geoidM(r.lat, r.lon) };
}
const BODY = {
  sun: { icon: '☀️', name: 'Sun', disc: 0.267 },
  moon: { icon: '🌙', name: 'Moon', disc: 0.259 }
};

const upcoming = new Map(); // `${hex}:${body}` -> transit prediction
const recent = [];          // the last ones that happened (newest first)
const told = new Map();     // key -> ts, so that one pass is announced once
let wantedAt = 0;
let live = { ts: 0, sun: null, moon: null, planes: [] };

const nameOf = (ac) => ac.flight || ac.registration || ac.hex.toUpperCase();
const where = (az, el) => `${azToCompass(az)} (${Math.round(az)}°), ${Math.round(el)}° above the horizon`;

function announce(key, now, ac, title, message) {
  if (told.has(key)) return;
  told.set(key, now);
  // No position: looking up the place name takes seconds this message does not have.
  notify({ key, kind: 'sky', title, message, aircraft: { hex: ac.hex, flight: ac.flight, registration: ac.registration }, ttlSec: 120 })
    .catch(() => {});
}

// Called by the tracker after every poll with all live aircraft.
export function checkSky(list, cfg = getConfig(), now = Date.now()) {
  const opt = cfg.skyAlerts || {};
  const alerting = !!(opt.transits || opt.overhead);
  if (!alerting && now - wantedAt > WANTED_MS) { if (upcoming.size) upcoming.clear(); return; }
  const obs = observer(cfg);
  if (!obs) return;

  const bodies = [
    { id: 'sun', at: (ms) => sunAzEl(ms, obs.lat, obs.lon) },
    { id: 'moon', at: (ms) => moonAzEl(ms, obs.lat, obs.lon) }
  ];
  const nowPos = Object.fromEntries(bodies.map((b) => [b.id, b.at(now)]));
  const up = bodies.filter((b) => nowPos[b.id].el >= MIN_BODY_EL);
  const ratio = geomRatio(list);
  const maxSep = Math.min(5, Math.max(0.3, Number(opt.maxSepDeg) || 1));
  const minEl = Math.min(89, Math.max(30, Number(opt.overheadMinEl) || 70));
  const planes = [];
  const seen = new Set();

  for (const ac of list) {
    if (ac.lat == null || ac.onGround || !(ac.distKm <= MAX_KM)) continue;
    if (now - (ac.posTs ?? now) > 20000) continue; // too old to say where it is now
    const p = predictPass(ac, obs, up, now, { ratio });
    if (!p) continue;
    if (p.look.el >= LIST_MIN_EL || p.peak.el >= minEl) {
      planes.push({
        hex: ac.hex, name: nameOf(ac), type: ac.type || null, airline: ac.airline || ac.operator || null,
        az: +p.look.az.toFixed(1), el: +p.look.el.toFixed(1), km: +p.look.km.toFixed(1), dir: azToCompass(p.look.az),
        peakEl: Math.round(p.peak.el), peakTs: p.peak.ts, rising: p.peak.ts - now > 2000, alt: ac.alt_baro ?? null
      });
    }
    if (opt.overhead && p.peak.el >= minEl && p.peak.ts - now > 5000 && p.peak.ts - now <= 90000) {
      const sec = Math.round((p.peak.ts - now) / 1000);
      announce(`overhead:${ac.hex}`, now, ac, `👀 Look up: ${nameOf(ac)} overhead in ~${sec} s`,
        [[ac.typeName || ac.type, ac.airline || ac.operator].filter(Boolean).join(' · '),
          `Now ${where(p.look.az, p.look.el)}; at its highest ${Math.round(p.peak.el)}°.`].filter(Boolean).join('\n'));
    }
    for (const c of p.close) {
      const key = `${ac.hex}:${c.body}`;
      if (c.sep > maxSep * 2 || c.el < MIN_BODY_EL) continue;
      seen.add(key);
      const prev = upcoming.get(key);
      const hit = {
        key, hex: ac.hex, name: nameOf(ac), type: ac.type || null, body: c.body, ts: c.ts, sep: +c.sep.toFixed(2),
        crosses: c.sep <= BODY[c.body].disc, az: +c.az.toFixed(1), el: +c.el.toFixed(1), dir: azToCompass(c.az),
        km: +c.km.toFixed(1), exact: p.exact, n: (prev?.n || 0) + 1
      };
      upcoming.set(key, hit);
      const lead = c.ts - now;
      // Two polls in a row must agree, so that one odd position does not set it off.
      if (opt.transits && hit.n >= 2 && c.sep <= maxSep && lead > 4000) {
        const b = BODY[c.body];
        announce(`transit:${key}`, now, ac, `${b.icon} ${nameOf(ac)} ${hit.crosses ? 'crosses' : 'passes close to'} the ${b.name} in ~${Math.round(lead / 1000)} s`,
          `Look ${where(c.az, c.el)}. Expected at ${c.sep.toFixed(1)}° from the centre, ${Math.round(c.km)} km away${p.exact ? '' : ' (rough: no GPS altitude)'}.`
          + (c.body === 'sun' ? '\n⚠️ Never look or aim a camera at the Sun without a proper solar filter.' : ''));
      }
    }
  }

  for (const [key, h] of upcoming) {
    if (h.ts <= now + 500) { // it has happened: keep it for the list
      if (h.n >= 2 && h.sep <= maxSep && !recent.some((r) => r.key === key && Math.abs(r.ts - h.ts) < 60000)) {
        recent.unshift(h);
        recent.length = Math.min(recent.length, 20);
      }
      upcoming.delete(key);
    } else if (!seen.has(key)) upcoming.delete(key); // turned away
  }
  for (const [k, ts] of told) if (now - ts > 15 * 60000) told.delete(k);
  planes.sort((a, b) => b.el - a.el);
  live = { ts: now, sun: nowPos.sun, moon: nowPos.moon, planes: planes.slice(0, 40) };
}

// What the Sky Watch page shows. Asking keeps the calculation running for a while.
export function skyLive(now = Date.now()) {
  wantedAt = now;
  const cfg = getConfig();
  const round = (p) => (p ? { az: +p.az.toFixed(1), el: +p.el.toFixed(1), dir: azToCompass(p.az) } : null);
  return {
    now, ready: now - live.ts < 15000, sun: round(live.sun), moon: round(live.moon), planes: now - live.ts < 15000 ? live.planes : [],
    upcoming: [...upcoming.values()].sort((a, b) => a.ts - b.ts), recent,
    alerts: { transits: !!cfg.skyAlerts?.transits, overhead: !!cfg.skyAlerts?.overhead }
  };
}

export function _reset() { upcoming.clear(); recent.length = 0; told.clear(); wantedAt = 0; }
