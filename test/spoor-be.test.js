import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseCsvLine, gtfsTimeToSec, serviceDayStart, serviceRuns, uicFromStopId, buildIndex, localDate } from '../server/spoor/gtfs.js';
import { positionOf, estimateTrains, stopDelays, distKm, bearing, runProfile, passageTime } from '../server/spoor/estimate.js';
import { decodeTripUpdates, delaysByTrain } from '../server/spoor/gtfsrt.js';
import { mergeTrains, clickDelays } from '../server/spoor/index.js';
import { normalizeIrailVehicle, normalizeIrailComposition, normalizeIrailLiveboard, normalizeIrailDisturbances } from '../server/spoor/irail.js';
import { normalizeNsDepartures, normalizeNsDisruptions } from '../server/spoor/ns.js';
import { normalizeType, createPhotoLookup } from '../server/spoor/photos.js';
import { openSpoorDb, watchMatches } from '../server/spoor/db.js';

const fixture = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'spoor-'));

// ---------------------------------------------------------------- GTFS helpers
test('parseCsvLine handles quotes, escaped quotes and empty fields', () => {
  assert.deepEqual(parseCsvLine('a,"b,c",,"d ""e"""'), ['a', 'b,c', '', 'd "e"']);
});

test('gtfsTimeToSec accepts times past midnight', () => {
  assert.equal(gtfsTimeToSec('07:09:00'), 25740);
  assert.equal(gtfsTimeToSec('25:10:30'), 90630);
  assert.equal(gtfsTimeToSec(''), null);
});

test('serviceDayStart is local midnight in Brussels, winter and summer', () => {
  assert.equal(new Date(serviceDayStart('20261221')).toISOString(), '2026-12-20T23:00:00.000Z');
  assert.equal(new Date(serviceDayStart('20260701')).toISOString(), '2026-06-30T22:00:00.000Z');
  assert.equal(localDate(Date.parse('2026-12-20T23:30:00Z')), '20261221');
});

test('serviceRuns: weekday pattern, date range and exceptions', () => {
  const cal = { start: '20261201', end: '20261231', monday: '1', tuesday: '0', wednesday: '0', thursday: '0', friday: '0', saturday: '0', sunday: '0' };
  assert.equal(serviceRuns(cal, undefined, '20261221'), true); // a Monday
  assert.equal(serviceRuns(cal, undefined, '20261222'), false);
  assert.equal(serviceRuns(cal, '2', '20261221'), false, 'removed by exception');
  assert.equal(serviceRuns(undefined, '1', '20261222'), true, 'added by exception');
  assert.equal(serviceRuns(cal, undefined, '20270104'), false, 'outside the range');
});

test('uicFromStopId strips the platform suffix', () => {
  assert.equal(uicFromStopId('gs:nmbssncb:8811304_2'), '8811304');
  assert.equal(uicFromStopId('gs:nmbssncb:8821006'), '8821006');
  assert.equal(uicFromStopId('nonsense'), '');
});

// A tiny GTFS feed, zipped with a minimal zip writer, through the real reader.
function writeZip(file, files) {
  const local = [], central = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = zlib.deflateRawSync(Buffer.from(text));
    const nameB = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(Buffer.byteLength(text), 22); lh.writeUInt16LE(nameB.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(Buffer.byteLength(text), 24); ch.writeUInt16LE(nameB.length, 28); ch.writeUInt32LE(off, 42);
    local.push(lh, nameB, data); central.push(ch, nameB);
    off += 30 + nameB.length + data.length;
  }
  const cen = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cen.length, 12); end.writeUInt32LE(off, 16);
  fs.writeFileSync(file, Buffer.concat([...local, cen, end]));
}

