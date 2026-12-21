// NS (Nederlandse Spoorwegen) API Portal: apiportal.ns.nl, product "Ns-App".
// One subscription key, sent as Ocp-Apim-Subscription-Key, covers:
//   - Virtual Train API: live GPS position, speed and heading of the trains
//   - Reisinformatie API: stations and a train's journey (stops, times, tracks,
//     rolling stock with pictures)
// The normalizers are defensive on purpose: they accept the field names the API is
// documented with and skip anything that doesn't look like valid data, so a change
// upstream degrades to "fewer trains" instead of a crash.
import { getJson } from './http.js';

export const NS_BASE = 'https://gateway.apiportal.ns.nl';

const num = (v) => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : null;
};
const str = (v) => (v == null ? '' : String(v).trim());
const validLatLon = (lat, lon) => lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
const httpsUrl = (v) => {
  try { const u = new URL(String(v)); return u.protocol === 'https:' ? u.toString() : ''; } catch { return ''; }
};

function nsHeaders(key) {
  return { 'Ocp-Apim-Subscription-Key': key };
}

// ---------------------------------------------------------------- live positions
export async function fetchNsVehicles(key) {
  return normalizeNsVehicles(await getJson(`${NS_BASE}/virtual-train-api/vehicle`, { headers: nsHeaders(key) }));
}

export function normalizeNsVehicles(json) {
  const list = Array.isArray(json?.payload?.treinen) ? json.payload.treinen
    : Array.isArray(json?.treinen) ? json.treinen
      : Array.isArray(json?.payload) ? json.payload : [];
  const out = new Map(); // one entry per train number (the feed can repeat a train per unit)
  for (const t of list) {
    const nr = str(t?.treinNummer ?? t?.ritId);
    const lat = num(t?.lat);
    const lon = num(t?.lng ?? t?.lon);
    if (!/^\d{1,6}$/.test(nr) || !validLatLon(lat, lon)) continue;
    const speed = num(t?.snelheid);
    const heading = num(t?.richting);
    const acc = num(t?.horizontaleNauwkeurigheid);
    const train = {
      id: `nl:${nr}`,
      nr,
      country: 'NL',
      category: str(t?.type).toUpperCase().slice(0, 8),
      lat: Math.round(lat * 1e5) / 1e5,
      lon: Math.round(lon * 1e5) / 1e5,
      speed: speed == null ? null : Math.max(0, Math.round(speed)),
      heading: heading == null ? null : ((Math.round(heading) % 360) + 360) % 360,
      accuracyM: acc == null ? null : Math.round(acc),
      source: 'gps'
    };
    const prev = out.get(nr);
    // keep the most precise fix when a train shows up more than once
    if (!prev || (train.accuracyM ?? 1e9) < (prev.accuracyM ?? 1e9)) out.set(nr, train);
  }
  return [...out.values()];
}

// ---------------------------------------------------------------- stations
export async function fetchNsStations(key) {
  return normalizeNsStations(await getJson(`${NS_BASE}/reisinformatie-api/api/v2/stations`, { headers: nsHeaders(key), timeoutMs: 20000 }));
}

export function normalizeNsStations(json) {
  const list = Array.isArray(json?.payload) ? json.payload : Array.isArray(json) ? json : [];
  const out = [];
  for (const s of list) {
    const lat = num(s?.lat);
    const lon = num(s?.lng ?? s?.lon);
    const uic = str(s?.UICCode ?? s?.uicCode).replace(/^0+/, '');
    const name = str(s?.namen?.lang ?? s?.name);
    if (!name || !validLatLon(lat, lon)) continue;
    out.push({
      uic,
      code: str(s?.code).toUpperCase(),
      name,
      country: str(s?.land ?? s?.country).toUpperCase().slice(0, 2),
      lat, lon,
      source: 'ns'
    });
  }
  return out;
}

// ---------------------------------------------------------------- one journey
export async function fetchNsJourney(key, nr) {
  const url = `${NS_BASE}/reisinformatie-api/api/v2/journey?train=${encodeURIComponent(nr)}`;
  return normalizeNsJourney(await getJson(url, { headers: nsHeaders(key) }), nr);
}

function timePart(e) {
  if (!e) return null;
  return {
    planned: str(e.plannedTime) || null,
    actual: str(e.actualTime) || null,
    delayMin: Number.isFinite(e.delayInSeconds) ? Math.round(e.delayInSeconds / 60) : null,
    track: str(e.actualTrack || e.plannedTrack) || null,
    trackChanged: !!(e.actualTrack && e.plannedTrack && e.actualTrack !== e.plannedTrack),
    cancelled: !!e.cancelled
  };
}

