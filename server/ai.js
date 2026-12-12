// Optional AI assistant. Opt-in and OFF by default. It talks only to a local LLM via
// Ollama (on the Pi or a LAN machine): no cloud provider, no API key. The browser
// only ever calls our /api/ai/ask, so the strict CSP (connect-src 'self') is unchanged.
//
// Privacy: we send the model a compact, DERIVED snapshot of the user's own
// flight data (live aircraft summary, today's stats, recent catches/anomalies) so
// it can answer questions about it. We deliberately DO NOT send the receiver's
// coordinates, the user's account details, or any secrets.
import { extFetch } from './enrich.js';
import { getConfig } from './config.js';

const MAX_Q = 1000;       // cap the question length
const MAX_TOKENS = 1024;  // cap the answer size
export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
export const DEFAULT_OLLAMA_MODEL = 'llama3.1';

// Validate the user-supplied Ollama URL (SSRF guard): http/https only, no
// credentials, no query/fragment. Returns the normalised base URL or null.
export function ollamaBase(raw) {
  let u;
  try { u = new URL(String(raw || DEFAULT_OLLAMA_URL).trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return u.toString().replace(/\/+$/, '');
}

// Build a compact, location-free context object from the app's own data.
export function buildContext({ live, status, statsToday, records, spotted, detections }) {
  const ac = (live || []).slice(0, 60).map((a) => ({
    cs: a.flight || a.registration || a.hex,
    type: a.type || null, cat: a.classification || null,
    altFt: a.alt ?? null, gsKt: a.gs ?? null, distKm: a.distKm ?? null,
    operator: a.operator || a.airline || null,
    squawk: a.squawk || null, emergency: a.emergency || false, onGround: !!a.onGround
  }));
  return {
    now: new Date().toISOString(),
    feed: { aircraftNow: status?.aircraftCount ?? ac.length, live: !!(status?.lastPollOk && Date.now() - status.lastPollOk < 60000) },
    aircraftNow: ac,
    last24h: statsToday ? {
      aircraft: statsToday.totals?.aircraft ?? null,
      sightings: statsToday.totals?.sightings ?? null,
      topTypes: (statsToday.topTypes || []).slice(0, 8),
      topAirlines: (statsToday.topAirlines || []).slice(0, 8),
      newTypes: (statsToday.firstSeen?.newTypes || []).slice(0, 10),
      newOperators: (statsToday.firstSeen?.newOperators || []).slice(0, 10)
    } : null,
    records: records ? { highest: records.highest, fastest: records.fastest, closest: records.closest, farthest: records.farthest } : null,
    recentCatches: (spotted || []).slice(0, 15).map((s) => ({ cs: s.callsign || s.registration || s.hex, reg: s.registration || null, maxAltFt: s.max_alt ?? null })),
    recentAnomalies: (detections || []).slice(0, 15).map((d) => ({ type: d.type, severity: d.severity, title: d.title }))
  };
}

const SYSTEM = [
  'You are the built-in assistant for VliegmasjienPRO, a self-hosted ADS-B flight tracker.',
  'Answer the user\'s question using ONLY the JSON context provided (the user\'s own live and recent flight data).',
  'Be concise and factual. If the context does not contain the answer, say so plainly rather than guessing.',
  'Units: altitudes are feet, speeds knots, distances km.'
].join(' ');

// Call the provider. Returns the answer text. Throws on configuration / API errors.
// `lang` ('en'|'nl') picks the reply language so it follows the UI.
export async function askAssistant(question, context, lang = 'en') {
  const cfg = getConfig().ai || {};
  if (!cfg.enabled) { const e = new Error('assistant disabled'); e.code = 'disabled'; throw e; }
  const q = String(question || '').slice(0, MAX_Q).trim();
  if (!q) { const e = new Error('empty question'); e.code = 'empty'; throw e; }

  const system = `${SYSTEM} Reply in ${lang === 'nl' ? 'Dutch' : 'English'}.`;
  const userContent = `Context (JSON):\n${JSON.stringify(context)}\n\nQUESTION: ${q}`;
  const base = ollamaBase(cfg.baseUrl);
  if (!base) { const e = new Error('invalid Ollama URL (use http:// or https://)'); e.code = 'config'; throw e; }
  let resp;
  try {
    resp = await extFetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: cfg.model || DEFAULT_OLLAMA_MODEL,
        stream: false,
        messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }],
        options: { num_predict: MAX_TOKENS }
      }),
      redirect: 'error',                   // never follow a redirect to another host
      signal: AbortSignal.timeout(120000)  // local models can be slow
    });
  } catch (err) {
    const e = new Error(`cannot reach Ollama at ${base} (${err.name === 'TimeoutError' ? 'timed out' : (err.code || err.cause?.code || err.message)})`);
    e.code = 'api'; throw e;
  }
  if (!resp.ok) {
    let detail = `Ollama HTTP ${resp.status}`;
    try { const j = await resp.json(); detail = j?.error || detail; } catch { /* keep status */ }
    const e = new Error(detail); e.code = 'api'; e.status = resp.status; throw e;
  }
  const j = await resp.json();
  return (j?.message?.content || '').trim() || '(no answer)';
}
