// NS (Nederlandse Spoorwegen) API Portal: apiportal.ns.nl, product "Ns-App".
// One subscription key, sent as Ocp-Apim-Subscription-Key, covers (depending on the
// products the key is subscribed to):
//   - Virtual Train API: live GPS position, speed and heading of the trains; the
//     composition of a train (trainsets, facilities, seats) and its expected crowding
//   - Reisinformatie API: stations, a train's journey (stops, times, tracks, rolling
//     stock with pictures), departures, arrivals, disruptions, fares
//   - Spoorkaart API: the track of the Dutch network, and disruptions on it
//   - Places API: OV-fiets rental points
// The normalizers are defensive on purpose: they accept the field names the API is
// documented with and skip anything that doesn't look like valid data, so a change
// upstream degrades to "fewer trains" instead of a crash.
import { getJson } from './http.js';
import { normalizeNsDay } from './nltrains.js';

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

// NS gives the country as a vehicle registration code (B, D, A, F…), not ISO 3166.
const NS_LAND = { B: 'BE', D: 'DE', A: 'AT', F: 'FR', I: 'IT', H: 'HU', L: 'LU', GB: 'GB', CH: 'CH', DK: 'DK', CZ: 'CZ', PL: 'PL', NL: 'NL' };
export const nsCountry = (land) => { const c = str(land).toUpperCase(); return NS_LAND[c] || c.slice(0, 2); };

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
      country: nsCountry(s?.land ?? s?.country),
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
        category: str(p.categoryCode || p.shortCategoryName).toUpperCase().slice(0, 8),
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
export async function fetchNsDepartures(key, uic, max = 30) {
  const url = `${NS_BASE}/reisinformatie-api/api/v2/departures?uicCode=${encodeURIComponent(uic)}&maxJourneys=${max}`;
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
      category: str(d.product?.categoryCode || d.trainCategory || d.product?.shortCategoryName).toUpperCase().slice(0, 8),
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
// The disruptions and works, and separately the calamities (strikes, nationwide
// outages…) that come in the same list: { items, calamities }.
export async function fetchNsDisruptions(key) {
  const json = await getJson(`${NS_BASE}/reisinformatie-api/api/v3/disruptions?isActive=true`, { headers: nsHeaders(key) });
  return { items: normalizeNsDisruptions(json), calamities: nsCalamities(json) };
}

// Engineering works that have not started yet, for the works layer.
export async function fetchNsPlannedWorks(key) {
  return normalizeNsDisruptions(await getJson(`${NS_BASE}/reisinformatie-api/api/v3/disruptions?type=MAINTENANCE&isActive=false`, { headers: nsHeaders(key), timeoutMs: 20000 }));
}

export function normalizeNsDisruptions(json) {
  const list = Array.isArray(json) ? json : Array.isArray(json?.payload) ? json.payload : [];
  return list.filter((d) => str(d?.type).toUpperCase() !== 'CALAMITY').map((d) => {
    const ts = Array.isArray(d.timespans) ? d.timespans[0] : null;
    const text = [str(ts?.situation?.label), str(ts?.cause?.label), str(d.expectedDuration?.description),
      ...(Array.isArray(ts?.advices) ? ts.advices.map(str) : [])].filter(Boolean).join('\n');
    return {
      id: str(d.id),
      country: 'NL',
      planned: str(d.type).toUpperCase() === 'MAINTENANCE',
      title: str(d.title),
      text: text.slice(0, 2000),
      since: str(d.start || ts?.start) || null,
      until: str(d.end || ts?.end) || null,
      // the affected stretches, each the list of stations along it (checked against
      // live data: every station in between, with UIC and coordinates)
      sections: (Array.isArray(d.publicationSections) ? d.publicationSections : []).map((p) =>
        (Array.isArray(p?.section?.stations) ? p.section.stations : [])
          .map((s) => ({ uic: str(s?.uicCode).replace(/^0+/, ''), lat: num(s?.coordinate?.lat), lon: num(s?.coordinate?.lng ?? s?.coordinate?.lon) }))
          .filter((s) => validLatLon(s.lat, s.lon))).filter((l) => l.length > 1)
    };
  }).filter((d) => d.title);
}

// Calamities (strikes, nationwide outages…) come in the same disruptions list, with
// a plain description instead of timespans; they have no stretch to draw.
export function nsCalamities(json) {
  const list = Array.isArray(json) ? json : Array.isArray(json?.payload) ? json.payload : [];
  return list.filter((d) => str(d?.type).toUpperCase() === 'CALAMITY' && d.isActive !== false && str(d.title)).map((d) => ({
    id: str(d.id),
    title: str(d.title).slice(0, 300),
    text: str(d.description).slice(0, 1000),
    priority: str(d.priority),
    updated: str(d.lastUpdated) || null
  }));
}

// ---------------------------------------------------------------- Spoorkaart API
// The whole Dutch network as track between neighbouring stations (lowercase NS
// station codes), in the compact form railgeo.js keeps for Infrabel:
// { sections: [[from, to, [[lat, lon], …]]] }.
export async function fetchNsSpoorkaart(key, simplifyFn) {
  return normalizeNsSpoorkaart(await getJson(`${NS_BASE}/Spoorkaart-API/api/v1/spoorkaart`, { headers: nsHeaders(key), timeoutMs: 60000 }), simplifyFn);
}

const lonLat = (c) => (Array.isArray(c) && validLatLon(num(c[1]), num(c[0])) ? [+num(c[1]).toFixed(5), +num(c[0]).toFixed(5)] : null);

export function normalizeNsSpoorkaart(json, simplifyFn = (p) => p) {
  const feats = Array.isArray(json?.payload?.features) ? json.payload.features : [];
  const sections = [];
  for (const f of feats) {
    const a = str(f?.properties?.from).toLowerCase(), b = str(f?.properties?.to).toLowerCase();
    if (!a || !b || a === b || f?.geometry?.type !== 'LineString') continue;
    const pts = (f.geometry.coordinates || []).map(lonLat).filter(Boolean);
    if (pts.length > 1) sections.push([a, b, simplifyFn(pts)]);
  }
  return { sections };
}

// Disruptions and engineering works with their geometry on the track, keyed by the
// disruption id of the Reisinformatie API: id → [[lat, lon], …][].
export async function fetchNsStoringenGeo(key) {
  return normalizeNsStoringenGeo(await getJson(`${NS_BASE}/Spoorkaart-API/api/v1/storingen`, { headers: nsHeaders(key), timeoutMs: 20000 }));
}

export function normalizeNsStoringenGeo(json) {
  const feats = Array.isArray(json?.payload?.features) ? json.payload.features : [];
  const out = new Map(), seen = new Set();
  for (const f of feats) {
    const id = str(f?.id);
    const g = f?.geometry;
    if (!id || !g) continue;
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const l of lines || []) {
      const pts = (Array.isArray(l) ? l : []).map(lonLat).filter(Boolean);
      if (pts.length < 2) continue;
      const sig = `${id}:${pts[0]}:${pts[pts.length - 1]}:${pts.length}`; // the feed repeats sections
      if (seen.has(sig)) continue;
      seen.add(sig);
      if (!out.has(id)) out.set(id, []);
      out.get(id).push(pts);
    }
  }
  return out;
}

