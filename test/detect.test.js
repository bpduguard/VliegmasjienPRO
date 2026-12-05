import { test } from 'node:test';
import assert from 'node:assert/strict';
import { _surveyVerdict } from '../server/detect.js';

test('_surveyVerdict: too few points → not a survey', () => {
  assert.deepEqual(_surveyVerdict([]), { isSurvey: false, legs: 0 });
  const few = Array.from({ length: 6 }, (_, i) => ({ lat: 52 + i * 0.01, lon: 5 }));
  assert.equal(_surveyVerdict(few).isSurvey, false);
});

test('_surveyVerdict: a straight line is not a parallel-leg grid', () => {
  // 20 colinear points heading north — one leg, never a grid
  const line = Array.from({ length: 20 }, (_, i) => ({ lat: 52 + i * 0.02, lon: 5 }));
  const v = _surveyVerdict(line);
  assert.equal(v.isSurvey, false);
  assert.ok(v.legs <= 1, `expected ≤1 leg, got ${v.legs}`);
});

test('_surveyVerdict: a lawnmower pattern yields several parallel legs', () => {
  // E-W legs (~6 km each) stepping north, connected by short N-S hops.
  const pts = [];
  const lat0 = 52.0, lon0 = 5.0;
  const dLon = 0.01;   // ~0.68 km/step at lat 52
  const stepsPerLeg = 10; // ~6.8 km leg
  const dLatBetweenLegs = 0.03; // ~3.3 km spacing
  for (let leg = 0; leg < 6; leg++) {
    const lat = lat0 + leg * dLatBetweenLegs;
    const eastbound = leg % 2 === 0;
    for (let s = 0; s <= stepsPerLeg; s++) {
      const lon = eastbound ? lon0 + s * dLon : lon0 + (stepsPerLeg - s) * dLon;
      pts.push({ lat, lon });
    }
  }
  const v = _surveyVerdict(pts);
  assert.ok(v.legs >= 4, `expected ≥4 legs, got ${v.legs}`);
});

// ── integrity: impossible-kinematics must use the position's own timestamp ───
import { runDetections, recentDetectionList, dropDetectState } from '../server/detect.js';

const INTEGRITY_ONLY = { detections: {
  enabled: true, notify: false, integrity: true, squawk: false, emergencyDescent: false,
  orbit: false, rarity: false, survey: false, goAround: false
} };
const KM_PER_DEG_LAT = 111.195;
// Fly north at `kt` knots; `posTs` is when the receiver actually heard the fix.
function fix(hex, t0, posTs, kt) {
  const km = (kt * 1.852) * ((posTs - t0) / 3600000);
  return { hex, flight: 'TEST1', lat: 51 + km / KM_PER_DEG_LAT, lon: 5, source: 'adsb', nic: 8, nacp: 9,
    gs: kt, posTs };
}
const jumps = (hex) => recentDetectionList().filter((d) => d.hex === hex && /Impossible/.test(d.title || ''));

test('integrity: a stale first fix (old seen_pos) is not reported as an impossible jump', () => {
  const hex = 'aa0001', t0 = 1_000_000_000_000;
  dropDetectState(hex);
  // First poll at t0+55s shows a position the receiver heard 55 s earlier (seen_pos 55).
  runDetections(fix(hex, t0, t0, 450), INTEGRITY_ONLY, t0 + 55_000);
  // Then fresh fixes every 5 s.
  for (let i = 1; i <= 5; i++) {
    const t = t0 + 55_000 + i * 5000;
    runDetections(fix(hex, t0, t, 450), INTEGRITY_ONLY, t);
  }
  assert.equal(jumps(hex).length, 0);
});

test('integrity: a real sustained > Mach 2 jump is still reported', () => {
  const hex = 'aa0002', t0 = 1_000_000_000_000;
  dropDetectState(hex);
  runDetections(fix(hex, t0, t0, 450), INTEGRITY_ONLY, t0);
  for (let i = 1; i <= 4; i++) {
    const t = t0 + i * 5000;
    runDetections(fix(hex, t0, t, 4000), INTEGRITY_ONLY, t); // 4000 kt
  }
  assert.ok(jumps(hex).length >= 1);
});
