// Belgian timetable (NMBS/SNCB GTFS). Downloaded once a day, then reduced to the
// train runs of yesterday and today (runs that started yesterday can still be
// running after midnight). Only that small index is kept in memory and on disk;
// the 100 MB of raw text is streamed, never held whole.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { listZip, zipLines } from './zip.js';

export const TZ = 'Europe/Brussels';

// ---------------------------------------------------------------- pure helpers
// One CSV line → fields (RFC 4180 quotes, no embedded newlines; GTFS doesn't use them).
export function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

// "25:10:30" → seconds since the start of the service day (may exceed 24 h).
export function gtfsTimeToSec(s) {
  const m = /^\s*(\d{1,3}):(\d\d):(\d\d)\s*$/.exec(s || '');
  return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : null;
}

function offsetMinutes(tz, epochMs) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })
    .formatToParts(new Date(epochMs)).find((p) => p.type === 'timeZoneName')?.value || 'GMT';
  const m = /GMT([+-])(\d\d):?(\d\d)?/.exec(part);
  return m ? (m[1] === '-' ? -1 : 1) * ((+m[2]) * 60 + (+(m[3] || 0))) : 0;
}

// GTFS times count from "noon minus 12 h" local time on the service date: that is
// local midnight, except on the two DST-change days where it is an hour off.
export function serviceDayStart(dateStr, tz = TZ) {
  const y = +dateStr.slice(0, 4), mo = +dateStr.slice(4, 6), d = +dateStr.slice(6, 8);
  const noonUtc = Date.UTC(y, mo - 1, d, 12);
  return noonUtc - offsetMinutes(tz, noonUtc) * 60000 - 12 * 3600000;
}

// Local calendar date (YYYYMMDD) of an instant in the timetable's time zone.
export function localDate(epochMs, tz = TZ) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(epochMs));
  return p.replace(/-/g, '');
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export function weekdayOf(dateStr) {
  return WEEKDAYS[new Date(Date.UTC(+dateStr.slice(0, 4), +dateStr.slice(4, 6) - 1, +dateStr.slice(6, 8))).getUTCDay()];
}

// Is a service running on a date? calendar row (may be absent) + calendar_dates
// exceptions for that date (1 = added, 2 = removed).
export function serviceRuns(cal, exception, dateStr) {
  if (exception === '1') return true;
  if (exception === '2') return false;
  if (!cal) return false;
  return cal.start <= dateStr && dateStr <= cal.end && cal[weekdayOf(dateStr)] === '1';
}

// First two UIC digits = country. 88 Belgium, 84 Netherlands, 80 Germany, 87 France, 82 Luxembourg.
export function uicFromStopId(id) {
  const m = /(\d{7})(?:_\w+)?$/.exec(id || '');
  return m ? m[1] : '';
}

// ---------------------------------------------------------------- build the index
async function* rows(file, entries, name) {
  const e = entries.get(name);
  if (!e) return;
  let header = null;
  for await (const line of zipLines(file, e)) {
    if (!line) continue;
    const f = parseCsvLine(line);
    if (!header) { header = f.map((h) => h.trim()); continue; }
    const r = {};
    for (let i = 0; i < header.length; i++) r[header[i]] = f[i];
    yield r;
  }
}