const FEED = {
  'calendar.txt': 'end_date,friday,monday,saturday,service_id,start_date,sunday,thursday,tuesday,wednesday\n20261231,0,1,0,wk,20261201,0,0,0,0\n20261231,0,0,0,never,20261201,0,0,0,0\n',
  'calendar_dates.txt': 'date,exception_type,service_id\n20261221,1,never\n',
  'routes.txt': 'agency_id,route_id,route_short_name,route_type\nx,r1,IC,2\n',
  'trips.txt': 'route_id,service_id,trip_headsign,trip_id,trip_short_name\nr1,wk,Hasselt,t1,4911\nr1,never,"Gent, Sint-Pieters",t2,500\nr1,wk,Nowhere,t3,abc\n',
  'stops.txt': 'stop_id,stop_lat,stop_lon,stop_name\ngs:x:8821006_13,51.2172,4.4211,Anvers-Central\ngs:x:8821121,51.1992,4.4322,Anvers-Berchem\ngs:x:8831005,50.9308,5.3276,Hasselt\n',
  'stop_times.txt': 'arrival_time,departure_time,stop_id,stop_sequence,trip_id\n11:17:00,11:17:00,gs:x:8821006_13,1,t1\n11:21:00,11:23:00,gs:x:8821121,2,t1\n12:19:00,12:19:00,gs:x:8831005,3,t1\n08:00:00,08:00:00,gs:x:8821006_13,1,t2\n08:30:00,08:30:00,gs:x:8831005,2,t2\n'
};

test('buildIndex: runs of the requested days only, with real epoch times', async () => {
  const dir = tmp();
  const zip = path.join(dir, 'feed.zip');
  writeZip(zip, FEED);
  const idx = await buildIndex(zip, ['20261221']);
  assert.equal(idx.stations.length, 3);
  assert.deepEqual(idx.runs.map((r) => r.nr).sort(), ['4911', '500'], 'weekday trip + exception trip; bad number skipped');
  const ic = idx.runs.find((r) => r.nr === '4911');
  assert.equal(ic.cat, 'IC');
  assert.equal(ic.trip, 't1');
  assert.equal(new Date(ic.stops[0][1] * 1000).toISOString(), '2026-12-21T10:17:00.000Z');
  assert.equal(ic.stops[1][2] - ic.stops[1][1], 120, 'dwell kept');
  assert.equal(idx.runs.find((r) => r.nr === '500').head, 'Gent, Sint-Pieters');
});

// ---------------------------------------------------------------- estimation
const STATIONS = [['8821006', 'Anvers-Central', 51.2172, 4.4211], ['8821121', 'Anvers-Berchem', 51.1992, 4.4322], ['8831005', 'Hasselt', 50.9308, 5.3276]];
const T0 = Date.parse('2026-12-21T10:17:00Z') / 1000;
const RUN = { nr: '4911', cat: 'IC', date: '20261221', stops: [[0, T0, T0], [1, T0 + 240, T0 + 360], [2, T0 + 3720, T0 + 3720]] };

test('positionOf: before, at the first stop, between stops, dwelling, after', () => {
  assert.equal(positionOf(RUN, STATIONS, T0 - 3600), null);
  const atStart = positionOf(RUN, STATIONS, T0 - 30);
  assert.equal(atStart.at, 0);
  assert.equal(atStart.speed, 0);
  const mid = positionOf(RUN, STATIONS, T0 + 120);
  assert.equal(mid.at, null);
  assert.ok(mid.lat < 51.2172 && mid.lat > 51.1992, 'between the two stops');
  // short hop (2 km in 4 min): constant speed fallback is not needed, so halfway in time ≈ halfway in space
  assert.ok(Math.abs(mid.lat - (51.2172 + 51.1992) / 2) < 0.002);
  assert.ok(mid.speed > 0);
  const dwell = positionOf(RUN, STATIONS, T0 + 300);
  assert.equal(dwell.at, 1);
  assert.equal(dwell.heading, bearing([51.1992, 4.4322], [50.9308, 5.3276]));
  assert.equal(positionOf(RUN, STATIONS, T0 + 3720 + 3600), null);
});

test('positionOf: a delay shifts the train back; a cancelled train is gone', () => {
  const late = positionOf(RUN, STATIONS, T0 + 120, { delay: 120, stops: [] });
  assert.equal(late.at, 0, 'still at the first station when 2 minutes late');
  assert.equal(late.delay, 120);
  assert.equal(positionOf(RUN, STATIONS, T0 + 120, { cancelled: true }), null);
});

test('stopDelays: per-stop realtime, carried forward', () => {
  const d = stopDelays(RUN, (si) => STATIONS[si][0], { delay: null, stops: [{ uic: '8821121', delay: 300 }] });
  assert.deepEqual(d, [0, 300, 300]);
});

