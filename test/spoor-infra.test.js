import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  crossingKind, normalizeCrossings, electrification, normalizeLineSections, normalizeEtcs, normalizeKmPosts,
  normalizePlatforms, normalizeTodayPunctuality, normalizeIncidents, normalizeCauses,
  parseWktLine, eraNlCodes, normalizeEraSpeed, createLayerStore, geoLines
} from '../server/spoor/infra.js';
import { normalizeTransitous, planUrl } from '../server/spoor/transitous.js';
import { nodePath, normName } from '../server/spoor/railgeo.js';

test('crossings: kind from the Infrabel type, bad positions dropped', () => {
  assert.equal(crossingKind('Active signalling with half barriers'), 'half');
  assert.equal(crossingKind('Active signalling with full barriers'), 'full');
  assert.equal(crossingKind('Active signalling without barriers'), 'lights');
  assert.equal(crossingKind('Passive signalling'), 'passive');
  const out = normalizeCrossings([
    { fld_naam_ramses: 'L-36-14', type_lc: 'Active signalling with half barriers', fld_postcode_en_gemeente: '4257 BERLOZ', position_du_passage_a_niveau: { lon: 5.2108037, lat: 50.7051380 } },
    { fld_naam_ramses: 'x', position_du_passage_a_niveau: { lon: null, lat: 50 } }
  ]);
  assert.deepEqual(out, [{ id: 'L-36-14', lat: 50.70514, lon: 5.2108, kind: 'half', place: '4257 BERLOZ' }]);
});

test('line sections: electrification, tracks and simplified lines', () => {
  assert.equal(electrification('3kV DC'), '3kV');
  assert.equal(electrification('25kV AC'), '25kV');
  assert.equal(electrification('Not Electrified'), 'none');
  const out = normalizeLineSections({ features: [
    { properties: { label: '82', ptcarfromname: 'AALST', ptcartoname: 'BURST', ecs_voltfreq: 'Not Electrified', nrtracks: 1 }, geometry: { type: 'LineString', coordinates: [[4.03, 50.94], [4.0, 50.95]] } },
    { properties: { label: '1' }, geometry: null }
  ] });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { line: '82', from: 'AALST', to: 'BURST', elec: 'none', tracks: 1, lines: [[[50.94, 4.03], [50.95, 4.0]]] });
  // GeoJSON is lon/lat; MultiLineString gives several lines
  assert.equal(geoLines({ type: 'MultiLineString', coordinates: [[[4, 50], [4.1, 50.1]], [[5, 51], [5.1, 51.1]]] }).length, 2);
});

test('ETCS and kilometre posts', () => {
  const e = normalizeEtcs({ features: [{ properties: { etcs_level: 'ETCS L2 FS', line_name_input: '36N', track_code: '1' }, geometry: { type: 'LineString', coordinates: [[4.5, 50.8], [4.6, 50.85]] } }] });
  assert.equal(e[0].level, 'ETCS L2 FS');
  assert.equal(e[0].lines[0][0][0], 50.8);
  assert.deepEqual(normalizeKmPosts([{ geo_point_2d: { lon: 3.4094109, lat: 50.9854200 }, name: '24' }, { geo_point_2d: {} }]), [[50.98542, 3.40941, '24']]);
});

test('platform heights per station, sorted by platform number', () => {
  const out = normalizePlatforms([
    { longnamedutch: 'ANTWERPEN-CENTRAAL', quai: 12, height: 'High', platform_type: 'Central' },
    { longnamedutch: 'ANTWERPEN-CENTRAAL', quai: 2, height: 'Low', platform_type: 'Lateral' }
  ], normName);
  assert.deepEqual(out.antwerpencentraal.map((p) => [p.nr, p.height]), [['2', 'low'], ['12', 'high']]);
});

test('punctuality today: per hour and the day total', () => {
  const out = normalizeTodayPunctuality([
    { uurinterval: '[08u-09u]', aantalmetingen: 200, aantal_stipt: 180 },
    { uurinterval: '[07u-08u]', aantalmetingen: 100, aantal_stipt: 100 },
    { uurinterval: 'nonsense', aantalmetingen: 5, aantal_stipt: 5 }
  ]);
  assert.deepEqual(out.hours.map((h) => [h.hour, h.pct]), [[7, 100], [8, 90]]);
  assert.equal(out.n, 300);
  assert.equal(out.pct, 93.3);
});

test('incidents newest first; causes grouped by month, biggest share first', () => {
  const inc = normalizeIncidents([
    { date: '2026-11-19', lijn: '75', plaats: 'DE PINTE', aard_van_incident: 'Schade treinmaterieel', incident_desciption: 'Damage rolling stock', min_delay: 1499, sup: 28 },
    { date: '2026-11-25', lijn: '59', plaats: 'BEERVELDE', aard_van_incident: 'X', incident_desciption: 'Y', min_delay: 10, sup: 1 },
    { date: 'bad' }
  ]);
  assert.deepEqual(inc.map((x) => x.date), ['2026-11-25', '2026-11-19']);
  assert.equal(inc[1].whatEn, 'Damage rolling stock');
  const c = normalizeCauses([
    { jaar_maand: '2026-10', verantwoordelijk: 'NMBS', responsible: 'SNCB/NMBS', aandeel: 30 },
    { jaar_maand: '2026-11', verantwoordelijk: 'Derden', responsible: 'Third parties', aandeel: 17.8 },
    { jaar_maand: '2026-11', verantwoordelijk: 'NMBS', responsible: 'SNCB/NMBS', aandeel: 39.8 }
  ]);
  assert.equal(c[0].month, '2026-11');
  assert.deepEqual(c[0].causes.map((x) => x.nl), ['NMBS', 'Derden']);
});

