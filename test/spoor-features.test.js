// SpoormasjienPRO 1.100: harvested delays, passing alarm, journeys, Infrabel works
// and punctuality, disruption sections, rolling-stock watches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busiestStations, createDelayStore } from '../server/spoor/harvest.js';
import { projectOnPath, spotSections, upcomingPassages } from '../server/spoor/passing.js';
import { normalizeIrailConnections, localClock, commuteActive, commuteAlerts } from '../server/spoor/commute.js';
import { normalizeWorks, aggregatePunctuality, punctualitySummary } from '../server/spoor/infrabel.js';
import { sectionNamePairs, normalizeIrailDisturbances } from '../server/spoor/irail.js';
import { openSpoorDb, watchMatches } from '../server/spoor/db.js';
import { stopChain, stretchLine } from '../server/spoor/railgeo.js';

// Antwerpen-Centraal → Berchem → Hasselt, as in spoor-be.test.js
const STATIONS = [['8821006', 'Anvers-Central', 51.2172, 4.4211], ['8821121', 'Anvers-Berchem', 51.1992, 4.4322], ['8831005', 'Hasselt', 50.9308, 5.3276]];
const T0 = Date.parse('2026-12-21T10:17:00Z') / 1000;
const RUN = { nr: '4911', cat: 'IC', date: '20261221', stops: [[0, T0, T0], [1, T0 + 240, T0 + 360], [2, T0 + 3720, T0 + 3720]] };
const BUS = { nr: '9', cat: 'BUS', date: '20261221', stops: [[0, T0, T0], [1, T0 + 600, T0 + 600]] };

// ---------------------------------------------------------------- harvest
test('busiestStations: Belgian stations by number of calls, buses left out', () => {
  const idx = { stations: [...STATIONS, ['8400058', 'Amsterdam', 52.37, 4.9]], runs: [RUN, { ...RUN, nr: '1', stops: [[1, T0, T0], [3, T0 + 60, T0 + 60]] }, BUS, BUS] };
  assert.deepEqual(busiestStations(idx, 2), ['8821121', '8821006']);
});

test('createDelayStore: per-stop delays, sorted, expiring', () => {
  const s = createDelayStore({ keepMs: 3600e3 });
  const now = Date.parse('2026-12-21T10:00:00Z');
  const dep = (nr, time, delaySec, extra = {}) => ({ nr, country: 'BE', time, delaySec, ...extra });
  assert.equal(s.add('8821121', [dep('4911', '2026-12-21T10:30:00Z', 240), dep('x', '2026-12-21T10:30:00Z', 0), dep('5', '2026-12-21T10:30:00Z', 0, { country: 'NL' })], now), 1);
  s.add('8821006', [dep('4911', '2026-12-21T10:20:00Z', 120)], now);
  const rt = s.realtime(now).get('4911');
  assert.deepEqual(rt.stops.map((x) => [x.uic, x.delay]), [['8821006', 120], ['8821121', 240]]);
  assert.equal(rt.delay, 120);
  assert.equal(s.realtime(now + 2 * 3600e3).size, 0, 'old observations are dropped');
  assert.equal(s.size(), 0);
});

// ---------------------------------------------------------------- passing alarm
test('projectOnPath: distance to a path and the km along it', () => {
  const path = { pts: [[51, 4], [51, 4.1]], cum: [0, 7.0], km: 7.0 };
  const p = projectOnPath(path, [51.001, 4.05]);
  assert.ok(Math.abs(p.dKm - 0.11) < 0.01);
  assert.ok(Math.abs(p.atKm - 3.5) < 0.01);
});

