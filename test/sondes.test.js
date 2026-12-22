import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSondes, normalizeTrack, estimateLanding, phaseOf, cellOf, validSerial, pauseMs } from '../server/sondes.js';

const f = (o) => ({ serial: 'W1234567', type: 'RS41', subtype: 'RS41-SGP', manufacturer: 'Vaisala', datetime: '2026-12-22T11:30:00.000Z', lat: 51.1, lon: 4.2, alt: 12345.6, vel_v: 5.12, vel_h: 20, heading: 90, temp: -55.23, humidity: 12.4, frequency: 403.5, uploader_callsign: 'SECRET', ...o });

test('balloons: one frame each, no volunteer callsigns, no broken positions', () => {
  const r = normalizeSondes({ W1234567: f(), X: f({ serial: 'X', lat: null }), Z: f({ serial: 'Z', lat: 0, lon: 0 }), Y: { '2026-12-22T11:00:00Z': f({ serial: 'Y', alt: 1 }), '2026-12-22T11:10:00Z': f({ serial: 'Y', alt: 2, temp: -273 }) } });
  assert.deepEqual(r.map((s) => s.serial), ['W1234567', 'Y']);
  assert.equal(r[0].alt, 12346); assert.equal(r[0].type, 'RS41-SGP'); assert.equal(r[1].alt, 2); assert.equal(r[1].temp, null);
  assert.ok(!JSON.stringify(r).includes('SECRET'));
  assert.deepEqual(normalizeSondes(null), []);
});

test('phase: up, down, floating, signal gone', () => {
  const now = Date.now();
  assert.equal(phaseOf({ ts: now, vs: 5 }, now), 'up');
  assert.equal(phaseOf({ ts: now, vs: -12 }, now), 'down');
  assert.equal(phaseOf({ ts: now, vs: 0.1 }, now), 'float');
  assert.equal(phaseOf({ ts: now - 20 * 60000, vs: -8 }, now), 'lost');
});

test('track is thinned but keeps its end', () => {
  const raw = { S1: {} };
  for (let i = 0; i < 1000; i++) raw.S1[`k${i}`] = f({ serial: 'S1', datetime: new Date(1e12 + i * 1000).toISOString(), alt: i });
  const t = normalizeTrack(raw, 'S1', 100);
  assert.ok(t.length <= 101); assert.equal(t.at(-1)[2], 999);
  assert.deepEqual(normalizeTrack({}, 'S1'), []);
});

test('a falling balloon drifts back down through the wind it measured on the way up', () => {
  const t = [], m = (v) => v / 111195;
  let lat = 51, lon = 4, h = 0, ts = 1e12;
  const add = (vs) => { t.push([lat, lon, h, ts]); h += vs * 30; ts += 30000; lat += m((h > 5000 ? 20 : 5) * 30); }; // wind to the north: 20 m/s high up, 5 below 5 km
  while (h < 10000) add(5);
  assert.equal(estimateLanding(t), null); // still climbing
  for (let i = 0; i < 10; i++) add(-10);
  const at = t.at(-1), p = estimateLanding(t);
  assert.equal(p.path.at(-1)[2], 0);
  const km = (p.land.lat - at[0]) * 111.195, min = (p.land.ts - at[3]) / 60000;
  // ~2.3 km of fast wind, then 5 km of slow wind, falling at ~8 slowing to ~6 m/s
  assert.ok(km > 8 && km < 11, `${km} km`); assert.ok(min > 13 && min < 18, `${min} min`);
  assert.ok(Math.abs(p.land.lon - 4) < 1e-6);
  assert.equal(estimateLanding([]), null);
});

test('a refusal is respected', () => {
  assert.equal(pauseMs(403), 3600000); assert.ok(pauseMs(429) >= 600000); assert.equal(pauseMs(500), 0);
});

test('the area asked for is coarse, and serials are checked', () => {
  assert.deepEqual(cellOf(51.03, 4.48), cellOf(52.9, 5.9));
  assert.deepEqual(cellOf(51.03, 4.48), { lat: 52.5, lon: 4.5 });
  assert.ok(validSerial('DFM-19012345')); assert.ok(!validSerial('a/../b')); assert.ok(!validSerial(''));
});
