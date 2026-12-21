import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeNsVehicles, normalizeNsStations, normalizeNsJourney } from '../server/spoor/ns.js';
import { normalizeIrailStations } from '../server/spoor/irail.js';
import { mergeStations } from '../server/spoor/stations.js';
import { createCache } from '../server/spoor/http.js';
import { pollMs, settingsPatch } from '../server/spoor/index.js';

test('NS vehicles: normalized, invalid entries skipped, duplicates keep the best fix', () => {
  const trains = normalizeNsVehicles({
    payload: {
      treinen: [
        { treinNummer: 3456, ritId: '3456', lat: 52.0889, lng: 5.1103, snelheid: 121.6, richting: 365.2, horizontaleNauwkeurigheid: 12, type: 'IC' },
        { treinNummer: 3456, lat: 52.0890, lng: 5.1104, snelheid: 121, richting: 5, horizontaleNauwkeurigheid: 3, type: 'IC' },
        { treinNummer: 'abc', lat: 52, lng: 5 },
        { treinNummer: 7000, lat: 0, lng: 0 },
        { treinNummer: 7001, lat: 'x', lng: 5 },
        { treinNummer: 5512, lat: '51.9', lng: '4.4', snelheid: -1, type: 'spr' }
      ]
    }
  });
  assert.equal(trains.length, 2);
  const ic = trains.find((t) => t.nr === '3456');
  assert.equal(ic.accuracyM, 3, 'more precise duplicate wins');
  assert.equal(ic.heading, 5);
  assert.equal(ic.id, 'nl:3456');
  assert.equal(ic.source, 'gps');
  const spr = trains.find((t) => t.nr === '5512');
  assert.equal(spr.category, 'SPR');
  assert.equal(spr.speed, 0, 'negative speed clamps to 0');
  assert.equal(spr.lat, 51.9);
});

test('NS vehicles: garbage input gives an empty list, not a crash', () => {
  for (const v of [null, undefined, {}, { payload: 'x' }, []]) assert.deepEqual(normalizeNsVehicles(v), []);
});

test('NS heading wraps into 0..359', () => {
  const [t] = normalizeNsVehicles({ payload: { treinen: [{ treinNummer: 1, lat: 52, lng: 5, richting: -90 }] } });
  assert.equal(t.heading, 270);
});

test('NS stations: UIC without leading zeros, invalid skipped', () => {
  const st = normalizeNsStations({
    payload: [
      { UICCode: '8400058', code: 'asd', namen: { lang: 'Amsterdam Centraal' }, land: 'NL', lat: 52.3789, lng: 4.9004 },
      { UICCode: '8400000', namen: { lang: '' }, lat: 1, lng: 1 },
      { UICCode: '8400001', namen: { lang: 'Nergens' }, lat: null, lng: 4 }
    ]
  });
  assert.equal(st.length, 1);
  assert.deepEqual(st[0], { uic: '8400058', code: 'ASD', name: 'Amsterdam Centraal', country: 'NL', lat: 52.3789, lon: 4.9004, source: 'ns' });
});

test('iRail stations: lon/lat from locationX/Y, country from the UIC prefix', () => {
  const st = normalizeIrailStations({
    station: [
      { id: 'BE.NMBS.008821006', name: 'Antwerpen-Centraal', locationX: '4.421101', locationY: '51.2172' },
      { id: 'BE.NMBS.008400058', name: 'Amsterdam-Centraal', locationX: '4.9004', locationY: '52.3789' },
      { id: 'BE.NMBS.008014008', name: 'Aachen Hbf', locationX: '6.091', locationY: '50.767' },
      { id: 'BE.NMBS.000000000', name: 'Broken', locationX: '0', locationY: '0' }
    ]
  });
  assert.equal(st.length, 3);
  assert.equal(st[0].lon, 4.421101);
  assert.equal(st[0].lat, 51.2172);
  assert.equal(st[0].uic, '8821006');
  assert.equal(st[0].country, 'BE');
  assert.equal(st[1].country, 'NL');
  assert.equal(st[2].country, '');
});

