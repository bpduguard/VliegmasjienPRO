import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookAngle, separation, ahead, predictPass, geomRatio, altitudeM } from '../server/lookup.js';
import { bearingDeg } from '../server/geo.js';
import { sunAzEl, moonAzEl } from '../server/skywatch.js';

const HOME = { lat: 51, lon: 4.5, h: 45 };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b}`);

test('look angle: overhead, north, east and the drop of the horizon', () => {
  near(lookAngle(HOME, 51, 4.5, 10045).el, 90, 0.01);
  near(lookAngle(HOME, 51, 4.5, 10045).km, 10, 0.001);
  const n = lookAngle(HOME, 51.0899, 4.5, 10045); // ~10 km north, 10 km up
  near(separation({ az: n.az, el: 0 }, { az: 0, el: 0 }), 0, 0.01); near(n.el, 45, 0.2);
  near(lookAngle(HOME, 51, 4.6427, 10045).az, 90, 0.1);
  assert.ok(lookAngle(HOME, 55, 4.5, 10000).el < 0); // 445 km away: under the horizon
});

test('separation and flying straight on', () => {
  near(separation({ az: 10, el: 40 }, { az: 10, el: 41 }), 1, 1e-6);
  near(separation({ az: 0, el: 60 }, { az: 1, el: 60 }), 0.5, 0.001);
  const p = ahead(51, 4.5, 90, 10000);
  near(p.lon, 4.6429, 0.0005); near(p.lat, 51, 0.001);
});

test('Sun: highest in the south at noon on the longest day', () => {
  const p = sunAzEl(Date.UTC(2026, 5, 21, 11, 44), 51, 4.5); // solar noon at 4.5°E
  near(p.az, 180, 1); near(p.el, 90 - 51 + 23.44, 0.1);
});

test('Moon: parallax lowers it, never by more than a degree', () => {
  // The total solar eclipse of 12 August 2026 in A Coruña (totality ~18:28 UTC): Sun and
  // Moon must lie on top of each other, which only works with the parallax applied.
  const t = Date.UTC(2026, 7, 12, 18, 28);
  assert.ok(separation(sunAzEl(t, 43.37, -8.4), moonAzEl(t, 43.37, -8.4)) < 0.1);
});

test('an aircraft aimed at the Sun is predicted at the right moment', () => {
  const now = Date.UTC(2026, 5, 21, 11, 44), body = { id: 'sun', at: (ms) => sunAzEl(ms, HOME.lat, HOME.lon) };
  // Work backwards: where must it be in 60 s to stand in front of the Sun, at 11 km?
  const s = body.at(now + 60000), hM = 11000;
  let d = (hM - HOME.h) / Math.tan(s.el * Math.PI / 180), spot;
  for (let i = 0; i < 20; i++) { spot = ahead(HOME.lat, HOME.lon, s.az, d); d += (lookAngle(HOME, spot.lat, spot.lon, hM).el - s.el) * 200; }
  const start = ahead(spot.lat, spot.lon, 270, 231.5 * 60); // 450 kt, 60 s before, flying east
  const ac = { lat: start.lat, lon: start.lon, gs: 450, track: bearingDeg(start.lat, start.lon, spot.lat, spot.lon), alt_geom: hM / 0.3048, posTs: now, baro_rate: 0 };
  const p = predictPass(ac, HOME, [body], now);
  near(p.close[0].sep, 0, 0.1); near((p.close[0].ts - now) / 1000, 60, 1); assert.equal(p.exact, true);
  // an old position is flown forward to now first
  const p2 = predictPass({ ...ac, posTs: now - 10000 }, HOME, [body], now);
  near((p2.close[0].ts - now) / 1000, 50, 1);
});

test('highest point of a pass, and barometric altitude corrected from other traffic', () => {
  const now = Date.now();
  const st = ahead(HOME.lat, HOME.lon, 270, 231.5 * 45);
  const ac = { lat: st.lat, lon: st.lon, gs: 450, track: 90, alt_baro: 35000, posTs: now };
  const p = predictPass(ac, HOME, [], now);
  near((p.peak.ts - now) / 1000, 45, 1); assert.ok(p.peak.el > 89); assert.equal(p.exact, false);
  const r = geomRatio([{ alt_baro: 35000, alt_geom: 36050 }, { alt_baro: 30000, alt_geom: 30900 }, { alt_baro: 1000, alt_geom: 9000 }]);
  near(r, 1.03, 1e-9);
  near(altitudeM({ alt_baro: 10000 }, r).m, 10300 * 0.3048, 0.01);
  assert.equal(predictPass({ lat: 51, lon: 4, gs: 100, track: 0 }, HOME, [], now), null);
});