test('estimateTrains: shape, Dutch names, realtime flag', () => {
  const idx = { stations: STATIONS, runs: [RUN] };
  const [t] = estimateTrains(idx, (T0 + 120) * 1000, { nameOf: (u, f) => ({ 8821006: 'Antwerpen-Centraal' }[u] || f), rtByNr: new Map([['4911', { delay: 0, stops: [] }]]) });
  assert.equal(t.id, 'be:4911');
  assert.equal(t.source, 'estimated');
  assert.equal(t.realtime, true);
  assert.equal(t.origin, 'Antwerpen-Centraal');
  assert.equal(t.destination, 'Hasselt');
  assert.equal(t.nextStop, 'Anvers-Berchem');
  assert.ok(distKm([t.lat, t.lon], [51.2082, 4.42665]) < 0.05);
});

test('mergeTrains: GPS wins over an estimate with the same number', () => {
  const merged = mergeTrains([{ id: 'nl:9221', nr: '9221', source: 'gps' }], [{ id: 'be:9221', nr: '9221' }, { id: 'be:1', nr: '1' }]);
  assert.deepEqual(merged.map((t) => t.id), ['nl:9221', 'be:1']);
});

// ---------------------------------------------------------------- GTFS-RT
// Encode just enough protobuf to build a FeedMessage in the test.
const varint = (n) => { const b = []; let v = BigInt.asUintN(64, BigInt(n)); do { let x = Number(v & 0x7fn); v >>= 7n; if (v) x |= 0x80; b.push(x); } while (v); return Buffer.from(b); };
const fv = (f, n) => Buffer.concat([varint(f * 8), varint(n)]);
const fb = (f, buf) => Buffer.concat([varint(f * 8 + 2), varint(buf.length), buf]);
const fs8 = (f, s) => fb(f, Buffer.from(s));

test('decodeTripUpdates: trip id, per-stop delays (also negative), cancellation', () => {
  const stu = (seq, stop, delay) => fb(2, Buffer.concat([fv(1, seq), fs8(4, stop), fb(3, fv(1, delay))]));
  const tu1 = fb(3, Buffer.concat([fb(1, Buffer.concat([fs8(1, 't1'), fs8(3, '20261221')])), stu(2, 'gs:x:8821121_3', 300), stu(3, 'gs:x:8831005', -60)]));
  const tu2 = fb(3, fb(1, Buffer.concat([fs8(1, 't2'), fv(4, 3)])));
  const feed = Buffer.concat([fb(1, fs8(1, '2.0')), fb(2, Buffer.concat([fs8(1, 'e1'), tu1])), fb(2, Buffer.concat([fs8(1, 'e2'), tu2]))]);
  const u = decodeTripUpdates(feed);
  assert.equal(u.length, 2);
  assert.equal(u[0].tripId, 't1');
  assert.equal(u[0].startDate, '20261221');
  assert.deepEqual(u[0].stops.map((s) => s.depDelay), [300, -60]);
  assert.equal(u[1].cancelled, true);
  const byNr = delaysByTrain(u, (id) => ({ t1: '4911', t2: '500' }[id]));
  assert.equal(byNr.get('4911').stops[0].uic, '8821121');
  assert.equal(byNr.get('500').cancelled, true);
});

// ---------------------------------------------------------------- iRail (real samples)
test('iRail vehicle: stops with names, times, tracks; clickDelays feeds the estimator', () => {
  const j = normalizeIrailVehicle(fixture('irail-vehicle.json'), '4911');
  assert.equal(j.origin, 'Antwerpen-Centraal');
  assert.equal(j.destination, 'Hasselt');
  assert.equal(j.stops.length, 6);
  assert.equal(j.stops[0].arr, null);
  assert.equal(j.stops[0].dep.track, '13');
  assert.equal(j.stops[5].dep, null);
  const rt = clickDelays(j);
  assert.equal(rt.stops.length, 6);
  assert.equal(rt.stops[0].uic, '8821006');
});

test('iRail composition: main type, one entry per trainset', () => {
  const c = normalizeIrailComposition(fixture('irail-composition.json'));
  assert.equal(c.type, 'AM80M');
  assert.equal(c.parts.length, 1);
  assert.equal(normalizeIrailComposition({}), null);
});

