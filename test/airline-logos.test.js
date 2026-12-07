import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate the config store BEFORE importing (config.js reads DATA_DIR at import).
process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'vmp-logos-'));
const { saveConfig } = await import('../server/config.js');
const { getAirlineLogo } = await import('../server/airlinelogos.js');

// A >100-byte PNG stand-in so it clears the placeholder guard.
const PNG = Buffer.concat([
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
  Buffer.alloc(300)
]);

test('getAirlineLogo returns null while the feature is off', async () => {
  assert.equal(await getAirlineLogo('KLM'), null);
});

test('getAirlineLogo fetches, returns and disk-caches a logo once enabled', async () => {
  let hits = 0;
  const srv = http.createServer((q, s) => {
    hits++;
    if (/code=ZZZ/.test(q.url)) { s.statusCode = 404; return s.end('not found'); }
    s.setHeader('content-type', 'image/png'); s.end(PNG);
  });
  await new Promise((r) => srv.listen(0, r));
  process.env.AIRLINELOGO_TEST_URL = `http://127.0.0.1:${srv.address().port}/`;
  saveConfig({ airlineLogos: { enabled: true } });

  const a = await getAirlineLogo('KLM');
  assert.ok(a && Buffer.isBuffer(a.buf) && a.buf.length > 100, 'returns an image buffer');
  assert.match(a.ct, /^image\//);

  const b = await getAirlineLogo('KLM'); // served from the disk cache, no second fetch
  assert.ok(b && b.buf.length === a.buf.length);
  assert.equal(hits, 1, 'second call is served from cache');

  assert.equal(await getAirlineLogo('ZZZ'), null, 'a 404 (unknown airline) yields no logo');
  assert.equal(await getAirlineLogo('K'), null, 'a non-3-letter code is rejected without a fetch');

  delete process.env.AIRLINELOGO_TEST_URL;
  srv.close();
});
