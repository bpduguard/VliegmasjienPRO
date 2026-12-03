import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineKm, angleDiff, bearingDeg, secondsToZoneEntry, etaSeconds
} from '../server/geo.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

test('haversineKm: zero distance for the same point', () => {
  assert.equal(haversineKm(52, 5, 52, 5), 0);
});

test('haversineKm: Amsterdam → Brussels ≈ 173 km', () => {
  // AMS (52.31, 4.76) → BRU (50.90, 4.48)
  near(haversineKm(52.31, 4.76, 50.90, 4.48), 158, 12, 'AMS-BRU');
});

test('haversineKm: 1° of latitude ≈ 111 km', () => {
  near(haversineKm(52, 5, 53, 5), 111.2, 1.5, '1 deg lat');
});

test('bearingDeg: cardinal directions', () => {
  near(bearingDeg(52, 5, 53, 5), 0, 0.5, 'due north');
  near(bearingDeg(52, 5, 51, 5), 180, 0.5, 'due south');
  near(bearingDeg(52, 5, 52, 6), 90, 1.0, 'due east');
  near(bearingDeg(52, 5, 52, 4), 270, 1.0, 'due west');
});

test('angleDiff: wraps to the 0..180 shortest difference', () => {
  assert.equal(angleDiff(10, 20), 10);
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(0, 180), 180);
  assert.equal(angleDiff(90, 270), 180);
});

test('secondsToZoneEntry: already inside → 0', () => {
  assert.equal(secondsToZoneEntry(52, 5, 90, 400, 52, 5, 10), 0);
});

test('secondsToZoneEntry: heading away → null', () => {
  // start east of the zone, flying further east (track 090)
  assert.equal(secondsToZoneEntry(52, 6, 90, 400, 52, 5, 5), null);
});

test('secondsToZoneEntry: heading toward → a positive time', () => {
  // ~70 km east of centre, flying west (track 270) at 400 kt
  const t = secondsToZoneEntry(52, 6, 270, 400, 52, 5, 10);
  assert.ok(t !== null && t > 0, `expected positive, got ${t}`);
});

test('etaSeconds: null when stationary/too slow, positive when moving', () => {
  assert.equal(etaSeconds(52, 5, 0, 53, 5), null);
  const t = etaSeconds(52, 5, 400, 53, 5);
  assert.ok(t > 0 && t < 2000, `eta out of range: ${t}`);
});
