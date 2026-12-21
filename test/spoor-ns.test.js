// NS APIs beyond positions and journeys: Spoorkaart (track + disruptions on it),
// Virtual Train (composition, crowding), arrivals, OV-fiets, fares, calamities.
// Fixtures are trimmed copies of live responses (December 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeNsSpoorkaart, normalizeNsStoringenGeo, normalizeNsComposition, compositionTypes, normalizeNsCrowding,
  normalizeNsArrivals, normalizeNsDepartures, normalizeNsOvFiets, normalizeNsPrice, nsCalamities, normalizeNsDisruptions,
  normalizeNsStations, nsCountry
} from '../server/spoor/ns.js';
import { buildNsRailGraph, railPath } from '../server/spoor/railgeo.js';

// ---------------------------------------------------------------- Spoorkaart
const SPOORKAART = { payload: { type: 'FeatureCollection', features: [
  { type: 'Feature', geometry: { type: 'LineString', coordinates: [[5.11028, 52.08889], [5.0, 52.2], [4.90028, 52.37889]] }, properties: { from: 'ut', to: 'asd' } },
  { type: 'Feature', geometry: { type: 'LineString', coordinates: [[4.90028, 52.37889], [4.76, 52.31]] }, properties: { from: 'asd', to: 'shl' } },
  { type: 'Feature', geometry: { type: 'Point', coordinates: [5, 52] }, properties: { from: 'x', to: 'y' } },
  { type: 'Feature', geometry: { type: 'LineString', coordinates: [[5, 52], [5.1, 52.1]] }, properties: { from: 'zz', to: 'zz' } }
] } };

test('normalizeNsSpoorkaart: sections between station codes, [lat, lon]', () => {
  const r = normalizeNsSpoorkaart(SPOORKAART);
  assert.equal(r.sections.length, 2);
  assert.deepEqual(r.sections[0].slice(0, 2), ['ut', 'asd']);
  assert.deepEqual(r.sections[0][2][0], [52.08889, 5.11028]);
  assert.deepEqual(normalizeNsSpoorkaart(null), { sections: [] });
});

test('buildNsRailGraph + railPath: route along the Dutch track by UIC', () => {
  const rail = normalizeNsSpoorkaart(SPOORKAART);
  const stations = [
    { uic: '8400621', code: 'UT', lat: 52.08889, lon: 5.11028 },
    { uic: '8400058', code: 'ASD', lat: 52.37889, lon: 4.90028 },
    { uic: '8400561', code: 'SHL', lat: 52.31, lon: 4.76 },
    { uic: '8821006', code: '', lat: 51.2172, lon: 4.4211 }
  ];
  const g = buildNsRailGraph(rail, stations);
  assert.equal(g.uicToNode.get('8400621'), 'ut');
  assert.equal(g.uicToNode.has('8821006'), false);
  const p = railPath(g, '8400621', '8400561');
  assert.ok(p && p.pts.length === 4, 'Utrecht → Schiphol via Amsterdam');
  assert.deepEqual(p.pts[1], [52.2, 5.0]);
});

test('normalizeNsStoringenGeo: geometry per disruption id, repeated sections once', () => {
  const line = [[5.97, 50.89], [5.95, 50.9], [5.7, 50.85]];
  const m = normalizeNsStoringenGeo({ payload: { features: [
    { id: '6070057', type: 'Feature', geometry: { type: 'MultiLineString', coordinates: [line] }, properties: { stations: ['HRL', 'MT'] } },
    { id: '6070057', type: 'Feature', geometry: { type: 'MultiLineString', coordinates: [line] }, properties: {} },
    { id: '7008741', type: 'Feature', geometry: { type: 'LineString', coordinates: [[4.5, 52.1], [4.4, 52.0]] }, properties: {} },
    { id: '', geometry: { type: 'LineString', coordinates: [[4, 52], [4.1, 52]] } }
  ] } });
  assert.equal(m.size, 2);
  assert.equal(m.get('6070057').length, 1);
  assert.deepEqual(m.get('6070057')[0][0], [50.89, 5.97]);
  assert.equal(m.get('7008741')[0].length, 2);
});

// ---------------------------------------------------------------- disruptions + calamities
const DISRUPTIONS = [
  { id: '6070057', type: 'DISRUPTION', title: 'Heerlen - Maastricht.', isActive: true,
    publicationSections: [{ section: { stations: [
      { uicCode: '8400307', stationCode: 'HRL', coordinate: { lat: 50.89083, lng: 5.975 } },
      { uicCode: '8400424', stationCode: 'MT', coordinate: { lat: 50.85028, lng: 5.70556 } }] } }] },
  { id: '72d2c6b7', type: 'CALAMITY', title: 'Schoonmaakstaking', description: 'Neem je afval mee.', priority: 'PRIO_3', isActive: true }
];

test('NS disruptions: id and station sections; calamities kept apart', () => {
  const d = normalizeNsDisruptions(DISRUPTIONS);
  assert.equal(d.length, 1);
  assert.equal(d[0].id, '6070057');
  assert.deepEqual(d[0].sections[0].map((s) => s.uic), ['8400307', '8400424']);
  const c = nsCalamities(DISRUPTIONS);
  assert.deepEqual(c.map((x) => x.title), ['Schoonmaakstaking']);
  assert.equal(c[0].text, 'Neem je afval mee.');
});

