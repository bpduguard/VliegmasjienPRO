// Infrastructure layers and network statistics for the train map, from open data:
//   - Infrabel (CC0): level crossings, line sections (electrification, number of
//     tracks), ETCS, kilometre posts, platform heights, punctuality today, the
//     main incidents and the causes of delay per month
//   - ProRail (CC BY 4.0): level crossings and kilometre posts in the Netherlands
// These datasets change slowly, so each is fetched once and kept on disk in
// DATA_DIR (spoor-layer-*.json, left out of backups) for days to a month.
// Pure normalizers + a small disk cache; fixed upstream URLs only, with a timeout
// and no redirects.

import fs from 'node:fs';
import path from 'node:path';
import { simplify } from './railgeo.js';

export const INFRABEL_API = 'https://opendata.infrabel.be/api/explore/v2.1/catalog/datasets';
export const PRORAIL_API = 'https://maps.prorail.nl/arcgis/rest/services/ProRail_basiskaart/MapServer';
const UA = 'SpoormasjienPRO (self-hosted train map; part of VliegmasjienPRO)';
const DAY = 86400000;

const num = (v) => { const n = typeof v === 'string' ? parseFloat(v) : v; return Number.isFinite(n) ? n : null; };
const str = (v) => (v == null ? '' : String(v).trim());
const r5 = (x) => Math.round(x * 1e5) / 1e5;
const okLatLon = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

async function fetchLong(url, { fetchImpl = fetch, method = 'GET', body = null, accept = 'application/json' } = {}) {
  const res = await fetchImpl(url, {
    method, body,
    headers: { accept, 'user-agent': UA, ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    redirect: 'error', signal: AbortSignal.timeout(120000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
const infrabelJson = (dataset, query = '', opts) => fetchLong(`${INFRABEL_API}/${dataset}/exports/json${query ? `?${query}` : ''}`, opts);
const infrabelGeo = (dataset, query = '', opts) => fetchLong(`${INFRABEL_API}/${dataset}/exports/geojson${query ? `?${query}` : ''}`, { ...opts, accept: 'application/geo+json, application/json' });

// GeoJSON (Multi)LineString → [[lat, lon], …] lines, simplified for the map
export function geoLines(g, tolKm = 0.02) {
  if (!g) return [];
  if (g.type === 'Feature') return geoLines(g.geometry, tolKm);
  const raw = g.type === 'MultiLineString' ? g.coordinates : g.type === 'LineString' ? [g.coordinates] : [];
  return (raw || []).map((l) => simplify((l || []).filter((c) => okLatLon(c?.[1], c?.[0])).map((c) => [r5(c[1]), r5(c[0])]), tolKm))
    .filter((l) => l.length > 1);
}

// ------------------------------------------------------------------ level crossings
// kind: full / half barriers, lights without barriers, or passive (St Andrew's cross)
export function crossingKind(type) {
  const s = str(type).toLowerCase();
  if (s.includes('passive')) return 'passive';
  if (s.includes('without')) return 'lights';
  if (s.includes('full')) return 'full';
  if (s.includes('half')) return 'half';
  return 'other';
}
export function normalizeCrossings(rows) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const p = r?.position_du_passage_a_niveau || {};
    const lat = num(p.lat ?? r?.fld_geo_y), lon = num(p.lon ?? r?.fld_geo_x);
    if (!okLatLon(lat, lon)) continue;
    out.push({ id: str(r.fld_naam_ramses).slice(0, 24), lat: r5(lat), lon: r5(lon), kind: crossingKind(r.type_lc), place: str(r.fld_postcode_en_gemeente).slice(0, 60) });
  }
  return out;
}

// ProRail's installation types: AHOB = half barriers, AOB = full barriers, the
// ones with only lights (AKI, ALI, HAKI, WILO…), "Geen" = none.
export function nlCrossingKind(type) {
  const s = str(type).toUpperCase();
  if (/AHOB/.test(s)) return 'half';
  if (/OB|EBO/.test(s)) return 'full';
  if (/^(H?AKI|H?ALI|HBKI|WILO|VKL)/.test(s)) return 'lights';
  return s === 'GEEN' ? 'passive' : 'other';
}
export function normalizeProrailCrossings(rows) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const lat = num(r?.LATITUDE), lon = num(r?.LONGITUDE);
    if (!okLatLon(lat, lon) || lat === 0) continue;
    const known = (v) => { const s = str(v); return /^onbekend$/i.test(s) ? '' : s; };
    const town = known(r.WOONPLAATS) || known(r.GEMEENTE), road = known(r.LOCATIEAANDUIDING);
    out.push({
      id: road.slice(0, 60) || known(r.NAAM).slice(0, 24), lat: r5(lat), lon: r5(lon), kind: nlCrossingKind(r.OVERWEG_TYPE),
      place: town.slice(0, 60), type: known(r.OVERWEG_TYPE).replace(/^geen$/i, '').slice(0, 12), private: /niet-openbare/i.test(str(r.KARAKTER)) || undefined
    });
  }
  return out;
}
export const normalizeProrailKm = (rows) => (Array.isArray(rows) ? rows : [])
  .map((r) => [num(r?.LATITUDE), num(r?.LONGITUDE), num(r?.KM_GEOCODE)])
  .filter(([lat, lon, km]) => okLatLon(lat, lon) && km != null)
  .map(([lat, lon, km]) => [r5(lat), r5(lon), String(Math.round(km))]);
// One ProRail map layer, page by page (the service gives at most 2000 rows at once)
export async function prorailRows(layer, where, fields, fetchImpl = fetch) {
  const rows = [];
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ where, outFields: fields, returnGeometry: 'false', orderByFields: 'OBJECTID', resultOffset: String(rows.length), resultRecordCount: '2000', f: 'json' });
    const j = await fetchLong(`${PRORAIL_API}/${layer}/query?${q}`, { fetchImpl });
    if (j.error) throw new Error(`ProRail: ${str(j.error.message).slice(0, 80) || 'error'}`); // sent with HTTP 200
    const got = (j.features || []).map((f) => f.attributes);
    rows.push(...got);
    if (!got.length || !j.exceededTransferLimit) break;
  }
  return rows;
}

