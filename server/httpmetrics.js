// Lightweight, in-memory HTTP request timing — a safeguard to catch speed
// regressions over time without any external dependency. It records a duration
// histogram per (normalised) route and a counter of "slow" requests, and logs a
// line when a request crosses the slow threshold. Everything lives in memory and
// is exposed only through the already-gated GET /metrics endpoint.
//
// Privacy / safety: route labels are method + path with dynamic ids collapsed
// (no query strings, so secrets like ?token= are never recorded), label values
// are escaped, and the number of distinct routes is capped (extra ones fold into
// "other") so a crafted path can't blow up memory or metric cardinality.
import { performance } from 'node:perf_hooks';

const BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const MAX_ROUTES = 60;
// The per-request "[slow]" log line is opt-in (LOG_SLOW_REQUESTS=1) so it can't
// add log volume by default — the histogram + counter are always recorded and
// available via /metrics regardless.
const SLOW_LOG = /^(1|true|yes)$/i.test(process.env.LOG_SLOW_REQUESTS || '');
const SLOW_MS = Math.max(100, Number(process.env.SLOW_REQUEST_MS) || 1500);

const routes = new Map(); // label -> { buckets:number[], count, sum, max }
let slowTotal = 0;

function labelFor(req) {
  const p = req.path || '/';
  if (p === '/metrics') return 'GET /metrics';
  if (!p.startsWith('/api')) return 'static';
  const norm = p
    .replace(/\/[0-9a-fA-F]{6,}(?=\/|$)/g, '/:id') // hex idents (aircraft hex etc.)
    .replace(/\/\d+(?=\/|$)/g, '/:n');             // numeric ids
  return `${req.method} ${norm}`;
}

function recordFor(label) {
  let r = routes.get(label);
  if (r) return r;
  if (routes.size >= MAX_ROUTES) {
    r = routes.get('other');
    if (r) return r;
    label = 'other';
  }
  r = { buckets: new Array(BUCKETS.length).fill(0), count: 0, sum: 0, max: 0 };
  routes.set(label, r);
  return r;
}

// Express middleware. Place first so it measures the full handling time.
export function httpTimer(req, res, next) {
  // Skip the SSE stream: it's a long-lived connection whose "finish" fires only
  // on disconnect, which would record hours-long samples and spam the slow log.
  if (req.path === '/api/stream') return next();
  const start = performance.now();
  res.on('finish', () => {
    const ms = performance.now() - start;
    const s = ms / 1000;
    const r = recordFor(labelFor(req));
    r.count++; r.sum += s; if (ms > r.max) r.max = ms;
    for (let i = 0; i < BUCKETS.length; i++) if (s <= BUCKETS[i]) r.buckets[i]++;
    if (ms >= SLOW_MS) {
      slowTotal++;
      // req.path (not originalUrl) so query strings — including ?token= — never hit the log.
      if (SLOW_LOG) console.warn(`[slow] ${req.method} ${req.path} ${ms.toFixed(0)}ms -> ${res.statusCode}`);
    }
  });
  next();
}

const esc = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

// Returns Prometheus text-format lines (no trailing newline) for GET /metrics.
export function renderHttpMetrics() {
  const lines = [
    '# HELP vmp_http_request_duration_seconds HTTP request duration in seconds by route',
    '# TYPE vmp_http_request_duration_seconds histogram'
  ];
  for (const [label, r] of routes) {
    const l = esc(label);
    for (let i = 0; i < BUCKETS.length; i++) {
      lines.push(`vmp_http_request_duration_seconds_bucket{route="${l}",le="${BUCKETS[i]}"} ${r.buckets[i]}`);
    }
    lines.push(`vmp_http_request_duration_seconds_bucket{route="${l}",le="+Inf"} ${r.count}`);
    lines.push(`vmp_http_request_duration_seconds_count{route="${l}"} ${r.count}`);
    lines.push(`vmp_http_request_duration_seconds_sum{route="${l}"} ${r.sum.toFixed(6)}`);
  }
  lines.push(
    '# HELP vmp_http_slow_requests_total Requests slower than the slow threshold',
    '# TYPE vmp_http_slow_requests_total counter',
    `vmp_http_slow_requests_total ${slowTotal}`
  );
  return lines;
}
