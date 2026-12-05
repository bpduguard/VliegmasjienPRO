import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDetections, recentDetectionList, dropDetectState } from '../server/detect.js';

const DESCENT_ONLY = { detections: {
  enabled: true, notify: false, emergencyDescent: true, squawk: false, integrity: false,
  orbit: false, rarity: false, survey: false, goAround: false
} };
const descents = (hex) => recentDetectionList().filter((d) => d.hex === hex && d.type === 'descent');
const T0 = 1_000_000_000_000;

// Poll every 2 s. `altAt(t)` is the true altitude; `gaps` are [from, to] ms ranges
// (relative to T0) where nothing is received, so alt_baro freezes and `seen` grows.
function fly(hex, altAt, durMs, gaps = []) {
  dropDetectState(hex);
  let lastHeard = 0, alt = altAt(0);
  for (let t = 0; t <= durMs; t += 2000) {
    if (!gaps.some(([a, b]) => t >= a && t < b)) { lastHeard = t; alt = Math.round(altAt(t) / 25) * 25; }
    runDetections({ hex, flight: 'TEST1', alt_baro: alt, onGround: false, baro_rate: null,
      seen: (t - lastHeard) / 1000 }, DESCENT_ONLY, T0 + t);
  }
  return descents(hex);
}

test('descent: a normal ~3400 fpm descent with a 22 s reception gap does not fire', () => {
  // FL248 -> FL180 at ~3400 fpm with the signal lost for 22 s along the way.
  const fired = fly('dd0001', (t) => 24800 - 3400 * (t / 60000), 120_000, [[16_000, 38_000]]);
  assert.equal(fired.length, 0);
});

test('descent: a brief 30 s speedbrake segment at 5000 fpm does not fire', () => {
  const fired = fly('dd0002', (t) => {
    const s = t / 60000;
    if (t < 30_000) return 30000 - 2000 * s;
    if (t < 60_000) return 29000 - 5000 * (s - 0.5);
    return 26500 - 2000 * (s - 1);
  }, 150_000);
  assert.equal(fired.length, 0);
});

test('descent: a sustained 6000 fpm descent from cruise fires', () => {
  const fired = fly('dd0003', (t) => 37000 - 6000 * (t / 60000), 120_000);
  assert.equal(fired.length, 1);
});

test('descent: a sustained descent with a reception gap still fires', () => {
  const fired = fly('dd0004', (t) => 37000 - 6000 * (t / 60000), 120_000, [[30_000, 50_000]]);
  assert.equal(fired.length, 1);
});

test('descent: one odd altitude then a reception gap does not fire (EWG6WM replay)', () => {
  // A normal ~3400 fpm descent; just before reception drops for ~16 s, one reply
  // reports a slightly different altitude and then the old value again. The old
  // detector re-stamped that value with the poll time, which moved the window's
  // start forward and turned the gap into a ~4300 fpm "emergency descent".
  const hex = 'dd0005';
  dropDetectState(hex);
  const norm = (t) => Math.round((24800 - 3400 * t / 60) / 25) * 25;
  let heard = 0;
  for (let t = 0; t <= 100; t += 2) {
    let alt = norm(t), fresh = true;
    if (t > 16 && t <= 20) alt = 24100;
    else if (t > 20 && t <= 22) alt = 24050;
    else if (t > 22 && t < 38) { alt = 24050; fresh = false; }
    if (fresh) heard = t;
    runDetections({ hex, flight: 'TEST1', alt_baro: alt, onGround: false, baro_rate: null, seen: t - heard },
      DESCENT_ONLY, T0 + t * 1000);
  }
  assert.equal(descents(hex).length, 0);
});
