// iRail (api.irail.be): the open community API for the Belgian railways (NMBS/SNCB).
// No key needed. Everything is cached, and the only periodic use is a slow
// rotation over the departure boards of the busiest Belgian stations (harvest.js),
// at about two requests a minute, so estimated trains get their live delays.
import { getJson } from './http.js';

export const IRAIL_BASE = 'https://api.irail.be/v1';

const num = (v) => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : null;
};
const str = (v) => (v == null ? '' : String(v).trim());

export async function fetchIrailStations(lang = 'nl') {
  const json = await getJson(`${IRAIL_BASE}/stations/?format=json&lang=${encodeURIComponent(lang)}`, { timeoutMs: 20000 });
  return normalizeIrailStations(json);
}

// iRail ids look like "BE.NMBS.008821006": the last part is the UIC code with a
// leading zero. locationX is the longitude, locationY the latitude.
export function normalizeIrailStations(json) {
  const list = Array.isArray(json?.station) ? json.station : [];
  const out = [];
  for (const s of list) {
    const lat = num(s?.locationY);
    const lon = num(s?.locationX);
    const name = str(s?.name || s?.standardname);
    if (!name || lat == null || lon == null || (lat === 0 && lon === 0)) continue;
    const m = /(\d{7,9})$/.exec(str(s?.id));
    const uic = m ? m[1].replace(/^0+/, '') : '';
    out.push({
      uic,
      code: '',
      name,
      // the first two UIC digits are the country: 88 = Belgium, 84 = the Netherlands
      country: uic.startsWith('88') ? 'BE' : uic.startsWith('84') ? 'NL' : '',
      lat, lon,
      source: 'irail'
    });
  }
  return out;
}

// ---------------------------------------------------------------- one train
// iRail vehicle ids look like "BE.NMBS.IC4911"; the bare number works too.
export async function fetchIrailVehicle(nr, lang = 'nl') {
  const json = await getJson(`${IRAIL_BASE}/vehicle/?id=${encodeURIComponent(nr)}&format=json&lang=${encodeURIComponent(lang)}`);
  return normalizeIrailVehicle(json, nr);
}

const epochIso = (s) => { const n = num(s); return n ? new Date(n * 1000).toISOString() : null; };
const flag = (v) => String(v) === '1';
const CROWDING = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH' }; // travellers' reports (iRail)

export function normalizeIrailVehicle(json, nr = '') {
  const list = Array.isArray(json?.stops?.stop) ? json.stops.stop : [];
  const info = json?.vehicleinfo || {};
  const stops = list.map((s) => {
    const si = s.stationinfo || {};
    const lat = num(si.locationY), lon = num(si.locationX);
    const m = /(\d{7,9})$/.exec(str(si.id));
    const delay = num(s.delay);
    const track = str(s.platform).replace(/^\?$/, '') || null; // iRail sends '?' when unknown
    const changed = s.platforminfo ? str(s.platforminfo.normal) === '0' : false;
    const arrPlanned = epochIso(s.scheduledArrivalTime || s.time);
    const depPlanned = epochIso(s.scheduledDepartureTime || s.time);
    return {
      name: str(s.station || si.name),
      uic: m ? m[1].replace(/^0+/, '') : '',
      country: '',
      lat: lat && lon ? lat : null, lon: lat && lon ? lon : null,
      passing: false,
      left: flag(s.left),
      ...(CROWDING[str(s.occupancy?.name)] ? { crowding: CROWDING[str(s.occupancy.name)] } : {}),
      arr: { planned: arrPlanned, actual: null, delayMin: num(s.arrivalDelay ?? s.delay) != null ? Math.round(num(s.arrivalDelay ?? s.delay) / 60) : null, track, trackChanged: changed, cancelled: flag(s.arrivalCanceled ?? s.canceled) },
      dep: { planned: depPlanned, actual: null, delayMin: delay != null ? Math.round(num(s.departureDelay ?? delay) / 60) : null, track, trackChanged: changed, cancelled: flag(s.departureCanceled ?? s.canceled) }
    };
  }).filter((s) => s.name);
  if (stops.length) { stops[0].arr = null; stops[stops.length - 1].dep = null; }
  return {
    nr: str(info.number || nr),
    country: 'BE',
    product: { category: str(info.type).toUpperCase().slice(0, 8), name: '', operator: 'NMBS/SNCB' },
    origin: stops[0]?.name || null,
    destination: stops[stops.length - 1]?.name || null,
    stops,
    stock: null,
    position: num(info.locationY) && num(info.locationX) ? { lat: num(info.locationY), lon: num(info.locationX) } : null,
    source: 'irail'
  };
}

// Rolling stock of a train: the material types of its units (AM80, M6, I11, HLE18…).
export async function fetchIrailComposition(nr) {
  return normalizeIrailComposition(await getJson(`${IRAIL_BASE}/composition/?id=${encodeURIComponent(nr)}&format=json`));
}

