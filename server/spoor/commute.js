// "My journey": the owner's regular trips (e.g. Antwerpen-Centraal → Brussel-Zuid
// on weekday mornings). Shows the next connections with delays and platforms, and
// sends a notification when one of them is cancelled, runs late or changes
// platform. Belgian and cross-border trips via the iRail route planner; trips
// within the Netherlands via the NS trip planner (needs the NS key).
// Pure normalizers + helpers; fetches only fixed upstream hosts.

import { getJson } from './http.js';
import { IRAIL_BASE } from './irail.js';
import { NS_BASE } from './ns.js';

const num = (v) => { const n = typeof v === 'string' ? parseFloat(v) : v; return Number.isFinite(n) ? n : null; };
const str = (v) => (v == null ? '' : String(v).trim());
const epochIso = (s) => { const n = num(s); return n ? new Date(n * 1000).toISOString() : null; };
const uic9 = (u) => String(u).padStart(9, '0');

// ------------------------------------------------------------------ iRail
export async function fetchIrailConnections(fromUic, toUic, lang = 'nl') {
  const url = `${IRAIL_BASE}/connections/?from=${uic9(fromUic)}&to=${uic9(toUic)}&format=json&lang=${encodeURIComponent(lang)}&results=6`;
  return normalizeIrailConnections(await getJson(url, { timeoutMs: 15000 }));
}
function irailEnd(e) {
  const vi = e?.vehicleinfo || {};
  return {
    time: epochIso(e?.time), delayMin: Math.round((num(e?.delay) || 0) / 60),
    track: str(e?.platform).replace(/^\?$/, '') || null,
    trackChanged: e?.platforminfo ? str(e.platforminfo.normal) === '0' : false,
    cancelled: str(e?.canceled) === '1',
    station: str(e?.station),
    train: { category: str(vi.type).toUpperCase().slice(0, 8), nr: str(vi.number) }
  };
}
export function normalizeIrailConnections(json) {
  const list = Array.isArray(json?.connection) ? json.connection : [];
  return list.map((c) => {
    const dep = irailEnd(c.departure), arr = irailEnd(c.arrival);
    const vias = Array.isArray(c.vias?.via) ? c.vias.via : [];
    return {
      dep, arr,
      trains: [dep.train, ...vias.map((v) => irailEnd(v.departure).train)].filter((t) => t.nr),
      transfers: vias.map((v) => ({ station: str(v.station), arrTrack: str(v.arrival?.platform) || null, depTrack: str(v.departure?.platform) || null })),
      durationMin: Math.round((num(c.duration) || 0) / 60),
      cancelled: dep.cancelled || arr.cancelled
    };
  }).filter((c) => c.dep.time && c.arr.time);
}

