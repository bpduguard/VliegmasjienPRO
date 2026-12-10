// Optional AI assistant. Opt-in and OFF by default. The user supplies their own
// API key (stored server-side, masked in /api/config, never sent to the browser).
// The browser only ever calls our /api/ai/ask — the key and the upstream provider
// are never exposed, and the strict CSP (connect-src 'self') is unchanged.
//
// Privacy: we send the provider a compact, DERIVED snapshot of the user's own
// flight data (live aircraft summary, today's stats, recent catches/anomalies) so
// it can answer questions about it. We deliberately DO NOT send the receiver's
// coordinates, the user's account details, or any secrets.
import { extFetch } from './enrich.js';
import { getConfig } from './config.js';

const ANTHROPIC_BASE = (process.env.ANTHROPIC_BASE || 'https://api.anthropic.com').replace(/\/$/, '');
const MAX_Q = 1000;       // cap the question length
const MAX_TOKENS = 1024;  // cap the answer size (and cost)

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
  const provider = cfg.provider === 'ollama' ? 'ollama' : 'anthropic';

  // ── Local LLM via Ollama (no API key; runs on the Pi or a LAN machine) ──
  if (provider === 'ollama') {
    const base = (cfg.baseUrl || 'http://localhost:11434').replace(/\/$/, '');
    let resp;
    try {
      resp = await extFetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: cfg.model || 'llama3.1',
          stream: false,
          messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }],
          options: { num_predict: MAX_TOKENS }
        }),
        signal: AbortSignal.timeout(120000) // local models can be slow
      });
    } catch (err) {
      const e = new Error(`cannot reach Ollama at ${base} (${err.name === 'TimeoutError' ? 'timed out' : (err.code || err.message)})`);
      e.code = 'api'; throw e;
    }
    if (!resp.ok) {
      let detail = `Ollama HTTP ${resp.status}`;
      try { const j = await resp.json(); detail = j?.error || detail; } catch { /* keep status */ }
      const e = new Error(detail); e.code = 'api'; e.status = resp.status; throw e;
    }
    const j = await resp.json();
    return (j?.message?.content || '').trim() || '(geen antwoord)';
  }

  // ── Anthropic Messages API (bring-your-own key) ──
  if (!cfg.apiKey) { const e = new Error('no API key configured'); e.code = 'no_key'; throw e; }
  const body = {
    model: cfg.model || 'claude-3-5-haiku-latest',
    max_tokens: MAX_TOKENS,
    system,
    messages: [{ role: 'user', content: userContent }]
  };
  const resp = await extFetch(`${ANTHROPIC_BASE}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000)
  });
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try { const j = await resp.json(); detail = j?.error?.message || detail; } catch { /* keep status */ }
    const e = new Error(detail); e.code = 'api'; e.status = resp.status; throw e;
  }
  const j = await resp.json();
  const text = Array.isArray(j?.content) ? j.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim() : '';
  return text || '(geen antwoord)';
}