// ------------------------------------------------------------------ line sections
// Electrification and number of tracks per section between two operating points.
export function electrification(v) {
  const s = str(v).toLowerCase();
  if (!s || s.startsWith('not')) return 'none';
  if (s.includes('25kv')) return '25kV';
  if (s.includes('3kv')) return '3kV';
  if (s.includes('15kv')) return '15kV';
  if (s.includes('1.5kv') || s.includes('1500')) return '1.5kV';
  return 'other';
}
export function normalizeLineSections(geo) {
  const out = [];
  for (const f of geo?.features || []) {
    const p = f.properties || {};
    const lines = geoLines(f.geometry, 0.03);
    if (!lines.length) continue;
    out.push({
      line: str(p.label).slice(0, 12), from: str(p.ptcarfromname).slice(0, 40), to: str(p.ptcartoname).slice(0, 40),
      elec: electrification(p.ecs_voltfreq), tracks: num(p.nrtracks), lines
    });
  }
  return out;
}

// ------------------------------------------------------------------ ETCS
export function normalizeEtcs(geo) {
  const out = [];
  for (const f of geo?.features || []) {
    const p = f.properties || {};
    const lines = geoLines(f.geometry, 0.03);
    if (!lines.length) continue;
    out.push({ level: str(p.etcs_level).slice(0, 20), line: str(p.line_name_input).slice(0, 12), track: str(p.track_code).slice(0, 8), lines });
  }
  return out;
}

// ------------------------------------------------------------------ kilometre posts
export function normalizeKmPosts(rows) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const p = r?.geo_point_2d || {};
    const lat = num(p.lat), lon = num(p.lon);
    if (!okLatLon(lat, lon)) continue;
    out.push([r5(lat), r5(lon), str(r.name).slice(0, 10)]);
  }
  return out;
}

