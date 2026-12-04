import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFeed } from '../server/feedmonitor.js';

const TH = 3 * 60000; // 3 min threshold
const now = 1_000_000_000_000;
const fresh = now - 10_000;     // 10 s ago → online
const stale = now - 10 * 60000; // 10 min ago → offline

test('evaluateFeed: never been online → silent, state unchanged', () => {
  assert.deepEqual(evaluateFeed(null, now, TH, null), { online: null, event: null });
  assert.deepEqual(evaluateFeed(null, now, TH, true), { online: true, event: null });
});

test('evaluateFeed: baseline is established silently', () => {
  assert.deepEqual(evaluateFeed(fresh, now, TH, null), { online: true, event: null });
  assert.deepEqual(evaluateFeed(stale, now, TH, null), { online: false, event: null });
});

test('evaluateFeed: online → offline fires a "down" event once', () => {
  assert.deepEqual(evaluateFeed(stale, now, TH, true), { online: false, event: 'down' });
  // staying offline does not re-fire
  assert.deepEqual(evaluateFeed(stale, now, TH, false), { online: false, event: null });
});

test('evaluateFeed: offline → online fires an "up" event once', () => {
  assert.deepEqual(evaluateFeed(fresh, now, TH, false), { online: true, event: 'up' });
  // staying online does not re-fire
  assert.deepEqual(evaluateFeed(fresh, now, TH, true), { online: true, event: null });
});

test('evaluateFeed: exactly at the threshold is still online (strictly greater = offline)', () => {
  assert.deepEqual(evaluateFeed(now - TH, now, TH, true), { online: true, event: null });
  assert.deepEqual(evaluateFeed(now - TH - 1, now, TH, true), { online: false, event: 'down' });
});