// Reads the zip and returns { dates, builtAt, stations: [[uic,name,lat,lon]], runs }.
// A run: { nr, cat, head, date, stops: [[stationIdx, arrEpochS, depEpochS, track?]] }.
export const INDEX_VERSION = 2; // raise when the shape of the index changes: a saved one is then rebuilt
export async function buildIndex(zipFile, dates) {
  const entries = await listZip(zipFile);

  const cal = new Map();
  for await (const r of rows(zipFile, entries, 'calendar.txt')) {
    cal.set(r.service_id, { start: r.start_date, end: r.end_date, ...Object.fromEntries(WEEKDAYS.map((d) => [d, r[d]])) });
  }
  const exc = new Map(); // `${service}|${date}` → type
  const dateSet = new Set(dates);
  for await (const r of rows(zipFile, entries, 'calendar_dates.txt')) {
    if (dateSet.has(r.date)) exc.set(`${r.service_id}|${r.date}`, r.exception_type);
  }
  const serviceDays = new Map(); // service_id → [dates it runs, of ours]
  const services = new Set([...cal.keys(), ...[...exc.keys()].map((k) => k.split('|')[0])]);
  for (const s of services) {
    const ds = dates.filter((d) => serviceRuns(cal.get(s), exc.get(`${s}|${d}`), d));
    if (ds.length) serviceDays.set(s, ds);
  }

  const routes = new Map();
  for await (const r of rows(zipFile, entries, 'routes.txt')) routes.set(r.route_id, (r.route_short_name || '').trim().toUpperCase().slice(0, 8));

  const trips = new Map(); // trip_id → { nr, cat, head, dates, stops: [] }
  for await (const r of rows(zipFile, entries, 'trips.txt')) {
    const ds = serviceDays.get(r.service_id);
    if (!ds) continue;
    const nr = (r.trip_short_name || '').trim();
    if (!/^\d{1,6}$/.test(nr)) continue;
    trips.set(r.trip_id, { id: r.trip_id, nr, cat: routes.get(r.route_id) || '', head: (r.trip_headsign || '').trim(), dates: ds, stops: [] });
  }

  const stationIdx = new Map(); // uic → index
  const stations = [];
  const stopToStation = new Map(); // stop_id → station index
  const stopToTrack = new Map(); // stop_id → platform track, when the timetable gives one
  for await (const r of rows(zipFile, entries, 'stops.txt')) {
    const uic = uicFromStopId(r.stop_id);
    const lat = parseFloat(r.stop_lat), lon = parseFloat(r.stop_lon);
    if (!uic || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (!stationIdx.has(uic)) { stationIdx.set(uic, stations.length); stations.push([uic, (r.stop_name || '').trim(), lat, lon]); }
    stopToStation.set(r.stop_id, stationIdx.get(uic));
    const track = (r.platform_code || '').trim();
    if (/^[0-9A-Z]{1,4}$/i.test(track)) stopToTrack.set(r.stop_id, track); // not "TE BEPALEN"
  }

  // stop_times.txt is by far the biggest file (~65 MB for NMBS): skip the lines of
  // trips we don't keep before parsing them, and don't build an object per line.
  const st = entries.get('stop_times.txt');
  if (st) {
    let col = null;
    for await (const line of zipLines(zipFile, st)) {
      if (!line) continue;
      if (!col) {
        const h = parseCsvLine(line).map((x) => x.trim());
        col = { trip: h.indexOf('trip_id'), stop: h.indexOf('stop_id'), seq: h.indexOf('stop_sequence'), arr: h.indexOf('arrival_time'), dep: h.indexOf('departure_time'), last: h.length - 1 };
        continue;
      }
      if (col.trip === col.last) {
        const tid = line.slice(line.lastIndexOf(',') + 1).replace(/^"|"$/g, '');
        if (!trips.has(tid)) continue;
      }
      const f = parseCsvLine(line);
      const t = trips.get(f[col.trip]);
      if (!t) continue;
      const si = stopToStation.get(f[col.stop]);
      if (si == null) continue;
      const arr = gtfsTimeToSec(f[col.arr]), dep = gtfsTimeToSec(f[col.dep]);
      if (arr == null && dep == null) continue;
      t.stops.push([+f[col.seq], si, arr ?? dep, dep ?? arr, stopToTrack.get(f[col.stop])]);
    }
  }

  const runs = [];
  for (const t of trips.values()) {
    if (t.stops.length < 2) continue;
    t.stops.sort((a, b) => a[0] - b[0]);
    for (const d of t.dates) {
      const base = serviceDayStart(d) / 1000;
      runs.push({ trip: t.id, nr: t.nr, cat: t.cat, head: t.head, date: d, stops: t.stops.map(([, si, a, dp, track]) => (track ? [si, base + a, base + dp, track] : [si, base + a, base + dp])) });
    }
  }
  return { v: INDEX_VERSION, dates, builtAt: Date.now(), stations, runs };
}

// Same as buildIndex, in a worker thread with a capped heap.
export function buildIndexInWorker(zipFile, dates) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./gtfs-worker.js', import.meta.url), {
      workerData: { zipFile, dates },
      resourceLimits: { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 8 }
    });
    let done = false;
    w.once('message', (m) => { done = true; m.error ? reject(new Error(m.error)) : resolve(m.index); w.terminate(); });
    w.once('error', (e) => { if (!done) reject(e); });
    w.once('exit', (code) => { if (!done) reject(new Error(`timetable worker stopped (${code})`)); });
  });
}