test('spotSections + upcomingPassages: a train past a point between two stations', () => {
  const idx = { stations: STATIONS, runs: [RUN, BUS] };
  // halfway between Berchem and Hasselt, on the straight line
  const mid = { lat: (51.1992 + 50.9308) / 2, lon: (4.4322 + 5.3276) / 2 };
  const sec = spotSections(idx, mid);
  assert.deepEqual([...sec.keys()], ['1|2']);
  assert.equal(spotSections(idx, { lat: 50.5, lon: 3 }).size, 0, 'far from the track: nothing');
  const list = upcomingPassages(idx, sec, T0, { nameOf: (u, f) => f });
  assert.equal(list.length, 1);
  const p = list[0];
  assert.equal(p.nr, '4911');
  assert.equal(p.towards, 'Hasselt');
  assert.ok(p.at > T0 + 360 && p.at < T0 + 3720, 'between leaving Berchem and reaching Hasselt');
  assert.ok(Math.abs(p.at - (T0 + 360 + 1680)) < 60, 'about halfway in time (symmetric profile)');
  const late = upcomingPassages(idx, sec, T0, { rtByNr: new Map([['4911', { delay: 300, stops: [] }]]) })[0];
  assert.equal(late.delayMin, 5);
  assert.equal(late.realtime, true);
  assert.equal(upcomingPassages(idx, sec, T0, { horizonS: 600 }).length, 0, 'outside the horizon');
});

// ---------------------------------------------------------------- my journeys
const IRAIL_CONN = {
  connection: [{
    duration: '2460',
    departure: { station: 'Antwerpen-Centraal', time: '1797865200', delay: '360', platform: '23', platforminfo: { normal: '0' }, canceled: '0', vehicleinfo: { type: 'IC', number: '4536' } },
    arrival: { station: 'Brussel-Zuid', time: '1797867660', delay: '0', platform: '21', platforminfo: { normal: '1' }, canceled: '0', vehicleinfo: { type: 'IC', number: '4536' } }
  }, {
    duration: '3600',
    departure: { station: 'Antwerpen-Centraal', time: '1797866000', delay: '0', platform: '?', canceled: '1', vehicleinfo: { type: 'L', number: '2810' } },
    arrival: { station: 'Brussel-Zuid', time: '1797869600', delay: '0', platform: '5', canceled: '0', vehicleinfo: { type: 'IC', number: '2310' } },
    vias: { number: '1', via: [{ station: 'Mechelen', arrival: { platform: '4' }, departure: { platform: '7', vehicleinfo: { type: 'IC', number: '2310' } } }] }
  }]
};

test('normalizeIrailConnections: times, delays, tracks, transfers, cancellations', () => {
  const [a, b] = normalizeIrailConnections(IRAIL_CONN);
  assert.equal(a.dep.time, new Date(1797865200e3).toISOString());
  assert.equal(a.dep.delayMin, 6);
  assert.equal(a.dep.track, '23');
  assert.equal(a.dep.trackChanged, true);
  assert.equal(a.durationMin, 41);
  assert.deepEqual(a.trains, [{ category: 'IC', nr: '4536' }]);
  assert.equal(b.cancelled, true);
  assert.equal(b.dep.track, null, '"?" means unknown');
  assert.deepEqual(b.trains.map((x) => x.nr), ['2810', '2310']);
  assert.partialDeepStrictEqual(b.transfers, [{ station: 'Mechelen', arrTrack: '4', depTrack: '7', from: { category: 'L', nr: '2810' }, to: { category: 'IC', nr: '2310' } }]);
  assert.deepEqual(normalizeIrailConnections({}), []);
});

test('localClock + commuteActive: days bitmask and time window in Brussels time', () => {
  const mon0745 = Date.parse('2026-12-21T06:45:00Z'); // Monday 07:45 CET
  assert.deepEqual(localClock(mon0745), { day: 1, min: 465 });
  const c = { days: 31, start_time: '07:30', end_time: '09:00' };
  assert.equal(commuteActive(c, mon0745), true);
  assert.equal(commuteActive(c, Date.parse('2026-12-21T05:45:00Z')), true, 'one hour ahead counts');
  assert.equal(commuteActive(c, Date.parse('2026-12-21T05:15:00Z')), false);
  assert.equal(commuteActive(c, Date.parse('2026-12-21T08:30:00Z')), false, 'after the window');
  assert.equal(commuteActive(c, Date.parse('2026-12-26T06:45:00Z')), false, 'Saturday');
});