test('iRail liveboard and disturbances', () => {
  const rows = normalizeIrailLiveboard({ departures: { departure: [
    { station: 'Puurs', time: '1797847980', delay: '1080', platform: '23', canceled: '0', platforminfo: { normal: '0' }, vehicleinfo: { type: 'S32', number: '18626' } },
    { station: '', time: '1' }
  ] } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].delayMin, 18);
  assert.equal(rows[0].trackChanged, true);
  const dis = normalizeIrailDisturbances({ disturbance: [{ title: 'Werken', type: 'planned', description: 'x', timestamp: '1797847999' }, { title: '' }] });
  assert.equal(dis.length, 1);
  assert.equal(dis[0].planned, true);
});

// ---------------------------------------------------------------- NS boards & disruptions
test('NS departures: delay from planned/actual, track change, via', () => {
  const rows = normalizeNsDepartures({ payload: { departures: [{
    direction: 'Utrecht Centraal', plannedDateTime: '2026-12-21T10:00:00+0100', actualDateTime: '2026-12-21T10:04:00+0100',
    plannedTrack: '5', actualTrack: '7', product: { number: '3456', shortCategoryName: 'IC' }, cancelled: false,
    routeStations: [{ mediumName: 'Amsterdam Amstel' }]
  }] } });
  assert.equal(rows[0].delayMin, 4);
  assert.equal(rows[0].trackChanged, true);
  assert.equal(rows[0].nr, '3456');
  assert.equal(rows[0].via, 'Amsterdam Amstel');
});

test('NS disruptions: title, maintenance flag, text', () => {
  const d = normalizeNsDisruptions([{ type: 'MAINTENANCE', title: 'Utrecht - Gouda', timespans: [{ situation: { label: 'Geen treinen' }, advices: ['Bus'] }] }, { title: '' }]);
  assert.equal(d.length, 1);
  assert.equal(d[0].planned, true);
  assert.match(d[0].text, /Geen treinen/);
});

// ---------------------------------------------------------------- photos
test('normalizeType maps material codes to article keys', () => {
  assert.equal(normalizeType('AM80M'), 'AM80');
  assert.equal(normalizeType('HLE18'), 'HLE18');
  assert.equal(normalizeType('M6BUH'), 'M6');
  assert.equal(normalizeType('I11BDX'), 'I11');
  assert.equal(normalizeType('Virm-6'), 'VIRM');
});

test('photo lookup: follows redirects, caches hits, never returns non-https', async () => {
  let calls = 0;
  const fake = async () => { calls++; return { ok: true, json: async () => ({ query: {
    redirects: [{ from: 'AM 80', to: 'NMBS-reeks AM80' }],
    pages: { 1: { title: 'NMBS-reeks AM80', fullurl: 'https://nl.wikipedia.org/wiki/x', thumbnail: { source: 'https://upload.wikimedia.org/a.jpg' } } }
  } }) }; };
  const lookup = createPhotoLookup({ dataDir: tmp(), fetchImpl: fake });
  const hit = await lookup('AM80M');
  assert.equal(hit.image, 'https://upload.wikimedia.org/a.jpg');
  await lookup('AM80');
  assert.equal(calls, 1, 'second lookup from cache');
  assert.equal(await lookup('UNKNOWN'), null);
  const bad = createPhotoLookup({ dataDir: tmp(), fetchImpl: async () => ({ ok: true, json: async () => ({ query: { pages: { 1: { title: 'AM 96', thumbnail: { source: 'http://x/a.jpg' } } } } }) }) });
  assert.equal(await bad('AM96'), null);
});