// ---------------------------------------------------------------- Virtual Train
const TREIN = {
  bron: 'DVS', ritnummer: 3966, station: 'UT', type: 'VIRM', spoor: '7', ingekort: false, lengte: 8, lengteInMeters: 216,
  materieeldelen: [
    { materieelnummer: 9430, type: 'VIRMm1 IV', faciliteiten: ['WIFI', 'TOILET', 'STILTE', 'FIETS', 'STROOM', 'RAAR'], afbeelding: 'https://vt.ns-mlab.nl/v1/images/virmm1_4.png',
      zitplaatsen: { zitplaatsEersteKlas: 80, zitplaatsTweedeKlas: 282, klapstoelEersteKlas: 2, klapstoelTweedeKlas: 2, fietsplekken: 6 }, bakken: [{}, {}, {}, {}] },
    { materieelnummer: 9512, type: 'VIRMm2 IV', faciliteiten: ['WIFI'], afbeelding: 'http://insecure.example/x.png',
      zitplaatsen: { zitplaatsEersteKlas: 58, zitplaatsTweedeKlas: 321, klapstoelEersteKlas: 1, klapstoelTweedeKlas: 2, fietsplekken: 6 }, bakken: [{}, {}, {}, {}] }
  ]
};

test('normalizeNsComposition: trainsets, facilities, seats per class, https images only', () => {
  const c = normalizeNsComposition(TREIN);
  assert.equal(c.type, 'VIRM');
  assert.equal(c.cars, 8);
  assert.equal(c.lengthM, 216);
  assert.equal(c.seats1, 80 + 2 + 58 + 1);
  assert.equal(c.seats2, 282 + 2 + 321 + 2);
  assert.equal(c.bikes, 12);
  assert.deepEqual(c.parts[0].facilities, ['WIFI', 'TOILET', 'STILTE', 'FIETS', 'STROOM']);
  assert.equal(c.parts[1].image, '');
  assert.equal(compositionTypes(c), 'VIRM VIRMm1 IV VIRMm2 IV');
  assert.equal(normalizeNsComposition({ materieeldelen: [] }), null);
  // a train the API knows only by unit number: no type, no seats, no zero counts
  const bare = normalizeNsComposition({ lengte: 0, lengteInMeters: 108, materieeldelen: [{ materieelnummer: 9547, type: '', faciliteiten: [], bakken: [] }] });
  assert.equal(bare.cars, null);
  assert.equal(bare.seats1, null);
});

test('normalizeNsCrowding: classification per UIC, unknown values dropped', () => {
  const r = normalizeNsCrowding({ prognoses: [
    { trainNumber: 3966, stationUic: '8400334', classification: 'LOW' },
    { trainNumber: 3966, stationUic: '08400058', classification: 'high' },
    { trainNumber: 3966, stationUic: '8400057', classification: 'UNKNOWN' }
  ] });
  assert.deepEqual(r, { 8400334: 'LOW', 8400058: 'HIGH' });
});

// ---------------------------------------------------------------- boards
const product = (code, shortName) => ({ number: '7771', categoryCode: code, shortCategoryName: shortName, longCategoryName: 'Sprinter' });

test('NS boards use the category code, not the long name', () => {
  const dep = normalizeNsDepartures({ payload: { departures: [
    { direction: 'Enkhuizen', plannedDateTime: '2026-12-21T18:23:00+0100', actualDateTime: '2026-12-21T18:25:00+0100', product: product('IC', 'NS Intercity'), plannedTrack: '7' }
  ] } });
  assert.equal(dep[0].category, 'IC');
  assert.equal(dep[0].delayMin, 2);
  const arr = normalizeNsArrivals({ payload: { arrivals: [
    { origin: 'Woerden', plannedDateTime: '2026-12-21T19:14:00+0100', actualDateTime: '2026-12-21T19:14:00+0100', product: product('SPR', 'NS Sprinter'), plannedTrack: '21', actualTrack: '20' }
  ] } });
  assert.equal(arr[0].destination, 'Woerden');
  assert.equal(arr[0].category, 'SPR');
  assert.equal(arr[0].trackChanged, true);
});

// ---------------------------------------------------------------- Places, fares, stations
test('normalizeNsOvFiets: rental points with bikes available', () => {
  const r = normalizeNsOvFiets({ payload: [{ type: 'stationfacility', locations: [
    { description: 'Utrecht Centraal Jaarbeursplein', open: 'Yes', lat: 52.08895, lng: 5.10756, extra: { serviceType: 'Bemenst', rentalBikes: '333' } },
    { name: 'Zelfservice', open: 'No', extra: { serviceType: 'Zelfservice' } }
  ] }] });
  assert.deepEqual(r.map((x) => [x.name, x.bikes, x.open, x.staffed]), [['Utrecht Centraal Jaarbeursplein', 333, true, true], ['Zelfservice', null, false, false]]);
  assert.deepEqual(normalizeNsOvFiets({}), []);
});

test('normalizeNsPrice: 2nd class fare and 1st class from the difference', () => {
  assert.deepEqual(normalizeNsPrice({ payload: { totalPriceInCents: 1000, priceDifferenceInCentsBetweenFirstAndSecondClass: 800 } }), { cents2: 1000, cents1: 1800 });
  assert.equal(normalizeNsPrice({ payload: {} }), null);
});

test('NS station countries: registration codes become ISO codes', () => {
  assert.equal(nsCountry('B'), 'BE');
  assert.equal(nsCountry('D'), 'DE');
  assert.equal(nsCountry('NL'), 'NL');
  const [s] = normalizeNsStations({ payload: [{ UICCode: '8821006', code: 'ATW', land: 'B', lat: 51.21686, lng: 4.421242, namen: { lang: 'Antwerpen-Centraal' } }] });
  assert.equal(s.country, 'BE');
});
