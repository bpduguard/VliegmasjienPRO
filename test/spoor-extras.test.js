// Replay, delay map, changes of trains, special rolling stock and the Depot collection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packFrame, unpackFrame, openReplay } from '../server/spoor/replay.js';
import { sectionDelays, createSectionCounter, delayMap, inHours } from '../server/spoor/delaymap.js';
import { transferState, transferAlerts, journeysUnderway, refreshTransfers } from '../server/spoor/commute.js';
import { oddFamilies, stockMessage, depotView } from '../server/spoor/depot.js';
import { openSpoorDb } from '../server/spoor/db.js';
import { settingsPatch, mergeTrains } from '../server/spoor/index.js';
import { distKm } from '../server/spoor/estimate.js';
import { STOCK } from '../server/spoor/stockinfo.js';

globalThis.document ??= { addEventListener() {} };
globalThis.window ??= { addEventListener() {} };
const { between } = await import('../public/js/spoor/replay.js');
const { tally } = await import('../public/js/spoor/depot.js');
const { trainsAt } = await import('../public/js/spoor/station.js');

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);

// ------------------------------------------------------------------ replay
test('replay frames: 7 bytes per train, within 15 m, unknown delay stays unknown', () => {
  const b = packFrame([{ idx: 3, lat: 52.08901, lon: 5.11012, delay: 7 }, { idx: 4, lat: 50.8, lon: 4.3, delay: null }, { idx: 5, lat: 10, lon: 4, delay: 0 }, { idx: 6, lat: 51, lon: 4, delay: 500 }]);
  assert.equal(b.length, 21, 'the one off the map is left out');
  const u = unpackFrame(b);
  assert.equal(u[0], 3); near(u[1], 52.08901, 0.00013); near(u[2], 5.11012, 0.00017); assert.equal(u[3], 7);
  assert.equal(u[7], null);
  assert.equal(u[11], 127);
});

test('openReplay: numbers trains per day, learns destinations, prunes whole days', () => {
  const r = openReplay('', ':memory:');
  const tr = (id, o = {}) => ({ id, nr: id.slice(3), country: 'BE', category: 'IC', lat: 51, lon: 4.4, source: 'estimated', realtime: true, delayMin: 2, ...o });
  r.record('20261220', [tr('be:1')], 1000);
  r.record('20261221', [tr('be:9'), tr('be:1', { realtime: false })], 2000);
  r.record('20261221', [tr('be:1', { destination: 'Gent' })], 3000);
  const d = r.range(2000, 3000);
  assert.deepEqual(d.frames.map((f) => f.t.length), [8, 4]);
  assert.equal(d.frames[0].t[7], null, 'no live delay known');
  assert.equal(d.trains['20261221'][d.frames[1].t[0]].destination, 'Gent');
  assert.equal(r.days().length, 2);
  r.prune(1, '20261221');
  assert.deepEqual(r.days().map((x) => x.day), ['20261221']);
  r.prune(0, '20261221');
  assert.equal(r.days().length, 0, '0 days = keep nothing');
  r.close();
});

test('replay between two frames: moves, waits, and shows nothing in a gap', () => {
  const f = { ts: 0, day: 'd', t: [1, 51, 4, 3, 2, 50, 4, null] }, g = { ts: 60000, day: 'd', t: [1, 51.01, 4, 4] };
  const m = between(f, g, 30000);
  near(m.get(1)[0], 51.005, 1e-6); assert.equal(Math.round(m.get(1)[3]), 0); near(m.get(1)[4], 67, 2);
  assert.equal(m.get(2)[4], 0, 'gone in the next frame: stays until then');
  assert.equal(between(f, { ...g, ts: 20 * 60000 }, 10 * 60000).size, 0);
});

test('trainsAt: standing trains only', () => {
  const s = { name: 'Gent-Sint-Pieters', lat: 51.036, lon: 3.711 };
  const list = [{ id: 'a', source: 'estimated', atStop: s.name }, { id: 'b', source: 'estimated', atStop: null }, { id: 'c', source: 'gps', speed: 0, lat: 51.0365, lon: 3.712 }, { id: 'd', source: 'gps', speed: 80, lat: 51.036, lon: 3.711 }, { id: 'e', source: 'gps', speed: 0, lat: 51.1, lon: 3.711 }];
  assert.deepEqual(trainsAt(s, list).map((t) => t.id), ['a', 'c']);
});

