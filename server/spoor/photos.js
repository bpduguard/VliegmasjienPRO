// A picture per rolling-stock type (AM08 Desiro, M6 double-deck coach, VIRM…),
// from the type's Wikipedia article. One batched request per type, cached for 30
// days (a miss for a day), so this costs a handful of requests per month.
// NS sends its own drawings per trainset; this fills in for Belgian trains and as
// a fallback.
import fs from 'node:fs';
import path from 'node:path';
import { STOCK, stockFamily } from './stockinfo.js';

const UA = 'SpoormasjienPRO (self-hosted train map; part of VliegmasjienPRO)';
const HIT_TTL = 30 * 86400000;
const MISS_TTL = 86400000;

// Type → Dutch Wikipedia article titles to try, best first (stockinfo.js).
export const normalizeType = stockFamily;
const articlesOf = (type) => (Object.hasOwn(STOCK, type) ? STOCK[type].articles : null);

export function createPhotoLookup({ dataDir, fetchImpl = fetch }) {
  const file = path.join(dataDir, 'spoor-photos.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
  const pending = new Map();
  const save = () => { try { fs.writeFileSync(file, JSON.stringify(cache)); } catch { /* read-only */ } };

  // One request for several types (Wikipedia takes 50 titles at once and limits
  // bursts): type → { image, page, title } or null when there is no photo.
  let quietUntil = 0;
  async function resolve(types) {
    if (Date.now() < quietUntil) throw new Error('Wikipedia asked to wait');
    const asked = types.map((type) => [type, articlesOf(type)]);
    const u = new URL('https://nl.wikipedia.org/w/api.php');
    u.search = new URLSearchParams({ action: 'query', format: 'json', redirects: '1', prop: 'pageimages|info', inprop: 'url', pithumbsize: '500', pilimit: '50', titles: [...new Set(asked.flatMap(([, t]) => t))].join('|') }).toString();
    const res = await fetchImpl(u, { headers: { 'user-agent': UA, accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (res.status === 429) { // too many requests: leave it alone for as long as asked
      quietUntil = Date.now() + Math.min(24 * 3600, Math.max(60, parseInt(res.headers?.get?.('retry-after'), 10) || 0)) * 1000;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const q = (await res.json())?.query || {};
    // map each asked title through normalization/redirects to the page we got
    const follow = (t) => {
      for (const n of q.normalized || []) if (n.from === t) t = n.to;
      for (const r of q.redirects || []) if (r.from === t) t = r.to;
      return t;
    };
    const pages = Object.values(q.pages || {});
    return new Map(asked.map(([type, titles]) => {
      for (const t of titles) {
        const p = pages.find((x) => x.title === follow(t));
        const src = p?.thumbnail?.source;
        if (src && /^https:\/\//.test(src)) return [type, { image: src, page: /^https:\/\//.test(p.fullurl || '') ? p.fullurl : '', title: p.title }];
      }
      return [type, null];
    }));
  }

  let last = Promise.resolve(); // one request at a time: Wikipedia limits bursts
  const queued = (types) => (last = last.catch(() => {}).then(() => resolve(types)));

  async function photoFor(rawType, now = Date.now()) {
    const type = normalizeType(rawType);
    if (!articlesOf(type)) return null;
    if (fresh(type, now)) return cache[type].hit || null;
    if (!pending.has(type)) ask([type], now);
    return pending.get(type);
  }
  const fresh = (type, now) => { const c = cache[type]; return !!c && now - c.ts < (c.hit ? HIT_TTL : MISS_TTL); };
  function ask(types, now) {
    const all = queued(types).then((got) => { for (const t of types) cache[t] = { ts: now, hit: got.get(t) }; save(); return got; });
    for (const t of types) {
      pending.set(t, all.then((got) => got.get(t))
        .catch(() => cache[t]?.hit || null) // network trouble: keep an old hit, retry later
        .finally(() => pending.delete(t)));
    }
  }
  // look up many types at once, without waiting (the Depot; there on the next visit)
  photoFor.warm = (rawTypes, now = Date.now()) => {
    const need = [...new Set(rawTypes.map(stockFamily))].filter((t) => articlesOf(t) && !fresh(t, now) && !pending.has(t));
    for (let i = 0; i < need.length; i += 15) ask(need.slice(i, i + 15), now);
  };
  // what is already known, without asking anyone
  photoFor.cached = (rawType) => cache[stockFamily(rawType)]?.hit || null;
  return photoFor;
}