// ---------------------------------------------------------------- download + cache
// Keeps the zip and the built index in DATA_DIR. The zip is fetched at most once
// per `maxAgeMs` (with ETag, so an unchanged feed costs one tiny request), the
// index is rebuilt when the date changes or the zip changed.
export function createTimetable({ dataDir, url, fetchImpl = fetch, log = console }) {
  const zipFile = path.join(dataDir, 'spoor-be-gtfs.zip');
  const metaFile = path.join(dataDir, 'spoor-be-gtfs.json');
  const indexFile = path.join(dataDir, 'spoor-be-index.json');
  let index = null;
  let building = null;
  let lastError = null;
  let lastCheck = 0;

  const readIndex = () => { const x = readJson(indexFile); return x?.v === INDEX_VERSION ? x : null; };
  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

  async function download() {
    const meta = readJson(metaFile) || {};
    const headers = { 'user-agent': 'SpoormasjienPRO (self-hosted train map)' };
    if (meta.etag && meta.url === url && fs.existsSync(zipFile)) headers['if-none-match'] = meta.etag;
    if (!/^https?:\/\//i.test(url || '')) throw new Error('timetable URL must be http(s)');
    const res = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(120000) });
    if (res.status === 304) return false;
    if (!res.ok) throw new Error(`timetable download: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error('timetable download is not a zip file');
    fs.writeFileSync(zipFile + '.tmp', buf);
    fs.renameSync(zipFile + '.tmp', zipFile);
    fs.writeFileSync(metaFile, JSON.stringify({ url, etag: res.headers.get('etag') || '', fetchedAt: Date.now() }));
    return true;
  }

  async function refresh(now = Date.now()) {
    const today = localDate(now);
    const yesterday = localDate(now - 86400000);
    const dates = [yesterday, today];
    let changed = false;
    if (now - lastCheck > 6 * 3600000 || !fs.existsSync(zipFile)) {
      lastCheck = now;
      try { changed = await download(); } catch (e) { lastError = e.message; log.warn?.(`[spoor] ${e.message}`); if (!fs.existsSync(zipFile)) throw e; }
    }
    if (!index) index = readIndex();
    if (!index || changed || index.dates?.join() !== dates.join()) {
      const t0 = Date.now();
      index = await buildIndexInWorker(zipFile, dates);
      try { fs.writeFileSync(indexFile, JSON.stringify(index)); } catch { /* read-only */ }
      log.log?.(`[spoor] Belgian timetable: ${index.runs.length} runs for ${dates.join('+')} in ${Math.round((Date.now() - t0) / 1000)}s`);
    }
    lastError = null;
    return index;
  }

  return {
    // Returns the index for now, building it in the background when needed.
    // Never blocks a request for the (slow) first build: returns null meanwhile.
    get(now = Date.now()) {
      const want = [localDate(now - 86400000), localDate(now)].join();
      if (!index) index = readIndex();
      const fresh = index && index.dates?.join() === want && now - lastCheck < 6 * 3600000;
      if (!fresh && !building) {
        building = refresh(now).catch((e) => { lastError = e.message; }).finally(() => { building = null; });
      }
      return index && index.dates?.join() === want ? index : (index || null);
    },
    status: () => ({ ready: !!index, building: !!building, lastError, runs: index?.runs?.length || 0, dates: index?.dates || [] }),
    refresh
  };
}
