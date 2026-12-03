import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inQuietHours } from '../server/notify.js';

const at = (h, m = 0) => { const d = new Date(2026, 0, 1, h, m, 0); return d; };

test('inQuietHours: disabled → always false', () => {
  const cfg = { notifyQuietHours: { enabled: false, start: '23:00', end: '07:00' } };
  assert.equal(inQuietHours(cfg, at(2)), false);
});

test('inQuietHours: overnight window 23:00→07:00', () => {
  const cfg = { notifyQuietHours: { enabled: true, start: '23:00', end: '07:00' } };
  assert.equal(inQuietHours(cfg, at(23, 30)), true);  // late night
  assert.equal(inQuietHours(cfg, at(3)), true);       // early morning
  assert.equal(inQuietHours(cfg, at(6, 59)), true);   // just before end
  assert.equal(inQuietHours(cfg, at(7)), false);      // at end (exclusive)
  assert.equal(inQuietHours(cfg, at(12)), false);     // midday
  assert.equal(inQuietHours(cfg, at(22, 59)), false); // just before start
});

test('inQuietHours: same-day window 13:00→14:00', () => {
  const cfg = { notifyQuietHours: { enabled: true, start: '13:00', end: '14:00' } };
  assert.equal(inQuietHours(cfg, at(13, 30)), true);
  assert.equal(inQuietHours(cfg, at(12, 59)), false);
  assert.equal(inQuietHours(cfg, at(14)), false);
});

test('inQuietHours: equal start/end or malformed → false (no accidental all-day mute)', () => {
  assert.equal(inQuietHours({ notifyQuietHours: { enabled: true, start: '08:00', end: '08:00' } }, at(8)), false);
  assert.equal(inQuietHours({ notifyQuietHours: { enabled: true, start: 'x', end: 'y' } }, at(8)), false);
});
