// Infrastructure layers and network statistics for the train map, from open data:
//   - Infrabel (CC0): level crossings, line sections (electrification, number of
//     tracks), ETCS, kilometre posts, platform heights, punctuality today, the
//     main incidents and the causes of delay per month
//   - ERA RINF (EU Agency for Railways, the register of infrastructure): the
//     maximum permitted speed per section of line, for the Netherlands and Belgium
// These datasets change slowly, so each is fetched once and kept on disk in
// DATA_DIR (spoor-layer-*.json, left out of backups) for days to a month.
// Pure normalizers + a small disk cache; fixed upstream URLs only, with a timeout
// and no redirects.

import fs from 'node:fs';
import path from 'node:path';
import { simplify } from './railgeo.js';

export const INFRABEL_API = 'https://opendata.infrabel.be/api/explore/v2.1/catalog/datasets';
export const ERA_SPARQL = 'https://graph.data.era.europa.eu/repositories/rinf-plus';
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

// ------------------------------------------------------------------ ERA RINF: max speed
// One row per section of line in NL and BE: the highest permitted speed over its
// tracks and the straight line between its two operating points (RINF has no
// track geometry; operating points are a few km apart at most).
export const ERA_SPEED_QUERY = `PREFIX era: <http://data.europa.eu/949/>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?sol ?c (MAX(?v) AS ?vmax) (SAMPLE(?w) AS ?wkt) (SAMPLE(?ln) AS ?line) WHERE {
  VALUES ?c { <http://publications.europa.eu/resource/authority/country/NLD> <http://publications.europa.eu/resource/authority/country/BEL> }
  ?sol a era:SectionOfLine ; era:inCountry ?c ; era:netReference/geo:hasGeometry/geo:asWKT ?w .
  FILTER(STRSTARTS(STR(?w), "LINESTRING"))
  OPTIONAL { ?sol era:hasPart/era:maximumPermittedSpeed ?v }
  OPTIONAL { ?sol era:nationalLine/rdfs:label ?ln }
} GROUP BY ?sol ?c`;

export function parseWktLine(wkt) {
  const m = /^\s*LINESTRING\s*\(([^)]*)\)/i.exec(str(wkt));
  if (!m) return null;
  const pts = m[1].split(',').map((p) => p.trim().split(/\s+/).map(Number)).filter((c) => okLatLon(c[1], c[0])).map((c) => [r5(c[1]), r5(c[0])]);
  return pts.length > 1 ? pts : null;
}
// The Dutch sections carry their operating-point codes in their id
// (…/sectionOfLine/Ah-Vl_NLBmr_NLVlb_…): those match NS station codes, so the
// section can follow the track on the NS map.
export function eraNlCodes(id) {
  const m = /_NL([A-Za-z]+)_NL([A-Za-z]+)_/.exec(str(id));
  return m ? [m[1].toLowerCase(), m[2].toLowerCase()] : null;
}
export function normalizeEraSpeed(json) {
  const out = [];
  for (const b of json?.results?.bindings || []) {
    const pts = parseWktLine(b.wkt?.value);
    if (!pts) continue;
    const v = num(b.vmax?.value);
    const cc = str(b.c?.value).endsWith('NLD') ? 'NL' : 'BE';
    out.push({ id: str(b.sol?.value).split('/').pop().slice(0, 80), country: cc, line: str(b.line?.value).slice(0, 16), v: v && v > 0 && v <= 400 ? v : null, pts });
  }
  return out;
}
export async function fetchEraSpeed(fetchImpl) {
  return normalizeEraSpeed(await fetchLong(ERA_SPARQL, {
    fetchImpl, method: 'POST', body: new URLSearchParams({ query: ERA_SPEED_QUERY }).toString(), accept: 'application/sparql-results+json'
  }));
}

// ------------------------------------------------------------------ catalogue
// name → { ttl, load(fetchImpl) }. Kept small on disk: coordinates at 5 decimals,
// lines simplified.
export const LAYERS = {
  crossings: { ttl: 7 * DAY, load: (f) => infrabelJson('geoow', 'select=fld_naam_ramses,type_lc,fld_postcode_en_gemeente,position_du_passage_a_niveau', { fetchImpl: f }).then(normalizeCrossings) },
  sections: { ttl: 14 * DAY, load: (f) => infrabelGeo('lijnsecties', 'select=geo_shape,label,ptcarfromname,ptcartoname,ecs_voltfreq,nrtracks', { fetchImpl: f }).then(normalizeLineSections) },
  etcs: { ttl: 14 * DAY, load: (f) => infrabelGeo('geo-etcs', '', { fetchImpl: f }).then(normalizeEtcs) },
  kmposts: { ttl: 30 * DAY, load: (f) => infrabelJson('kilometerpalen-op-het-netwerk', 'select=geo_point_2d,name', { fetchImpl: f }).then(normalizeKmPosts) },
  speed: { ttl: 30 * DAY, load: (f) => fetchEraSpeed(f) }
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