// ------------------------------------------------------------------ delay map
const row = (nr, name, time, arr, dep, date = '2026-12-21') => ({ datdep: '2026-12-21', train_no: nr, ptcar_lg_nm_nl: name, planned_date_arr: date, planned_time_arr: time, planned_date_dep: date, planned_time_dep: time, delay_arr: arr, delay_dep: dep });
test('sectionDelays: per stretch and hour, unknown points skipped, past midnight in order', () => {
  const node = (n) => ({ A: 'be:1', B: 'be:2', C: 'be:3' }[n] || null);
  const m = sectionDelays([row('7', 'C', '00:05:00', 420, 420, '2026-12-22'), row('7', 'A', '23:50:00', null, 60), row('7', '?', '23:52:00', 90, 90), row('7', 'B', '23:58:00', 120, 180), row('8', 'B', '23:10:00', 0, 0), row('8', 'A', '23:20:00', -30, -30)], node);
  const rows = m.get('20261221');
  assert.deepEqual(rows.find((r) => r.a === 'be:1'), { a: 'be:1', b: 'be:2', hour: 23, n: 2, delay: 120, added: 60 - 30, late: 0 });
  assert.deepEqual(rows.find((r) => r.b === 'be:3'), { a: 'be:2', b: 'be:3', hour: 0, n: 1, delay: 420, added: 240, late: 1 });
});
test('createSectionCounter: once per train per stretch, only with a known delay', () => {
  const count = createSectionCounter();
  const t = { id: 'nl:1', sec: ['nl:ut', 'nl:asd'], delayMin: 7 };
  assert.deepEqual(count([t, { ...t, id: 'nl:2', delayMin: null }], 8), [{ a: 'nl:asd', b: 'nl:ut', hour: 8, n: 1, delay: 420, added: 0, late: 1 }]);
  assert.deepEqual(count([t], 8), []);
});
test('delayMap: spreads a stretch over its track; hours; no graph', () => {
  const e = (a, b, x) => ({ a, b, pts: [[51, x / 10], [51, (x + 1) / 10]], km: distKm([51, x / 10], [51, (x + 1) / 10]) });
  const graph = { edges: [e('be:1', 'be:2', 4), e('be:2', 'be:3', 5)], adj: new Map([['be:1', [0]], ['be:2', [0, 1]], ['be:3', [1]]]), paths: new Map(), onTrack: true };
  const out = delayMap([{ a: 'be:1', b: 'be:3', n: 4, delay: 480, added: 80, late: 1 }, { a: 'be:9', b: 'be:3', n: 9, delay: 1, added: 0, late: 0 }], graph);
  assert.deepEqual(out.map(({ n, avg, late, added }) => ({ n, avg, late, added })), [{ n: 4, avg: 2, late: 25, added: 10 }, { n: 4, avg: 2, late: 25, added: 10 }]);
  assert.deepEqual(delayMap([], null), []);
  assert.deepEqual([22, 3, 12].map((h) => inHours(h, 'eve')), [true, true, false]);
});

// ------------------------------------------------------------------ changes of trains
const NOW = Date.parse('2026-12-21T06:30:00Z'); // Monday 07:30 local
const at = (min, delayMin = 0, cancelled = false) => ({ time: new Date(NOW + min * 60000).toISOString(), delayMin, cancelled });
const C = { id: 1, label: 'Work', min_transfer: 4, start_time: '06:00', end_time: '09:00' };
const trip = (arrDelay, o = {}) => ({ dep: { ...at(10), station: 'A' }, arr: { ...at(90), station: 'C' }, cancelled: false, trains: [{ nr: '11' }, { nr: '22' }],
  transfers: [{ station: 'B', arr: at(40, arrDelay), dep: at(48), from: { category: 'IC', nr: '11' }, to: { category: 'L', nr: '22' } }], ...o });
test('transferState: a delay makes a change tight or missed; short by plan is fine', () => {
  assert.deepEqual([0, 5, 9].map((d) => transferState(trip(d).transfers[0]).state), ['ok', 'tight', 'missed']);
  assert.equal(transferState({ arr: at(0), dep: at(2) }).state, 'ok');
  assert.equal(transferState({ arr: at(0), dep: at(9, 0, true) }).state, 'missed');
  assert.equal(transferState({ arr: { time: null }, dep: at(1) }), null);
});
test('transferAlerts: one key per state, silent once the change is over', () => {
  const [tight] = transferAlerts(C, [trip(5)], NOW), [missed] = transferAlerts(C, [trip(9)], NOW);
  assert.match(tight.title, /3 min to change in B/); assert.match(missed.title, /missed in B/);
  assert.notEqual(tight.key, missed.key);
  assert.equal(transferAlerts(C, [trip(9)], NOW + 60 * 60000).length, 0);
  assert.equal(transferAlerts({ ...C, end_time: '07:00' }, [trip(9)], NOW).length, 0, 'outside the hours');
});
test('journeysUnderway + refreshTransfers: follows a trip the planner no longer lists', async () => {
  const kept = new Map();
  assert.equal(journeysUnderway(kept, C, [trip(0)], NOW).length, 0, 'not left yet');
  const [x] = journeysUnderway(kept, C, [], NOW + 20 * 60000);
  assert.ok(x);
  const j = { 11: { stops: [{ name: 'b', arr: { delayMin: 12 } }] }, 22: { stops: [{ name: 'B', dep: { delayMin: null } }] } };
  const y = await refreshTransfers(x, async (t) => j[t.nr], (p, q) => p.toLowerCase() === q.toLowerCase());
  assert.equal(transferState(y.transfers[0]).state, 'missed');
  assert.equal(journeysUnderway(kept, C, [], NOW + 60 * 60000).length, 0);
  assert.equal(kept.size, 0);
});

