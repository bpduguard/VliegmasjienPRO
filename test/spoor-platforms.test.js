// Trains on their own platform track.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { platformTrack, ontoPlatform, nearness } from '../server/spoor/platforms.js';
import { positionOf, estimateTrains, distKm } from '../server/spoor/estimate.js';
import { enrichNl, normalizeNsDay } from '../server/spoor/nltrains.js';

const m = (a, b) => distKm(a, b) * 1000;

test('platformTrack: exact, a part of a track (4b → 4), unknown', () => {
  const all = { 8400621: { 4: [[1, 1]], '1a': [[2, 2]] } };
  assert.deepEqual(platformTrack('8400621', '4b', all), [[1, 1]]);
  assert.deepEqual(platformTrack('8400621', '1a', all), [[2, 2]]);
  for (const t of ['9', '1-2', '', null, 'constructor', '1b']) assert.equal(platformTrack('8400621', t, all), null);
  assert.equal(platformTrack('1', '4', all), null);
});

test('platforms.json: neighbouring tracks lie apart, at their station', () => {
  const { stations } = JSON.parse(fs.readFileSync(new URL('../server/spoor/platforms.json', import.meta.url)));
  assert.ok(Object.keys(stations).length > 900);
  const midi = stations['8814001'], ut = stations['8400621'];
  assert.ok(Object.keys(midi).length >= 18 && Object.keys(ut).length >= 14);
  // an island platform: its two tracks are 8–16 m apart
  for (const [a, b] of [['7', '8'], ['11', '12'], ['19', '20']]) assert.ok(m(midi[a][0], midi[b][0]) > 8 && m(midi[a][0], midi[b][0]) < 16, `${a}/${b}`);
  for (const st of Object.values(stations)) for (const pts of Object.values(st)) for (const [lat, lon] of pts) assert.ok(lat > 49.4 && lat < 53.6 && lon > 2.5 && lon < 7.3);
});

test('ontoPlatform: on the track alongside the platform, untouched far away', () => {
  const pts = [[51, 4], [51.002, 4]];
  const beside = ontoPlatform([51.001, 4.0005], pts); // 35 m to the side
  assert.equal(beside.w, 1);
  assert.ok(m([beside.lat, beside.lon], [51.001, 4]) < 1, 'keeps its place along the platform');
  assert.equal(ontoPlatform([51.02, 4], pts).w, 0);
  assert.equal(nearness(0), 1); assert.equal(nearness(0.3), 0.5); assert.equal(nearness(2), 0);
});

const S = [['8800001', 'A', 51, 4], ['8800002', 'B', 51.1, 4]];
const RUN = { nr: '535', cat: 'IC', stops: [[0, 1000, 1000, '1'], [1, 1600, 1700, '2']] };
const platform = (uic, t) => ({ '8800001|1': [[51.0005, 4.0003]], '8800002|2': [[51.1, 4.0002]], '8800002|3': [[51.1, 4.0004]] }[`${uic}|${t}`] || null);
test('estimate: stands on its track, no jump on the way in or out', () => {
  const at = (t, rt) => { const p = positionOf(RUN, S, t, rt, null, platform); return [p.lat, p.lon]; };
  assert.deepEqual(at(1650), [51.1, 4.0002]);
  assert.deepEqual(at(1650, { stops: [{ uic: '8800002', delay: 0, track: '3' }] }), [51.1, 4.0004], 'the board knows of a change of track');
  assert.deepEqual(at(1650, { stops: [{ uic: '8800002', delay: 0, track: '9' }] }), [51.1, 4], 'unknown track: on the station');
  let prev = at(1000), max = 0;
  assert.deepEqual(prev, [51.0005, 4.0003]);
  for (let t = 1001; t <= 1600; t++) { const p = at(t); max = Math.max(max, m(prev, p)); prev = p; }
  assert.ok(max < 30, `largest step in one second: ${max.toFixed(1)} m`);
  assert.equal(at(1300)[1], 4, 'halfway: on the line');
  const [tr] = estimateTrains({ stations: S, runs: [RUN] }, 1650e3, { platform });
  assert.equal(tr.atTrack, '2');
});

test('NS trains: the track of today, corrected by the board; passing far away stays put', () => {
  const day = normalizeNsDay({ 633: { UT: { stationCode: 'UT', vertrektijd: '2026-12-22T09:19:00', spoor: '9' } } });
  assert.deepEqual(day.get('633').tracks, { UT: '9' });
  const line = [[51, 4], [51.05, 4], [51.1, 4], [51.15, 4]];
  const g = { edges: [{ a: 'x', b: 'y', pts: line, km: distKm(line[0], line[3]) }], adj: new Map([['x', [0]], ['y', [0]]]), paths: new Map(), onTrack: true };
  const put = (o, delays) => enrichNl([{ id: 'nl:633', nr: '633', lat: 51.1, lon: 4, speed: 0, heading: 0, ...o }], { day, network: g, uicOf: () => '8800002', platform: (u, t) => ({ 9: [[51.099, 4.0003], [51.101, 4.0003]], 10: [[51.099, 4.0006], [51.101, 4.0006]] })[t], delays: delays || new Map(), aheadSec: [5] })[0];
  assert.deepEqual([put().lon, put().atTrack], [4.0003, '9']);
  const moved = put({}, new Map([['633', { stops: [{ uic: '8800002', dep: 0, delay: 0, track: '10' }] }]]));
  assert.deepEqual([moved.lon, moved.atTrack], [4.0006, '10']);
  const far = put({ lat: 51.02, speed: 100 });
  assert.deepEqual([far.lon, far.atTrack], [4, undefined]);
});