// ------------------------------------------------------------------ platform heights
// Per station (normalised name): its platforms with height (high / middle / low).
export function normalizePlatforms(rows, normName) {
  const out = {};
  for (const r of Array.isArray(rows) ? rows : []) {
    const name = normName(r?.longnamedutch || r?.longnamefrench || '');
    if (!name) continue;
    (out[name] ||= []).push({ nr: str(r.quai).slice(0, 6), height: str(r.height).toLowerCase().slice(0, 10), type: str(r.platform_type).toLowerCase().slice(0, 16) });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.nr.localeCompare(b.nr, undefined, { numeric: true }));
  return out;
}

// ------------------------------------------------------------------ punctuality today
// Infrabel's share of trains on time (< 6 min) per hour today, and the day total.
export function normalizeTodayPunctuality(rows) {
  const hours = [];
  let n = 0, onTime = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    const m = /\[(\d\d)u/.exec(str(r?.uurinterval)) || /\[(\d\d)h/.exec(str(r?.intervallehoraire));
    const total = num(r?.aantalmetingen), ok = num(r?.aantal_stipt);
    if (!m || !total) continue;
    hours.push({ hour: Number(m[1]), n: total, pct: Math.round((ok / total) * 1000) / 10 });
    n += total; onTime += ok || 0;
  }
  hours.sort((a, b) => a.hour - b.hour);
  return { hours, n, pct: n ? Math.round((onTime / n) * 1000) / 10 : null };
}

// ------------------------------------------------------------------ incidents + causes
export function normalizeIncidents(rows, lang = 'nl') {
  return (Array.isArray(rows) ? rows : []).map((r) => ({
    date: str(r?.date).slice(0, 10), line: str(r?.lijn).slice(0, 12),
    place: str(lang === 'nl' ? r?.plaats : r?.place).slice(0, 60),
    what: str(lang === 'nl' ? r?.aard_van_incident : r?.incident_desciption).slice(0, 80),
    whatNl: str(r?.aard_van_incident).slice(0, 80), whatEn: str(r?.incident_desciption).slice(0, 80),
    delayMin: num(r?.min_delay), trains: num(r?.sup)
  })).filter((x) => /^\d{4}-\d\d-\d\d$/.test(x.date)).sort((a, b) => b.date.localeCompare(a.date));
}
// Causes of delay for the latest months: who was responsible, with the share of
// the lost punctuality.
export function normalizeCauses(rows, months = 6) {
  const byMonth = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const m = str(r?.jaar_maand).slice(0, 7);
    if (!/^\d{4}-\d\d$/.test(m)) continue;
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push({ nl: str(r.verantwoordelijk).slice(0, 40), en: str(r.responsible).slice(0, 40), share: num(r.aandeel), loss: num(r.stiptheidsverlies) });
  }
  return [...byMonth.keys()].sort().reverse().slice(0, months).map((month) => ({
    month, causes: byMonth.get(month).sort((a, b) => (b.share ?? 0) - (a.share ?? 0))
  }));
}

