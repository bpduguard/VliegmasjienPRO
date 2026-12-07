// Airline logos for the map labels + detail panel. DISPLAY-ONLY, fully server-side.
// Source: an open collection of ~900 airline logos keyed by ICAO code — exactly the
// 3-letter prefix our ADS-B callsigns already carry (KLM1454 -> KLM) — so no API key
// and no ICAO→IATA mapping are needed. Each logo is fetched once and cached to disk,
// so the upstream is hit a few hundred times total and the viewer's browser only ever
// talks to this app (never an external logo host). Airline logos are the trademarks
// of their airlines, shown only to identify flights.
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { extFetch } from './enrich.js';
import { getConfig, DATA_DIR } from './config.js';

const DEFAULT_BASE = 'https://raw.githubusercontent.com/sexym0nk3y/airline-logos/master/logos';
const LOGO_DIR = path.join(DATA_DIR, 'airline-logos');
// Some hosts reject non-browser clients; a plain browser UA carries no user data.
const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';

const missCache = new Map(); // icao -> ts of last "no logo", so unknowns aren't refetched constantly
const MISS_TTL = 24 * 3600 * 1000;

function sourceBase() {
  return getConfig().airlineLogos?.sourceUrl || process.env.AIRLINELOGO_BASE || DEFAULT_BASE;
}
function sourceUrl(code) {
  return process.env.AIRLINELOGO_TEST_URL
    ? `${process.env.AIRLINELOGO_TEST_URL}?code=${code}`
    : `${sourceBase()}/${code}.png`;
}

// Returns { buf, ct } for the airline's logo, or null (feature off, bad code, unknown
// logo, or a hiccup). Positive results are cached on disk; negatives in memory. Never throws.
export async function getAirlineLogo(icao) {
  if (!getConfig().airlineLogos?.enabled) return null;
  const code = String(icao || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 3) return null;
  const file = path.join(LOGO_DIR, `${code}.png`);
  try { if (existsSync(file)) return { buf: readFileSync(file), ct: 'image/png' }; } catch { /* re-fetch */ }
  const m = missCache.get(code);
  if (m && Date.now() - m < MISS_TTL) return null;
  try {
    const resp = await extFetch(sourceUrl(code), { signal: AbortSignal.timeout(10000), headers: { 'user-agent': BROWSER_UA } });
    if (!resp.ok) { missCache.set(code, Date.now()); return null; }
    const ct = resp.headers.get('content-type') || 'image/png';
    const buf = Buffer.from(await resp.arrayBuffer());
    if (!ct.startsWith('image/') || buf.length < 100) { missCache.set(code, Date.now()); return null; }
    try { mkdirSync(LOGO_DIR, { recursive: true }); writeFileSync(file, buf); } catch { /* cache is best-effort */ }
    return { buf, ct };
  } catch {
    return null;
  }
}

// Owner-only diagnostic: one fresh fetch (bypassing both caches) reporting what came back.
export async function debugAirlineLogo(icao) {
  const cfg = getConfig().airlineLogos || {};
  const code = String(icao || '').toUpperCase().replace(/[^A-Z]/g, '');
  const info = { icao: code, enabled: !!cfg.enabled, source: sourceBase() };
  if (!cfg.enabled) { info.result = 'feature is disabled in Settings'; return info; }
  if (code.length !== 3) { info.result = 'not a 3-letter ICAO code'; return info; }
  info.requestUrl = sourceUrl(code);
  try {
    const resp = await extFetch(info.requestUrl, { signal: AbortSignal.timeout(10000), headers: { 'user-agent': BROWSER_UA } });
    info.httpStatus = resp.status;
    info.contentType = resp.headers.get('content-type') || null;
    const buf = Buffer.from(await resp.arrayBuffer());
    info.bytes = buf.length;
    info.result = resp.status === 404 ? 'no logo for this airline (404) — hidden on the map'
      : !resp.ok ? `source HTTP ${resp.status}`
        : !(info.contentType || '').startsWith('image/') ? 'not an image response'
          : buf.length < 100 ? 'image too small (placeholder?)'
            : 'OK — a real logo was returned';
  } catch (e) {
    info.result = `fetch failed: ${e.name === 'TimeoutError' ? 'timed out' : (e.code || e.message)}`;
  }
  return info;
}