// ---------------------------------------------------------------- Virtual Train API
// Composition of one train: its trainsets with type, facilities, seats and a drawing.
export async function fetchNsComposition(key, nr) {
  const url = `${NS_BASE}/virtual-train-api/api/v1/trein/${encodeURIComponent(nr)}?features=zitplaats`;
  return normalizeNsComposition(await getJson(url, { headers: nsHeaders(key) }));
}

const FACILITIES = new Set(['WIFI', 'TOILET', 'STILTE', 'FIETS', 'STROOM', 'TOEGANKELIJK', 'BISTRO']);
export function normalizeNsComposition(json) {
  const parts = (Array.isArray(json?.materieeldelen) ? json.materieeldelen : []).map((m) => {
    const z = m?.zitplaatsen || {};
    const seat = (k) => num(z[k]) || 0;
    return {
      id: str(m?.materieelnummer).replace(/^0$/, ''), // 0 = planned, unit not known yet
      type: str(m?.type),
      image: httpsUrl(m?.afbeelding),
      cars: Array.isArray(m?.bakken) && m.bakken.length ? m.bakken.length : null,
      facilities: (Array.isArray(m?.faciliteiten) ? m.faciliteiten : []).map((x) => str(x).toUpperCase()).filter((x) => FACILITIES.has(x)),
      seats1: m?.zitplaatsen ? seat('zitplaatsEersteKlas') + seat('klapstoelEersteKlas') : null,
      seats2: m?.zitplaatsen ? seat('zitplaatsTweedeKlas') + seat('klapstoelTweedeKlas') : null,
      bikes: m?.zitplaatsen ? seat('fietsplekken') : null
    };
  }).filter((p) => p.id || p.type);
  if (!parts.length) return null;
  const sum = (k) => (parts.some((p) => p[k] != null) ? parts.reduce((s, p) => s + (p[k] || 0), 0) : null);
  return {
    type: str(json?.type),
    parts,
    cars: num(json?.lengte) || sum('cars') || null,
    lengthM: num(json?.lengteInMeters) || null,
    seats1: sum('seats1'),
    seats2: sum('seats2'),
    bikes: sum('bikes'),
    shortened: !!json?.ingekort
  };
}

