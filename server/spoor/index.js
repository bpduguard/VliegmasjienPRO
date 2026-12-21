// SpoormasjienPRO: the train mode of the app.
//
// Everything for trains lives in server/spoor/ and public/js/spoor/. The only
// links with the rest of the app are mountSpoor() below (called once from
// server/index.js), the `spoor` section of config.json, and the mode switcher in
// public/js/modes.js. That keeps the mode easy to lift out into its own app later.
//
// Upstream calls are pull-based: the train list is only fetched when a browser that
// shows the train map asks for it, at most once per pollSec for everyone together.
// Nothing runs in the background, so the mode costs nothing while nobody looks.
import fs from 'node:fs';
import path from 'node:path';
import { createCache } from './http.js';
import { fetchNsVehicles, fetchNsStations, fetchNsJourney } from './ns.js';
import { fetchIrailStations } from './irail.js';
import { mergeStations } from './stations.js';

const STATIONS_TTL_MS = 24 * 3600 * 1000;
const JOURNEY_TTL_MS = 30 * 1000;

// Clamp the poll interval: the NS API allows a limited number of calls, and train
// positions don't change much faster than this anyway.
export function pollMs(cfg) {
  const s = parseInt(cfg?.pollSec, 10);
  return Math.max(10, Math.min(120, Number.isFinite(s) ? s : 15)) * 1000;
}

// Settings patch from the UI → config patch. An empty key leaves the stored key
// alone; clearNsKey removes it. Anything else is ignored.
export function settingsPatch(body = {}) {
  const out = {};
  if (typeof body.enabled === 'boolean') out.enabled = body.enabled;
  if (body.pollSec != null) out.pollSec = Math.round(pollMs({ pollSec: body.pollSec }) / 1000);
  if (typeof body.nsKey === 'string' && body.nsKey.trim() && !body.nsKey.includes('••')) {
    out.nsKey = body.nsKey.trim().slice(0, 200);
  }
  if (body.clearNsKey === true) out.nsKey = '';
  return out;
}

export function mountSpoor(app, { getConfig, saveConfig, requireAuth, DATA_DIR }) {
  const cache = createCache();
  const cfg = () => getConfig().spoor || {};
  const stationsFile = path.join(DATA_DIR, 'spoor-stations.json');
  const sourceState = { ns: { lastError: null, lastOk: 0, count: 0 }, irail: { lastError: null, lastOk: 0, count: 0 } };

  const status = () => ({
    enabled: !!cfg().enabled,
    hasNsKey: !!cfg().nsKey,
    pollSec: pollMs(cfg()) / 1000,
    basemapProxied: !!getConfig().basemap?.cartoKey,
    sources: sourceState
  });

  // Public: whether the mode is on and which sources work (never the key itself).
  app.get('/api/spoor/status', (req, res) => res.json(status()));

  app.get('/api/spoor/settings', requireAuth, (req, res) => res.json(status()));
  app.post('/api/spoor/settings', requireAuth, (req, res) => {
    const patch = settingsPatch(req.body || {});
    if (Object.keys(patch).length) saveConfig({ spoor: patch });
    if ('nsKey' in patch) { cache.clear(); sourceState.ns = { lastError: null, lastOk: 0, count: 0 }; }
    res.json(status());
  });

  // Everything below needs the mode switched on.
  const requireEnabled = (req, res, next) => (cfg().enabled ? next() : res.status(404).json({ error: 'train mode is off' }));

  app.get('/api/spoor/trains', requireEnabled, async (req, res) => {
    const trains = [];
    const errors = {};
    if (cfg().nsKey) {
      try {
        const r = await cache.get('ns:vehicles', pollMs(cfg()) - 500, () => fetchNsVehicles(cfg().nsKey));
        trains.push(...r.value);
        if (r.error) errors.ns = r.error;
        else sourceState.ns = { lastError: null, lastOk: r.ts, count: r.value.length };
      } catch (e) {
        errors.ns = e.message;
        sourceState.ns.lastError = e.message;
      }
      if (errors.ns) sourceState.ns.lastError = errors.ns;
    } else {
      errors.ns = 'no NS API key';
    }
    res.set('cache-control', 'no-store');
    res.json({ ts: Date.now(), pollSec: pollMs(cfg()) / 1000, trains, errors });
  });

  app.get('/api/spoor/stations', requireEnabled, async (req, res) => {
    const key = cfg().nsKey;
    try {
      const r = await cache.get(`stations:${key ? 'ns' : 'nokey'}`, STATIONS_TTL_MS, async () => {
        const [nl, be] = await Promise.allSettled([
          key ? fetchNsStations(key) : Promise.resolve([]),
          fetchIrailStations('nl')
        ]);
        if (nl.status === 'rejected') sourceState.ns.lastError = `stations: ${nl.reason?.message}`;
        if (be.status === 'rejected') sourceState.irail.lastError = `stations: ${be.reason?.message}`;
        else sourceState.irail = { lastError: null, lastOk: Date.now(), count: be.value.length };
        const merged = mergeStations(nl.value || [], be.value || []);
        if (!merged.length) throw new Error('no station data');
        try { fs.writeFileSync(stationsFile, JSON.stringify(merged)); } catch { /* read-only: memory only */ }
        return merged;
      });
      res.set('cache-control', 'public, max-age=3600');
      return res.json({ stations: r.value, stale: r.stale });
    } catch (e) {
      // offline / upstream down: serve the last list saved to disk, if any
      try {
        return res.json({ stations: JSON.parse(fs.readFileSync(stationsFile, 'utf8')), stale: true });
      } catch {
        return res.status(502).json({ error: e.message, stations: [] });
      }
    }
  });

  // One train: origin, destination, stops (with times and tracks) and rolling stock.
  app.get('/api/spoor/train/:country/:nr', requireEnabled, async (req, res) => {
    const { country, nr } = req.params;
    if (!/^\d{1,6}$/.test(nr)) return res.status(400).json({ error: 'bad train number' });
    if (country !== 'nl') return res.status(404).json({ error: 'unknown country' });
    if (!cfg().nsKey) return res.status(503).json({ error: 'no NS API key' });
    try {
      const r = await cache.get(`ns:journey:${nr}`, JOURNEY_TTL_MS, () => fetchNsJourney(cfg().nsKey, nr));
      res.json({ ...r.value, stale: r.stale });
    } catch (e) {
      res.status(e.status === 404 ? 404 : 502).json({ error: e.message });
    }
  });
}
