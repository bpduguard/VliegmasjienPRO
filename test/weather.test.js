import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weatherWarnings, activityForecast } from '../server/weather.js';

// --- weatherWarnings -------------------------------------------------------
function dailyDay(date, over = {}) {
  return {
    date, code: 1, tmax: 18, tmin: 8, appMax: 18, appMin: 8,
    precip: 0, precipProb: 10, precipHours: 0, snow: 0,
    windMax: 15, gustMax: 25, windDir: 220, uvMax: 3,
    sunrise: `${date}T07:00`, sunset: `${date}T20:00`, ...over
  };
}

test('weatherWarnings: calm day → no warnings', () => {
  const f = { daily: [dailyDay('2026-07-01')] };
  assert.deepEqual(weatherWarnings(f, '2026-07-01'), []);
});

test('weatherWarnings: extreme heat is flagged severe', () => {
  const f = { daily: [dailyDay('2026-07-01', { appMax: 41, tmax: 39 })] };
  const w = weatherWarnings(f, '2026-07-01');
  const heat = w.find((x) => x.kind === 'heat');
  assert.ok(heat, 'heat warning present');
  assert.equal(heat.level, 'severe');
});

test('weatherWarnings: thunderstorm code triggers a storm warning', () => {
  const f = { daily: [dailyDay('2026-07-01', { code: 95 })] };
  assert.ok(weatherWarnings(f, '2026-07-01').some((x) => x.kind === 'storm'));
});

test('weatherWarnings: past days are ignored', () => {
  const f = { daily: [dailyDay('2026-06-30', { appMax: 41 }), dailyDay('2026-07-01')] };
  assert.deepEqual(weatherWarnings(f, '2026-07-01'), []);
});

// --- activityForecast ------------------------------------------------------
const OFFSET = 7200; // +2h
function buildHours(dateStr, mk) {
  const hourly = [];
  for (let hr = 0; hr < 24; hr++) {
    const isDay = hr >= 7 && hr <= 20 ? 1 : 0;
    hourly.push({ time: `${dateStr}T${String(hr).padStart(2, '0')}:00`, isDay, ...mk(hr, isDay) });
  }
  return hourly;
}
// nowMs anchored to 06:00 local so every window is still ahead
const todayStr = '2026-09-05';
const nowMs = Date.parse(`${todayStr}T06:00:00Z`) - OFFSET * 1000;

test('activityForecast: calm clear day → everything scores well', () => {
  const hourly = buildHours(todayStr, (hr, isDay) => ({
    temp: isDay ? 20 : 12, feels: isDay ? 20 : 12, dewPoint: 9,
    precipProb: 0, precip: 0, code: 0, windKmh: 6, gustKmh: 10,
    cloud: isDay ? 15 : 5, humidity: 55
  }));
  const acts = activityForecast({ utcOffsetSeconds: OFFSET, hourly }, nowMs);
  assert.equal(acts.length, 4);
  const drone = acts.find((a) => a.key === 'drone');
  const star = acts.find((a) => a.key === 'stargazing');
  const bbq = acts.find((a) => a.key === 'bbq');
  assert.ok(drone.score >= 75, `drone ${drone.score}`);
  assert.ok(star.score >= 70, `stargazing ${star.score}`);
  assert.equal(bbq.bestTime, null, 'bbq shows a window, not a time');
  assert.equal(bbq.window, 'This evening');
});

test('activityForecast: windy + rainy + cloudy → poor scores with reasons', () => {
  const hourly = buildHours(todayStr, (hr, isDay) => ({
    temp: isDay ? 16 : 11, feels: isDay ? 15 : 10, dewPoint: 10,
    precipProb: 80, precip: 2, code: 61, windKmh: 35, gustKmh: 55,
    cloud: 95, humidity: 90
  }));
  const acts = activityForecast({ utcOffsetSeconds: OFFSET, hourly }, nowMs);
  assert.ok(acts.find((a) => a.key === 'biking').score < 35, 'biking poor');
  assert.ok(acts.find((a) => a.key === 'stargazing').score < 35, 'stargazing poor');
  assert.ok(/./.test(acts.find((a) => a.key === 'drone').reason), 'drone has a reason');
});

test('activityForecast: empty hourly → empty list', () => {
  assert.deepEqual(activityForecast({ utcOffsetSeconds: 0, hourly: [] }, nowMs), []);
});
