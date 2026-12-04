import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { httpTimer, renderHttpMetrics } from '../server/httpmetrics.js';

// Drive the real middleware with a fake req/res, then emit 'finish' so the
// recorded sample lands exactly as it would for a real request.
function hit(method, p, status = 200) {
  return new Promise((resolve) => {
    const req = { method, path: p };
    const res = new EventEmitter();
    res.statusCode = status;
    httpTimer(req, res, () => {});
    setImmediate(() => { res.emit('finish'); resolve(); });
  });
}

test('records a request and renders a histogram, count, sum and slow counter', async () => {
  await hit('GET', '/api/stats');
  const out = renderHttpMetrics().join('\n');
  assert.match(out, /vmp_http_request_duration_seconds_bucket\{route="GET \/api\/stats",le="\+Inf"\} \d+/);
  assert.match(out, /vmp_http_request_duration_seconds_count\{route="GET \/api\/stats"\} [1-9]/);
  assert.match(out, /vmp_http_request_duration_seconds_sum\{route="GET \/api\/stats"\} [0-9.]+/);
  assert.match(out, /vmp_http_slow_requests_total \d+/);
});

test('collapses dynamic ids (hex + numeric) so cardinality stays bounded', async () => {
  await hit('GET', '/api/aircraft/a1b2c3/note');
  await hit('PUT', '/api/aircraft/ddee99/note');
  await hit('GET', '/api/replay/42/frame');
  const out = renderHttpMetrics().join('\n');
  assert.match(out, /route="GET \/api\/aircraft\/:id\/note"/);
  assert.match(out, /route="PUT \/api\/aircraft\/:id\/note"/);
  assert.match(out, /route="GET \/api\/replay\/:n\/frame"/);
  assert.doesNotMatch(out, /a1b2c3|ddee99/);
});

test('non-api paths fold into a single "static" label', async () => {
  await hit('GET', '/index.html');
  await hit('GET', '/js/app.js');
  const out = renderHttpMetrics().join('\n');
  assert.match(out, /route="static"/);
  assert.doesNotMatch(out, /route="GET \/index\.html"/);
});

test('the long-lived SSE stream is never timed', async () => {
  await hit('GET', '/api/stream');
  const out = renderHttpMetrics().join('\n');
  assert.doesNotMatch(out, /route="GET \/api\/stream"/);
});

test('histogram buckets are monotonically cumulative and bounded by +Inf/count', async () => {
  await hit('GET', '/api/spotted');
  await hit('GET', '/api/spotted');
  const lines = renderHttpMetrics();
  const bucketVals = lines
    .filter((l) => l.startsWith('vmp_http_request_duration_seconds_bucket{route="GET /api/spotted"'))
    .map((l) => Number(l.trim().split(' ').pop()));
  const count = Number(lines.find((l) => l.startsWith('vmp_http_request_duration_seconds_count{route="GET /api/spotted"')).split(' ').pop());
  for (let i = 1; i < bucketVals.length; i++) assert.ok(bucketVals[i] >= bucketVals[i - 1], 'cumulative');
  assert.equal(bucketVals.at(-1), count, '+Inf bucket equals total count');
});

test('label values are escaped (no raw quotes break the exposition format)', async () => {
  await hit('GET', '/api/x"y');
  const out = renderHttpMetrics().join('\n');
  assert.match(out, /route="GET \/api\/x\\"y"/);
});