export function normalizeIrailComposition(json) {
  const segs = json?.composition?.segments?.segment;
  const seg = Array.isArray(segs) ? segs[0] : segs;
  const units = seg?.composition?.units?.unit;
  const list = Array.isArray(units) ? units : units ? [units] : [];
  const parts = list.map((u) => ({
    id: str(u.materialNumber),
    type: str(u.materialType?.parent_type).toUpperCase(),
    sub: str(u.materialSubTypeName).toUpperCase().slice(0, 16),
    seats1: num(u.seatsFirstClass) || 0,
    seats2: num(u.seatsSecondClass) || 0,
    seats: (num(u.seatsFirstClass) || 0) + (num(u.seatsSecondClass) || 0),
    lengthM: num(u.lengthInMeter) || 0,
    facilities: [['hasToilets', 'TOILET'], ['hasBikeSection', 'FIETS'], ['hasPrmSection', 'TOEGANKELIJK'], ['hasAirco', 'AIRCO']]
      .filter(([k]) => flag(u[k])).map(([, f]) => f)
      .concat(flag(u.hasSecondClassOutlets) || flag(u.hasFirstClassOutlets) ? ['STROOM'] : [])
  })).filter((p) => p.type);
  if (!parts.length) return null;
  // the type that occurs most is the "train type" (a loco + 6 coaches → the coaches)
  const counts = new Map();
  for (const p of parts) counts.set(p.type, (counts.get(p.type) || 0) + 1);
  const type = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const seats = parts.reduce((a, p) => a + p.seats, 0);
  // the units of one trainset share its number: list each set once
  const sets = new Map();
  parts.forEach((p, i) => {
    const k = p.id ? `${p.type}:${p.id}` : `#${i}`;
    const s = sets.get(k);
    if (!s) { sets.set(k, { id: p.id, type: p.type, sub: p.sub, image: '', cars: 1, lengthM: p.lengthM, seats1: p.seats1, seats2: p.seats2, bikes: null, facilities: p.facilities }); return; }
    s.cars++; s.lengthM += p.lengthM; s.seats1 += p.seats1; s.seats2 += p.seats2;
    s.facilities = [...new Set([...s.facilities, ...p.facilities])];
  });
  const list2 = [...sets.values()];
  const sum = (k) => list2.reduce((n, p) => n + p[k], 0);
  return { type, seats: seats || null, parts: list2, cars: parts.length, lengthM: sum('lengthM') || null, seats1: sum('seats1'), seats2: sum('seats2'), bikes: null, shortened: false };
}

// ---------------------------------------------------------------- departures board
export async function fetchIrailLiveboard(uic, lang = 'nl', arrivals = false) {
  const id = `BE.NMBS.${String(uic).padStart(9, '0')}`;
  return normalizeIrailLiveboard(await getJson(`${IRAIL_BASE}/liveboard/?id=${id}&format=json&lang=${encodeURIComponent(lang)}&arrdep=${arrivals ? 'arrival' : 'departure'}`));
}

export function normalizeIrailLiveboard(json) {
  const list = [json?.departures?.departure, json?.arrivals?.arrival].find(Array.isArray) || [];
  return list.map((d) => {
    const vi = d.vehicleinfo || {};
    return {
      time: epochIso(d.time),
      delayMin: num(d.delay) != null ? Math.round(num(d.delay) / 60) : 0,
      delaySec: num(d.delay) ?? 0,
      destination: str(d.station),
      category: str(vi.type).toUpperCase().slice(0, 8),
      nr: str(vi.number),
      country: 'BE',
      track: str(d.platform).replace(/^\?$/, '') || null,
      trackChanged: d.platforminfo ? str(d.platforminfo.normal) === '0' : false,
      cancelled: flag(d.canceled),
      via: ''
    };
  }).filter((d) => d.time && d.destination);
}

// ---------------------------------------------------------------- disruptions
export async function fetchIrailDisturbances(lang = 'nl') {
  return normalizeIrailDisturbances(await getJson(`${IRAIL_BASE}/disturbances/?format=json&lang=${encodeURIComponent(lang)}`));
}

// "Tussen Essen en Antwerpen-Centraal: …" → [['Essen', 'Antwerpen-Centraal']], so a
// disruption can be drawn on the track. Dutch, French and English wording.
export function sectionNamePairs(text, title = '') {
  const out = [];
  // iRail titles name the stretch: "Brussel-Zuid - Nijvel: …"
  const head = String(title || '').split(':')[0];
  const parts = head.split(/\s+-\s+/).map((x) => x.trim()).filter(Boolean);
  if (parts.length === 2 && parts.every((x) => x.length < 50)) out.push(parts);
  const re = /(?:tussen|entre|between)\s+(.+?)\s+(?:en|et|and)\s+(.+?)(?=\s*(?:[:.,;()\n]|$|\s(?:is|zijn|est|sont|are|wordt|worden|rijden|rijdt|circul)))/gi;
  for (const m of String(text || '').matchAll(re)) {
    const a = m[1].trim(), b = m[2].trim();
    if (a && b && a.length < 50 && b.length < 50) out.push([a, b]);
  }
  return out;
}

export function normalizeIrailDisturbances(json) {
  const list = Array.isArray(json?.disturbance) ? json.disturbance : [];
  return list.map((d) => ({
    country: 'BE',
    planned: str(d.type) === 'planned',
    title: str(d.title),
    text: str(d.description).slice(0, 2000),
    since: epochIso(d.timestamp),
    until: null,
    resolved: /hersteld|rétabli|restored/i.test(str(d.title)),
    sections: sectionNamePairs(str(d.description), str(d.title))
  })).filter((d) => d.title);
}
