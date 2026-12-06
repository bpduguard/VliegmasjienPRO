// NL road-traffic overlay from NDW open data (opendata.ndw.nu, CC0, no key).
// We fetch the gzipped DATEX II feeds, parse out a representative point +
// description per situation, and hand the client a light list of markers. The
// browser only ever talks to our own /api/traffic (CSP stays connect-src 'self').
//
// DATEX II is deeply nested and varies between feeds/versions, so the extractor
// is deliberately tolerant: it deep-searches each situation record for a
// latitude/longitude pair and for human-readable comment text rather than
// assuming one fixed schema. Heavy "live speed/flow" feeds are intentionally not
// used here — they're thousands of segments and too heavy for a Pi.
import zlib from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import { extFetch } from './enrich.js';

const BASE = (process.env.NDW_BASE || 'https://opendata.ndw.nu').replace(/\/$/, '');
// kind → open-data filename. Overridable via env for testing / future changes.
const FEEDS = [
  { kind: 'incident',  file: process.env.NDW_INCIDENTS || 'incidents.xml.gz' },
  { kind: 'roadworks', file: process.env.NDW_ROADWORKS || 'wegwerkzaamheden.xml.gz' },
  { kind: 'bridge',    file: process.env.NDW_BRIDGES   || 'brugopeningen.xml.gz' }
];
const TTL = 3 * 60000;        // refresh at most every 3 min
const STALE_MAX = 30 * 60000; // serve last good data up to 30 min if NDW is down
const MAX_POINTS = 600;       // safety cap on what we hand the client

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: true });

// --- tolerant extraction helpers -------------------------------------------
function deepFindCoords(node) {
  let hit = null;
  (function walk(o) {
    if (hit || !o || typeof o !== 'object') return;
    const lat = o.latitude ?? o.Latitude, lon = o.longitude ?? o.Longitude;
    if (lat != null && lon != null && Number.isFinite(+lat) && Number.isFinite(+lon)
        && Math.abs(+lat) <= 90 && Math.abs(+lon) <= 180 && !(+lat === 0 && +lon === 0)) {
      hit = { lat: +(+lat).toFixed(5), lon: +(+lon).toFixed(5) }; return;
    }
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') walk(v);
    }
  })(node);
  return hit;
}
function textOf(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) { for (const x of v) { const t = textOf(x); if (t) return t; } return null; }
  if (typeof v === 'object') { if (v['#text'] != null) return String(v['#text']).trim() || null; return textOf(Object.values(v)); }
  return null;
}
function firstTextUnder(node, keys) {
  let found = null;
  (function walk(o) {
    if (found || !o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (keys.includes(k)) { const t = textOf(v); if (t) { found = t; return; } }
      if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') walk(v);
    }
  })(node);
  return found;
}
function asArray(x) { return x == null ? [] : Array.isArray(x) ? x : [x]; }
function humanType(t) {
  if (!t) return null;
  return String(t).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

// Parse one DATEX II document into normalized points. Exported for unit tests.
export function parseDatexSituations(xml, kind) {
  let doc;
  try { doc = parser.parse(xml); } catch { return []; }
  // situations can live at various depths depending on version — collect every
  // "situationRecord" node anywhere in the tree.
  const records = [];
  (function collect(o) {
    if (!o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) {
      if (k === 'situationRecord') asArray(o[k]).forEach((r) => records.push(r));
      const v = o[k];
      if (Array.isArray(v)) v.forEach(collect); else if (v && typeof v === 'object') collect(v);
    }
  })(doc);

  const out = [];
  const seen = new Set();
  for (const rec of records) {
    const coords = deepFindCoords(rec);
    if (!coords) continue;
    const xsi = rec['@_xsi:type'] || rec['@_type'] || null;
    const comment = firstTextUnder(rec, ['generalPublicComment', 'comment', 'nonGeneralPublicComment', 'value']);
    const title = humanType(xsi) || (kind === 'incident' ? 'Incident' : kind === 'roadworks' ? 'Wegwerkzaamheden' : 'Brugopening');
    const start = firstTextUnder(rec, ['overallStartTime', 'startTime']);
    const end = firstTextUnder(rec, ['overallEndTime', 'endTime']);
    const id = rec['@_id'] || `${kind}:${coords.lat},${coords.lon}:${title}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id: String(id), kind, lat: coords.lat, lon: coords.lon, title, desc: comment || null, start: start || null, end: end || null });
  }
  return out;
}

// --- fetch + cache ----------------------------------------------------------
const cache = { ts: 0, points: null };

async function fetchFeed(feed) {
  const resp = await extFetch(`${BASE}/${feed.file}`, { signal: AbortSignal.timeout(15000) });
  if (!resp.ok) throw new Error(`NDW ${feed.file}: HTTP ${resp.status}`);
  const buf = Buffer.from(await resp.arrayBuffer());
  const xml = (feed.file.endsWith('.gz') ? zlib.gunzipSync(buf) : buf).toString('utf8');
  return parseDatexSituations(xml, feed.kind);
}

// Returns { generatedAt, points }. Cached; serves stale data if NDW is briefly
// unreachable so the layer doesn't blink out.
export async function getTraffic() {
  if (cache.points && Date.now() - cache.ts < TTL) return { generatedAt: cache.ts, points: cache.points };
  try {
    const all = [];
    for (const feed of FEEDS) {
      try { all.push(...await fetchFeed(feed)); } catch (e) { /* one feed down shouldn't sink the rest */ }
    }
    if (!all.length && cache.points && Date.now() - cache.ts < STALE_MAX) {
      return { generatedAt: cache.ts, points: cache.points, stale: true };
    }
    cache.ts = Date.now();
    cache.points = all.slice(0, MAX_POINTS);
    return { generatedAt: cache.ts, points: cache.points };
  } catch (e) {
    if (cache.points && Date.now() - cache.ts < STALE_MAX) return { generatedAt: cache.ts, points: cache.points, stale: true };
    throw e;
  }
}
