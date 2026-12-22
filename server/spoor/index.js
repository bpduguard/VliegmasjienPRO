// SpoormasjienPRO: the train mode of the app.
//
// Everything for trains lives in server/spoor/ and public/js/spoor/. The only
// links with the rest of the app are mountSpoor() below (called once from
// server/index.js with the shared services it may use), the `spoor` section of
// config.json, and the mode switcher in public/js/modes.js. That keeps the mode
// easy to lift out into its own app later.
//
// Sources
//   NL: NS API (live GPS positions put on the NS track map, journeys, departures,
//       disruptions, rolling stock), needs a key; delays from the departure boards of
//       the busiest stations in turn
//   BE: NMBS timetable (GTFS) → estimated positions along the Infrabel track,
//       corrected by live delays from the NMBS GTFS-Realtime feed (optional, needs
//       NMBS access), by the delays iRail reports for any train someone opens, and
//       by a slow rotation over the departure boards of the busiest stations;
//       iRail for journeys, rolling stock, departures, disruptions and the route
//       planner ("My journey"); Infrabel open data for works and punctuality
//
// Upstream calls are pull-based and cached: the train list is only fetched while
// a browser shows the train map (or the optional background tracker runs), at
// most once per pollSec for everyone together.
import fs from 'node:fs';
import path from 'node:path';
import { createCache } from './http.js';
import {
  fetchNsVehicles, fetchNsStations, fetchNsJourney, fetchNsDepartures, fetchNsDisruptions, nsCalamities, fetchNsSpoorkaart,
  fetchNsDay, fetchNsPlannedWorks, fetchNsStoringenGeo, fetchNsComposition, fetchNsCompositions, compositionTypes, fetchNsCrowding, fetchNsArrivals, fetchNsStationDisruptions, fetchNsOvFiets, fetchNsPrice
} from './ns.js';
import { fetchIrailStations, fetchIrailVehicle, fetchIrailComposition, fetchIrailLiveboard, fetchIrailDisturbances } from './irail.js';
import { platformTrack } from './platforms.js';
import { busiestStations, createDelayStore } from './harvest.js';
import { spotSections, upcomingPassages } from './passing.js';
import { fetchIrailConnections, fetchNsTrips, commuteActive, commuteAlerts, transferAlerts, journeysUnderway, refreshTransfers, withTransferStates } from './commute.js';
import { fetchWorks, fetchPunctuality, aggregatePunctuality, punctualitySummary } from './infrabel.js';
import { mergeStations } from './stations.js';
import { createTimetable, localDate } from './gtfs.js';
import { fetchTripUpdates, delaysByTrain } from './gtfsrt.js';
import { estimateTrains, withoutBorderPoints, distKm } from './estimate.js';
import { busiestNl, enrichNl } from './nltrains.js';
import { OPERATORS, operatorFor, createLogoStore } from './operators.js';
import { STOCK, stockFamily } from './stockinfo.js';
import { compositionUnits, depotView, oddFamilies, stockMessage, LEARN_DAYS } from './depot.js';
import { openReplay } from './replay.js';
import { HOURS, inHours, sectionDelays, createSectionCounter, delayMap } from './delaymap.js';
import { createRailGeo, railPath, stretchLine, normName, buildNsRailGraph, simplify, joinNetworks, borderParts } from './railgeo.js';
import { createLayerStore, fetchTodayPunctuality, fetchIncidents, fetchCauses, fetchPlatforms } from './infra.js';
import { fetchTransitousTrips } from './transitous.js';
import { createPhotoLookup } from './photos.js';
import { openSpoorDb, watchMatches } from './db.js';

const STATIONS_TTL_MS = 24 * 3600 * 1000;
const JOURNEY_TTL_MS = 30 * 1000;
const BOARD_TTL_MS = 30 * 1000;
const DISRUPTIONS_TTL_MS = 5 * 60 * 1000;
const CLICK_DELAY_TTL_MS = 10 * 60 * 1000;
const HARVEST_EVERY_MS = 30 * 1000;      // one departure board every 30 s…
const HARVEST_NL_EVERY_MS = 20 * 1000;   // the Netherlands: one NS board every 20 s
const HARVEST_BOARD_TTL_MS = 4 * 60 * 1000; // …each board reused for 4 min
const WORKS_TTL_MS = 6 * 3600 * 1000;
const CONNECTIONS_TTL_MS = 60 * 1000;
const PUNCTUALITY_RETRY_MS = 6 * 3600 * 1000;
const COMPOSITION_TTL_MS = 10 * 60 * 1000;
const CROWDING_TTL_MS = 60 * 60 * 1000;
const OVFIETS_TTL_MS = 2 * 60 * 1000;
const PRICE_TTL_MS = 24 * 3600 * 1000;
const TODAY_TTL_MS = 10 * 60 * 1000;
const NETSTATS_TTL_MS = 12 * 3600 * 1000;
const PLATFORMS_TTL_MS = 7 * 24 * 3600 * 1000;
const NS_DAY_TTL_MS = 10 * 60 * 1000;
const STOCK_LOOKUPS_PER_ROUND = 5;
const STOCK_RETRY_MS = 30 * 60 * 1000;
const MAP_OPEN_MS = 2 * 60 * 1000;
const REPLAY_EVERY_MS = 55 * 1000;
const REPLAY_CHUNK_MS = 60 * 60 * 1000;
const WORKS_DAYS = [1, 7, 30, 90];

// Clamp the poll interval: the NS API allows a limited number of calls, and train
// positions don't change much faster than this anyway.
export function pollMs(cfg) {
  const s = parseInt(cfg?.pollSec, 10);
  return Math.max(10, Math.min(120, Number.isFinite(s) ? s : 15)) * 1000;
}
const clampInt = (v, lo, hi, dflt) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt; };
const httpUrl = (v) => { try { const u = new URL(String(v).trim()); return /^https?:$/.test(u.protocol) ? u.toString() : null; } catch { return null; } };
const secret = (v) => typeof v === 'string' && v.trim() && !v.includes('••') ? v.trim().slice(0, 300) : null;

// Settings patch from the UI → config patch. An empty secret field leaves the
// stored value alone; clear* removes it. Anything else is ignored.
export function settingsPatch(body = {}) {
  const out = {};
  for (const k of ['enabled', 'beEnabled', 'track', 'stockNew', 'stockOdd']) if (typeof body[k] === 'boolean') out[k] = body[k];
  if (body.pollSec != null) out.pollSec = Math.round(pollMs({ pollSec: body.pollSec }) / 1000);
  if (body.trackSec != null) out.trackSec = clampInt(body.trackSec, 30, 600, 60);
  if (body.keepDays != null) out.keepDays = clampInt(body.keepDays, 1, 730, 90);
  if (body.replayDays != null) out.replayDays = clampInt(body.replayDays, 0, 31, 3);
  const ns = secret(body.nsKey);
  if (ns) out.nsKey = ns.slice(0, 200);
  if (body.clearNsKey === true) out.nsKey = '';
  if (typeof body.beGtfsUrl === 'string' && body.beGtfsUrl.trim()) { const u = httpUrl(body.beGtfsUrl); if (u) out.beGtfsUrl = u; }
  if (typeof body.beRtUrl === 'string') { const v = body.beRtUrl.trim(); if (!v) out.beRtUrl = ''; else if (httpUrl(v)) out.beRtUrl = httpUrl(v); }
  const rk = secret(body.beRtKey);
  if (rk) out.beRtKey = rk;
  if (body.clearBeRtKey === true) out.beRtKey = '';
  return out;
}

// GPS beats an estimate: drop a Belgian estimate when the NS feed has the same
// train number nearby (cross-border trains). Both countries also use the same numbers
// for different trains (IC 535), so one far away is another train.
const SAME_TRAIN_KM = 60;
export function mergeTrains(gps, estimated) {
  const have = new Map(gps.map((t) => [t.nr, t]));
  return [...gps, ...estimated.filter((t) => { const g = have.get(t.nr); return !g || distKm([g.lat, g.lon], [t.lat, t.lon]) > SAME_TRAIN_KM; })];
}

// iRail journey → the per-stop delays the estimator understands
export function clickDelays(journey) {
  const stops = (journey?.stops || []).map((s) => {
    const p = s.dep || s.arr;
    return { uic: s.uic, delay: p?.delayMin != null ? p.delayMin * 60 : null, skipped: !!p?.cancelled, track: p?.track || null };
  });
  return { cancelled: false, delay: null, stops };
}

