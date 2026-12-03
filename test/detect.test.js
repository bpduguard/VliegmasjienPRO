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
