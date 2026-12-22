// Operators and logos, the Depot, and putting trains on the track (one network of
// Belgian, Dutch and border lines).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OPERATORS, operatorFor, operatorFromNs, createLogoStore } from '../server/spoor/operators.js';
import { STOCK, stockFamily } from '../server/spoor/stockinfo.js';
import { createPhotoLookup } from '../server/spoor/photos.js';
import { compositionUnits, depotView, isNewUnit, NEW_DAYS, LEARN_DAYS } from '../server/spoor/depot.js';
import { normalizeNsDay, busiestNl, enrichNl } from '../server/spoor/nltrains.js';
import { joinNetworks, lineParts, borderParts, railPath, routeEdges, snapToTrack, walkTrack, nearestOnEdges } from '../server/spoor/railgeo.js';
import { withoutBorderPoints, distKm } from '../server/spoor/estimate.js';
import { normalizeIrailComposition } from '../server/spoor/irail.js';
import { nlCrossingKind, normalizeProrailCrossings, normalizeProrailKm, prorailRows } from '../server/spoor/infra.js';
import { openSpoorDb } from '../server/spoor/db.js';

const DAY = 86400000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'spoor-'));

// ------------------------------------------------------------------ operators
test('operatorFromNs / operatorFor: NS names, categories and rolling stock', () => {
  for (const [name, op] of [['NS', 'ns'], ['R-net NS', 'ns'], ['RRReis A', 'arriva'], ['Blauwnet K', 'keolis'], ['R-net Qb', 'qbuzz'], ['Eu Sleeper', 'sleeper'], ['???', null]]) {
    assert.equal(operatorFromNs(name), op, name);
  }
  assert.equal(operatorFor({ country: 'BE', category: 'IC' }), 'nmbs');
  assert.equal(operatorFor({ country: 'BE', category: 'EUR' }), 'eurostar');
  assert.equal(operatorFor({ country: 'NL', category: 'SPR' }), 'ns');
  assert.equal(operatorFor({ country: 'NL', category: 'ICE', nsName: 'NS Int' }), 'db');
  assert.equal(operatorFor({ country: 'NL', category: 'ST' }), null);
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const reply = (status, { location, body = PNG } = {}) => ({ status, ok: status === 200, headers: new Map(location ? [['location', location]] : []), arrayBuffer: async () => body });

test('createLogoStore: follows redirects inside Wikimedia only, caches the PNG', async () => {
  const dataDir = tmp(), asked = [];
  const logo = createLogoStore({ dataDir, fetchImpl: async (u) => { asked.push(new URL(u).hostname); return asked.length === 1 ? reply(302, { location: 'https://thumb.wikimedia.org/x.png' }) : reply(200); } });
  assert.deepEqual(await logo('ns'), PNG);
  assert.deepEqual(asked, ['nl.wikipedia.org', 'thumb.wikimedia.org']);
  // a new store reads it from disk
  const again = createLogoStore({ dataDir, fetchImpl: async () => { throw new Error('no network'); } });
  assert.deepEqual(await again('ns'), PNG);
  for (const bad of ['nope', '__proto__', '../ns', 'vias']) assert.equal(await again(bad), null, bad);
});

test('createLogoStore: refuses other hosts and other content, and waits before a retry', async () => {
  for (const location of ['https://evil.example/x.png', 'http://upload.wikimedia.org/x.png', 'https://evilwikimedia.org/x', 'http://127.0.0.1/']) {
    let n = 0;
    const logo = createLogoStore({ dataDir: tmp(), fetchImpl: async () => { n++; return reply(302, { location }); } });
    assert.equal(await logo('ns'), null);
    assert.equal(await logo('ns'), null);
    assert.equal(n, 1, location);
  }
  const html = createLogoStore({ dataDir: tmp(), fetchImpl: async () => reply(200, { body: Buffer.from('<svg onload=x>') }) });
  assert.equal(await html('ns'), null);
});

// ------------------------------------------------------------------ rolling stock
test('stockFamily: names of NS and NMBS stock lead to one family, all with facts', () => {
  const cases = { 'Virm-6': 'VIRM', 'ICNG-B 8': 'ICNG', 'Flirt 3 FFF': 'FLIRT', 'SNG-III': 'SNG', AM80M: 'AM80', MS96: 'AM96', M6BUH: 'M6', HLE19: 'HLE18', 'GTW-E 2/8 Arriva': 'GTW', 'WI-WI Arriva': 'WINK' };
  for (const [t, f] of Object.entries(cases)) { assert.equal(stockFamily(t), f, t); assert.ok(STOCK[f]?.name, f); }
  assert.equal(stockFamily(''), '');
});

test('createPhotoLookup: many types in one request, and quiet after "too many requests"', async () => {
  let calls = 0;
  const page = (title) => ({ title, thumbnail: { source: 'https://upload.wikimedia.org/x.jpg' }, fullurl: 'https://nl.wikipedia.org/wiki/X' });
  const ok = createPhotoLookup({ dataDir: tmp(), fetchImpl: async () => { calls++; return { ok: true, status: 200, json: async () => ({ query: { pages: { 1: page(STOCK.VIRM.articles[0]), 2: page(STOCK.SNG.articles[0]) } } }) }; } });
  ok.warm(['VIRM VI', 'SNG-III', 'VIRM IV', 'nonsense', 'M7']);
  assert.equal((await ok('VIRM')).title, STOCK.VIRM.articles[0]);
  assert.equal(calls, 1);
  assert.ok(ok.cached('SNG') && !ok.cached('M7'));
  let n = 0;
  const busy = createPhotoLookup({ dataDir: tmp(), fetchImpl: async () => { n++; return { ok: false, status: 429, headers: new Map([['retry-after', '60']]) }; } });
  assert.equal(await busy('VIRM'), null);
  assert.equal(await busy('SNG'), null);
  assert.equal(n, 1);
});

// ------------------------------------------------------------------ depot
test('compositionUnits: one row per unit; without a number only regional operators, per type', () => {
  const nl = compositionUnits('NL', { parts: [{ id: '9401', type: 'VIRM VI', cars: 6, seats1: 100, seats2: 400 }, { id: '9401', type: 'VIRM VI' }, { id: '', type: 'VIRM IV' }] }, 'ns');
  assert.deepEqual(nl.map((u) => [u.key, u.family, u.cars]), [['nl:9401', 'VIRM', 6]]);
  assert.deepEqual(compositionUnits('NL', { parts: [{ type: 'GTW 2/8' }, { type: 'GTW 2/8' }] }, 'arriva').map((u) => u.key), ['nl:arriva:GTW 2/8']);
  assert.deepEqual(compositionUnits('BE', { parts: [{ id: '8601', type: 'M6' }, { id: '', type: 'M6' }] }, 'nmbs').map((u) => u.key), ['be:M6:8601']);
  assert.deepEqual(compositionUnits('NL', null, 'ns'), []);
});

test('isNewUnit: not in the learning week, then for a week', () => {
  const start = 1e12, later = start + LEARN_DAYS * DAY;
  assert.equal(isNewUnit(start + DAY, start, start + DAY), false);
  assert.equal(isNewUnit(later, start, later + DAY), true);
  assert.equal(isNewUnit(later, start, later + NEW_DAYS * DAY), false);
});

test('db + depotView: units keep their latest run, and are linked to the train on the map', () => {
  const db = openSpoorDb(tmp());
  const now = Date.UTC(2026, 11, 22, 12), day = '2026-12-22';
  const units = compositionUnits('NL', { parts: [{ id: '9401', type: 'VIRM VI', cars: 6, facilities: ['WIFI'] }, { id: '2401', type: 'SNG-III' }] }, 'ns');
  const train = { id: 'nl:3035', nr: '3035', country: 'NL', category: 'IC', origin: 'Nijmegen', destination: 'Den Helder' };
  db.recordStock(day, train, units, now);
  db.recordStock(day, { ...train, id: 'nl:3050', nr: '3050', destination: 'Nijmegen' }, units.slice(0, 1), now + 60000);
  const v = depotView(db.stock(), { startTs: db.stockStart(), runningIds: new Set(['nl:3050']), today: day, now: now + 60000, photo: (f) => (f === 'VIRM' ? { url: 'x' } : null) });
  assert.equal(v.items.length, 2);
  const u = v.items.find((x) => x.unit === '9401');
  assert.deepEqual([u.nr, u.destination, u.running, u.fresh, u.facilities], ['3050', 'Nijmegen', 'nl:3050', false, ['WIFI']]);
  assert.equal(v.items.find((x) => x.unit === '2401').running, null); // its train is no longer on the map
  assert.equal(v.learningUntil, now + LEARN_DAYS * DAY);
  assert.ok(v.types.find((t) => t.family === 'VIRM').photo);
  assert.deepEqual(db.stockRuns('nl:9401').map((r) => r.nr).sort(), ['3035', '3050']);
  assert.deepEqual(db.stockRuns("x' OR 1=1 --"), []);
});

test('normalizeIrailComposition: a trainset is one unit with its cars, length and seats added up', () => {
  const car = (n, extra) => ({ materialNumber: n, materialType: { parent_type: 'AM96' }, lengthInMeter: '26', seatsFirstClass: '0', seatsSecondClass: '80', ...extra });
  const c = normalizeIrailComposition({ composition: { segments: { segment: [{ composition: { units: { unit: [car('441'), car('441', { hasToilets: '1', seatsFirstClass: '30' }), car('442')] } } }] } } });
  assert.deepEqual(c.parts.map((p) => [p.id, p.cars, p.lengthM, p.seats1, p.seats2]), [['441', 2, 52, 30, 160], ['442', 1, 26, 0, 80]]);
  assert.deepEqual([c.cars, c.lengthM, c.parts[0].facilities], [3, 78, ['TOILET']]);
});

// ------------------------------------------------------------------ on the track
// Two parallel networks that share station B (at [51, 4.1]), 100 m apart.
const line = (pts) => ({ lines: [['', '', pts]] });
const STATIONS = [['1', 'A', 51.0, 4.0], ['2', 'B', 51.0, 4.1], ['3', 'C', 51.0, 4.2]];
const net = () => joinNetworks([
  { ...lineParts(line([[51.0, 4.0], [51.0, 4.05], [51.0, 4.1]]))[0], id: 'x' },
  { ...lineParts(line([[51.001, 4.1], [51.02, 4.15], [51.001, 4.2]]))[0], id: 'y' }
], STATIONS);

test('joinNetworks: a route crosses from one network into the other and stays on the track', () => {
  const p = railPath(net(), '1', '3', [[51, 4], [51, 4.2]]);
  assert.ok(p);
  assert.ok(p.pts.some(([lat]) => lat === 51.02)); // over the bend, not straight on
  assert.equal(railPath(net(), '1', '9'), null);
});

test('joinNetworks: a station halfway a line lies on it', () => {
  const g = joinNetworks(lineParts(line([[51.0, 4.0], [51.0, 4.2]])), STATIONS.map((s) => (s[0] === '2' ? [s[0], s[1], 51.003, 4.1] : s)));
  const p = railPath(g, '1', '2');
  assert.deepEqual(p.pts.at(-1).map((x) => +x.toFixed(4)), [51, 4.1]);
});

test('snapToTrack + walkTrack: a GPS fix beside the track moves on along the bend', () => {
  const g = net(), route = routeEdges(g, ['1', '2', '3']);
  const s = snapToTrack(g, { lat: 51.0009, lon: 4.02, heading: 90, speed: 100 }, { route });
  assert.ok(Math.abs(s.lat - 51) < 1e-6 && s.dKm > 0.05 && s.dKm < 0.15);
  const ahead = walkTrack(g, s, [1, 6, 8], route);
  for (const p of ahead) assert.ok((nearestOnEdges(g, p, 1)?.dKm ?? 9) < 0.002, String(p));
  assert.ok(ahead[2][1] > ahead[1][1] && ahead[1][1] > ahead[0][1]);
  assert.equal(snapToTrack(g, { lat: 52, lon: 4.02, heading: 90, speed: 100 }), null);
});

test('borderParts: the shipped lines reach Luxembourg, Lille, Paris, Aachen and Cologne without gaps', () => {
  const parts = borderParts();
  const g = joinNetworks(parts, [['lux', '', 49.6, 6.1333], ['arlon', '', 49.6797, 5.8099], ['paris', '', 48.8801, 2.3546], ['mons', '', 50.4541, 3.9422], ['aulnoye', '', 50.1974, 3.8434], ['koln', '', 50.9431, 6.959], ['aachen', '', 50.7678, 6.0914], ['welk', '', 50.6603, 5.9756]]);
  for (const [a, b, min, max] of [['lux', 'arlon', 25, 32], ['koln', 'welk', 75, 95], ['mons', 'paris', 230, 270]]) {
    const p = railPath(g, a, b);
    assert.ok(p && p.km > min && p.km < max, `${a}-${b}: ${p?.km}`);
  }
  for (const { graph } of parts) for (const e of graph.edges) for (let i = 1; i < e.pts.length; i++) assert.ok(distKm(e.pts[i - 1], e.pts[i]) < 15);
});

test('withoutBorderPoints: border "stations" are no stops', () => {
  const ix = { stations: [['1', 'Essen', 0, 0], ['2', 'Essen-Grens', 0, 0], ['3', 'Roosendaal', 0, 0], ['4', 'Gouvy-Frontière', 0, 0]], runs: [{ nr: 1, stops: [[0], [1], [2]] }, { nr: 2, stops: [[0], [2]] }] };
  const out = withoutBorderPoints(ix);
  assert.deepEqual(out.runs.map((r) => r.stops.map((s) => s[0])), [[0, 2], [0, 2]]);
  assert.equal(out.runs[1], ix.runs[1]);
});

// ------------------------------------------------------------------ Dutch trains
const NSDAY = {
  3035: { a: { stationCode: 'nm', vertrektijd: '2026-12-22T10:00:00+0100', treindelen: [{ type: 'VIRM VI', vervoerder: 'NS' }] }, b: { stationCode: 'ut', vertrektijd: '2026-12-22T11:00:00+0100' } },
  x: {}, 12: { a: { stationCode: 'ut' } }
};
test('normalizeNsDay, busiestNl, enrichNl: operator, stock, origin and live delay', () => {
  const day = normalizeNsDay(NSDAY);
  assert.deepEqual([...day.keys()], ['3035']);
  assert.deepEqual(day.get('3035').codes, ['NM', 'UT']);
  assert.equal(normalizeNsDay(null).size, 0);
  const uicOf = (c) => ({ NM: '8400470', UT: '8400621' })[c];
  assert.deepEqual(busiestNl(day, uicOf, 5).sort(), ['8400470', '8400621']);
  const now = Date.UTC(2026, 11, 22, 10);
  const [t, bare] = enrichNl([{ nr: '3035', category: 'IC', lat: 52, lon: 5 }, { nr: '9', category: 'SPR', lat: 52, lon: 5 }], {
    day, uicOf, nameOf: (u, f) => ({ 8400470: 'Nijmegen' })[u] || f, nowMs: now,
    delays: new Map([['3035', { destination: 'Den Helder', stops: [{ dep: now / 1000 - 3600, delay: 60 }, { dep: now / 1000 + 60, delay: 240 }] }]])
  });
  assert.deepEqual([t.op, t.stock, t.origin, t.destination, t.delayMin, t.realtime], ['ns', 'VIRM VI', 'Nijmegen', 'Den Helder', 4, true]);
  assert.deepEqual([bare.op, bare.delayMin], ['ns', undefined]);
});

test('enrichNl: a fix kilometres off (tunnel) goes to the route of the train', () => {
  const g = net(), t = { nr: '3035', category: 'IC', lat: 51.02, lon: 4.02, heading: 90, speed: 90 };
  const day = new Map([['3035', { nsName: 'NS', stock: 'VIRM', codes: ['A', 'B', 'C'] }]]);
  const [far] = enrichNl([t], { day, network: g, uicOf: (c) => ({ A: '1', B: '2', C: '3' })[c] });
  assert.deepEqual([far.lat, far.onTrack], [51, true]);
  assert.equal(enrichNl([t], { network: g })[0].onTrack, undefined); // route unknown: left where it is
});

// ------------------------------------------------------------------ ProRail
test('ProRail level crossings and kilometre posts', async () => {
  for (const [t, k] of [['AHOB', 'half'], ['AHOB-MINI', 'half'], ['AOB', 'full'], ['ADOB', 'full'], ['AKI', 'lights'], ['ALI-B', 'lights'], ['HAKI', 'lights'], ['WILO', 'lights'], ['Geen', 'passive'], ['Onbekend', 'other'], [null, 'other']]) assert.equal(nlCrossingKind(t), k, t);
  const rows = [{ NAAM: '35.2F', OVERWEG_TYPE: 'AHOB', KARAKTER: 'Openbare overweg', LOCATIEAANDUIDING: 'Dorpsstraat', WOONPLAATS: 'Onbekend', GEMEENTE: 'Zwijndrecht', LATITUDE: 51.8331551, LONGITUDE: 4.59518812 }, { LATITUDE: null }];
  assert.deepEqual(normalizeProrailCrossings(rows), [{ id: 'Dorpsstraat', lat: 51.83316, lon: 4.59519, kind: 'half', place: 'Zwijndrecht', type: 'AHOB', private: undefined }]);
  assert.deepEqual(normalizeProrailKm([{ LATITUDE: 50.85, LONGITUDE: 6.08, KM_GEOCODE: 14 }, {}]), [[50.85, 6.08, '14']]);
  // page by page; an error inside an HTTP 200 answer is an error
  const offsets = [];
  const got = await prorailRows(0, '1=1', 'A', async (u) => { const o = new URL(u).searchParams.get('resultOffset'); offsets.push(o); return { ok: true, json: async () => ({ features: [{ attributes: { A: o } }], exceededTransferLimit: o === '0' }) }; });
  assert.deepEqual([got.length, offsets], [2, ['0', '1']]);
  await assert.rejects(prorailRows(0, '', '', async () => ({ ok: true, json: async () => ({ error: { message: 'bad' } }) })), /ProRail: bad/);
});

test('every logo file is an SVG on Wikimedia Commons, every operator has a badge', () => {
  for (const o of Object.values(OPERATORS)) { assert.ok(o.name && o.short && /^#[0-9a-f]{6}$/.test(o.bg)); if (o.logo) assert.match(o.logo, /\.svg$/); }
});