// Compositions of many trains in one call (the API takes a list of ids): nr → composition.
export async function fetchNsCompositions(key, nrs) {
  const ids = nrs.filter((n) => /^\d{1,6}$/.test(n)).slice(0, 60);
  if (!ids.length) return new Map();
  const json = await getJson(`${NS_BASE}/virtual-train-api/api/v1/trein?ids=${ids.join(',')}&features=zitplaats`, { headers: nsHeaders(key), timeoutMs: 20000 });
  const out = new Map();
  for (const x of Array.isArray(json) ? json : []) {
    const c = normalizeNsComposition(x);
    // a planned train comes once per station: the real composition (DVS) wins
    if (c && x?.ritnummer != null && (!out.has(str(x.ritnummer)) || str(x.bron) === 'DVS')) out.set(str(x.ritnummer), { ...c, nsName: str(x.vervoerder).slice(0, 30) });
  }
  return out;
}

// Every train of today with its operator, rolling stock and stations, in one call.
export const fetchNsDay = async (key) => normalizeNsDay(await getJson(`${NS_BASE}/virtual-train-api/api/v1/trein`, { headers: nsHeaders(key), timeoutMs: 30000 }));

// The text a rolling-stock watch matches: the family and every trainset type
// ("VIRM VIRMm1 IV VIRMm2 IV").
export const compositionTypes = (c) => (c ? [...new Set([c.type, ...c.parts.map((p) => p.type)].filter(Boolean))].join(' ') : '');

// Expected crowding per station (NS prognosis): uic → 'LOW' | 'MEDIUM' | 'HIGH'.
export async function fetchNsCrowding(key, nr) {
  return normalizeNsCrowding(await getJson(`${NS_BASE}/virtual-train-api/api/v1/prognose/${encodeURIComponent(nr)}`, { headers: nsHeaders(key) }));
}

export function normalizeNsCrowding(json) {
  const out = {};
  for (const p of Array.isArray(json?.prognoses) ? json.prognoses : []) {
    const uic = str(p?.stationUic).replace(/^0+/, '');
    const c = str(p?.classification).toUpperCase();
    if (/^\d{7}$/.test(uic) && ['LOW', 'MEDIUM', 'HIGH'].includes(c)) out[uic] = c;
  }
  return out;
}

// ---------------------------------------------------------------- arrivals board
export async function fetchNsArrivals(key, uic) {
  const url = `${NS_BASE}/reisinformatie-api/api/v2/arrivals?uicCode=${encodeURIComponent(uic)}&maxJourneys=30`;
  return normalizeNsArrivals(await getJson(url, { headers: nsHeaders(key) }));
}

export function normalizeNsArrivals(json) {
  const list = Array.isArray(json?.payload?.arrivals) ? json.payload.arrivals : [];
  return normalizeNsDepartures({ payload: { departures: list.map((a) => ({ ...a, direction: a.origin })) } });
}

// Disruptions touching one station (by NS station code), for its board.
export async function fetchNsStationDisruptions(key, code) {
  const url = `${NS_BASE}/reisinformatie-api/api/v3/disruptions/station/${encodeURIComponent(code)}`;
  return normalizeNsDisruptions(await getJson(url, { headers: nsHeaders(key) })).map(({ sections, ...d }) => d);
}

// ---------------------------------------------------------------- Places API
// OV-fiets rental points at a station (or, without a code, all of them), with the
// number of bikes available.
export async function fetchNsOvFiets(key, code = null) {
  const url = `${NS_BASE}/places-api/v2/ovfiets${code ? `?station_code=${encodeURIComponent(code)}` : ''}`;
  return normalizeNsOvFiets(await getJson(url, { headers: nsHeaders(key), timeoutMs: code ? 10000 : 20000 }));
}

export function normalizeNsOvFiets(json) {
  const out = [];
  for (const group of Array.isArray(json?.payload) ? json.payload : []) {
    for (const l of Array.isArray(group?.locations) ? group.locations : []) {
      const bikes = num(l?.extra?.rentalBikes);
      out.push({
        name: str(l?.description || l?.name).slice(0, 120),
        bikes: bikes == null ? null : Math.max(0, Math.round(bikes)),
        open: str(l?.open) === 'Yes' ? true : str(l?.open) === 'No' ? false : null,
        staffed: str(l?.extra?.serviceType) === 'Bemenst',
        lat: num(l?.lat), lon: num(l?.lng)
      });
    }
  }
  return out.filter((x) => x.name);
}

// ---------------------------------------------------------------- fare
// Single-journey fare, second class, without discount (as NS lists it).
// Takes NS station codes (UT, ASD…): the endpoint does not accept UIC codes.
export async function fetchNsPrice(key, fromCode, toCode) {
  const url = `${NS_BASE}/reisinformatie-api/api/v2/price?fromStation=${encodeURIComponent(fromCode)}&toStation=${encodeURIComponent(toCode)}`;
  return normalizeNsPrice(await getJson(url, { headers: nsHeaders(key) }));
}

export function normalizeNsPrice(json) {
  const p = json?.payload || {};
  const cents = num(p.totalPriceInCents);
  if (cents == null || cents <= 0) return null;
  const diff = num(p.priceDifferenceInCentsBetweenFirstAndSecondClass);
  return { cents2: Math.round(cents), cents1: diff != null ? Math.round(cents + diff) : null };
}