test('commuteAlerts: late in 5-minute steps, cancelled, track change; stable keys', () => {
  const now = Date.parse('2026-12-21T06:40:00Z');
  const conn = (min, delayMin, extra = {}) => ({
    dep: { time: new Date(now + min * 60000).toISOString(), delayMin, track: '3', trackChanged: false, station: 'A' },
    arr: { station: 'B' }, trains: [{ category: 'IC', nr: '1' + min }], cancelled: false, ...extra
  });
  const c = { id: 7, label: 'Work', min_delay: 3, start_time: '07:00', end_time: '09:00' };
  const late = commuteAlerts(c, [conn(30, 4)], now);
  assert.equal(late.length, 1);
  assert.match(late[0].key, /^commute:7:130:.+:late:3$/);
  assert.match(commuteAlerts(c, [conn(30, 9)], now)[0].key, /:late:8$/);
  assert.equal(commuteAlerts(c, [conn(30, 2)], now).length, 0, 'under the threshold');
  assert.equal(commuteAlerts({ ...c, start_time: '08:00' }, [conn(5, 9)], now).length, 0, 'leaves 07:45 local: before the window');
  assert.match(commuteAlerts(c, [conn(30, 0, { cancelled: true })], now)[0].key, /:cancel$/);
  const tr = commuteAlerts(c, [conn(30, 0, { dep: { ...conn(30, 0).dep, trackChanged: true, track: '7' } })], now);
  assert.match(tr[0].key, /:track:7$/);
  assert.equal(commuteAlerts(c, [conn(200, 20)], now).length, 0, 'more than 90 minutes away');
});

// ---------------------------------------------------------------- Infrabel
test('normalizeWorks: skips withdrawn items, flips coordinates, keeps the fields', () => {
  const geo = { features: [
    { properties: { id: 1, start_commercialname_dutch: 'Ottignies', end_commercialname_dutch: 'Gembloux', line: 161, tracks: 'A', date_begin: '2026-12-13', date_end: '2027-01-02', time_begin: '22:00:00', time_end: '05:00:00', continuity: 'Night', continuity_nl: 'Nacht', impact_level: 'Major', impact_description: 'Single track', logically_deleted: 'No' },
      geometry: { type: 'LineString', coordinates: [[4.56, 50.67], [4.6, 50.6], [4.65, 50.55]] } },
    { properties: { id: 2, logically_deleted: 'Yes' }, geometry: { type: 'LineString', coordinates: [[4, 50], [4.1, 50.1]] } },
    { properties: { id: 3 }, geometry: null }
  ] };
  const w = normalizeWorks(geo);
  assert.equal(w.length, 1);
  assert.equal(w[0].from, 'Ottignies');
  assert.equal(w[0].line, '161');
  assert.equal(w[0].timeBegin, '22:00');
  assert.equal(w[0].major, true);
  assert.deepEqual(w[0].shape[0][0], [50.67, 4.56], 'lat, lon');
});

test('aggregatePunctuality + punctualitySummary: final and worst delay per train', () => {
  const rows = [
    { datdep: '2026-12-20', train_no: 4911, relation: 'IC 10', planned_date_arr: '2026-12-20', planned_time_arr: '10:21:00', delay_arr: 60, delay_dep: 120 },
    { datdep: '2026-12-20', train_no: 4911, relation: 'IC 10', planned_date_arr: '2026-12-20', planned_time_arr: '11:19:00', delay_arr: 420, delay_dep: null },
    { datdep: '2026-12-20', train_no: 'abc', delay_arr: 1 }
  ];
  const agg = aggregatePunctuality(rows);
  assert.deepEqual(agg, [{ day: '20261220', nr: '4911', relation: 'IC 10', finalDelay: 420, maxDelay: 420 }]);
  const sum = punctualitySummary([
    { day: '20261220', final_delay: 420, max_delay: 420 },
    { day: '20261219', final_delay: 0, max_delay: 60 },
    { day: '20261218', final_delay: null }
  ]);
  assert.equal(sum.days, 2);
  assert.equal(sum.onTime, 1, '7 min is not on time (< 6 min)');
  assert.equal(sum.worstMin, 7);
  assert.deepEqual(sum.perDay.map((d) => d.day), ['20261219', '20261220'], 'oldest first');
  assert.equal(punctualitySummary([]), null);
});