// ---------------------------------------------------------------- database
test('spoor db: sightings upsert, stats, watchlist, once-per-day alerts, prune', () => {
  const db = openSpoorDb(null, ':memory:');
  const t1 = { id: 'be:1', nr: '1', country: 'BE', category: 'IC', delayMin: 2, realtime: true, origin: 'A', destination: 'B' };
  db.recordTrains('20261221', [t1, { id: 'nl:2', nr: '2', country: 'NL', category: 'SPR' }], 1000);
  db.recordTrains('20261221', [{ ...t1, delayMin: 9 }], 2000);
  const s = db.stats(7, '20261221');
  const be = s.perDay.find((r) => r.country === 'BE');
  assert.equal(be.trains, 1);
  assert.equal(be.onTime, 0, 'max delay 9 ≥ 5');
  assert.equal(s.worst[0].maxDelay, 9);
  const id = db.addWatch({ kind: 'category', value: 'IC', minDelay: 5 });
  assert.equal(db.watchlist()[0].id, id);
  assert.equal(db.firstAlert('k', '20261221'), true);
  assert.equal(db.firstAlert('k', '20261221'), false);
  db.prune(0, '20261222');
  assert.equal(db.stats(7, '20261222').perDay.length, 0);
  assert.equal(db.removeWatch(id), true);
});

test('watchMatches: number, category, route text', () => {
  const t = { nr: '3456', category: 'IC', origin: 'Amsterdam Centraal', destination: 'Brussel-Zuid' };
  assert.equal(watchMatches({ kind: 'nr', value: '3456' }, t), true);
  assert.equal(watchMatches({ kind: 'nr', value: '345' }, t), false);
  assert.equal(watchMatches({ kind: 'category', value: 'ic' }, t), true);
  assert.equal(watchMatches({ kind: 'route', value: 'brussel' }, t), true);
  assert.equal(watchMatches({ kind: 'route', value: '' }, t), false);
});

// ---------------------------------------------------------------- track geometry (Infrabel)
import { normName, simplify, compactRail, buildRailGraph, railPath } from '../server/spoor/railgeo.js';
import { along } from '../server/spoor/estimate.js';

test('simplify keeps the shape and drops points on a straight line', () => {
  const line = Array.from({ length: 11 }, (_, i) => [51, 4 + i * 0.001]);
  assert.equal(simplify(line).length, 2);
  const bent = [[51, 4], [51, 4.005], [51.01, 4.005]];
  assert.equal(simplify(bent).length, 3);
});

test('normName ignores case, accents and punctuation', () => {
  assert.equal(normName('Liège-Guillemins'), normName('LIEGE GUILLEMINS'));
});

// Three stations on an L-shaped track: A —east→ X —north→ B, plus a far station C.
const SECTIONS = { features: [
  { properties: { stationfrom_id: '1', stationto_id: '2' }, geometry: { type: 'LineString', coordinates: [[4.10, 51.0], [4.05, 51.0], [4.0, 51.0, 0]] } }, // drawn backwards
  { properties: { stationfrom_id: '2', stationto_id: '3' }, geometry: { type: 'LineString', coordinates: [[4.10, 51.0], [4.10, 51.05], [4.10, 51.10]] } }
] };
const POINTS = { features: [
  { properties: { ptcarid: '1', commerciallongnamedutch: 'Aa-Stad' }, geometry: { coordinates: [4.0, 51.0] } },
  { properties: { ptcarid: '2', commerciallongnamefrench: 'Ixe' }, geometry: { coordinates: [4.10, 51.0] } },
  { properties: { ptcarid: '3', commerciallongnamedutch: 'Bee' }, geometry: { coordinates: [4.10, 51.10] } }
] };

test('rail graph: sections oriented, stations linked by name or distance', () => {
  const rail = compactRail(SECTIONS, POINTS);
  assert.equal(rail.sections.length, 2);
  const g = buildRailGraph(rail, [['8800001', 'Aa Stad', 51.004, 4.0], ['8800003', 'Elders', 51.1003, 4.1001], ['8800009', 'Ver', 50.0, 3.0]]);
  assert.equal(g.uicToNode.get('8800001'), '1', 'by name, 450 m away');
  assert.equal(g.uicToNode.get('8800003'), '3', 'by distance');
  assert.equal(g.uicToNode.has('8800009'), false);
  assert.deepEqual(g.edges[0].pts[0], [51, 4], 'reversed to start at its from-station');
});

