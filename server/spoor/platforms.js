// Which track a train stands on. platforms.json holds where the platform tracks of
// the Dutch and Belgian stations lie (built by scripts/spoor-platforms.mjs); the
// track of a train comes from the timetable, the departure boards or NS. The track
// map itself has one line per route, through the middle of a station, so a train
// near a station moves over from that line to its own track.
// Pure functions; the file is read once, when first needed.
import fs from 'node:fs';

const APPROACH_KM = 0.6; // the move to the platform track happens over this distance

let data = null;
const load = () => (data ||= (() => { try { return JSON.parse(fs.readFileSync(new URL('./platforms.json', import.meta.url), 'utf8')).stations; } catch { return {}; } })());

// The track at a platform as points [[lat, lon], …], or null. "4b" is a part of
// track 4; "1-2" (either side of a platform) says nothing.
export function platformTrack(uic, track, all = load()) {
  const st = all[uic], nr = /^(\d{1,3})([a-z])?$/i.exec(String(track ?? '').trim());
  if (!st || !nr) return null;
  const own = (k) => (Object.hasOwn(st, k) ? st[k] : null);
  return own(nr[0].toLowerCase()) || own(nr[1]);
}

const smooth = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const KY = 110.574, kx = (lat) => 111.32 * Math.cos(lat * Math.PI / 180); // km per degree

// How far a train `km` from its stop is over to the platform track (1 = on it).
export const nearness = (km) => smooth(1 - km / APPROACH_KM);

// A GPS train near the station: over to the nearest point of its platform track.
// Fully on it alongside the platform (it can lie 60 m from the route's line).
export function ontoPlatform([lat, lon], pts) {
  const X = kx(lat);
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[i];
    const ax = (a[1] - lon) * X, ay = (a[0] - lat) * KY, dx = (b[1] - a[1]) * X, dy = (b[0] - a[0]) * KY, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
    const x = ax + t * dx, y = ay + t * dy, d = Math.hypot(x, y);
    if (!best || d < best.d) best = { d, x, y };
  }
  const w = best ? nearness(Math.max(0, best.d - 0.06)) : 0;
  return { lat: lat + w * best.y / KY, lon: lon + w * best.x / X, w, km: best.d };
}