// ------------------------------------------------------------------ rolling stock
test('oddFamilies: needs enough history; stockMessage sums up', () => {
  const h = { runs: { AM96: 25 }, trains: 25, days: 6 };
  assert.deepEqual(oddFamilies(['AM96', 'M7'], h), ['M7']);
  assert.deepEqual(oddFamilies(['M7'], { ...h, days: 4 }), []);
  const m = stockMessage([...Array(9)].map((_, i) => ({ kind: i ? 'unit' : 'odd', name: 'M7', unit: `${i}`, nr: '1', category: 'IC', origin: 'A', destination: 'B' })));
  assert.match(m.title, /8 never seen before, 1 on an unusual line/); assert.match(m.message, /and 1 more$/);
});
test('spoor.db: new units, line history, one day of a unit, delay sums, old commutes table', () => {
  const db = openSpoorDb('', ':memory:');
  const u = (n, family = 'AM96') => ({ key: `be:${family}:${n}`, unit: `${n}`, type: family, sub: '', family, op: 'nmbs', cars: 3, lengthM: null, seats1: 1, seats2: 2, bikes: 0, facilities: [], image: '' });
  const t = { id: 'be:5', nr: '5', country: 'BE', category: 'IC', origin: 'A', destination: null };
  assert.deepEqual(db.recordStock('20261220', t, [u(1), u(2)], 10).map((x) => x.kind), ['type', 'unit']);
  assert.equal(db.recordStock('20261220', t, [u(1)], 20).length, 0);
  db.runEnds('20261220', { ...t, destination: 'B' }, ['be:AM96:1', 'be:AM96:2']);
  assert.deepEqual(db.lineHistory('B', 'A', '20261221'), { trains: 1, days: 1, runs: { AM96: 2 } });
  assert.equal(db.lineHistory('A', 'B', '20261220').trains, 0, 'only earlier days');
  assert.equal(db.stockDay('be:AM96:1', '20261220')[0].destination, 'B');
  const r = { a: 'be:1', b: 'be:2', hour: 8, n: 2, delay: 100, added: 10, late: 1 };
  db.addSectionDelays('20261220', 'BE', [r]); db.addSectionDelays('20261221', 'BE', [r]);
  assert.equal(db.sectionDelays([8])[0].n, 4); assert.equal(db.sectionDelays([9]).length, 0);
  assert.equal(db.sectionDays().BE.days, 2); assert.equal(db.hasSectionDay('20261221', 'BE'), true);
  const id = db.addCommute({ fromUic: '1', toUic: '2', days: 31, startTime: '07:00', endTime: '08:00', minDelay: 5, notify: true });
  assert.equal(db.commute(id).min_transfer, 4);
  db.close();
});
test('depotView: numbered units against the fleet, and the types still to find', () => {
  const rows = [{ key: 'a', country: 'NL', unit: '2201', type: 'Flirt', family: 'FLIRT', first_ts: 1, last_ts: 1 }, { key: 'b', country: 'NL', unit: '', type: 'Flirt 3 Keolis', family: 'FLIRT', first_ts: 1, last_ts: 1 }];
  const v = depotView(rows, { startTs: 1, now: 2 });
  assert.deepEqual([v.types[0].numbered, v.types[0].units, v.types[0].fleet], [1, 2, STOCK.FLIRT.fleet]);
  assert.ok(v.missing.some((m) => m.family === 'M7' && m.country === 'BE') && v.missing.some((m) => m.family === 'VIRM' && m.country === 'NL'));
  assert.ok(!v.missing.some((m) => m.family === 'FLIRT' || m.family === 'ICE' || m.family === 'M5'));
});
test('settingsPatch: replay days and stock alerts', () => {
  assert.deepEqual(settingsPatch({ replayDays: 99, stockNew: true, stockOdd: 'x' }), { replayDays: 31, stockNew: true });
  assert.equal(settingsPatch({ replayDays: 0 }).replayDays, 0);
});
test('mergeTrains: the same number nearby is one train, far away it is another', () => {
  const gps = [{ id: 'nl:535', nr: '535', lat: 52.09, lon: 5.11 }];
  assert.equal(mergeTrains(gps, [{ id: 'be:535', nr: '535', lat: 51.0, lon: 3.7 }]).length, 2);
  assert.equal(mergeTrains(gps, [{ id: 'be:535', nr: '535', lat: 52.0, lon: 5.0 }]).length, 1);
});
test('tally: the Depot collection per kind of vehicle', () => {
  const types = [{ family: 'VIRM', fleet: 178, numbered: 98 }, { family: 'M7', fleet: 747, numbered: 121 }, { family: 'I11', fleet: 163, numbered: 200 }, { family: 'ICE', fleet: null, numbered: 3 }, { family: 'MW41', fleet: 10, numbered: 1 }];
  assert.deepEqual(tally(types, [{ family: 'HLE18', fleet: 120 }]), [{ kind: 'set', have: 99, fleet: 188 }, { kind: 'coach', have: 284, fleet: 910 }, { kind: 'loco', have: 0, fleet: 120 }]);
});