test('ERA RINF: WKT lines, Dutch station codes, max speed per section', () => {
  assert.deepEqual(parseWktLine('LINESTRING (5.9393 51.6444, 5.9971 51.5921)'), [[51.6444, 5.9393], [51.5921, 5.9971]]);
  assert.equal(parseWktLine('POINT(4 50)'), null);
  assert.deepEqual(eraNlCodes('Ah-Vl_NLBmr_NLVlb_2026-05-29_2099-12-31'), ['bmr', 'vlb']);
  assert.equal(eraNlCodes('8d910213e9'), null);
  const out = normalizeEraSpeed({ results: { bindings: [
    { sol: { value: 'http://data.europa.eu/949/sectionOfLine/Ah-Vl_NLBmr_NLVlb_x' }, c: { value: 'http://publications.europa.eu/resource/authority/country/NLD' }, vmax: { value: '125' }, wkt: { value: 'LINESTRING (5.9393 51.6444, 5.9971 51.5921)' }, line: { value: 'Ah-Vl' } },
    { sol: { value: 'http://data.europa.eu/949/sectionOfLine/abc' }, c: { value: 'http://publications.europa.eu/resource/authority/country/BEL' }, wkt: { value: 'LINESTRING (4.69 50.57, 4.70 50.56)' } },
    { sol: { value: 'x' }, c: { value: 'BEL' }, wkt: { value: 'garbage' } }
  ] } });
  assert.equal(out.length, 2);
  assert.deepEqual([out[0].country, out[0].v, out[0].line], ['NL', 125, 'Ah-Vl']);
  assert.deepEqual([out[1].country, out[1].v], ['BE', null]);
});

test('nodePath: route between two graph nodes along the edges', () => {
  const graph = {
    adj: new Map([['a', [0]], ['b', [0, 1]], ['c', [1]]]),
    edges: [{ a: 'a', b: 'b', pts: [[50, 4], [50, 4.1]], km: 7 }, { a: 'b', b: 'c', pts: [[50, 4.1], [50, 4.2]], km: 7 }]
  };
  const p = nodePath(graph, 'a', 'c');
  assert.deepEqual(p.pts, [[50, 4], [50, 4.1], [50, 4.2]]);
  assert.equal(nodePath(graph, 'a', 'x'), null);
});

test('layer store: loads once, keeps it on disk, serves the old copy when a refresh fails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmp-layers-'));
  let t = 1000, calls = 0, fail = false;
  const layers = { demo: { ttl: 100, load: async () => { calls++; if (fail) throw new Error('down'); return [calls]; } } };
  const store = createLayerStore({ dataDir: dir, now: () => t, layers, log: { warn() {} } });
  assert.deepEqual((await store.get('demo')).data, [1]);
  assert.deepEqual((await store.get('demo')).data, [1]);
  assert.equal(calls, 1);
  assert.ok(fs.existsSync(path.join(dir, 'spoor-layer-demo.json')));
  t += 500; fail = true;
  const r = await store.get('demo'); // stale: served at once, refreshed in the background
  assert.deepEqual([r.data, r.stale], [[1], true]);
  await new Promise((res) => setTimeout(res, 10));
  // a new store reads the file instead of loading
  const store2 = createLayerStore({ dataDir: dir, now: () => 1050, layers, log: { warn() {} } });
  assert.deepEqual((await store2.get('demo')).data, [1]);
  await assert.rejects(store2.get('nope'));
});

test('Transitous: itineraries become connections (trains, transfers, delays)', () => {
  const json = { itineraries: [{
    duration: 7200,
    legs: [
      { mode: 'WALK', from: { name: 'START' }, to: { name: 'Utrecht Centraal' } },
      { mode: 'REGIONAL_RAIL', displayName: 'ICD38', tripShortName: '3870', agencyName: 'NS', realTime: true,
        from: { name: 'Utrecht Centraal', scheduledDeparture: '2026-12-21T19:06:00Z', departure: '2026-12-21T19:08:00Z', scheduledTrack: '14', track: '15' },
        to: { name: 'Rotterdam Centraal', scheduledArrival: '2026-12-21T20:05:00Z', arrival: '2026-12-21T20:05:00Z' } },
      { mode: 'LONG_DISTANCE', displayName: 'EC', tripShortName: '9270', agencyName: 'NS International',
        from: { name: 'Rotterdam Centraal (NL)', scheduledDeparture: '2026-12-21T20:10:00Z' },
        to: { name: 'Antwerpen-Centraal', scheduledArrival: '2026-12-21T21:16:00Z', arrival: '2026-12-21T21:20:00Z' } },
      { mode: 'WALK', from: { name: 'Antwerpen-Centraal' }, to: { name: 'END' } }
    ]
  }, { legs: [{ mode: 'WALK' }] }] };
  const [c, ...rest] = normalizeTransitous(json);
  assert.equal(rest.length, 0);
  assert.equal(c.dep.station, 'Utrecht Centraal');
  assert.deepEqual([c.dep.delayMin, c.dep.track, c.dep.trackChanged], [2, '15', true]);
  assert.deepEqual([c.arr.station, c.arr.delayMin], ['Antwerpen-Centraal', 4]);
  assert.deepEqual(c.trains.map((x) => `${x.category} ${x.nr}`), ['ICD 3870', 'EC 9270']);
  assert.deepEqual(c.transfers.map((x) => x.station), ['Rotterdam Centraal']);
  assert.equal(c.durationMin, 120);
  assert.equal(c.realtime, true);
  assert.match(planUrl({ lat: 52.1, lon: 5.1 }, { lat: 51.2, lon: 4.4 }), /^https:\/\/api\.transitous\.org\/api\/v5\/plan\?fromPlace=52\.1%2C5\.1&toPlace=51\.2%2C4\.4&transitModes=RAIL/);
});
