// SpoormasjienPRO: the train mode of the app.
//
// Everything for trains lives in server/spoor/ and public/js/spoor/. The only
// links with the rest of the app are mountSpoor() below (called once from
// server/index.js with the shared services it may use), the `spoor` section of
// config.json, and the mode switcher in public/js/modes.js. That keeps the mode
// easy to lift out into its own app later.
//
// Sources
//   NL: NS API (live GPS positions, journeys, departures, disruptions), needs a key
//   BE: NMBS timetable (GTFS) → estimated positions, corrected by live delays from
//       the NMBS GTFS-Realtime feed (optional, needs NMBS access) and by the delays
//       iRail reports for any train someone opens; iRail for journeys, rolling
//       stock, departures and disruptions
//
// Upstream calls are pull-based and cached: the train list is only fetched while
// a browser shows the train map (or the optional background tracker runs), at
// most once per pollSec for everyone together.
import fs from 'node:fs';
import path from 'node:path';
import { createCache } from './http.js';
import { fetchNsVehicles, fetchNsStations, fetchNsJourney, fetchNsDepartures, fetchNsDisruptions } from './ns.js';
import { fetchIrailStations, fetchIrailVehicle, fetchIrailComposition, fetchIrailLiveboard, fetchIrailDisturbances } from './irail.js';
import { mergeStations } from './stations.js';
import { createTimetable, localDate } from './gtfs.js';
import { fetchTripUpdates, delaysByTrain } from './gtfsrt.js';
import { estimateTrains } from './estimate.js';
import { createRailGeo, railPath } from './railgeo.js';
import { createPhotoLookup } from './photos.js';
import { openSpoorDb, watchMatches } from './db.js';

const STATIONS_TTL_MS = 24 * 3600 * 1000;
const JOURNEY_TTL_MS = 30 * 1000;
const BOARD_TTL_MS = 30 * 1000;
const DISRUPTIONS_TTL_MS = 5 * 60 * 1000;
const CLICK_DELAY_TTL_MS = 10 * 60 * 1000;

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
  for (const k of ['enabled', 'beEnabled', 'track']) if (typeof body[k] === 'boolean') out[k] = body[k];
  if (body.pollSec != null) out.pollSec = Math.round(pollMs({ pollSec: body.pollSec }) / 1000);
  if (body.trackSec != null) out.trackSec = clampInt(body.trackSec, 30, 600, 60);
  if (body.keepDays != null) out.keepDays = clampInt(body.keepDays, 1, 730, 90);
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
// train number (cross-border trains on Dutch track).
export function mergeTrains(gps, estimated) {
  const have = new Set(gps.map((t) => t.nr));
  return [...gps, ...estimated.filter((t) => !have.has(t.nr))];
}

// iRail journey → the per-stop delays the estimator understands
export function clickDelays(journey) {
  const stops = (journey?.stops || []).map((s) => {
    const p = s.dep || s.arr;
    return { uic: s.uic, delay: p?.delayMin != null ? p.delayMin * 60 : null, skipped: !!p?.cancelled };
  });
  return { cancelled: false, delay: null, stops };
}