// ------------------------------------------------------------------ catalogue
// name → { ttl, load(fetchImpl) }. Kept small on disk: coordinates at 5 decimals,
// lines simplified.
export const LAYERS = {
  crossings: { ttl: 7 * DAY, load: (f) => infrabelJson('geoow', 'select=fld_naam_ramses,type_lc,fld_postcode_en_gemeente,position_du_passage_a_niveau', { fetchImpl: f }).then(normalizeCrossings) },
  // without staff-only crossings in yards and those of other owners (ports, museum lines)
  'crossings-nl': { ttl: 7 * DAY, load: (f) => prorailRows(0, "IN_GEBRUIK<>'Nee' AND KARAKTER<>'Dienstoverpad' AND BEHEERDER LIKE 'ProRail%'", 'NAAM,OVERWEG_TYPE,KARAKTER,LOCATIEAANDUIDING,WOONPLAATS,GEMEENTE,LATITUDE,LONGITUDE', f).then(normalizeProrailCrossings) },
  'kmposts-nl': { ttl: 30 * DAY, load: (f) => prorailRows(3, 'KM_GEOCODE=ROUND(KM_GEOCODE,0)', 'KM_GEOCODE,LATITUDE,LONGITUDE', f).then(normalizeProrailKm) },
  sections: { ttl: 14 * DAY, load: (f) => infrabelGeo('lijnsecties', 'select=geo_shape,label,ptcarfromname,ptcartoname,ecs_voltfreq,nrtracks', { fetchImpl: f }).then(normalizeLineSections) },
  etcs: { ttl: 14 * DAY, load: (f) => infrabelGeo('geo-etcs', '', { fetchImpl: f }).then(normalizeEtcs) },
  kmposts: { ttl: 30 * DAY, load: (f) => infrabelJson('kilometerpalen-op-het-netwerk', 'select=geo_point_2d,name', { fetchImpl: f }).then(normalizeKmPosts) }
};

// Disk + memory cache for the slow-changing layers: serves the file while a
// refresh runs, keeps the old copy when a refresh fails.
export function createLayerStore({ dataDir, fetchImpl = fetch, log = console, now = () => Date.now(), layers = LAYERS, post = {} }) {
  const mem = new Map(); // name → { at, data }
  const pending = new Map();
  const file = (name) => path.join(dataDir, `spoor-layer-${name}.json`);
  function fromDisk(name) {
    try { const j = JSON.parse(fs.readFileSync(file(name), 'utf8')); if (j && Array.isArray(j.data)) { mem.set(name, j); return j; } } catch { /* none yet */ }
    return null;
  }
  async function refresh(name) {
    if (pending.has(name)) return pending.get(name);
    const p = (async () => {
      try {
        let data = await layers[name].load(fetchImpl);
        if (post[name]) data = post[name](data);
        if (!Array.isArray(data) || !data.length) throw new Error('empty');
        const j = { at: now(), data };
        mem.set(name, j);
        try { fs.writeFileSync(file(name), JSON.stringify(j)); } catch (e) { log.warn?.(`[spoor] layer ${name}: not saved (${e.message})`); }
        return j;
      } finally { pending.delete(name); }
    })();
    pending.set(name, p);
    return p;
  }
  // Returns { at, data, stale } or throws when there is nothing at all.
  async function get(name) {
    if (!layers[name]) throw new Error('unknown layer');
    const have = mem.get(name) || fromDisk(name);
    if (have && now() - have.at < layers[name].ttl) return { ...have, stale: false };
    if (have) { refresh(name).catch((e) => log.warn?.(`[spoor] layer ${name}: ${e.message}`)); return { ...have, stale: true }; }
    return { ...(await refresh(name)), stale: false };
  }
  return { get, refresh, has: (name) => !!layers[name] };
}

// Small, frequently refreshed Infrabel data (cached in memory by the caller).
export const fetchTodayPunctuality = (fetchImpl) => infrabelJson('stiptheid-van-vandaag-per-uur', '', { fetchImpl }).then(normalizeTodayPunctuality);
export const fetchIncidents = (fetchImpl) => infrabelJson('belangrijkste-incidenten', `order_by=${encodeURIComponent('date desc')}&limit=40`, { fetchImpl }).then((r) => normalizeIncidents(r));
export const fetchCauses = (fetchImpl) => infrabelJson('oorzaken-vertraging-per-maand', `order_by=${encodeURIComponent('jaar_maand desc')}&limit=120`, { fetchImpl }).then((r) => normalizeCauses(r));
export const fetchPlatforms = (normName, fetchImpl) => infrabelJson('perronhoogten-in-stations', 'select=longnamedutch,longnamefrench,quai,platform_type,height', { fetchImpl }).then((r) => normalizePlatforms(r, normName));
