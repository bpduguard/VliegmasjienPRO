// Airline logos for the map labels, via the Airhex logos API (the same source
// RadarBox/FlightAware-style trackers use). DISPLAY-ONLY and fully server-side:
//   • the owner supplies their own Airhex API key (Settings), stored masked,
//     never sent to the browser — the browser only ever hits /api/airline-logo;
//   • logos are fetched once per airline and cached, so Airhex sees very few
//     requests and the viewer's browser never talks to an external logo CDN.
// Airhex keys logos by IATA code; ADS-B callsigns carry the ICAO airline prefix
// (e.g. KLM1454 -> KLM), so we map ICAO -> IATA from a bundled table (OpenFlights).
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { extFetch } from './enrich.js';
import { getConfig } from './config.js';

const __dir = path.dirname(fileURLToPath(import.meta.url));
let ICAO_IATA = {};
try { ICAO_IATA = JSON.parse(readFileSync(path.join(__dir, 'airline-iata.json'), 'utf8')); }
catch { ICAO_IATA = {}; }

export function iataForIcao(icao) {
  return ICAO_IATA[String(icao || '').toUpperCase()] || null;
}

// Pixel size requested per logo type (square / rectangular / tail). Rendered small
// in the label, so a modest, retina-friendly size is plenty.
const SIZES = { s: [72, 72], r: [300, 100], t: [72, 72] };

// Airhex serves logos to websites and tends to reject non-browser clients (401 +
// a watermarked image). Request logos with a plain browser User-Agent — it carries
// no user data, it's just what a logo CDN expects.
const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';

function airhexUrl(iata, type, apikey) {
  const [w, h] = SIZES[type] || SIZES.s;
  // Exactly Airhex's documented scheme: md5(code_w_h_type_apikey), hex, as md5apikey.
  const md5 = crypto.createHash('md5').update(`${iata}_${w}_${h}_${type}_${apikey}`).digest('hex');
  return `https://content.airhex.com/content/logos/airlines_${iata}_${w}_${h}_${type}.png?md5apikey=${md5}`;
}

// iata+type -> { ts, buf, ct } (a logo) | { ts, miss: true } (no logo / error)
const cache = new Map();
const TTL_OK = 30 * 24 * 3600 * 1000; // logos are stable: keep 30 days
const TTL_MISS = 24 * 3600 * 1000;    // retry an unknown/failed one daily

// Returns { buf, ct } for the airline's logo, or null (feature off, no key, no
// IATA mapping, unknown logo, or a provider hiccup). Never throws.
export async function getAirlineLogo(icao) {
  const cfg = getConfig().airlineLogos || {};
  if (!cfg.enabled || !cfg.apiKey) return null;
  const iata = iataForIcao(icao);
  if (!iata) return null;
  const type = SIZES[cfg.type] ? cfg.type : 's';
  const key = `${iata}:${type}`;
  const hit = cache.get(key);
  if (hit) {
    if (hit.miss && Date.now() - hit.ts < TTL_MISS) return null;
    if (hit.buf && Date.now() - hit.ts < TTL_OK) return { buf: hit.buf, ct: hit.ct };
  }
  try {
    const url = process.env.AIRLINELOGO_TEST_URL
      ? `${process.env.AIRLINELOGO_TEST_URL}?iata=${iata}&type=${type}`
      : airhexUrl(iata, type, cfg.apiKey);
    const resp = await extFetch(url, { signal: AbortSignal.timeout(10000), headers: { 'user-agent': BROWSER_UA } });
    if (!resp.ok) { cache.set(key, { ts: Date.now(), miss: true }); return null; }
    const ct = resp.headers.get('content-type') || 'image/png';
    const buf = Buffer.from(await resp.arrayBuffer());
    // Guard against a non-image or an empty/placeholder response.
    if (!ct.startsWith('image/') || buf.length < 100) {
      cache.set(key, { ts: Date.now(), miss: true });
      return null;
    }
    cache.set(key, { ts: Date.now(), buf, ct });
    if (cache.size > 2000) { const k = cache.keys().next().value; cache.delete(k); }
    return { buf, ct };
  } catch {
    if (hit?.buf) return { buf: hit.buf, ct: hit.ct }; // serve stale through a hiccup
    return null;
  }
}

// Owner-only diagnostic: do ONE fresh Airhex fetch (bypassing the cache) and report
// exactly what came back, so a "no logo" can be pinned down. The API key is redacted.
export async function debugAirlineLogo(icao, opts = {}) {
  const cfg = getConfig().airlineLogos || {};
  const code = String(icao || '').toUpperCase();
  const iata = iataForIcao(code);
  const type = SIZES[cfg.type] ? cfg.type : 's';
  const info = { icao: code, enabled: !!cfg.enabled, hasKey: !!cfg.apiKey, iata, type };
  if (!cfg.enabled) { info.result = 'feature is disabled in Settings'; return info; }
  if (!cfg.apiKey) { info.result = 'no API key configured'; return info; }
  if (!iata) { info.result = 'no ICAO→IATA mapping for this code'; return info; }
  const realUrl = airhexUrl(iata, type, cfg.apiKey);
  info.requestUrl = opts.full ? realUrl : realUrl.replace(/md5apikey=[0-9a-f]+/, 'md5apikey=<redacted>');
  // Try the same request with both User-Agents so we can tell a UA block from a
  // bad key: if the browser UA succeeds and the default one 401s, it was the UA.
  async function probe(ua) {
    try {
      const resp = await extFetch(process.env.AIRLINELOGO_TEST_URL || realUrl, {
        signal: AbortSignal.timeout(10000), headers: ua ? { 'user-agent': ua } : {}
      });
      const buf = Buffer.from(await resp.arrayBuffer());
      const ct = resp.headers.get('content-type') || null;
      return { status: resp.status, contentType: ct, bytes: buf.length };
    } catch (e) {
      return { error: e.name === 'TimeoutError' ? 'timed out' : (e.code || e.message) };
    }
  }
  info.withBrowserUA = await probe(BROWSER_UA);
  info.withDefaultUA = await probe(null);
  const b = info.withBrowserUA;
  info.result = b.error ? `fetch failed: ${b.error}`
    : b.status === 200 && (b.contentType || '').startsWith('image/') && b.bytes >= 100
      ? 'OK — a real logo was returned (browser UA)'
      : b.status === 401 ? '401 from Airhex — key/signature rejected (watermarked image)'
        : `Airhex HTTP ${b.status}`;
  return info;
}