test('mergeStations: one record per UIC, home operator wins, other countries dropped', () => {
  const ns = [{ uic: '8400058', code: 'ASD', name: 'Amsterdam Centraal', country: 'NL', lat: 52.3789, lon: 4.9004, source: 'ns' }];
  const irail = [
    { uic: '8400058', code: '', name: 'Amsterdam-Centraal', country: 'NL', lat: 52.37, lon: 4.9, source: 'irail' },
    { uic: '8821006', code: '', name: 'Antwerpen-Centraal', country: 'BE', lat: 51.2172, lon: 4.421101, source: 'irail' },
    { uic: '8014008', code: '', name: 'Aachen Hbf', country: '', lat: 50.767, lon: 6.091, source: 'irail' }
  ];
  // order of the lists must not matter
  for (const merged of [mergeStations(ns, irail), mergeStations(irail, ns)]) {
    assert.equal(merged.length, 2);
    const asd = merged.find((s) => s.uic === '8400058');
    assert.equal(asd.name, 'Amsterdam Centraal', 'NS record wins in NL');
    assert.equal(asd.code, 'ASD');
    assert.ok(merged.some((s) => s.name === 'Antwerpen-Centraal'));
  }
});

test('NS journey: origin, destination, stops, passing points and stock', () => {
  const j = normalizeNsJourney({
    payload: {
      stops: [
        {
          stop: { name: 'Amsterdam Centraal', lat: 52.3789, lng: 4.9004, countryCode: 'NL', uicCode: '8400058' },
          status: 'ORIGIN',
          arrivals: [],
          departures: [{
            product: { shortCategoryName: 'IC', longCategoryName: 'Intercity', operatorName: 'NS' },
            plannedTime: '2026-12-21T10:00:00+0100', actualTime: '2026-12-21T10:02:00+0100', delayInSeconds: 120,
            plannedTrack: '5', actualTrack: '7', cancelled: false
          }],
          actualStock: { trainType: 'ICNG', numberOfSeats: 400, trainParts: [{ stockIdentifier: '3101', image: { uri: 'https://example.test/icng.png' } }, { stockIdentifier: '3102', image: { uri: 'javascript:alert(1)' } }] }
        },
        { stop: { name: 'Duivendrecht', lat: 52.32, lng: 4.93 }, status: 'PASSING', arrivals: [], departures: [] },
        {
          stop: { name: 'Utrecht Centraal', lat: 52.0889, lng: 5.1103, countryCode: 'NL', uicCode: '8400621' },
          status: 'DESTINATION',
          arrivals: [{ plannedTime: '2026-12-21T10:27:00+0100', plannedTrack: '18', cancelled: true }],
          departures: []
        }
      ]
    }
  }, '1234');
  assert.equal(j.origin, 'Amsterdam Centraal');
  assert.equal(j.destination, 'Utrecht Centraal');
  assert.equal(j.stops.length, 3);
  assert.equal(j.stops[1].passing, true);
  assert.equal(j.product.category, 'IC');
  assert.equal(j.stops[0].dep.delayMin, 2);
  assert.equal(j.stops[0].dep.track, '7');
  assert.equal(j.stops[0].dep.trackChanged, true);
  assert.equal(j.stops[2].arr.cancelled, true);
  assert.equal(j.stock.type, 'ICNG');
  assert.equal(j.stock.parts[0].image, 'https://example.test/icng.png');
  assert.equal(j.stock.parts[1].image, '', 'non-https picture URLs are dropped');
});

test('createCache: fresh hit, single flight, stale value kept on failure', async () => {
  let clock = 0;
  const cache = createCache(() => clock);
  let calls = 0;
  const load = async () => { calls++; return calls; };
  const [a, b] = await Promise.all([cache.get('k', 100, load), cache.get('k', 100, load)]);
  assert.equal(calls, 1, 'concurrent callers share one load');
  assert.equal(a.value, 1); assert.equal(b.value, 1);
  clock = 50;
  assert.equal((await cache.get('k', 100, load)).value, 1, 'still fresh');
  clock = 200;
  const r = await cache.get('k', 100, async () => { throw new Error('down'); });
  assert.equal(r.value, 1, 'last good value served');
  assert.equal(r.stale, true);
  assert.equal(r.error, 'down');
  await assert.rejects(cache.get('other', 100, async () => { throw new Error('boom'); }), /boom/);
});

test('pollMs and settingsPatch: clamped and safe', () => {
  assert.equal(pollMs({ pollSec: 1 }), 10000);
  assert.equal(pollMs({ pollSec: 999 }), 120000);
  assert.equal(pollMs({}), 15000);
  assert.deepEqual(settingsPatch({ enabled: true, nsKey: '  abc  ', pollSec: 5 }), { enabled: true, nsKey: 'abc', pollSec: 10 });
  assert.deepEqual(settingsPatch({ nsKey: '••••' }), {}, 'masked value never overwrites the key');
  assert.deepEqual(settingsPatch({ nsKey: '' }), {}, 'empty field keeps the stored key');
  assert.deepEqual(settingsPatch({ clearNsKey: true }), { nsKey: '' });
  assert.deepEqual(settingsPatch({ enabled: 'yes', evil: 1 }), {});
});
