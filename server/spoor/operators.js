// Who runs a train: one key per operator, its name, the colours of the fallback
// badge and the file name of its logo on Wikimedia Commons. The logos are fetched
// once, cached on disk in DATA_DIR/spoor-logos and served by this app, so the
// browser never talks to a logo host. The logos are trademarks of the operators,
// shown only to identify their trains.
import fs from 'node:fs';
import path from 'node:path';

export const OPERATORS = {
  ns: { name: 'NS', short: 'NS', bg: '#ffc917', fg: '#003082', logo: 'Nederlandse Spoorwegen logo.svg' },
  nmbs: { name: 'NMBS/SNCB', short: 'B', bg: '#0069b4', fg: '#ffffff', logo: 'SNCB logo.svg' },
  arriva: { name: 'Arriva', short: 'arriva', bg: '#00a9b5', fg: '#ffffff', logo: 'Arriva Group logo.svg' },
  keolis: { name: 'Keolis', short: 'keolis', bg: '#00305e', fg: '#ffffff', logo: 'Keolis 2017 logo.svg' },
  qbuzz: { name: 'Qbuzz', short: 'qbuzz', bg: '#e5007d', fg: '#ffffff', logo: 'Qbuzz logo.svg' },
  eurostar: { name: 'Eurostar', short: 'e★', bg: '#00286a', fg: '#ffffff', logo: 'Eurostar logo (2023).svg' },
  db: { name: 'DB', short: 'DB', bg: '#ffffff', fg: '#ec0016', logo: 'Logo Deutsche Bahn.svg' },
  eurobahn: { name: 'eurobahn', short: 'eurob.', bg: '#004f9f', fg: '#ffffff', logo: 'Logo Eurobahn.svg' },
  sleeper: { name: 'European Sleeper', short: 'ES', bg: '#1c1f3b', fg: '#ffffff', logo: 'European Sleeper Logo.svg' },
  govolta: { name: 'GoVolta', short: 'GoVolta', bg: '#ffffff', fg: '#111827', logo: 'GoVolta logo.svg' },
  vias: { name: 'VIAS', short: 'VIAS', bg: '#e2001a', fg: '#ffffff' },
  oebb: { name: 'ÖBB Nightjet', short: 'NJ', bg: '#1b2a5c', fg: '#ffffff' },
  sncf: { name: 'SNCF', short: 'SNCF', bg: '#82368c', fg: '#ffffff' }
};

// The operator as the NS Virtual Train API names it: "NS", "R-net NS", "NS Int",
// "RRReis A(rriva)", "Blauwnet K(eolis)", "R-net Qb(uzz)", "Eu Sleeper"…
const NS_NAMES = [[/sleeper/i, 'sleeper'], [/govolta/i, 'govolta'], [/eurobahn/i, 'eurobahn'], [/^vias/i, 'vias'], [/^db/i, 'db'], [/nmbs|sncb/i, 'nmbs'],
  [/arriva|\bA$/, 'arriva'], [/keolis|\bK$/, 'keolis'], [/qbuzz|\bQb$/, 'qbuzz'], [/\bNS\b/, 'ns']];
export const operatorFromNs = (name) => NS_NAMES.find(([re]) => re.test(String(name || '').trim()))?.[1] || null;

// Trains of other companies are recognised by their category or rolling stock.
export function operatorFor({ country, category = '', stock = '', nsName = '' }) {
  const c = String(category).toUpperCase(), s = String(stock).toUpperCase();
  if (/^(EUR|EST|THA)/.test(c) || /^(EUROSTAR|TGV PB|E320)/.test(s)) return 'eurostar';
  if (c === 'ICE' || /^ICE/.test(s)) return 'db';
  if (/^NJ/.test(c) || /^NIGHT ?JET/.test(s)) return 'oebb';
  if (c === 'ES') return 'sleeper';
  if (c === 'TGV') return 'sncf';
  const named = operatorFromNs(nsName);
  if (named) return named;
  if (/^ARR/.test(c)) return 'arriva';
  if (/^(BLN|KEO)/.test(c)) return 'keolis';
  if (/^QBZ/.test(c)) return 'qbuzz';
  return country === 'BE' ? 'nmbs' : country === 'NL' && /^(IC|ICD|SPR)$/.test(c) ? 'ns' : null;
}

const UA = 'SpoormasjienPRO (self-hosted train map; part of VliegmasjienPRO)';
const RETRY_MS = 3600 * 1000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

// logo(key) → PNG buffer, or null (unknown operator, no logo, or the host is down).
export function createLogoStore({ dataDir, fetchImpl = fetch, now = () => Date.now() }) {
  const dir = path.join(dataDir, 'spoor-logos');
  const mem = new Map(), missed = new Map(), pending = new Map();
  async function load(key) {
    const file = path.join(dir, `${key}.png`);
    try { const b = fs.readFileSync(file); mem.set(key, b); return b; } catch { /* not yet */ }
    // Special:FilePath answers with redirects inside Wikimedia: follow those only
    let url = new URL(`https://nl.wikipedia.org/wiki/Special:FilePath/${encodeURIComponent(OPERATORS[key].logo)}?width=120`);
    for (let hop = 0; hop < 5; hop++) {
      const res = await fetchImpl(url, { headers: { 'user-agent': UA, accept: 'image/png' }, redirect: 'manual', signal: AbortSignal.timeout(10000) });
      if (res.status >= 300 && res.status < 400) {
        url = new URL(res.headers.get('location') || '', url);
        if (url.protocol !== 'https:' || !/(^|\.)(wikipedia|wikimedia)\.org$/.test(url.hostname)) throw new Error('unexpected redirect');
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const b = Buffer.from(await res.arrayBuffer());
      if (b.length > 300000 || !b.subarray(0, 4).equals(PNG)) throw new Error('not a PNG');
      mem.set(key, b);
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, b); } catch { /* memory only */ }
      return b;
    }
    throw new Error('too many redirects');
  }
  return async function logo(key) {
    if (!Object.hasOwn(OPERATORS, key) || !OPERATORS[key].logo) return null;
    if (mem.has(key)) return mem.get(key);
    if (now() - (missed.get(key) ?? -Infinity) < RETRY_MS) return null;
    if (!pending.has(key)) pending.set(key, load(key).catch(() => { missed.set(key, now()); return null; }).finally(() => pending.delete(key)));
    return pending.get(key);
  };
}