test('railPath follows the track around the corner, starting and ending on the stations', () => {
  const g = buildRailGraph(compactRail(SECTIONS, POINTS), [['8800001', 'Aa-Stad', 51.0, 4.0], ['8800003', 'Bee', 51.1, 4.1]]);
  const p = railPath(g, '8800001', '8800003', [[51.0, 4.0], [51.1, 4.1]]);
  assert.ok(p);
  assert.ok(p.pts.some((q) => q[0] === 51 && q[1] === 4.1), 'passes the corner');
  assert.ok(Math.abs(p.km - 18.1) < 0.3, `≈ 7 km east + 11 km north, got ${p.km}`);
  const back = railPath(g, '8800003', '8800001', [[51.1, 4.1], [51.0, 4.0]]);
  assert.deepEqual(back.pts.slice(0, 2), [[51.1, 4.1], [51, 4.1]], "from B straight to the corner");
  assert.equal(railPath(g, '8800001', '8800009'), null, 'unknown station');
  // halfway in distance is the corner region, heading north on the second leg
  const q = along(p, 0.75);
  assert.equal(q.lon, 4.1);
  assert.equal(q.heading, 0);
});

test('railPath rejects a detour much longer than the straight line', () => {
  const g = buildRailGraph(compactRail(SECTIONS, POINTS), [['8800001', 'Aa-Stad', 51.0, 4.0], ['8800003', 'Bee', 51.1, 4.1]]);
  // pretend the stations are 1 km apart: an 18 km route is then not plausible
  assert.equal(railPath(g, '8800001', '8800003', [[51.0, 4.0], [51.009, 4.0]]), null);
});

test('positionOf uses the track when there is one', () => {
  const g = buildRailGraph(compactRail(SECTIONS, POINTS), [['8800001', 'Aa-Stad', 51.0, 4.0], ['8800003', 'Bee', 51.1, 4.1]]);
  const st = [['8800001', 'Aa-Stad', 51.0, 4.0], ['8800003', 'Bee', 51.1, 4.1]];
  const run = { nr: '1', stops: [[0, 1000, 1000], [1, 2000, 2000]] };
  const pathFor = (a, b) => railPath(g, st[a][0], st[b][0], [[st[a][2], st[a][3]], [st[b][2], st[b][3]]]);
  const onTrack = positionOf(run, st, 1750, null, pathFor);
  assert.equal(onTrack.onTrack, true);
  assert.equal(onTrack.lon, 4.1, 'on the north-going leg, not the diagonal');
  const straight = positionOf(run, st, 1750);
  assert.ok(straight.lon < 4.1 && straight.lat < 51.1);
  assert.equal(positionOf(run, st, 980, null, pathFor).heading, 90, 'waiting at A, pointing east along the track');
});

test('runProfile: pulls away, cruises and brakes in exactly the scheduled time', () => {
  const p = runProfile(10, 600); // 10 km in 10 min
  assert.equal(p.at(0), 0);
  assert.ok(Math.abs(p.at(600) - 10) < 1e-9);
  assert.equal(p.speed(0), 0);
  assert.ok(p.speed(300) > 60 && p.speed(300) < 70, `cruise ≈ 62 km/h, got ${p.speed(300)}`);
  assert.ok(p.at(30) < 10 * 30 / 600, 'behind the constant-speed train while pulling away');
  assert.ok(p.at(570) > 10 * 570 / 600, 'ahead of it while braking');
  for (const km of [0.05, 2, 5, 9.99]) assert.ok(Math.abs(p.at(p.timeAt(km)) - km) < 1e-6, 'timeAt is the inverse of at');
  // impossible with these accelerations (5 km in 1 min): constant speed instead
  const q = runProfile(5, 60);
  assert.equal(q.at(30), 2.5);
});

test('passageTime: when a run passes a point along a section', () => {
  const r = passageTime(RUN, STATIONS, 2, 0, null);
  assert.equal(r.at, T0 + 360, 'at km 0 it is the departure from the previous stop');
  const late = passageTime(RUN, STATIONS, 2, 1, { delay: 120, stops: [] });
  assert.ok(late.at > T0 + 360 + 120 && late.delay === 120);
  assert.equal(passageTime(RUN, STATIONS, 2, 1, { cancelled: true }), null);
});

test('estimateTrains: positions ahead for smooth movement along the track', () => {
  const [t] = estimateTrains({ stations: STATIONS, runs: [RUN] }, (T0 + 100) * 1000, { aheadSec: [5, 10] });
  assert.equal(t.ahead.length, 2);
  assert.ok(t.ahead[1][0] < t.ahead[0][0] && t.ahead[0][0] < t.lat, 'further south every 5 s');
});
