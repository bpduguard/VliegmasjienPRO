// Infrabel open data (CC0) for the train mode, besides the track geometry in
// railgeo.js:
//   - works: temporary capacity restrictions (engineering works) per section, with
//     dates, time windows and their geometry, for a map layer
//   - punctuality: yesterday's measured delays of every Belgian train, kept per
//     train per day so the detail panel can show how punctual a train usually is
// Fixed upstream URLs only, with a timeout and no redirects.

import { simplify } from './railgeo.js';

const API = 'https://opendata.infrabel.be/api/explore/v2.1/catalog/datasets';
const UA = 'SpoormasjienPRO (self-hosted train map; part of VliegmasjienPRO)';

async function getJsonLong(url, fetchImpl = fetch) {
  const res = await fetchImpl(url, {
    headers: { accept: 'application/json, application/geo+json', 'user-agent': UA },
    redirect: 'error', signal: AbortSignal.timeout(120000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
const isoDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;

// ------------------------------------------------------------------ works
export function worksUrl(fromDay, toDay) {
  const where = `date_begin <= date'${toDay}' and date_end >= date'${fromDay}'`;
  return `${API}/langetermijnplanning-tcr-spoornetwerk/exports/geojson?where=${encodeURIComponent(where)}`;
}
export async function fetchWorks(fromDay, toDay, fetchImpl) {
  if (!isoDay(fromDay) || !isoDay(toDay)) throw new Error('bad date');
  return normalizeWorks(await getJsonLong(worksUrl(fromDay, toDay), fetchImpl));
}
const hhmm = (v) => (/^\d\d:\d\d/.test(v || '') ? v.slice(0, 5) : '');
export function normalizeWorks(geo) {
  const out = [];
  for (const f of geo?.features || []) {
    const p = f.properties || {};
    if (String(p.logically_deleted).toLowerCase() === 'yes') continue; // withdrawn
    const g = f.geometry;
    const lines = g?.type === 'MultiLineString' ? g.coordinates : g?.type === 'LineString' ? [g.coordinates] : [];
    const shape = lines.map((l) => simplify(l.filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1])).map((c) => [+c[1].toFixed(5), +c[0].toFixed(5)]), 0.02))
      .filter((l) => l.length > 1);
    if (!shape.length) continue;
    out.push({
      id: p.id,
      from: p.start_commercialname_dutch || p.start_commercialname_french || '',
      to: p.end_commercialname_dutch || p.end_commercialname_french || '',
      line: String(p.line || ''), tracks: String(p.tracks || ''),
      dateBegin: isoDay(p.date_begin), dateEnd: isoDay(p.date_end),
      timeBegin: hhmm(p.time_begin), timeEnd: hhmm(p.time_end),
      continuity: p.continuity || '', continuityNl: p.continuity_nl || '',
      major: String(p.impact_level).toLowerCase() === 'major',
      impact: p.impact_description || '',
      shape
    });
  }
  return out;
}

// ------------------------------------------------------------------ punctuality
export const PUNCTUALITY_URL = `${API}/ruwe-gegevens-van-stiptheid-d-1/exports/json?select=${encodeURIComponent('datdep,train_no,relation,ptcar_lg_nm_nl,planned_date_arr,planned_time_arr,planned_date_dep,planned_time_dep,delay_arr,delay_dep')}`;
export const fetchPunctuality = (fetchImpl) => getJsonLong(PUNCTUALITY_URL, fetchImpl);
// One row per train per stop → per train: its delay at the last stop and its worst
// delay on the way (seconds).
export function aggregatePunctuality(rows) {
  const byNr = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const nr = String(r?.train_no || '').trim();
    const day = isoDay(r?.datdep);
    if (!/^\d{1,6}$/.test(nr) || !day) continue;
    const key = `${day}|${nr}`;
    const when = `${r.planned_date_arr || ''}T${r.planned_time_arr || ''}`;
    const arr = Number.isFinite(r.delay_arr) ? r.delay_arr : null;
    const dep = Number.isFinite(r.delay_dep) ? r.delay_dep : null;
    let a = byNr.get(key);
    if (!a) byNr.set(key, (a = { day: day.replace(/-/g, ''), nr, relation: String(r.relation || '').slice(0, 40), last: '', finalDelay: null, maxDelay: null }));
    const worst = Math.max(arr ?? -Infinity, dep ?? -Infinity);
    if (Number.isFinite(worst)) a.maxDelay = Math.max(a.maxDelay ?? -Infinity, worst);
    if (arr != null && when >= a.last) { a.last = when; a.finalDelay = arr; }
  }
  return [...byNr.values()].map(({ last, ...x }) => x);
}

// A short summary for the detail panel: last days, on-time share (< 6 min, the
// Belgian definition of punctual), average and worst final delay in minutes.
export function punctualitySummary(rows) {
  const days = (rows || []).filter((r) => r.final_delay != null);
  if (!days.length) return null;
  const mins = days.map((r) => r.final_delay / 60);
  return {
    days: days.length,
    onTime: days.filter((r) => r.final_delay < 360).length,
    avgMin: Math.round(mins.reduce((s, m) => s + Math.max(0, m), 0) / days.length * 10) / 10,
    worstMin: Math.round(Math.max(...days.map((r) => r.max_delay ?? r.final_delay)) / 60),
    perDay: [...days].sort((a, b) => String(a.day).localeCompare(String(b.day))).map((r) => ({ day: r.day, min: Math.round(r.final_delay / 60) })) // oldest first
  };
}