// ---------------------------------------------------------------- disruptions
test('sectionNamePairs: the stretch from the title and from the text', () => {
  assert.deepEqual(sectionNamePairs('', 'Brussel-Zuid - Nijvel: defect aan de bovenleiding'), [['Brussel-Zuid', 'Nijvel']]);
  assert.deepEqual(sectionNamePairs('Tussen Essen en Antwerpen-Centraal is het treinverkeer onderbroken.'), [['Essen', 'Antwerpen-Centraal']]);
  assert.deepEqual(sectionNamePairs('Le trafic est interrompu entre Namur et Charleroi-Central.'), [['Namur', 'Charleroi-Central']]);
  assert.deepEqual(sectionNamePairs('Geen info'), []);
  const [d] = normalizeIrailDisturbances({ disturbance: [{ title: 'Gent - Brugge: treinverkeer hersteld', description: 'x', type: 'disturbance', timestamp: '1797865200' }] });
  assert.equal(d.resolved, true);
  assert.deepEqual(d.sections, [['Gent', 'Brugge']]);
});

test('stopChain: intermediate stops of the shortest run serving both, in order', () => {
  const express = { ...RUN, stops: [[0, T0, T0], [2, T0 + 3600, T0 + 3600]] };
  assert.deepEqual(stopChain([RUN], 0, 2), [0, 1, 2]);
  assert.deepEqual(stopChain([RUN], 2, 0), [2, 1, 0]);
  assert.deepEqual(stopChain([RUN, express], 0, 2), [0, 2]);
  assert.deepEqual(stopChain([BUS], 0, 2), []);
});

test('stretchLine: without track geometry, through the intermediate stations', () => {
  const idx = { stations: STATIONS, runs: [RUN] };
  const l = stretchLine(idx, null, 0, 2);
  assert.equal(l.onTrack, false);
  assert.deepEqual(l.pts, [[51.2172, 4.4211], [51.1992, 4.4322], [50.9308, 5.3276]]);
  assert.deepEqual(stretchLine({ stations: STATIONS, runs: [] }, null, 0, 2).pts, [[51.2172, 4.4211], [50.9308, 5.3276]]);
});

// ---------------------------------------------------------------- database
test('spoor db: journeys, passing points, punctuality, rolling-stock watches', () => {
  const db = openSpoorDb(null, ':memory:');
  const cid = db.addCommute({ fromUic: '8821006', toUic: '8814001', label: 'Work', days: 31, startTime: '07:00', endTime: '09:00', minDelay: 5, notify: true });
  assert.equal(db.commute(cid).from_uic, '8821006');
  assert.equal(db.commutes().length, 1);
  db.removeCommute(cid);
  assert.equal(db.commutes().length, 0);
  const sid = db.addSpot({ label: 'Crossing', lat: 51.2, lon: 4.26, leadMin: 5, notify: false });
  assert.equal(db.spots()[0].id, sid);
  db.removeSpot(sid);
  assert.equal(db.spots().length, 0);
  db.savePunctuality([{ day: '20261219', nr: '4911', relation: 'IC', finalDelay: 0, maxDelay: 60 }, { day: '20261220', nr: '4911', relation: 'IC', finalDelay: 420, maxDelay: 420 }]);
  assert.equal(db.punctualityLastDay(), '20261220');
  assert.deepEqual(db.punctuality('4911', 14).map((r) => r.day), ['20261220', '20261219']);
  db.addWatch({ kind: 'stock', value: 'AM08' });
  assert.equal(db.watchlist()[0].kind, 'stock');
});

test('watchMatches: rolling stock by type, case-insensitive substring', () => {
  assert.equal(watchMatches({ kind: 'stock', value: 'am08' }, { stockType: 'AM08 Desiro' }), true);
  assert.equal(watchMatches({ kind: 'stock', value: 'HLE18' }, { stockType: 'AM96' }), false);
  assert.equal(watchMatches({ kind: 'stock', value: 'AM96' }, {}), false);
});

test('upcomingPassages: a point at a station gives one passage, towards the next stop', () => {
  const idx = { stations: STATIONS, runs: [RUN] };
  const atBerchem = { lat: 51.1992, lon: 4.4322 };
  const sec = spotSections(idx, atBerchem);
  assert.equal(sec.size, 2, 'the section in and the section out');
  const list = upcomingPassages(idx, sec, T0 - 60);
  assert.equal(list.length, 1);
  assert.equal(list[0].towards, 'Hasselt');
});
