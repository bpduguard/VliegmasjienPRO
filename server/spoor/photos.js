// A picture per rolling-stock type (AM08 Desiro, M6 double-deck coach, VIRM…),
// from the type's Wikipedia article. One batched request per type, cached for 30
// days (a miss for a day), so this costs a handful of requests per month.
// NS sends its own drawings per trainset; this fills in for Belgian trains and as
// a fallback.
import fs from 'node:fs';
import path from 'node:path';

const UA = 'SpoormasjienPRO (self-hosted train map; part of VliegmasjienPRO)';
const HIT_TTL = 30 * 86400000;
const MISS_TTL = 86400000;

// Normalized type → Dutch Wikipedia article titles to try, best first.
export const TYPE_ARTICLES = {
  AM08: ['AM 08', 'NMBS-type AM08'],
  AM96: ['AM 96'],
  AM86: ['AM 86'],
  AM80: ['AM 80'],
  AM75: ['AM 75'],
  AM62: ['AM 62'],
  AM41: ['NMBS-reeks 41', 'MW 41'],
  M6: ['M6 (rijtuig)', 'M6-rijtuig'],
  M7: ['M7 (rijtuig)', 'M7-rijtuig'],
  M5: ['M5 (rijtuig)'],
  M4: ['M4 (rijtuig)'],
  I11: ['I11 (rijtuig)', 'I11-rijtuig'],
  I10: ['I10 (rijtuig)'],
  HLE18: ['HLE 18'],
  HLE13: ['HLE 13'],
  HLE27: ['HLE 27'],
  HLE28: ['HLE 28'],
  HLE21: ['HLE 21'],
  ICNG: ['ICNG'],
  VIRM: ['VIRM'],
  SNG: ['Sprinter Nieuwe Generatie'],
  SLT: ['Sprinter Lighttrain'],
  FLIRT: ['Stadler FLIRT'],
  ICM: ['ICM (treinstel)', 'Koploper (treinstel)'],
  DDZ: ['DDZ (treinstel)'],
  ICE: ['ICE 3'],
  EST: ['Eurostar e320'],
  E320: ['Eurostar e320']
};

// "AM80M" → "AM80", "HLE18" → "HLE18", "M6BUH" → "M6", "Virm-6" → "VIRM", "SNG-3" → "SNG"
export function normalizeType(t) {
  const s = String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = /^(HLE\d+|AM\d+|MW\d+|[MI]\d+)/.exec(s);
  if (m) return m[1].replace(/^MW/, 'AM');
  const m2 = /^(ICNG|VIRM|SNG|SLT|FLIRT|ICM|DDZ|ICE|EST|E320)/.exec(s);
  return m2 ? m2[1] : s;
}

export function createPhotoLookup({ dataDir, fetchImpl = fetch }) {
  const file = path.join(dataDir, 'spoor-photos.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
  const pending = new Map();
  const save = () => { try { fs.writeFileSync(file, JSON.stringify(cache)); } catch { /* read-only */ } };

  async function resolve(type) {
    const titles = TYPE_ARTICLES[type];
    if (!titles) return null;
    const u = new URL('https://nl.wikipedia.org/w/api.php');
    u.search = new URLSearchParams({ action: 'query', format: 'json', redirects: '1', prop: 'pageimages|info', inprop: 'url', pithumbsize: '480', titles: titles.join('|') }).toString();
    const res = await fetchImpl(u, { headers: { 'user-agent': UA, accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const q = (await res.json())?.query || {};
    // map each asked title through normalization/redirects to the page we got
    const follow = (t) => {
      for (const n of q.normalized || []) if (n.from === t) t = n.to;
      for (const r of q.redirects || []) if (r.from === t) t = r.to;
      return t;
    };
    const pages = Object.values(q.pages || {});
    for (const t of titles) {
      const p = pages.find((x) => x.title === follow(t));
      const src = p?.thumbnail?.source;
      if (src && /^https:\/\//.test(src)) return { image: src, page: /^https:\/\//.test(p.fullurl || '') ? p.fullurl : '', title: p.title };
    }
    return null;
  }

  return async function photoFor(rawType, now = Date.now()) {
    const type = normalizeType(rawType);
    if (!TYPE_ARTICLES[type]) return null;
    const c = cache[type];
    if (c && now - c.ts < (c.hit ? HIT_TTL : MISS_TTL)) return c.hit || null;
    if (!pending.has(type)) {
      pending.set(type, resolve(type)
        .then((hit) => { cache[type] = { ts: now, hit }; save(); return hit; })
        .catch(() => c?.hit || null) // network trouble: keep an old hit, retry later
        .finally(() => pending.delete(type)));
    }
    return pending.get(type);
  };
}