export function mountSpoor(app, { getConfig, saveConfig, requireAuth, DATA_DIR, notify = null, log = console }) {
  const cache = createCache();
  const cfg = () => getConfig().spoor || {};
  const stationsFile = path.join(DATA_DIR, 'spoor-stations.json');
  const fresh = () => ({ lastError: null, lastOk: 0, count: 0 });
  const sourceState = { ns: fresh(), irail: fresh(), be: fresh(), beRt: fresh() };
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
  const railGeo = createRailGeo({ dataDir: DATA_DIR, log });
  // Track between two timetable stations (by index into index.stations), or null.
  const trackBetween = (graph, stations) => (a, b) => {
    const A = stations[a], B = stations[b];
    return railPath(graph, A[0], B[0], [[A[2], A[3]], [B[2], B[3]]]);
  };
  let sdb = null;
  const spoorDb = () => (sdb ||= openSpoorDb(DATA_DIR));
  const clicked = new Map(); // nr → { at, rt } delays seen when someone opened a Belgian train

  // ------------------------------------------------------------- stations
  let stationNames = new Map(); // uic → display name (Dutch where we have it)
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
    return r;
  }
  function stationsFromDisk() {
    try { const list = JSON.parse(fs.readFileSync(stationsFile, 'utf8')); stationNames = new Map(list.map((s) => [s.uic, s.name])); return list; } catch { return null; }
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
    return out;
  }

  async function collectTrains(now = Date.now()) {
    const c = cfg();
    const errors = {};
    let gps = [];
    if (c.nsKey) {
      try {
        const r = await cache.get('ns:vehicles', pollMs(c) - 500, () => fetchNsVehicles(c.nsKey));
        gps = r.value;
        if (r.error) { errors.ns = r.error; fail('ns', r.error); } else ok('ns', gps.length);
      } catch (e) { errors.ns = e.message; fail('ns', e.message); }
    } else errors.ns = 'no NS API key';

    let est = [];
    if (c.beEnabled !== false) {
      const tt = getTimetable();
      const index = tt.get(now);
      const s = tt.status();
      if (!index) errors.be = s.lastError || 'loading timetable';
      else {
        // Dutch station names (the NMBS timetable is in French): from disk, else load once
        if (!stationNames.size && !stationsFromDisk()) loadStations().catch(() => {});
        const rt = await beRealtime(index);
        const graph = railGeo.get(index.stations);
        est = estimateTrains(index, now, { rtByNr: rt, nameOf: (uic, fb) => stationNames.get(uic) || fb, pathFor: graph ? trackBetween(graph, index.stations) : null });
        if (s.lastError) errors.be = s.lastError;
        ok('be', est.length);
      }
    }
    return { trains: mergeTrains(gps, est), errors };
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
    sources: sourceState
  });

  // Public: whether the mode is on and which sources work (never a key).
  app.get('/api/spoor/status', (req, res) => res.json(status()));

  app.get('/api/spoor/settings', requireAuth, (req, res) => {
    const c = cfg();
    res.json({
      ...status(), beGtfsUrl: c.beGtfsUrl || '', beRtUrl: c.beRtUrl || '', hasBeRtKey: !!c.beRtKey,
      track: !!c.track, trackSec: c.trackSec || 60, keepDays: c.keepDays || 90
    });
  });
  app.post('/api/spoor/settings', requireAuth, (req, res) => {
    const patch = settingsPatch(req.body || {});
    if (Object.keys(patch).length) saveConfig({ spoor: patch });
    if ('nsKey' in patch || 'beRtUrl' in patch || 'beRtKey' in patch) { cache.clear(); sourceState.ns = fresh(); sourceState.beRt = fresh(); }
    res.json(status());
  });

  // Everything below needs the mode switched on.
  const requireEnabled = (req, res, next) => (cfg().enabled ? next() : res.status(404).json({ error: 'train mode is off' }));

  app.get('/api/spoor/trains', requireEnabled, async (req, res) => {
    const { trains, errors } = await collectTrains();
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

  // The route of a Belgian journey along the track, for the map: consecutive stops
  // joined by their track where known, by a straight line where not.
  function journeyShape(j) {
    const stops = (j.stops || []).filter((x) => x.lat != null && x.lon != null);
    if (stops.length < 2) return null;
    const index = timetable?.get(Date.now());
    const graph = index ? railGeo.get(index.stations) : null;
    if (!graph) return null;
    const out = [[stops[0].lat, stops[0].lon]];
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1], b = stops[i];
      const p = railPath(graph, a.uic, b.uic, [[a.lat, a.lon], [b.lat, b.lon]]);
      for (const q of p ? p.pts.slice(1) : [[b.lat, b.lon]]) out.push([+q[0].toFixed(5), +q[1].toFixed(5)]);
    }
    return out;
  }

  // One train: origin, destination, stops (times, delays, tracks) and rolling stock.
  app.get('/api/spoor/train/:country/:nr', requireEnabled, async (req, res) => {
    const { country, nr } = req.params;
    if (!/^\d{1,6}$/.test(nr)) return res.status(400).json({ error: 'bad train number' });
    try {
      if (country === 'nl') {
        if (!cfg().nsKey) return res.status(503).json({ error: 'no NS API key' });
        const r = await cache.get(`ns:journey:${nr}`, JOURNEY_TTL_MS, () => fetchNsJourney(cfg().nsKey, nr));
        const j = r.value;
        // NS sends its own drawings per trainset; a Wikipedia photo of the type as well
        const photo = j.stock?.type ? await photoFor(j.stock.type).catch(() => null) : null;
        return res.json({ ...j, photo, stale: r.stale });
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
        return res.json({ ...j, stock, photo, shape: journeyShape(j), stale: vr.value.stale });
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
    const useNs = uic.startsWith('84') && cfg().nsKey;
    try {
      const r = await cache.get(`board:${uic}`, BOARD_TTL_MS, () => (useNs ? fetchNsDepartures(cfg().nsKey, uic) : fetchIrailLiveboard(uic)));
      if (!stationNames.size && !stationsFromDisk()) await loadStations().catch(() => {});
      res.set('cache-control', 'no-store');
      res.json({ uic, name: stationNames.get(uic) || '', source: useNs ? 'ns' : 'irail', departures: r.value, stale: r.stale });
    } catch (e) {
      res.status(502).json({ error: e.message, departures: [] });
    }
  });

  app.get('/api/spoor/disruptions', requireEnabled, async (req, res) => {
    const key = cfg().nsKey;
    const [nl, be] = await Promise.allSettled([
      key ? cache.get('ns:disruptions', DISRUPTIONS_TTL_MS, () => fetchNsDisruptions(key)) : Promise.resolve({ value: [] }),
      cache.get('be:disruptions', DISRUPTIONS_TTL_MS, () => fetchIrailDisturbances('nl'))
    ]);
    res.json({
      items: [...(nl.status === 'fulfilled' ? nl.value.value : []), ...(be.status === 'fulfilled' ? be.value.value : [])],
      errors: { ...(nl.status === 'rejected' ? { ns: nl.reason?.message } : key ? {} : { ns: 'no NS API key' }), ...(be.status === 'rejected' ? { irail: be.reason?.message } : {}) }
    });
  });

  // ------------------------------------------------------------- watchlist + stats (owner only)
  app.get('/api/spoor/watchlist', requireAuth, (req, res) => res.json({ items: spoorDb().watchlist(), tracking: !!cfg().track }));
  app.post('/api/spoor/watchlist', requireAuth, (req, res) => {
    const b = req.body || {};
    const kind = ['nr', 'category', 'route'].includes(b.kind) ? b.kind : null;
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

  // ------------------------------------------------------------- background tracker
  // Off by default. When on, every trackSec: record which trains ran (statistics)
  // and send watchlist notifications. Shares the caches above, so with the map open
  // it costs no extra API calls.
  let busy = false, lastRun = 0;
  async function tick() {
    const c = cfg();
    if (busy || !c.enabled || !c.track || getConfig().safeMode) return;
    if (Date.now() - lastRun < clampInt(c.trackSec, 30, 600, 60) * 1000) return;
    busy = true; lastRun = Date.now();
    try {
      const { trains } = await collectTrains();
      const day = localDate(Date.now());
      const db = spoorDb();
      db.recordTrains(day, trains);
      if (notify) {
        const watch = db.watchlist().filter((w) => w.notify);
        for (const t of trains) {
          for (const w of watch) {
            if (!watchMatches(w, t)) continue;
            const label = `${t.category || ''} ${t.nr}`.trim();
            const route = t.origin && t.destination ? `${t.origin} → ${t.destination}` : (t.country === 'NL' ? 'NS' : 'NMBS/SNCB');
            if (db.firstAlert(`${w.id}:${t.id}:${day}`, day)) {
              notify({ key: `spoor:${w.id}:${t.id}`, kind: 'train', title: `🚆 ${label}${w.label ? ` (${w.label})` : ''}`, message: `${route} is on its way.` });
            }
            if (w.min_delay && Number.isFinite(t.delayMin) && t.delayMin >= w.min_delay && db.firstAlert(`${w.id}:${t.id}:${day}:late`, day)) {
              notify({ key: `spoor:${w.id}:${t.id}:late`, kind: 'train', title: `🚆 ${label} +${t.delayMin} min`, message: `${route} is running ${t.delayMin} minutes late.` });
            }
          }
        }
      }
      db.prune(clampInt(c.keepDays, 1, 730, 90), day);
    } catch (e) {
      log.warn?.(`[spoor] tracker: ${e.message}`);
    } finally { busy = false; }
  }
  const timer = setInterval(() => { tick(); }, 15000);
  timer.unref?.();

  return { collectTrains, tick, stop: () => { clearInterval(timer); sdb?.close(); } };
}