// ------------------------------------------------------------------ NS (needs the key)
// Field names as the NS Reisinformatie API documents its trips; checked against
// documentation only, not yet against a live response.
export async function fetchNsTrips(key, fromUic, toUic) {
  const url = `${NS_BASE}/reisinformatie-api/api/v3/trips?originUicCode=${encodeURIComponent(fromUic)}&destinationUicCode=${encodeURIComponent(toUic)}`;
  return normalizeNsTrips(await getJson(url, { headers: { 'Ocp-Apim-Subscription-Key': key }, timeoutMs: 15000 }));
}
const nsTime = (v) => { const s = str(v); if (!s) return null; const d = new Date(s.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
function nsEnd(e, product, cancelled) {
  const planned = nsTime(e?.plannedDateTime), actual = nsTime(e?.actualDateTime);
  return {
    time: planned, delayMin: planned && actual ? Math.round((Date.parse(actual) - Date.parse(planned)) / 60000) : 0,
    track: str(e?.actualTrack || e?.plannedTrack) || null,
    trackChanged: !!(e?.actualTrack && e?.plannedTrack && e.actualTrack !== e.plannedTrack),
    cancelled: !!cancelled, station: str(e?.name),
    train: { category: str(product?.shortCategoryName || product?.categoryCode).toUpperCase().slice(0, 8), nr: str(product?.number) }
  };
}
export function normalizeNsTrips(json) {
  const trips = Array.isArray(json?.trips) ? json.trips : [];
  return trips.map((t) => {
    const legs = (Array.isArray(t.legs) ? t.legs : []).filter((l) => !l.travelType || l.travelType === 'PUBLIC_TRANSIT');
    if (!legs.length) return null;
    const first = legs[0], last = legs[legs.length - 1];
    const dep = nsEnd(first.origin, first.product, first.cancelled), arr = nsEnd(last.destination, last.product, last.cancelled);
    return {
      dep, arr,
      trains: legs.map((l) => nsEnd(l.origin, l.product).train).filter((x) => x.nr),
      transfers: legs.slice(1).map((l) => ({ station: str(l.origin?.name), arrTrack: null, depTrack: str(l.origin?.actualTrack || l.origin?.plannedTrack) || null })),
      durationMin: num(t.actualDurationInMinutes) ?? num(t.plannedDurationInMinutes) ?? 0,
      cancelled: t.status === 'CANCELLED' || legs.some((l) => l.cancelled)
    };
  }).filter((c) => c && c.dep.time && c.arr.time);
}

// ------------------------------------------------------------------ helpers
// Days are a bitmask, Monday = 1 … Sunday = 64. Times "HH:MM" in Belgian/Dutch time.
const WD = { Mon: 1, Tue: 2, Wed: 4, Thu: 8, Fri: 16, Sat: 32, Sun: 64 };
export function localClock(ms, tz = 'Europe/Brussels') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: WD[p.weekday] || 0, min: Number(p.hour) * 60 + Number(p.minute) };
}
const toMin = (hhmm) => { const m = /^(\d\d):(\d\d)$/.exec(hhmm || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
// Watch a journey from `leadMin` before its window until the window ends.
export function commuteActive(c, ms, leadMin = 60) {
  const { day, min } = localClock(ms);
  if (!(Number(c.days) & day)) return false;
  const a = toMin(c.start_time), b = toMin(c.end_time);
  if (a == null || b == null) return false;
  return min >= a - leadMin && min <= b;
}

// Alerts worth sending for these connections: cancelled, late (in steps of 5 min
// from the owner's threshold), or a platform change. Each has a stable key so the
// caller sends it once.
export function commuteAlerts(c, conns, ms) {
  const out = [];
  const minDelay = Math.max(1, Number(c.min_delay) || 5);
  const startMin = toMin(c.start_time), endMin = toMin(c.end_time);
  for (const x of conns || []) {
    const depMs = Date.parse(x.dep.time);
    if (!(depMs > ms - 60000 && depMs < ms + 90 * 60000)) continue; // next 90 min
    const { min } = localClock(depMs);
    if (startMin != null && endMin != null && (min < startMin || min > endMin)) continue; // outside the window
    const train = x.trains[0] ? `${x.trains[0].category} ${x.trains[0].nr}`.trim() : '';
    const base = `commute:${c.id}:${x.trains[0]?.nr || ''}:${x.dep.time}`;
    const hm = new Date(depMs).toLocaleTimeString('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const what = `${hm} ${train} ${x.dep.station} → ${x.arr.station}`;
    if (x.cancelled) out.push({ key: `${base}:cancel`, title: `❌ ${c.label || 'My journey'}`, message: `${what} is cancelled.` });
    else if (x.dep.delayMin >= minDelay) {
      const step = minDelay + Math.floor((x.dep.delayMin - minDelay) / 5) * 5;
      out.push({ key: `${base}:late:${step}`, title: `⏱ ${c.label || 'My journey'} +${x.dep.delayMin} min`, message: `${what} leaves ${x.dep.delayMin} minutes late.` });
    }
    if (!x.cancelled && x.dep.trackChanged && x.dep.track) out.push({ key: `${base}:track:${x.dep.track}`, title: `🔀 ${c.label || 'My journey'}: track ${x.dep.track}`, message: `${what} now leaves from track ${x.dep.track}.` });
  }
  return out;
}