export function mountSpoor(app, { getConfig, saveConfig, requireAuth, DATA_DIR, notify = null, ticker = null, log = console }) {
  const cache = createCache();
  const cfg = () => getConfig().spoor || {};
  const stationsFile = path.join(DATA_DIR, 'spoor-stations.json');
  const fresh = () => ({ lastError: null, lastOk: 0, count: 0 });
  const sourceState = { ns: fresh(), irail: fresh(), be: fresh(), beRt: fresh(), harvest: fresh(), harvestNl: fresh(), punctuality: fresh() };
  const ok = (k, count) => { sourceState[k] = { lastError: null, lastOk: Date.now(), count }; };
  const fail = (k, msg) => { sourceState[k].lastError = msg; };

  let timetable = null;
  let timetableUrl = null;
  const getTimetable = () => {
    const url = cfg().beGtfsUrl;
    if (!timetable || timetableUrl !== url) { timetable = createTimetable({ dataDir: DATA_DIR, url, log }); timetableUrl = url; }
    return timetable;
  };
  const photoFor = createPhotoLookup({ dataDir: DATA_DIR });
  const logoFor = createLogoStore({ dataDir: DATA_DIR });
  const layerStore = createLayerStore({ dataDir: DATA_DIR, log });
  const railGeo = createRailGeo({ dataDir: DATA_DIR, log });
  // The Dutch network (NS Spoorkaart API): only with an NS key subscribed to it.
  const nsRailGeo = createRailGeo({
    dataDir: DATA_DIR, log, file: 'spoor-nl-rail.json', label: 'NS', build: buildNsRailGraph, firstRetryMs: 3600 * 1000, // a key without the Spoorkaart product: retry hourly
    load: async () => ({ ...await fetchNsSpoorkaart(cfg().nsKey, (p) => simplify(p, 0.005)), points: [] })
  });
  // The Dutch track graph, or null (no key, not loaded yet, or no station list).
  function nsGraph() {
    if (!cfg().nsKey) return null;
    if (!stationList) stationsFromDisk();
    return nsRailGeo.get(stationList);
  }
  // The Belgian track graph on its own (Infrabel's names and nodes), or null.
  const beGraph = (now = Date.now()) => { const index = cfg().beEnabled === false ? null : beIndex(now); return index ? railGeo.get(index.stations) : null; };
  // The Belgian timetable without its border points (which no train calls at).
  let cleanFor = null, cleanIndex = null;
  function beIndex(now = Date.now()) {
    const index = timetable?.get(now);
    if (!index) return null;
    if (cleanFor !== index) { cleanFor = index; cleanIndex = withoutBorderPoints(index); }
    return cleanIndex;
  }
  // One track network of both countries, joined at the stations they share, so a
  // train that crosses the border stays on the track. Null while nothing is loaded.
  // Rebuilt only when one of its parts changes. Infrabel's geometry is the more
  // precise one, so where both cover a stretch the Belgian track wins (cost).
  let net = { be: null, nl: null, list: null, index: null, graph: null };
  function network(now = Date.now()) {
    const index = cfg().beEnabled === false ? null : beIndex(now);
    const be = index ? railGeo.get(index.stations) : null, nl = nsGraph();
    if (!be && !nl) return null;
    if (net.be !== be || net.nl !== nl || net.list !== stationList || net.index !== index) {
      const have = new Set((index?.stations || []).map((x) => x[0]));
      const stations = [...(index?.stations || []), ...(stationList || []).filter((x) => !have.has(x.uic) && x.lat != null).map((x) => [x.uic, x.name, x.lat, x.lon])];
      const parts = [be && { id: 'be', graph: be, cost: 1 }, nl && { id: 'nl', graph: nl, cost: 1.2 }, ...borderParts()].filter(Boolean);
      net = { be, nl, list: stationList, index, graph: joinNetworks(parts, stations) };
    }
    return net.graph;
  }
  // A line through stops ({ uic, lat, lon }) along the track where a graph knows it.
  function lineAlong(stops, graph) {
    const pts = stops.filter((x) => x.lat != null && x.lon != null);
    if (pts.length < 2) return null;
    const out = [[pts[0].lat, pts[0].lon]];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const p = graph ? railPath(graph, a.uic, b.uic, [[a.lat, a.lon], [b.lat, b.lon]]) : null;
      for (const q of p ? p.pts.slice(1) : [[b.lat, b.lon]]) out.push([+q[0].toFixed(5), +q[1].toFixed(5)]);
    }
    return out;
  }
  // Track between two timetable stations (by index into index.stations), or null.
  const trackBetween = (graph, stations) => (a, b) => {
    const A = stations[a], B = stations[b];
    return railPath(graph, A[0], B[0], [[A[2], A[3]], [B[2], B[3]]]);
  };
  let sdb = null;
  const spoorDb = () => (sdb ||= openSpoorDb(DATA_DIR));
  const clicked = new Map(); // nr → { at, rt } delays seen when someone opened a Belgian train
  const delays = createDelayStore(); // delays read from departure boards
  const delaysNl = createDelayStore({ country: 'NL' });
  const stockSeen = new Map(); // train id (both countries use the same numbers) → { type, day, at, done }: rolling stock of a train, when known
  let rdb = null, lastFrame = 0;
  const replay = () => (rdb ||= openReplay(DATA_DIR));
  const replayDays = () => clampInt(cfg().replayDays, 0, 31, 3);
  function recordReplay(trains, now = Date.now()) {
    if (!replayDays() || now - lastFrame < REPLAY_EVERY_MS || !trains.length) return;
    lastFrame = now;
    replay().record(localDate(now), trains, now);
  }
  let lastMap = 0; // when a browser last asked for the trains
  let seenTrains = { at: 0, trains: [] }; // the last list, for the Depot
  // Remember which units run a train: the watchlist matches on it, the Depot keeps it.
  function noteStock(train, composition, day = localDate(Date.now()), now = Date.now()) {
    const units = compositionUnits(train.country, composition, train.op);
    stockSeen.set(train.id, { type: compositionTypes(composition), day, at: now, done: units.length > 0, units, odd: stockSeen.get(train.id)?.day === day && stockSeen.get(train.id).odd });
    if (!units.length || getConfig().safeMode) return;
    const db = spoorDb(), start = db.stockStart();
    const added = db.recordStock(day, train, units, now);
    if (start && now - start >= LEARN_DAYS * 86400000) for (const u of added) special(u.kind, u, train, day, now); // in the first week everything is new
  }
  // Something to tell about rolling stock: kept in the Depot, and sent in one message
  // per round when the owner asked for it.
  let specials = [];
  function special(kind, unit, t, day, now) {
    const e = { ts: now, day, kind, key: unit.key, unit: unit.unit, type: unit.type, family: unit.family, name: STOCK[unit.family]?.name || unit.type, country: t.country, nr: t.nr, category: t.category, origin: t.origin, destination: t.destination };
    spoorDb().addStockEvent(e);
    if (kind === 'odd' ? cfg().stockOdd : cfg().stockNew) specials.push(e);
  }
  // Stock on a line it never ran before: checked once per train, when both ends are known.
  function checkLines(trains, day, now) {
    const db = spoorDb();
    for (const t of trains) {
      const s = stockSeen.get(t.id);
      if (!s?.done || s.odd || s.day !== day || !t.origin || !t.destination) continue;
      s.odd = true;
      db.runEnds(day, t, s.units.map((u) => u.key));
      const families = [...new Set(s.units.map((u) => u.family))];
      for (const f of oddFamilies(families, db.lineHistory(t.origin, t.destination, day))) {
        const line = [t.origin, t.destination].sort().join('|');
        if (db.firstAlert(`odd:${day}:${line}:${f}`, day)) special('odd', s.units.find((u) => u.family === f), t, day, now);
      }
    }
    if (specials.length && notify) notify({ key: `spoor:stock:${now}`, kind: 'train', ...stockMessage(specials) });
    specials = [];
  }
  // a train somebody opened: only when it is running now
  function noteOpened(country, nr, composition) {
    const t = seenTrains.trains.find((x) => x.nr === nr && x.country === country);
    if (t && composition) noteStock(t, composition);
  }
  let harvestList = null, harvestFor = null, harvestCursor = 0, lastHarvest = 0;
  // Read the next departure board in the rotation (non-blocking, at most every 30 s).
  function harvest(index, now = Date.now()) {
    if (now - lastHarvest < HARVEST_EVERY_MS) return;
    lastHarvest = now;
    if (harvestFor !== index) { harvestList = busiestStations(index, 30); harvestFor = index; }
    if (!harvestList.length) return;
    const uic = harvestList[harvestCursor++ % harvestList.length];
    cache.get(`board:${uic}`, HARVEST_BOARD_TTL_MS, () => fetchIrailLiveboard(uic))
      .then((r) => { delays.add(uic, r.value); ok('harvest', delays.size()); })
      .catch((e) => fail('harvest', e.message));
  }

  // Every Dutch train of today (operator, rolling stock, stations): one large call,
  // in the background; the map works without it.
  let nsDay = { at: 0, data: null }, nsDayBusy = false;
  function nsToday(now = Date.now()) {
    if (!nsDayBusy && now - nsDay.at > NS_DAY_TTL_MS) {
      nsDayBusy = true;
      fetchNsDay(cfg().nsKey).then((data) => { nsDay = { at: Date.now(), data }; }, () => { nsDay = { ...nsDay, at: now - NS_DAY_TTL_MS + 60000 }; }).finally(() => { nsDayBusy = false; });
    }
    return nsDay.data;
  }
  let codesFor = null, codeToUic = new Map();
  const uicOf = (code) => {
    if (codesFor !== stationList) { codesFor = stationList; codeToUic = new Map((stationList || []).filter((x) => x.code).map((x) => [String(x.code).toUpperCase(), x.uic])); }
    return codeToUic.get(code) || null;
  };
  // The same rotation for the Netherlands: the GPS feed has no delays or destinations.
  let nlBoards = null, nlBoardsFor = null, nlCursor = 0, lastHarvestNl = 0;
  function harvestNl(day, now = Date.now()) {
    if (!day || now - lastHarvestNl < HARVEST_NL_EVERY_MS) return;
    lastHarvestNl = now;
    if (nlBoardsFor !== day || !nlBoards?.length) { nlBoards = busiestNl(day, uicOf); nlBoardsFor = day; }
    if (!nlBoards.length) return;
    const uic = nlBoards[nlCursor++ % nlBoards.length];
    cache.get(`board-nl:${uic}`, HARVEST_BOARD_TTL_MS, () => fetchNsDepartures(cfg().nsKey, uic, 100))
      .then((r) => { delaysNl.add(uic, r.value); ok('harvestNl', delaysNl.size()); })
      .catch((e) => fail('harvestNl', e.message));
  }

  // ------------------------------------------------------------- stations
  let stationNames = new Map(); // uic → display name (Dutch where we have it)
  let stationList = null; // the merged list (same array until it is reloaded)
  async function loadStations() {
    const key = cfg().nsKey;
    const r = await cache.get(`stations:${key ? 'ns' : 'nokey'}`, STATIONS_TTL_MS, async () => {
      const [nl, be] = await Promise.allSettled([
        key ? fetchNsStations(key) : Promise.resolve([]),
        fetchIrailStations('nl')
      ]);
      if (nl.status === 'rejected') fail('ns', `stations: ${nl.reason?.message}`);
      if (be.status === 'rejected') fail('irail', `stations: ${be.reason?.message}`);
      else ok('irail', be.value.length);
      const merged = mergeStations(nl.value || [], be.value || []);
      if (!merged.length) throw new Error('no station data');
      try { fs.writeFileSync(stationsFile, JSON.stringify(merged)); } catch { /* read-only: memory only */ }
      return merged;
    });
    stationNames = new Map(r.value.map((s) => [s.uic, s.name]));
    stationList = r.value;
    return r;
  }
  function stationsFromDisk() {
    try { const list = JSON.parse(fs.readFileSync(stationsFile, 'utf8')); stationNames = new Map(list.map((s) => [s.uic, s.name])); stationList = list; return list; } catch { return null; }
  }

  // Station name (Dutch or French, as in a disruption text) → UIC. Tries the full
  // name, then without its last words ("Nijvel wijzigen" → "Nijvel").
  let nameIndex = null, nameIndexFor = null;
  function uicByName(name, index) {
    if (nameIndexFor !== stationNames || !nameIndex) {
      nameIndex = new Map();
      for (const s of index?.stations || []) nameIndex.set(normName(s[1]), s[0]);
      for (const [uic, n] of stationNames) nameIndex.set(normName(n), uic);
      nameIndexFor = stationNames;
    }
    const words = String(name).split(/\s+/);
    for (let k = words.length; k > 0; k--) {
      const u = nameIndex.get(normName(words.slice(0, k).join(' ')));
      if (u) return u;
    }
    return null;
  }

  // Yesterday's punctuality (Infrabel), fetched once a day when the mode is used: per
  // train, and per stretch of track for the delay map.
  let punctTry = 0, punctBusy = null;
  function ensurePunctuality(now = Date.now()) {
    if (punctBusy) return punctBusy;
    if (now - punctTry < PUNCTUALITY_RETRY_MS) return;
    const yesterday = localDate(now - 86400000);
    const db = spoorDb(), graph = beGraph(now);
    if ((db.punctualityLastDay() || '') >= yesterday && (!graph || db.hasSectionDay(yesterday, 'BE'))) return;
    punctTry = now;
    return punctBusy = fetchPunctuality().then((raw) => {
      const rows = aggregatePunctuality(raw);
      db.savePunctuality(rows);
      if (graph) {
        for (const [day, list] of sectionDelays(raw, (name) => { const n = graph.byName.get(normName(name)); return n ? `be:${n}` : null; })) {
          if (!db.hasSectionDay(day, 'BE')) db.addSectionDelays(day, 'BE', list);
        }
      }
      ok('punctuality', rows.length);
    }).catch((e) => { sourceState.punctuality = { ...fresh(), lastError: e.message }; }).finally(() => { punctBusy = null; });
  }

  // ------------------------------------------------------------- live trains
  let tripToNr = null, tripIndexRef = null;
  async function beRealtime(index) {
    const out = new Map();
    const c = cfg();
    if (c.beRtUrl && index) {
      try {
        const r = await cache.get('be:rt', pollMs(c) - 500, () => fetchTripUpdates(c.beRtUrl, c.beRtKey));
        if (tripIndexRef !== index) { tripToNr = new Map(index.runs.map((x) => [x.trip, x.nr])); tripIndexRef = index; }
        for (const [nr, v] of delaysByTrain(r.value, (id) => tripToNr.get(id))) out.set(nr, v);
        if (r.error) fail('beRt', r.error); else ok('beRt', r.value.length);
      } catch (e) { fail('beRt', e.message); }
    }
    // trains someone opened: iRail's delays beat the timetable (not the official feed)
    const now = Date.now();
    for (const [nr, v] of clicked) {
      if (now - v.at > CLICK_DELAY_TTL_MS) clicked.delete(nr);
      else if (!out.has(nr)) out.set(nr, v.rt);
    }
    // then the delays read from the departure boards
    for (const [nr, v] of delays.realtime(now)) if (!out.has(nr)) out.set(nr, v);
    return out;
  }

  // The Belgian timetable with everything needed to place its trains, or null.
  async function beContext(now = Date.now()) {
    if (cfg().beEnabled === false) return null;
    getTimetable();
    const index = beIndex(now);
    if (!index) return null;
    if (!stationNames.size && !stationsFromDisk()) loadStations().catch(() => {});
    if (!cfg().beRtUrl) harvest(index, now); // the official feed makes the boards unnecessary
    const graph = network(now);
    return {
      index, rt: await beRealtime(index),
      graph, pathFor: graph ? trackBetween(graph, index.stations) : null,
      nameOf: (uic, fb) => stationNames.get(uic) || fb
    };
  }

  async function collectTrains(now = Date.now(), { ahead = false } = {}) {
    const c = cfg();
    const errors = {};
    // positions every 5 s until just past the next poll, for smooth movement
    const aheadSec = ahead ? Array.from({ length: Math.ceil(pollMs(c) / 5000) + 2 }, (_, k) => (k + 1) * 5) : [];
    let gps = [];
    if (c.nsKey) {
      try {
        const r = await cache.get('ns:vehicles', pollMs(c) - 500, () => fetchNsVehicles(c.nsKey));
        if (!stationList && !stationsFromDisk()) loadStations().catch(() => {});
        const today = nsToday(now);
        harvestNl(today, now);
        gps = enrichNl(r.value, { day: today, network: network(now), uicOf, nameOf: (uic, fb) => stationNames.get(uic) || fb, delays: delaysNl.realtime(now), aheadSec, sections: !!c.track, platform: platformTrack, nowMs: now });
        if (r.error) { errors.ns = r.error; fail('ns', r.error); } else ok('ns', gps.length);
      } catch (e) { errors.ns = e.message; fail('ns', e.message); }
    } else errors.ns = 'no NS API key';

    let est = [];
    if (c.beEnabled !== false) {
      const s = getTimetable().status();
      const ctx = await beContext(now);
      if (!ctx) errors.be = s.lastError || 'loading timetable';
      else {
        est = estimateTrains(ctx.index, now, { rtByNr: ctx.rt, nameOf: ctx.nameOf, pathFor: ctx.pathFor, platform: platformTrack, aheadSec });
        if (s.lastError) errors.be = s.lastError;
        ok('be', est.length);
      }
    }
    for (const t of est) t.op = operatorFor(t);
    const trains = mergeTrains(gps, est);
    if (trains.length) sectionsNow(trains, now);
    seenTrains = { at: now, trains };
    return { trains, errors };
  }

  // Background tracking: which stretch each Dutch train with a known delay runs over.
  // Summed in memory and written every quarter of an hour.
  const countSections = createSectionCounter();
  let secBuf = [], secDay = '', secFlush = 0;
  function sectionsNow(trains, now) {
    const c = cfg();
    if (c.track && !getConfig().safeMode) {
      const day = localDate(now);
      if (secBuf.length && (secDay !== day || now - secFlush >= 15 * 60000)) flushSections(now);
      if (!secBuf.length) { secDay = day; secFlush = now; }
      const hour = Number(new Date(now).toLocaleTimeString('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }));
      secBuf.push(...countSections(trains.filter((t) => t.sec), hour));
    }
    for (const t of trains) delete t.sec;
  }
  function flushSections(now = Date.now()) {
    secFlush = now;
    if (secBuf.length) spoorDb().addSectionDelays(secDay, 'NL', secBuf);
    secBuf = [];
  }

  const status = () => ({
    enabled: !!cfg().enabled,
    hasNsKey: !!cfg().nsKey,
    pollSec: pollMs(cfg()) / 1000,
    beEnabled: cfg().beEnabled !== false,
    hasBeRt: !!cfg().beRtUrl,
    basemapProxied: !!getConfig().basemap?.cartoKey,
    timetable: timetable ? timetable.status() : null,
    track: railGeo.status(),
    trackNl: cfg().nsKey ? nsRailGeo.status() : null,
    sources: sourceState,
    operators: Object.fromEntries(Object.entries(OPERATORS).map(([k, { logo, ...o }]) => [k, { ...o, logo: !!logo }]))
  });


  // Public: whether the mode is on and which sources work (never a key).
  app.get('/api/spoor/status', (req, res) => res.json(status()));

  app.get('/api/spoor/settings', requireAuth, (req, res) => {
    const c = cfg();
    res.json({
      ...status(), beGtfsUrl: c.beGtfsUrl || '', beRtUrl: c.beRtUrl || '', hasBeRtKey: !!c.beRtKey,
      track: !!c.track, trackSec: c.trackSec || 60, keepDays: c.keepDays || 90,
      replayDays: replayDays(), stockNew: !!c.stockNew, stockOdd: !!c.stockOdd
    });
  });
  app.post('/api/spoor/settings', requireAuth, (req, res) => {
    const patch = settingsPatch(req.body || {});
    if (Object.keys(patch).length) saveConfig({ spoor: patch });
    if ('nsKey' in patch || 'beRtUrl' in patch || 'beRtKey' in patch) { cache.clear(); sourceState.ns = fresh(); sourceState.beRt = fresh(); }
    if (patch.nsKey && !nsRailGeo.status().ready) nsRailGeo.refresh(); // a new key: try the Dutch track now
    res.json(status());
  });

  // Everything below needs the mode switched on.
  const requireEnabled = (req, res, next) => (cfg().enabled ? next() : res.status(404).json({ error: 'train mode is off' }));

  // An operator's logo (fetched once from Wikimedia, then served from disk).
  app.get('/api/spoor/logo/:op', requireEnabled, async (req, res) => {
    const png = await logoFor(req.params.op);
    if (!png) return res.set('cache-control', 'public, max-age=600').status(404).end();
    res.set('cache-control', 'public, max-age=604800').type('png').send(png);
  });

  app.get('/api/spoor/trains', requireEnabled, async (req, res) => {
    lastMap = Date.now();
    const { trains, errors } = await collectTrains(Date.now(), { ahead: true });
    res.set('cache-control', 'no-store');
    res.json({ ts: Date.now(), pollSec: pollMs(cfg()) / 1000, trains, errors, timetable: timetable?.status() || null });
  });

  app.get('/api/spoor/stations', requireEnabled, async (req, res) => {
    try {
      const r = await loadStations();
      res.set('cache-control', 'public, max-age=3600');
      return res.json({ stations: r.value, stale: r.stale });
    } catch (e) {
      const list = stationsFromDisk();
      if (list) return res.json({ stations: list, stale: true });
      return res.status(502).json({ error: e.message, stations: [] });
    }
  });

  // The route of a journey along the track, for the map: consecutive stops joined by
  // their track where known (NS Spoorkaart for the Netherlands, Infrabel for
  // Belgium), by a straight line where not.
  function journeyShape(j) {
    const graph = network();
    return graph ? lineAlong(j.stops || [], graph) : null;
  }

  // What we know of a type: name, builder, years, top speed (stockinfo.js).
  const stockInfo = (type) => { const f = stockFamily(type); return type && Object.hasOwn(STOCK, f) ? { family: f, ...STOCK[f], articles: undefined } : null; };

  // One train: origin, destination, stops (times, delays, tracks) and rolling stock.
  app.get('/api/spoor/train/:country/:nr', requireEnabled, async (req, res) => {
    const { country, nr } = req.params;
    if (!/^\d{1,6}$/.test(nr)) return res.status(400).json({ error: 'bad train number' });
    try {
      if (country === 'nl') {
        if (!cfg().nsKey) return res.status(503).json({ error: 'no NS API key' });
        const key = cfg().nsKey;
        const [jr, cr, dr] = await Promise.allSettled([
          cache.get(`ns:journey:${nr}`, JOURNEY_TTL_MS, () => fetchNsJourney(key, nr)),
          cache.get(`ns:comp:${nr}`, COMPOSITION_TTL_MS, () => fetchNsComposition(key, nr)),
          cache.get(`ns:crowd:${nr}:${localDate(Date.now())}`, CROWDING_TTL_MS, () => fetchNsCrowding(key, nr))
        ]);
        if (jr.status === 'rejected') throw jr.reason;
        const j = jr.value.value;
        // Virtual Train: trainsets with facilities and seats (where the API knows the train)
        const composition = cr.status === 'fulfilled' ? cr.value.value : null;
        const crowding = dr.status === 'fulfilled' ? dr.value.value : {};
        const stops = j.stops.map((s) => (crowding[s.uic] ? { ...s, crowding: crowding[s.uic] } : s));
        const type = j.stock?.type || composition?.type;
        noteOpened('NL', nr, composition);
        const history = punctualitySummary(spoorDb().delayHistory(nr, 'NL', localDate(Date.now())));
        // NS sends its own drawings per trainset; a Wikipedia photo of the type as well
        const photo = type ? await photoFor(type).catch(() => null) : null;
        return res.json({ ...j, stops, composition, photo, info: stockInfo(type), history, shape: journeyShape(j), stale: jr.value.stale });
      }
      if (country === 'be') {
        const [vr, cr] = await Promise.allSettled([
          cache.get(`be:journey:${nr}`, JOURNEY_TTL_MS, () => fetchIrailVehicle(nr)),
          cache.get(`be:comp:${nr}`, 30 * 60 * 1000, () => fetchIrailComposition(nr))
        ]);
        if (vr.status === 'rejected') throw vr.reason;
        const j = vr.value.value;
        clicked.set(nr, { at: Date.now(), rt: clickDelays(j) });
        const stock = cr.status === 'fulfilled' ? cr.value.value : null;
        const photo = stock?.type ? await photoFor(stock.type).catch(() => null) : null;
        noteOpened('BE', nr, stock);
        ensurePunctuality();
        const history = punctualitySummary(spoorDb().punctuality(nr, 14));
        return res.json({ ...j, stock, photo, info: stockInfo(stock?.type), history, shape: journeyShape(j), stale: vr.value.stale });
      }
      return res.status(404).json({ error: 'unknown country' });
    } catch (e) {
      res.status(e.status === 404 ? 404 : 502).json({ error: e.message });
    }
  });

  // Departures board of one station (NL via NS, BE and the rest via iRail).
  app.get('/api/spoor/board/:uic', requireEnabled, async (req, res) => {
    const uic = req.params.uic.replace(/^0+/, '');
    if (!/^\d{7}$/.test(uic)) return res.status(400).json({ error: 'bad station code' });
    const key = cfg().nsKey;
    const useNs = uic.startsWith('84') && key;
    const arrivals = req.query.arr === '1';
    try {
      const r = await cache.get(`board:${uic}:${arrivals ? 'arr' : 'dep'}`, BOARD_TTL_MS,
        () => (useNs ? (arrivals ? fetchNsArrivals(key, uic) : fetchNsDepartures(key, uic)) : fetchIrailLiveboard(uic, 'nl', arrivals)));
      if (!stationNames.size && !stationsFromDisk()) await loadStations().catch(() => {});
      // Dutch stations: disruptions there and OV-fiets (by NS station code)
      const code = useNs ? stationList?.find((x) => x.uic === uic)?.code : null;
      const [dr, fr] = code ? await Promise.allSettled([
        cache.get(`ns:disr-st:${code}`, DISRUPTIONS_TTL_MS, () => fetchNsStationDisruptions(key, code)),
        cache.get(`ns:ovfiets:${code}`, OVFIETS_TTL_MS, () => fetchNsOvFiets(key, code))
      ]) : [];
      res.set('cache-control', 'no-store');
      // Belgian stations: platform heights (Infrabel)
      const platforms = uic.startsWith('88')
        ? await cache.get('be:platforms', PLATFORMS_TTL_MS, () => fetchPlatforms(normName)).then((x) => platformsFor(x.value, uic), () => null) : null;
      res.json({
        uic, name: stationNames.get(uic) || '', source: useNs ? 'ns' : 'irail', canArrivals: true, arrivals, departures: r.value, stale: r.stale,
        disruptions: dr?.status === 'fulfilled' ? dr.value.value : [],
        ovfiets: fr?.status === 'fulfilled' ? fr.value.value : null,
        platforms
      });
    } catch (e) {
      res.status(502).json({ error: e.message, departures: [] });
    }
  });

  // Infrabel names stations in capitals, in Dutch or French: try every name we know.
  function platformsFor(byName, uic) {
    if (!byName) return null;
    if (!stationList) stationsFromDisk();
    const s = stationList?.find((x) => x.uic === uic);
    for (const n of [stationNames.get(uic), s?.name].filter(Boolean)) {
      const hit = byName[normName(n)] || byName[normName(String(n).replace(/-/g, ' '))];
      if (hit) return hit;
    }
    return null;
  }

  // ------------------------------------------------------------- map layers
  // Slow-changing open data, cached on disk (infra.js).
  app.get('/api/spoor/layer/:name', requireEnabled, async (req, res) => {
    const name = String(req.params.name);
    try {
      if (name === 'ovfiets') { // NS: every OV-fiets location with the bikes there now
        const key = cfg().nsKey;
        if (!key) return res.status(404).json({ error: 'no NS API key', items: [] });
        const r = await cache.get('ns:ovfiets:all', OVFIETS_TTL_MS, () => fetchNsOvFiets(key));
        res.set('cache-control', 'public, max-age=60');
        return res.json({ items: r.value, stale: r.stale });
      }
      if (!layerStore.has(name)) return res.status(404).json({ error: 'unknown layer' });
      // Belgium (Infrabel) and the Netherlands (ProRail) in one layer; one of the two
      // still shows when the other does not answer
      const got = await Promise.allSettled([name, `${name}-nl`].filter((n) => layerStore.has(n)).map((n) => layerStore.get(n)));
      const ok = got.filter((x) => x.status === 'fulfilled').map((x) => x.value);
      if (!ok.length) throw got[0].reason;
      const partial = ok.length < got.length;
      res.set('cache-control', partial ? 'no-store' : 'public, max-age=3600');
      res.json({ items: ok.flatMap((r) => r.data), at: Math.min(...ok.map((r) => r.at)), stale: ok.some((r) => r.stale), partial });
    } catch (e) {
      res.status(502).json({ error: e.message, items: [] });
    }
  });

  // Belgian network today and lately (Infrabel): punctuality per hour, the main
  // incidents and who caused the delays per month.
  app.get('/api/spoor/network', requireEnabled, async (req, res) => {
    const [today, incidents, causes] = await Promise.allSettled([
      cache.get('be:today', TODAY_TTL_MS, () => fetchTodayPunctuality()),
      cache.get('be:incidents', NETSTATS_TTL_MS, () => fetchIncidents()),
      cache.get('be:causes', NETSTATS_TTL_MS, () => fetchCauses())
    ]);
    const v = (x) => (x.status === 'fulfilled' ? x.value.value : null);
    res.set('cache-control', 'public, max-age=300');
    res.json({ today: v(today), incidents: v(incidents), causes: v(causes) });
  });

  let stretchFor = {}; // disruption stretches drawn for this timetable + track graph
  async function disruptionsData() {
    const key = cfg().nsKey;
    const [nl, be] = await Promise.allSettled([
      key ? cache.get('ns:disruptions', DISRUPTIONS_TTL_MS, () => fetchNsDisruptions(key)) : Promise.resolve({ value: { items: [], calamities: [] } }),
      cache.get('be:disruptions', DISRUPTIONS_TTL_MS, () => fetchIrailDisturbances('nl'))
    ]);
    // Dutch items: the track geometry NS draws for them (Spoorkaart API), else their
    // stations joined along the Dutch track graph
    const geo = key ? await cache.get('ns:storingen-geo', DISRUPTIONS_TTL_MS, () => fetchNsStoringenGeo(key)).then((r) => r.value, () => null) : null;
    const graph = network();
    const nlItems = (nl.status === 'fulfilled' ? nl.value.value.items : []).map(({ sections, ...d }) => ({
      ...d,
      lines: geo?.get(d.id) || (sections || []).map((stops) => lineAlong(stops, graph)).filter(Boolean)
    }));
    // Belgian items name their stretch: draw it along the track (through the
    // intermediate stations while the track geometry is not there)
    const index = beIndex();
    if (index && (stretchFor.index !== index || stretchFor.graph !== graph)) {
      stretchFor = { index, graph, at: new Map(index.stations.map((x, i) => [x[0], i])), lines: new Map() };
    }
    const beItems = (be.status === 'fulfilled' ? be.value.value : []).map((d) => {
      if (d.resolved || !index) return { ...d, lines: [] };
      const lines = [], done = new Set();
      for (const [na, nb] of d.sections || []) {
        const a = uicByName(na, index), b = uicByName(nb, index);
        if (!a || !b || a === b || done.has(`${a}|${b}`)) continue;
        done.add(`${a}|${b}`);
        const ia = stretchFor.at.get(a), ib = stretchFor.at.get(b);
        if (ia == null || ib == null) continue;
        const key = `${a}|${b}`;
        if (!stretchFor.lines.has(key)) {
          const s = stretchLine(index, graph, ia, ib);
          stretchFor.lines.set(key, s.pts.map((q) => [+q[0].toFixed(5), +q[1].toFixed(5)]));
        }
        lines.push(stretchFor.lines.get(key));
      }
      return { ...d, lines };
    });
    const out = {
      items: [...nlItems, ...beItems],
      calamities: nl.status === 'fulfilled' ? nl.value.value.calamities : [],
      errors: { ...(nl.status === 'rejected' ? { ns: nl.reason?.message } : key ? {} : { ns: 'no NS API key' }), ...(be.status === 'rejected' ? { irail: be.reason?.message } : {}) }
    };
    announce(out);
    return out;
  }
  app.get('/api/spoor/disruptions', requireEnabled, async (req, res) => res.json(await disruptionsData()));

  // News ticker (both modes): new disruptions and calamities, once each. The first
  // look after a start only learns what is already going on.
  const announced = new Set();
  let announceSeeded = false;
  function announce({ items, calamities }) {
    const fresh = [];
    for (const c of calamities || []) { const k = `cal:${c.id || c.title}`; if (!announced.has(k)) { announced.add(k); fresh.push({ title: `📢 ${c.title}` }); } }
    for (const d of items || []) {
      if (d.resolved || d.planned) continue;
      const k = `disr:${d.id || d.title}`;
      if (announced.has(k)) continue;
      announced.add(k);
      fresh.push({ title: `⚠️ ${d.title}` });
    }
    if (announced.size > 2000) announced.clear();
    if (!announceSeeded) { announceSeeded = true; return; }
    if (ticker) for (const f of fresh.slice(0, 5)) ticker({ kind: 'spoor', mode: 'spoor', title: f.title.slice(0, 160) });
  }

  // Engineering works: the Belgian network (Infrabel) and the Netherlands (NS), for a map layer.
  // ?days=1|7|30|90: from today up to that many days ahead (long-term planning).
  app.get('/api/spoor/works', requireEnabled, async (req, res) => {
    const day = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
    const days = WORKS_DAYS.includes(Number(req.query.days)) ? Number(req.query.days) : 7;
    try {
      const key = cfg().nsKey;
      const until = Date.now() + days * 86400000;
      const [be, nl] = await Promise.allSettled([
        cache.get(`works:${days}`, WORKS_TTL_MS, () => fetchWorks(day(Date.now()), day(until))),
        key ? cache.get('ns:works', WORKS_TTL_MS / 6, () => fetchNsPlannedWorks(key)) : Promise.resolve({ value: [] })
      ]);
      if (be.status === 'rejected' && !(nl.status === 'fulfilled' && nl.value.value.length)) throw be.reason;
      const graph = network();
      const nlItems = (nl.status === 'fulfilled' ? nl.value.value : []).filter((w) => w.planned && Date.parse(w.since) <= until)
        .map((w) => ({
          id: `ns:${w.id}`, country: 'NL', title: w.title, text: w.text, since: w.since, until: w.until,
          shape: w.sections.map((stops) => lineAlong(stops, graph)).filter(Boolean)
        })).filter((w) => w.shape.length);
      res.set('cache-control', 'public, max-age=900');
      res.json({ items: [...(be.status === 'fulfilled' ? be.value.value : []), ...nlItems], stale: (be.value || nl.value).stale });
    } catch (e) {
      res.status(502).json({ error: e.message, items: [] });
    }
  });

  // ------------------------------------------------------------- watchlist + stats (owner only)
  app.get('/api/spoor/watchlist', requireAuth, (req, res) => res.json({ items: spoorDb().watchlist(), tracking: !!cfg().track }));
  app.post('/api/spoor/watchlist', requireAuth, (req, res) => {
    const b = req.body || {};
    const kind = ['nr', 'category', 'route', 'stock'].includes(b.kind) ? b.kind : null;
    const value = String(b.value || '').trim().slice(0, 60);
    if (!kind || !value) return res.status(400).json({ error: 'kind and value are required' });
    if (kind === 'nr' && !/^\d{1,6}$/.test(value)) return res.status(400).json({ error: 'a train number is 1-6 digits' });
    const minDelay = b.minDelay === '' || b.minDelay == null ? null : clampInt(b.minDelay, 1, 600, null);
    const id = spoorDb().addWatch({ kind, value, label: String(b.label || '').slice(0, 80), minDelay, notify: b.notify !== false });
    res.json({ id });
  });
  app.delete('/api/spoor/watchlist/:id', requireAuth, (req, res) => {
    res.json({ ok: spoorDb().removeWatch(parseInt(req.params.id, 10) || 0) });
  });
  app.get('/api/spoor/stats', requireAuth, (req, res) => {
    const days = clampInt(req.query.days, 1, 365, 14);
    res.json({ ...spoorDb().stats(days, localDate(Date.now())), tracking: !!cfg().track });
  });

  // The Depot: every unit ever seen, its type and its last run.
  app.get('/api/spoor/depot', requireAuth, requireEnabled, async (req, res) => {
    const now = Date.now(), today = localDate(now);
    if (now - seenTrains.at > MAP_OPEN_MS) await collectTrains(now).catch(() => {});
    const db = spoorDb();
    const view = depotView(db.stock(), { startTs: db.stockStart(), runningIds: new Set(seenTrains.trains.map((t) => t.id)), today, now, photo: (f) => photoFor.cached(f) });
    photoFor.warm(view.types.filter((t) => !t.photo).map((t) => t.family));
    res.set('cache-control', 'no-store');
    const events = db.stockEvents(50).map((e) => ({ ...e, name: STOCK[e.family]?.name || e.type }));
    res.json({ ...view, events, tracking: !!cfg().track });
  });
  // One unit on one day: every train it ran, in order, with its route on the map. The
  // stops come from today's timetable, so on another day the stops can differ a little.
  app.get('/api/spoor/depot/day', requireAuth, requireEnabled, async (req, res) => {
    const key = String(req.query.key || '').slice(0, 80), day = String(req.query.day || '');
    const unit = spoorDb().stockUnit(key);
    if (!unit || !/^\d{8}$/.test(day)) return res.status(404).json({ error: 'unknown unit or day' });
    if (!stationNames.size && !stationsFromDisk()) await loadStations().catch(() => {});
    getTimetable();
    const index = beIndex(), graph = network();
    const place = (uic) => { const s = stationList?.find((x) => x.uic === uic); return s?.lat != null ? { uic, name: s.name, lat: s.lat, lon: s.lon } : null; };
    const items = spoorDb().stockDay(key, day).map((r) => {
      let stops = [], dep = null, arr = null, exact = false;
      // the two countries use the same numbers: look only in the unit's own
      const runs = (unit.country === 'BE' && index?.runs.filter((x) => x.nr === r.nr && x.cat !== 'BUS')) || [];
      const run = runs.find((x) => localDate(x.stops[0][2] * 1000) === day) || runs[0];
      if (run) {
        exact = localDate(run.stops[0][2] * 1000) === day;
        stops = run.stops.map(([si]) => { const [uic, name, lat, lon] = index.stations[si]; return { uic, name: stationNames.get(uic) || name, lat, lon }; });
        if (exact) { dep = run.stops[0][2] * 1000; arr = run.stops[run.stops.length - 1][1] * 1000; }
      } else if (unit.country === 'NL' && nsDay.data?.get(r.nr)) {
        stops = nsDay.data.get(r.nr).codes.map(uicOf).filter(Boolean).map(place).filter(Boolean);
        exact = day === localDate(Date.now());
        const end = r.destination && uicByName(r.destination, index);
        if (end && !stops.some((s) => s.uic === end)) { const p = place(end); if (p) stops.push(p); }
      }
      if (stops.length < 2) { stops = [r.origin, r.destination].map((n) => n && uicByName(n, index)).filter(Boolean).map(place).filter(Boolean); exact = false; }
      return {
        nr: r.nr, category: r.category, ts: r.ts, dep, arr, exact,
        origin: r.origin || stops[0]?.name || null, destination: r.destination || stops[stops.length - 1]?.name || null,
        stops: stops.map((s) => ({ name: s.name, lat: s.lat, lon: s.lon })), shape: lineAlong(stops, graph)
      };
    }).sort((a, b) => (a.dep || a.ts) - (b.dep || b.ts));
    res.set('cache-control', 'no-store');
    res.json({ key, day, unit: unit.unit, type: unit.type, name: STOCK[unit.family]?.name || unit.type, items });
  });

  // ------------------------------------------------------------- replay + delay map (owner only)
  app.get('/api/spoor/replay', requireAuth, requireEnabled, (req, res) => {
    res.set('cache-control', 'no-store');
    if (req.query.from == null) return res.json({ days: replay().days(), keepDays: replayDays(), tracking: !!cfg().track });
    const from = Number(req.query.from), to = Number(req.query.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || to - from > REPLAY_CHUNK_MS) return res.status(400).json({ error: 'at most one hour at a time' });
    res.json(replay().range(from, to));
  });
  app.get('/api/spoor/delaymap', requireAuth, requireEnabled, async (req, res) => {
    const hours = Object.hasOwn(HOURS, String(req.query.hours)) ? String(req.query.hours) : 'all';
    getTimetable();
    await ensurePunctuality(); // the first time: yesterday's Belgian trains right away
    if (secBuf.length) flushSections();
    const db = spoorDb(), graph = network();
    const items = delayMap(db.sectionDelays(Array.from({ length: 24 }, (_, h) => h).filter((h) => inHours(h, hours))), graph);
    res.set('cache-control', 'no-store');
    res.json({ items, hours, days: db.sectionDays(), tracking: !!cfg().track, loading: !graph });
  });
  app.get('/api/spoor/depot/runs', requireAuth, requireEnabled, (req, res) => {
    res.json({ items: spoorDb().stockRuns(String(req.query.key || '').slice(0, 80), 30) });
  });

  // ------------------------------------------------------------- my journeys (owner only)
  const UIC_RE = /^\d{7}$/, HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  // Planner per journey: NS within the Netherlands, iRail within Belgium, and
  // Transitous (Europe-wide, MOTIS) across a border or outside NL/BE. When the
  // first choice fails, Transitous is the fallback.
  const countryOf = (uic) => (uic.startsWith('84') ? 'NL' : uic.startsWith('88') ? 'BE' : 'XX');
  function plannerFor(c, key) {
    const a = countryOf(c.from_uic), b = countryOf(c.to_uic);
    if (a === 'NL' && b === 'NL' && key) return 'ns';
    if (a === 'BE' && b === 'BE') return 'irail';
    return 'transitous';
  }
  const posOf = (uic) => { if (!stationList) stationsFromDisk(); const s = stationList?.find((x) => x.uic === uic); return s ? { lat: s.lat, lon: s.lon } : null; };
  async function nextConnections(c) {
    const key = cfg().nsKey;
    let planner = plannerFor(c, key);
    const viaTransitous = () => cache.get(`conn:${c.from_uic}:${c.to_uic}:tr`, CONNECTIONS_TTL_MS * 2, () => fetchTransitousTrips(posOf(c.from_uic), posOf(c.to_uic)));
    let r;
    try {
      r = planner === 'transitous' ? await viaTransitous()
        : await cache.get(`conn:${c.from_uic}:${c.to_uic}:${planner === 'ns' ? 'ns' : 'ir'}`, CONNECTIONS_TTL_MS,
          () => (planner === 'ns' ? fetchNsTrips(key, c.from_uic, c.to_uic) : fetchIrailConnections(c.from_uic, c.to_uic)));
      // iRail plans cross-border trips poorly; with nothing found, ask Transitous
      if (planner !== 'transitous' && !r.value?.length) throw new Error('no connections');
    } catch (e) {
      if (planner === 'transitous') throw e;
      planner = 'transitous';
      r = await viaTransitous();
    }
    const useNs = planner === 'ns';
    // the NS single fare (2nd/1st class) between two Dutch stations
    let price = null;
    if (useNs) {
      if (!stationList) stationsFromDisk();
      const code = (u) => stationList?.find((x) => x.uic === u)?.code;
      const a = code(c.from_uic), b = code(c.to_uic);
      if (a && b) price = await cache.get(`ns:price:${a}:${b}`, PRICE_TTL_MS, () => fetchNsPrice(key, a, b)).then((x) => x.value, () => null);
    }
    return { source: planner, connections: withTransferStates(r.value, c.min_transfer), price, stale: r.stale };
  }
  const withNames = (c) => ({ ...c, from_name: stationNames.get(c.from_uic) || c.from_uic, to_name: stationNames.get(c.to_uic) || c.to_uic });
  app.get('/api/spoor/commutes', requireAuth, async (req, res) => {
    if (!stationNames.size && !stationsFromDisk()) await loadStations().catch(() => {});
    res.json({ items: spoorDb().commutes().map(withNames) });
  });
  app.post('/api/spoor/commutes', requireAuth, (req, res) => {
    const b = req.body || {};
    const fromUic = String(b.fromUic || '').replace(/^0+/, ''), toUic = String(b.toUic || '').replace(/^0+/, '');
    if (!UIC_RE.test(fromUic) || !UIC_RE.test(toUic) || fromUic === toUic) return res.status(400).json({ error: 'pick two different stations' });
    if (!HHMM_RE.test(b.startTime || '') || !HHMM_RE.test(b.endTime || '') || b.startTime > b.endTime) return res.status(400).json({ error: 'times as HH:MM, start before end' });
    if (spoorDb().commutes().length >= 20) return res.status(400).json({ error: 'at most 20 journeys' });
    const id = spoorDb().addCommute({
      fromUic, toUic, label: String(b.label || '').slice(0, 60), days: clampInt(b.days, 1, 127, 31),
      startTime: b.startTime, endTime: b.endTime, minDelay: clampInt(b.minDelay, 1, 120, 5), minTransfer: clampInt(b.minTransfer, 1, 30, 4), notify: b.notify !== false
    });
    res.json({ id });
  });
  app.delete('/api/spoor/commutes/:id', requireAuth, (req, res) => res.json({ ok: spoorDb().removeCommute(parseInt(req.params.id, 10) || 0) }));
  app.get('/api/spoor/commutes/:id/next', requireAuth, async (req, res) => {
    const c = spoorDb().commute(parseInt(req.params.id, 10) || 0);
    if (!c) return res.status(404).json({ error: 'no such journey' });
    try {
      res.set('cache-control', 'no-store');
      res.json(await nextConnections(c));
    } catch (e) { res.status(502).json({ error: e.message, connections: [] }); }
  });

  // ------------------------------------------------------------- passing alarm (owner only)
  // A spot can be someone's home: only ever served to the logged-in owner.
  const sectionsCache = new Map(); // spot id → { index, pathOk, sections }
  function sectionsFor(spot, ctx) {
    const c = sectionsCache.get(spot.id);
    if (c && c.index === ctx.index && c.graph === ctx.graph) return c.sections;
    const sections = spotSections(ctx.index, spot, ctx.pathFor);
    sectionsCache.set(spot.id, { index: ctx.index, graph: ctx.graph, sections });
    return sections;
  }
  async function passagesFor(spots, now = Date.now(), horizonS = 3600) {
    const ctx = await beContext(now);
    if (!ctx) return null;
    return spots.map((s) => {
      const sections = sectionsFor(s, ctx);
      return {
      ...s,
      onTrack: sections.size > 0,
      passages: upcomingPassages(ctx.index, sections, Math.floor(now / 1000), { rtByNr: ctx.rt, pathFor: ctx.pathFor, nameOf: ctx.nameOf, horizonS }).slice(0, 15)
        .map((p) => ({ ...p, stockType: stockSeen.get(`be:${p.nr}`)?.type || null }))
      };
    });
  }
  app.get('/api/spoor/spots', requireAuth, requireEnabled, async (req, res) => {
    const spots = spoorDb().spots();
    const withPassages = spots.length ? await passagesFor(spots) : [];
    res.set('cache-control', 'no-store');
    res.json({ items: withPassages || spots.map((s) => ({ ...s, passages: [] })), loading: !withPassages && spots.length > 0 });
  });
  app.post('/api/spoor/spots', requireAuth, (req, res) => {
    const b = req.body || {};
    const lat = Number(b.lat), lon = Number(b.lon);
    // Belgium and its surroundings: the estimate (and so the alarm) only covers Belgian trains
    if (!(lat > 49 && lat < 52.5 && lon > 2 && lon < 7)) return res.status(400).json({ error: 'pick a point near the Belgian railway' });
    if (spoorDb().spots().length >= 10) return res.status(400).json({ error: 'at most 10 points' });
    const id = spoorDb().addSpot({ label: String(b.label || '').slice(0, 60), lat: +lat.toFixed(6), lon: +lon.toFixed(6), leadMin: clampInt(b.leadMin, 1, 60, 5), notify: b.notify === true });
    res.json({ id });
  });
  app.delete('/api/spoor/spots/:id', requireAuth, (req, res) => {
    const id = parseInt(req.params.id, 10) || 0;
    sectionsCache.delete(id);
    res.json({ ok: spoorDb().removeSpot(id) });
  });

  // ------------------------------------------------------------- background jobs
  // All opt-in, all respecting safeMode:
  //   - tracking (Settings: keep train statistics): every trackSec, record which
  //     trains ran and send watchlist notifications; it also
  //     looks up their rolling stock (see the Depot below)
  //   - journeys with notifications: only inside their time window, every 2 min
  //   - passing points with notifications: every minute
  // They share the caches above, so with the map open they cost few extra calls.
  //   - the Depot (which units ran which train): with tracking on, or while somebody
  //     has the train map open: once a minute, up to 120 Dutch trains (two calls) and
  //     a few Belgian ones, each train once a day
  let busy = false, lastRun = 0, lastCommutes = 0, lastSpots = 0, lastDisr = 0, lastStock = 0, lastPruneDay = '';
  async function lookUpStock(trains, day, now = Date.now()) {
    const key = cfg().nsKey;
    const due = (t) => { const s = stockSeen.get(t.id); return !s || s.day !== day || (!s.done && now - s.at > STOCK_RETRY_MS); };
    const nl = key ? trains.filter((t) => t.country === 'NL' && due(t)) : [];
    for (let i = 0; i < Math.min(nl.length, 120); i += 60) {
      const batch = nl.slice(i, i + 60);
      try {
        const found = await fetchNsCompositions(key, batch.map((t) => t.nr));
        for (const t of batch) noteStock(t, found.get(t.nr), day, now);
      } catch { break; /* next round */ }
    }
    for (const t of trains.filter((x) => x.country === 'BE' && due(x)).slice(0, STOCK_LOOKUPS_PER_ROUND)) {
      const r = await cache.get(`be:comp:${t.nr}`, 30 * 60 * 1000, () => fetchIrailComposition(t.nr)).catch(() => null);
      noteStock(t, r?.value, day, now);
    }
    for (const [id, v] of stockSeen) if (v.day !== day) stockSeen.delete(id);
    spoorDb().touchStock(day, trains, now);
    checkLines(trains, day, now);
  }
  async function trackRound(c) {
    const { trains } = await collectTrains();
    const day = localDate(Date.now());
    const db = spoorDb();
    db.recordTrains(day, trains);
    recordReplay(trains);
    ensurePunctuality();
    const watch = db.watchlist().filter((w) => w.notify);
    lastStock = Date.now();
    await lookUpStock(trains, day);
    for (const t of trains) t.stockType = stockSeen.get(t.id)?.type || null;
    if (notify) {
      for (const t of trains) {
        for (const w of watch) {
          if (!watchMatches(w, t)) continue;
          const label = `${t.category || ''} ${t.nr}`.trim();
          const route = t.origin && t.destination ? `${t.origin} → ${t.destination}` : (t.country === 'NL' ? 'NS' : 'NMBS/SNCB');
          const stock = t.stockType ? ` (${t.stockType})` : '';
          if (db.firstAlert(`${w.id}:${t.id}:${day}`, day)) {
            notify({ key: `spoor:${w.id}:${t.id}`, kind: 'train', title: `🚆 ${label}${stock}${w.label ? ` (${w.label})` : ''}`, message: `${route} is on its way.` });
          }
          if (w.min_delay && Number.isFinite(t.delayMin) && t.delayMin >= w.min_delay && db.firstAlert(`${w.id}:${t.id}:${day}:late`, day)) {
            notify({ key: `spoor:${w.id}:${t.id}:late`, kind: 'train', title: `🚆 ${label} +${t.delayMin} min`, message: `${route} is running ${t.delayMin} minutes late.` });
          }
        }
      }
    }
    db.prune(clampInt(c.keepDays, 1, 730, 90), day);
  }
  const kept = new Map(); // connections with a change of trains, followed on the way
  const journeyOf = (country) => (train) => (country === 'NL'
    ? cache.get(`ns:journey:${train.nr}`, JOURNEY_TTL_MS, () => fetchNsJourney(cfg().nsKey, train.nr))
    : cache.get(`be:journey:${train.nr}`, JOURNEY_TTL_MS, () => fetchIrailVehicle(train.nr))).then((r) => r.value, () => null);
  const sameStation = (a, b) => normName(a) === normName(b);
  // Alerts for changes of trains, with the next possibility from there when one is lost.
  async function changeAlerts(c, conns, now, day) {
    for (const a of transferAlerts(c, conns, now)) {
      if (!spoorDb().firstAlert(a.key, day)) continue;
      let next = '';
      const uic = uicByName(a.station, beIndex());
      if (uic && uic !== c.to_uic) {
        const alt = await nextConnections({ from_uic: uic, to_uic: c.to_uic }).then((r) => r.connections, () => []);
        const x = alt.find((q) => !q.cancelled && Date.parse(q.dep.time) + q.dep.delayMin * 60000 >= Math.max(now, a.arrAt) + (Number(c.min_transfer) || 4) * 60000);
        const hm = (e) => new Date(Date.parse(e.time) + (e.delayMin || 0) * 60000).toLocaleTimeString('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        if (x) next = ` Next from ${a.station}: ${hm(x.dep)} ${x.trains[0]?.category || ''} ${x.trains[0]?.nr || ''}, there at ${hm(x.arr)}.`;
      }
      notify({ key: `spoor:${a.key}`, kind: 'train', title: a.title, message: a.message + next });
    }
  }
  async function commuteRound() {
    const now = Date.now(), day = localDate(now), db = spoorDb();
    for (const c of db.commutes()) {
      if (!c.notify) continue;
      const country = countryOf(c.from_uic) === countryOf(c.to_uic) ? countryOf(c.from_uic) : 'XX';
      try {
        const under = journeysUnderway(kept, c, [], now);
        if (under.length && country !== 'XX') await changeAlerts(c, await Promise.all(under.map((x) => refreshTransfers(x, journeyOf(country), sameStation))), now, day);
      } catch (e) { log.warn?.(`[spoor] journey ${c.id} under way: ${e.message}`); }
      if (!commuteActive(c, now)) continue;
      try {
        const { connections } = await nextConnections(c);
        journeysUnderway(kept, c, connections, now);
        await changeAlerts(c, connections, now, day);
        for (const a of commuteAlerts(c, connections, now)) {
          if (db.firstAlert(a.key, day)) notify({ key: `spoor:${a.key}`, kind: 'train', title: a.title, message: a.message });
        }
      } catch (e) { log.warn?.(`[spoor] journey ${c.id}: ${e.message}`); }
    }
  }
  async function spotRound() {
    const now = Date.now(), day = localDate(now), db = spoorDb();
    const spots = db.spots().filter((x) => x.notify);
    if (!spots.length) return;
    const list = await passagesFor(spots, now, 3600);
    for (const sp of list || []) {
      for (const p of sp.passages) {
        const inS = p.at - Math.floor(now / 1000);
        if (inS < 0 || inS > sp.lead_min * 60) continue;
        if (!db.firstAlert(`spot:${sp.id}:${p.nr}:${day}:${Math.floor(p.at / 1800)}`, day)) continue;
        const when = new Date(p.at * 1000).toLocaleTimeString('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        notify({
          key: `spoor:spot:${sp.id}:${p.nr}`, kind: 'train',
          title: `🚆 ${p.category} ${p.nr}${p.stockType ? ` (${p.stockType})` : ''} → ${sp.label || 'passing point'} in ${Math.max(1, Math.round(inS / 60))} min`,
          message: `${p.origin} → ${p.destination}, passes at about ${when}${p.delayMin > 0 ? ` (+${p.delayMin} min)` : ''}. Estimated from the timetable${p.realtime ? ' and live delays' : ''}.`
        });
      }
    }
  }
  async function tick() {
    const c = cfg();
    if (busy || !c.enabled || getConfig().safeMode) return;
    busy = true;
    const now = Date.now();
    try {
      if (c.track && now - lastRun >= clampInt(c.trackSec, 30, 600, 60) * 1000) { lastRun = now; await trackRound(c); }
      if (now - lastMap < MAP_OPEN_MS && now - lastStock >= 60000 && seenTrains.trains.length) { lastStock = now; recordReplay(seenTrains.trains, now); await lookUpStock(seenTrains.trains, localDate(now), now); }
      if (c.track && ticker && now - lastDisr >= DISRUPTIONS_TTL_MS) { lastDisr = now; await disruptionsData().catch(() => {}); }
      if (notify && now - lastCommutes >= 120000) { lastCommutes = now; await commuteRound(); }
      if (notify && now - lastSpots >= 60000) { lastSpots = now; await spotRound(); }
      // once a day, also without tracking: drop old alert keys and statistics
      const today = localDate(now);
      if (today !== lastPruneDay && sdb) { lastPruneDay = today; if (replayDays() || rdb) replay().prune(replayDays(), today); sdb.prune(clampInt(c.keepDays, 1, 730, 90), today); }
    } catch (e) {
      log.warn?.(`[spoor] background: ${e.message}`);
    } finally { busy = false; }
  }
  const timer = setInterval(() => { tick(); }, 15000);
  timer.unref?.();

  return { collectTrains, tick, stop: () => { clearInterval(timer); if (secBuf.length) flushSections(); sdb?.close(); rdb?.close(); } };
}