export function normalizeNsJourney(json, nr = '') {
  const stopsIn = Array.isArray(json?.payload?.stops) ? json.payload.stops : [];
  const stops = [];
  let product = null;
  let stock = null;
  for (const s of stopsIn) {
    const st = s?.stop || {};
    const name = str(st.name);
    if (!name) continue;
    const arr = Array.isArray(s.arrivals) ? s.arrivals[0] : null;
    const dep = Array.isArray(s.departures) ? s.departures[0] : null;
    const p = (dep || arr)?.product;
    if (!product && p) {
      product = {
        category: str(p.shortCategoryName || p.categoryCode).toUpperCase().slice(0, 8),
        name: str(p.longCategoryName),
        operator: str(p.operatorName)
      };
    }
    const st2 = s.actualStock || s.plannedStock;
    if (!stock && st2) {
      const parts = (Array.isArray(st2.trainParts) ? st2.trainParts : [])
        .map((tp) => ({ id: str(tp?.stockIdentifier), image: httpsUrl(tp?.image?.uri) }))
        .filter((tp) => tp.id || tp.image);
      stock = { type: str(st2.trainType), seats: num(st2.numberOfSeats), parts };
    }
    const lat = num(st.lat);
    const lon = num(st.lng ?? st.lon);
    stops.push({
      name,
      uic: str(st.uicCode).replace(/^0+/, ''),
      country: str(st.countryCode).toUpperCase().slice(0, 2),
      lat: validLatLon(lat, lon) ? lat : null,
      lon: validLatLon(lat, lon) ? lon : null,
      passing: str(s.status).toUpperCase() === 'PASSING',
      arr: timePart(arr),
      dep: timePart(dep)
    });
  }
  const halts = stops.filter((s) => !s.passing);
  return {
    nr: str(nr),
    country: 'NL',
    product,
    origin: halts[0]?.name || null,
    destination: halts[halts.length - 1]?.name || null,
    stops,
    stock,
    source: 'ns'
  };
}

// ---------------------------------------------------------------- departures board
export async function fetchNsDepartures(key, uic) {
  const url = `${NS_BASE}/reisinformatie-api/api/v2/departures?uicCode=${encodeURIComponent(uic)}&maxJourneys=30`;
  return normalizeNsDepartures(await getJson(url, { headers: nsHeaders(key) }));
}

export function normalizeNsDepartures(json) {
  const list = Array.isArray(json?.payload?.departures) ? json.payload.departures : [];
  return list.map((d) => {
    const planned = str(d.plannedDateTime);
    const actual = str(d.actualDateTime);
    const pd = Date.parse(planned.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
    const ad = Date.parse(actual.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
    return {
      time: Number.isFinite(pd) ? new Date(pd).toISOString() : null,
      delayMin: Number.isFinite(pd) && Number.isFinite(ad) ? Math.max(0, Math.round((ad - pd) / 60000)) : 0,
      destination: str(d.direction),
      category: str(d.product?.shortCategoryName || d.product?.categoryCode || d.trainCategory).toUpperCase().slice(0, 8),
      nr: str(d.product?.number || d.name).replace(/\D/g, '').slice(0, 6),
      country: 'NL',
      track: str(d.actualTrack || d.plannedTrack) || null,
      trackChanged: !!(d.actualTrack && d.plannedTrack && d.actualTrack !== d.plannedTrack),
      cancelled: !!d.cancelled,
      via: (Array.isArray(d.routeStations) ? d.routeStations : []).map((r) => str(r.mediumName || r.name)).filter(Boolean).slice(0, 4).join(', ')
    };
  }).filter((d) => d.time && d.destination);
}

// ---------------------------------------------------------------- disruptions
export async function fetchNsDisruptions(key) {
  return normalizeNsDisruptions(await getJson(`${NS_BASE}/reisinformatie-api/api/v3/disruptions?isActive=true`, { headers: nsHeaders(key) }));
}

export function normalizeNsDisruptions(json) {
  const list = Array.isArray(json) ? json : Array.isArray(json?.payload) ? json.payload : [];
  return list.map((d) => {
    const ts = Array.isArray(d.timespans) ? d.timespans[0] : null;
    const text = [str(ts?.situation?.label), str(ts?.cause?.label), str(d.expectedDuration?.description),
      ...(Array.isArray(ts?.advices) ? ts.advices.map(str) : [])].filter(Boolean).join('\n');
    return {
      country: 'NL',
      planned: str(d.type).toUpperCase() === 'MAINTENANCE',
      title: str(d.title),
      text: text.slice(0, 2000),
      since: str(d.start || ts?.start) || null,
      until: str(d.end || ts?.end) || null,
      // the affected stretches, each a list of stations with coordinates (as the
      // API documents publicationSections; not yet checked against live data)
      lines: (Array.isArray(d.publicationSections) ? d.publicationSections : []).map((p) =>
        (Array.isArray(p?.section?.stations) ? p.section.stations : [])
          .map((s) => [num(s?.coordinate?.lat), num(s?.coordinate?.lng ?? s?.coordinate?.lon)])
          .filter(([la, lo]) => validLatLon(la, lo))).filter((l) => l.length > 1)
    };
  }).filter((d) => d.title);
}
