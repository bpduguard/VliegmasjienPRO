// Transitous (https://transitous.org): a free, community-run public-transport
// router for Europe on MOTIS 2, fed by open timetables (NS, NMBS, DB, SNCF, …)
// with live data where the operators publish it. Used for journeys that cross a
// border or leave NL/BE, which the NS and iRail planners handle poorly. The
// service is best-effort and asks for non-commercial use only: a self-hosted
// app for one household fits that.
// Pure normalizer + one fetch to the fixed upstream host.

import { getJson } from './http.js';
import { half } from './commute.js';

export const TRANSITOUS_BASE = 'https://api.transitous.org';

const num = (v) => { const n = typeof v === 'string' ? parseFloat(v) : v; return Number.isFinite(n) ? n : null; };
const str = (v) => (v == null ? '' : String(v).trim());
const RAIL = new Set(['HIGHSPEED_RAIL', 'LONG_DISTANCE', 'NIGHT_RAIL', 'REGIONAL_FAST_RAIL', 'REGIONAL_RAIL', 'SUBURBAN', 'RAIL']);

export function planUrl(from, to, { at = null, arriveBy = false, n = 6 } = {}) {
  const q = new URLSearchParams({
    fromPlace: `${from.lat},${from.lon}`, toPlace: `${to.lat},${to.lon}`,
    transitModes: 'RAIL', numItineraries: String(n), maxPreTransitTime: '900', maxPostTransitTime: '900'
  });
  if (at) q.set('time', new Date(at).toISOString());
  if (arriveBy) q.set('arriveBy', 'true');
  return `${TRANSITOUS_BASE}/api/v5/plan?${q}`;
}
export async function fetchTransitousTrips(from, to, opts) {
  if (![from?.lat, from?.lon, to?.lat, to?.lon].every(Number.isFinite)) throw new Error('station has no position');
  return normalizeTransitous(await getJson(planUrl(from, to, opts), { timeoutMs: 20000 }));
}

const iso = (v) => { const s = str(v); if (!s) return null; const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const delay = (actual, planned) => (actual && planned ? Math.round((Date.parse(actual) - Date.parse(planned)) / 60000) : 0);
const legTrain = (l) => {
  const name = str(l.displayName || l.routeShortName);
  // "ICD38" + tripShortName "3870" → category ICD, number 3870
  const cat = (/^[A-Za-z]+/.exec(name)?.[0] || str(l.mode).replace(/_RAIL$/, '').slice(0, 3)).toUpperCase().slice(0, 8);
  return { category: cat, nr: str(l.tripShortName) || name.replace(/^[A-Za-z]+\s*/, '').slice(0, 10), operator: str(l.agencyName).slice(0, 40) };
};
function end(stop, kind, l) {
  const planned = iso(kind === 'dep' ? stop?.scheduledDeparture : stop?.scheduledArrival) || iso(kind === 'dep' ? l.scheduledStartTime : l.scheduledEndTime);
  const actual = iso(kind === 'dep' ? stop?.departure : stop?.arrival) || iso(kind === 'dep' ? l.startTime : l.endTime);
  const track = str(stop?.track || stop?.scheduledTrack) || null;
  return {
    time: planned, delayMin: delay(actual, planned), track,
    trackChanged: !!(stop?.track && stop?.scheduledTrack && stop.track !== stop.scheduledTrack),
    cancelled: !!(stop?.cancelled || l.cancelled), station: str(stop?.name).replace(/\s*\((NL|BE|DE|FR|LU)\)$/, ''),
    train: legTrain(l)
  };
}
// Same shape as the NS and iRail connections (commute.js), plus the operators.
export function normalizeTransitous(json) {
  const out = [];
  for (const it of Array.isArray(json?.itineraries) ? json.itineraries : []) {
    const legs = (Array.isArray(it.legs) ? it.legs : []).filter((l) => RAIL.has(str(l.mode)) || (l.tripShortName && str(l.mode) !== 'WALK'));
    if (!legs.length) continue;
    const first = legs[0], last = legs[legs.length - 1];
    const dep = end(first.from, 'dep', first), arr = end(last.to, 'arr', last);
    if (!dep.time || !arr.time) continue;
    out.push({
      dep, arr,
      trains: legs.map(legTrain).filter((t) => t.nr || t.category),
      transfers: legs.slice(1).map((l, i) => {
        const a = end(legs[i].to, 'arr', legs[i]), d = end(l.from, 'dep', l);
        return { station: d.station, arrTrack: a.track, depTrack: d.track, arr: half(a), dep: half(d), from: a.train, to: d.train };
      }),
      durationMin: Math.round((num(it.duration) || (Date.parse(arr.time) - Date.parse(dep.time)) / 1000) / 60),
      cancelled: legs.some((l) => l.cancelled),
      realtime: legs.some((l) => l.realTime === true)
    });
  }
  return out;
}
