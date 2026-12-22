// SQLite persistence using node:sqlite (built into Node >= 22.13, no native build
// step — keeps the Docker image simple on arm64 / Raspberry Pi 5).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';

let db;

export function initDb() {
  db = new DatabaseSync(path.join(DATA_DIR, 'vliegmasjien.db'));
  // Durability/wear tuning for the Raspberry Pi's SD card. Under WAL,
  // `synchronous = NORMAL` is the SQLite-recommended setting: it stops fsync'ing
  // the disk on *every* commit (only at checkpoints), which drastically cuts
  // SD-card writes and the synchronous stalls that block Node's event loop —
  // without any risk of database corruption (at worst the last few seconds of
  // logging are lost on a hard power cut). `busy_timeout` waits instead of
  // throwing if a checkpoint briefly holds the file.
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    -- SD-card wear: check-point less often (fewer main-DB rewrites), cap the WAL
    -- so it doesn't grow unbounded on disk, keep scratch/temp in RAM (no temp
    -- files written to the card), and cache more pages to cut read I/O.
    PRAGMA wal_autocheckpoint = 4000;
    PRAGMA journal_size_limit = 16777216;
    PRAGMA temp_store = MEMORY;
    PRAGMA mmap_size = 67108864;
    PRAGMA cache_size = -8000;
    CREATE TABLE IF NOT EXISTS sightings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hex TEXT NOT NULL,
      callsign TEXT,
      registration TEXT,
      type TEXT,
      category TEXT,
      airline TEXT,
      first_seen INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      max_alt INTEGER,
      max_speed INTEGER,
      min_dist_km REAL
    );
    CREATE INDEX IF NOT EXISTS idx_sightings_hex ON sightings(hex);
    CREATE INDEX IF NOT EXISTS idx_sightings_last_seen ON sightings(last_seen);
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      hex TEXT,
      callsign TEXT,
      kind TEXT,
      message TEXT
    );
    -- Persistent hex -> aircraft database. Filled lazily (per-hex lookups) and/or
    -- by bulk import, so registration/type survive restarts and are served
    -- instantly offline. Plain dump1090-fa doesn't provide r/t per aircraft.
    CREATE TABLE IF NOT EXISTS aircraft_db (
      hex TEXT PRIMARY KEY,
      registration TEXT,
      type TEXT,
      type_long TEXT,
      operator TEXT,
      updated INTEGER NOT NULL
    );
    -- Cached aircraft photo metadata (planespotters). Persisted so each hex is
    -- looked up at most once per TTL — survives restarts, keeps API volume low.
    -- An empty thumb means "checked, no photo" (negative cache).
    CREATE TABLE IF NOT EXISTS photos (
      hex TEXT PRIMARY KEY,
      thumb TEXT,
      link TEXT,
      photographer TEXT,
      ts INTEGER NOT NULL
    );
    -- Airport communication frequencies (OurAirports). One row per airport that
    -- has at least one frequency; freqs is a JSON array of {type,description,mhz}.
    CREATE TABLE IF NOT EXISTS airport_freqs (
      ident TEXT PRIMARY KEY,
      name TEXT,
      municipality TEXT,
      country TEXT,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      freqs TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_freqs_lat ON airport_freqs(lat);
    -- Time-series position log powering the map replay. High-volume, so it has
    -- its own (shorter) retention than sightings (config.replayRetentionDays).
    CREATE TABLE IF NOT EXISTS tracks (
      ts INTEGER NOT NULL,
      hex TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      alt INTEGER,
      gs INTEGER,
      trk INTEGER,
      callsign TEXT,
      src TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tracks_ts ON tracks(ts);
    CREATE INDEX IF NOT EXISTS idx_tracks_hex_ts ON tracks(hex, ts);
    -- Permanent "have I ever seen this in my coverage?" ledgers for the rarity
    -- detector and the Statistics tab. Deliberately NOT part of the retention
    -- prune or the log purge, so first-seen memory is genuinely all-time (not just
    -- the last N days of sightings). One row per aircraft type / operator.
    CREATE TABLE IF NOT EXISTS known_types (
      type TEXT PRIMARY KEY,
      first_seen INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS known_operators (
      operator TEXT PRIMARY KEY,   -- normalized (lower-cased, trimmed) key
      name TEXT,                   -- display name
      first_seen INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      count INTEGER NOT NULL DEFAULT 0
    );
    -- The Hangar: one permanent row per airframe ever received, so the collection
    -- outlives the history retention. Like the ledgers above it is NOT pruned or purged.
    CREATE TABLE IF NOT EXISTS hangar (
      hex TEXT PRIMARY KEY,
      registration TEXT,
      type TEXT,
      airline TEXT,
      operator TEXT,
      category TEXT,
      callsign TEXT,
      first_seen INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      visits INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_hangar_type ON hangar(type);
    -- Datalink messages (ACARS / VDL2 / HFDL, incl. decoded CPDLC & ADS-C) from
    -- an optional dumpvdl2 / acarsdec / acars_router feed. Retention-governed
    -- (config.datalink.retentionDays). decoded = JSON {type, lines[]}.
    CREATE TABLE IF NOT EXISTS datalink_msgs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      src TEXT,
      hex TEXT,
      reg TEXT,
      flight TEXT,
      callsign TEXT,
      kind TEXT NOT NULL,
      label TEXT,
      sublabel TEXT,
      dir TEXT,
      freq REAL,
      sig REAL,
      station TEXT,
      msgno TEXT,
      text TEXT,
      decoded TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dl_ts ON datalink_msgs(ts);
    CREATE INDEX IF NOT EXISTS idx_dl_hex_ts ON datalink_msgs(hex, ts);
    -- Personal logbook: per-aircraft favourite flag + free-text note.
    CREATE TABLE IF NOT EXISTS aircraft_notes (
      hex TEXT PRIMARY KEY,
      favorite INTEGER NOT NULL DEFAULT 0,
      note TEXT,
      updated INTEGER NOT NULL
    );
  `);
  // Migrations: add route origin/destination to existing sightings tables (for
  // the "top destinations / departed from" stats). Idempotent — ignore if present.
  for (const col of ['origin', 'destination']) {
    try { db.exec(`ALTER TABLE sightings ADD COLUMN ${col} TEXT`); } catch { /* already exists */ }
  }
  // Add minimum airborne altitude and the zones flown through (for the History page).
  for (const [col, type] of [['min_alt', 'INTEGER'], ['zones', 'TEXT']]) {
    try { db.exec(`ALTER TABLE sightings ADD COLUMN ${col} ${type}`); } catch { /* already exists */ }
  }
  // Registration -> hex lookups for datalink messages that carry only a tail
  // number (plain ACARS). Hyphen-insensitive, since ACARS often drops the dash.
  try { db.exec("CREATE INDEX IF NOT EXISTS idx_acdb_regkey ON aircraft_db(REPLACE(UPPER(registration),'-',''))"); } catch { /* */ }
  // First-run backfill: seed the known-identity ledgers from existing sightings so
  // upgrading users don't get flooded with "first-time" flags for planes they've
  // already seen. Only when the ledgers are still empty.
  if (db.prepare('SELECT COUNT(*) AS n FROM known_operators').get().n === 0) {
    db.exec(`
      INSERT OR IGNORE INTO known_types (type, first_seen, last_seen, count)
        SELECT UPPER(type), MIN(first_seen), MAX(last_seen), COUNT(*) FROM sightings
        WHERE type IS NOT NULL AND type <> '' GROUP BY UPPER(type);
      INSERT OR IGNORE INTO known_operators (operator, name, first_seen, last_seen, count)
        SELECT LOWER(TRIM(airline)), airline, MIN(first_seen), MAX(last_seen), COUNT(*) FROM sightings
        WHERE airline IS NOT NULL AND airline <> '' GROUP BY LOWER(TRIM(airline));
    `);
  }
  // First run of the Hangar: start with what the history still holds.
  if (db.prepare('SELECT COUNT(*) AS n FROM hangar').get().n === 0) {
    const last = (col) => `(SELECT x.${col} FROM sightings x WHERE x.hex = s.hex AND x.${col} IS NOT NULL AND x.${col} <> '' ORDER BY x.last_seen DESC LIMIT 1)`;
    db.exec(`
      INSERT OR IGNORE INTO hangar (hex, registration, type, airline, operator, category, callsign, first_seen, last_seen, visits)
        SELECT s.hex, ${last('registration')}, UPPER(${last('type')}), ${last('airline')},
          (SELECT NULLIF(TRIM(a.operator),'') FROM aircraft_db a WHERE a.hex = s.hex),
          ${last('category')}, ${last('callsign')}, MIN(s.first_seen), MAX(s.last_seen), COUNT(*)
        FROM sightings s GROUP BY s.hex`);
  }
  return db;
}

// Prepared-statement cache. node:sqlite compiles the SQL on every prepare(); the
// tracker runs the same handful of statements for every aircraft on every poll,
// so we compile each once and reuse it — meaningful CPU (and therefore power)
// savings on a Pi. Keyed by the (constant) SQL text.
const stmtCache = new Map();
function prep(sql) {
  let s = stmtCache.get(sql);
  if (!s) { s = db.prepare(sql); stmtCache.set(sql, s); }
  return s;
}

// Run `fn` inside a single transaction. Batching many small writes (e.g. a whole
// poll's sightings) into one commit turns N disk commits into one — fewer WAL
// frames and far less SD-card churn. Always rolls back on error and never leaves
// a transaction dangling.
export function withTransaction(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}

// --- aircraft database (hex -> reg/type/operator) ---------------------------

export function getAircraftDb(hex) {
  return prep('SELECT * FROM aircraft_db WHERE hex = ?').get((hex || '').toLowerCase()) || null;
}

const upsertAircraftStmt = () =>
  prep(
    `INSERT INTO aircraft_db (hex, registration, type, type_long, operator, updated)
     VALUES (?,?,?,?,?,?)
     ON CONFLICT(hex) DO UPDATE SET
       registration = COALESCE(NULLIF(excluded.registration,''), aircraft_db.registration),
       type = COALESCE(NULLIF(excluded.type,''), aircraft_db.type),
       type_long = COALESCE(NULLIF(excluded.type_long,''), aircraft_db.type_long),
       operator = COALESCE(NULLIF(excluded.operator,''), aircraft_db.operator),
       updated = excluded.updated`
  );

export function putAircraftDb({ hex, registration, type, typeLong, operator }) {
  if (!hex) return;
  upsertAircraftStmt().run(
    hex.toLowerCase(),
    registration || '',
    type || '',
    typeLong || '',
    operator || '',
    Date.now()
  );
}

// Bulk import for a hex,reg,type[,operator] dataset. Wrapped in a transaction.
export function bulkImportAircraftDb(rows) {
  const stmt = upsertAircraftStmt();
  const now = Date.now();
  db.exec('BEGIN');
  let n = 0;
  try {
    for (const r of rows) {
      if (!r.hex) continue;
      stmt.run(r.hex.toLowerCase(), r.registration || '', r.type || '', r.typeLong || '', r.operator || '', now);
      n++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return n;
}

export function aircraftDbCount() {
  return db.prepare('SELECT COUNT(*) AS c FROM aircraft_db').get().c;
}

// --- aircraft photos --------------------------------------------------------

export function getPhoto(hex) {
  return prep('SELECT * FROM photos WHERE hex = ?').get((hex || '').toLowerCase()) || null;
}

export function putPhoto(hex, photo) {
  prep('INSERT OR REPLACE INTO photos (hex, thumb, link, photographer, ts) VALUES (?,?,?,?,?)').run(
    (hex || '').toLowerCase(),
    photo?.thumb || '',
    photo?.link || '',
    photo?.photographer || '',
    Date.now()
  );
}

// --- airport frequencies ----------------------------------------------------

export function replaceAirportFreqs(rows) {
  const stmt = db.prepare(
    'INSERT OR REPLACE INTO airport_freqs (ident, name, municipality, country, lat, lon, freqs) VALUES (?,?,?,?,?,?,?)'
  );
  db.exec('BEGIN');
  let n = 0;
  try {
    db.exec('DELETE FROM airport_freqs');
    for (const r of rows) {
      stmt.run(r.ident, r.name || '', r.municipality || '', r.country || '', r.lat, r.lon, JSON.stringify(r.freqs));
      n++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return n;
}

export function airportFreqsCount() {
  return db.prepare('SELECT COUNT(*) AS c FROM airport_freqs').get().c;
}

// Look up a single airport by ICAO/ident (for autofilling custom webcam feeds).
export function airportByIdent(ident) {
  const r = db.prepare('SELECT ident, name, lat, lon FROM airport_freqs WHERE ident = ?')
    .get((ident || '').trim().toUpperCase());
  return r ? { ident: r.ident, name: r.name, lat: r.lat, lon: r.lon } : null;
}

// Airports (with comm frequencies, i.e. towered/instrument fields) within a
// radius of a point — the index the go-around detector scans. elev is 0 (the
// frequency dataset carries no elevation); fine for near-sea-level coverage.
export function airportsNear(lat, lon, radiusKm = 200) {
  const dLat = radiusKm / 111;
  const dLon = radiusKm / (111 * Math.cos((lat * Math.PI) / 180) || 1);
  return db
    .prepare('SELECT ident, name, lat, lon FROM airport_freqs WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?')
    .all(lat - dLat, lat + dLat, lon - dLon, lon + dLon)
    .map((r) => ({ ident: r.ident, name: r.name, lat: r.lat, lon: r.lon, elev: 0 }));
}

// Bounding-box query (handles antimeridian-free common case). lon filter is a
// plain BETWEEN; callers pass normalized west<east bounds.
export function airportFreqsInBounds(s, w, n, e, limit = 500) {
  const rows = db
    .prepare(
      'SELECT * FROM airport_freqs WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT ?'
    )
    .all(s, n, w, e, limit);
  return rows.map((r) => ({
    ident: r.ident,
    name: r.name,
    municipality: r.municipality,
    country: r.country,
    lat: r.lat,
    lon: r.lon,
    freqs: JSON.parse(r.freqs)
  }));
}



// A "sighting" is one continuous session of an aircraft being received.
// If the same hex reappears within SESSION_GAP we extend the row, otherwise a
// new row is created — that gives the "seen in the past" history per plane.
const SESSION_GAP_MS = 30 * 60 * 1000;

export function upsertSighting(ac, now) {
  // Session extremes: the tracker keeps running maxima in memory (sMaxAlt etc.) so
  // the sighting write can be throttled without losing peaks; fall back to the
  // current values for any caller that doesn't set them.
  const mAlt = Number.isFinite(ac.sMaxAlt) ? ac.sMaxAlt : (Number.isFinite(ac.alt_baro) ? ac.alt_baro : null);
  const mMinAlt = Number.isFinite(ac.sMinAlt) ? ac.sMinAlt : null;
  const mSpd = Number.isFinite(ac.sMaxSpeed) ? Math.round(ac.sMaxSpeed) : (Number.isFinite(ac.gs) ? Math.round(ac.gs) : null);
  const mDist = ac.sMinDist ?? ac.distKm ?? null;
  const mZones = ac.sZones?.size ? JSON.stringify([...ac.sZones]) : null;
  const row = prep('SELECT id, last_seen FROM sightings WHERE hex = ? ORDER BY last_seen DESC LIMIT 1')
    .get(ac.hex);
  if (row && now - row.last_seen < SESSION_GAP_MS) {
    prep(
      `UPDATE sightings SET
         last_seen = ?,
         callsign = COALESCE(NULLIF(?, ''), callsign),
         registration = COALESCE(NULLIF(?, ''), registration),
         type = COALESCE(NULLIF(?, ''), type),
         category = COALESCE(NULLIF(?, ''), category),
         airline = COALESCE(NULLIF(?, ''), airline),
         origin = COALESCE(NULLIF(?, ''), origin),
         destination = COALESCE(NULLIF(?, ''), destination),
         max_alt = MAX(COALESCE(max_alt, 0), COALESCE(?, 0)),
         max_speed = MAX(COALESCE(max_speed, 0), COALESCE(?, 0)),
         min_dist_km = CASE
           WHEN ? IS NULL THEN min_dist_km
           WHEN min_dist_km IS NULL THEN ?
           ELSE MIN(min_dist_km, ?) END,
         min_alt = CASE
           WHEN ? IS NULL THEN min_alt
           WHEN min_alt IS NULL THEN ?
           ELSE MIN(min_alt, ?) END,
         zones = COALESCE(NULLIF(?, ''), zones)
       WHERE id = ?`
    ).run(
      now,
      ac.flight || '',
      ac.registration || '',
      ac.type || '',
      ac.classification || '',
      ac.airline || '',
      ac.origin || '',
      ac.destination || '',
      mAlt,
      mSpd,
      mDist,
      mDist,
      mDist,
      mMinAlt,
      mMinAlt,
      mMinAlt,
      mZones || '',
      row.id
    );
    return row.id;
  }
  const res = prep(
      `INSERT INTO sightings (hex, callsign, registration, type, category, airline, origin, destination,
        first_seen, last_seen, max_alt, max_speed, min_dist_km, min_alt, zones)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      ac.hex,
      ac.flight || null,
      ac.registration || null,
      ac.type || null,
      ac.classification || null,
      ac.airline || null,
      ac.origin || null,
      ac.destination || null,
      now,
      now,
      mAlt,
      mSpd,
      mDist,
      mMinAlt,
      mZones
    );
  return res.lastInsertRowid;
}

// Sortable History columns: aggregate expression (per hex, over its matching sightings)
// + default direction. Text columns sort case-insensitively; empty values always last.
const HIST_SORT = {
  reg: ["MAX(NULLIF(TRIM(registration),''))", 'asc', true],
  hex: ['hex', 'asc', true],
  type: ["MAX(NULLIF(TRIM(type),''))", 'asc', true],
  callsign: ["MAX(NULLIF(TRIM(callsign),''))", 'asc', true],
  route: ["MAX(NULLIF(COALESCE(origin,'') || '>' || COALESCE(destination,''), '>'))", 'asc', true],
  // Airline (from the callsign), else the operator cached in aircraft_db for this hex.
  operator: ["COALESCE(MAX(NULLIF(TRIM(airline),'')), (SELECT NULLIF(TRIM(a.operator),'') FROM aircraft_db a WHERE a.hex = sightings.hex))", 'asc', true],
  maxAlt: ['MAX(max_alt)', 'desc'],
  minAlt: ['MIN(min_alt)', 'asc'],
  maxSpeed: ['MAX(max_speed)', 'desc'],
  dist: ['MIN(min_dist_km)', 'asc'],
  first: ['MIN(first_seen)', 'desc'],
  last: ['MAX(last_seen)', 'desc'],
  visits: ['COUNT(*)', 'desc'],
  zones: ["MAX(CASE WHEN zones IS NULL OR zones IN ('','[]') THEN NULL ELSE zones END)", 'asc', true]
};
const HIST_SORT_ALIAS = { alt: 'maxAlt' };
export const HISTORY_SORT_KEYS = [...Object.keys(HIST_SORT), ...Object.keys(HIST_SORT_ALIAS)];
export function historySortDefaultDir(sort) {
  return (HIST_SORT[HIST_SORT_ALIAS[sort] || sort] || HIST_SORT.last)[1];
}

// Search matches hex, registration, type, callsign, airline, the operator cached in
// aircraft_db, and `opHexes`: extra hexes whose operator matched elsewhere (the
// in-memory plane-alert-db, which isn't in SQL). Exported for the tests.
export function historyWhere(q, opHexes = []) {
  const term = String(q || '').trim().toLowerCase();
  if (!term) return { where: '', wargs: [] };
  const like = `%${term}%`;
  const extra = opHexes.length ? ` OR hex IN (${opHexes.map(() => '?').join(',')})` : '';
  return {
    where: `(LOWER(hex) LIKE ? OR LOWER(COALESCE(registration,'')) LIKE ? OR LOWER(COALESCE(type,'')) LIKE ?
         OR LOWER(COALESCE(callsign,'')) LIKE ? OR LOWER(COALESCE(airline,'')) LIKE ?
         OR hex IN (SELECT hex FROM aircraft_db WHERE LOWER(COALESCE(operator,'')) LIKE ?)${extra})`,
    wargs: [like, like, like, like, like, like, ...opHexes]
  };
}

// Paginated, searchable per-aircraft history for the History page. One row per hex:
// overall extremes across all its sightings, earliest/latest seen, visit count, and
// the identity/route/zones from its most recent sighting. Returns { total, rows }.
// With `hexes`, returns exactly those aircraft (unpaginated, caller orders them).
export function historyRows({ q = '', opHexes = [], limit = 50, offset = 0, sort = 'last', dir = '', hexes = null } = {}) {
  const { where, wargs } = historyWhere(q, opHexes);
  const key = HIST_SORT[HIST_SORT_ALIAS[sort] || sort] ? (HIST_SORT_ALIAS[sort] || sort) : 'last';
  const [expr, defDir, isText] = HIST_SORT[key];
  const d = (dir === 'asc' || dir === 'desc' ? dir : defDir).toUpperCase();
  const coll = isText ? ' COLLATE NOCASE' : '';
  const conds = [];
  const args = [...wargs];
  if (where) conds.push(where);
  if (hexes) {
    if (!hexes.length) return { total: 0, rows: [] };
    conds.push(`hex IN (${hexes.map(() => '?').join(',')})`);
    args.push(...hexes);
  }
  const w = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const total = hexes ? hexes.length : prep(`SELECT COUNT(DISTINCT hex) AS n FROM sightings ${w}`).get(...args).n;
  const order = (p) => `${p}sk IS NULL, ${p}sk${coll} ${d}, ${p}last_seen DESC, ${p}hex`;
  const page = hexes ? '' : 'LIMIT ? OFFSET ?';
  const pargs = hexes ? [] : [Math.max(1, Math.min(200, limit)), Math.max(0, offset)];
  const rows = prep(
    `SELECT g.hex, g.first_seen, g.last_seen, g.max_alt, g.min_alt, g.max_speed, g.min_dist_km, g.visits,
            l.registration, l.type, l.callsign, l.airline, l.origin, l.destination, l.zones, l.category,
            (SELECT NULLIF(TRIM(a.operator),'') FROM aircraft_db a WHERE a.hex = g.hex) AS db_operator
     FROM (SELECT hex, MIN(first_seen) AS first_seen, MAX(last_seen) AS last_seen,
                  MAX(max_alt) AS max_alt, MIN(min_alt) AS min_alt, MAX(max_speed) AS max_speed,
                  MIN(min_dist_km) AS min_dist_km, COUNT(*) AS visits, ${expr} AS sk
           FROM sightings ${w}
           GROUP BY hex ORDER BY ${order('')} ${page}) g
     JOIN sightings l ON l.hex = g.hex AND l.last_seen = g.last_seen
     GROUP BY g.hex
     ORDER BY ${order('g.')}`
  ).all(...args, ...pargs);
  return { total, rows };
}

// Lightweight per-hex index for sorting on things that live outside SQL (History
// "Flags": watchlist / Spotted / logbook). Returns [{ hex, last_seen, registration, callsign }].
export function historyIndex({ q = '', opHexes = [] } = {}) {
  const { where, wargs } = historyWhere(q, opHexes);
  return prep(
    `SELECT hex, MAX(last_seen) AS last_seen, MAX(registration) AS registration, MAX(callsign) AS callsign
     FROM sightings ${where ? 'WHERE ' + where : ''} GROUP BY hex`
  ).all(...wargs);
}

export function noteFlags() {
  const m = new Map();
  for (const r of prep('SELECT hex, favorite, note FROM aircraft_notes').all()) {
    m.set(r.hex, { favorite: !!r.favorite, note: (r.note || '').trim() });
  }
  return m;
}

export function aircraftHistory(hex, limit = 50) {
  return db
    .prepare('SELECT * FROM sightings WHERE hex = ? ORDER BY last_seen DESC LIMIT ?')
    .all(hex.toLowerCase(), limit);
}

export function logAlert(hex, callsign, kind, message) {
  prep('INSERT INTO alerts (ts, hex, callsign, kind, message) VALUES (?,?,?,?,?)').run(
    Date.now(),
    hex || null,
    callsign || null,
    kind,
    message
  );
}

export function recentAlerts(limit = 100) {
  return db.prepare('SELECT * FROM alerts ORDER BY ts DESC LIMIT ?').all(limit);
}

// The permanent known-identity sets — seeds the rarity detector's "have I ever
// seen this?" check. Read from the dedicated ledgers, so it's all-time memory
// independent of the sightings retention window.
export function loadKnownIdentities() {
  const types = new Set(db.prepare('SELECT type FROM known_types').all().map((r) => r.type));
  const operators = new Set(db.prepare('SELECT operator FROM known_operators').all().map((r) => r.operator));
  return { types, operators };
}

// Record a sighting of an aircraft type in the permanent ledger; returns true if
// it's the first time ever. Called once per sighting session per aircraft.
export function recordKnownType(type, now) {
  const t = (type || '').trim().toUpperCase();
  if (!t) return false;
  const upd = prep('UPDATE known_types SET last_seen = ?, count = count + 1 WHERE type = ?').run(now, t);
  if (upd.changes) return false;
  prep('INSERT OR IGNORE INTO known_types (type, first_seen, last_seen, count) VALUES (?,?,?,1)').run(t, now, now);
  return true;
}
export function recordKnownOperator(name, now) {
  const disp = (name || '').trim();
  const key = disp.toLowerCase();
  if (!key) return false;
  const upd = prep(
    "UPDATE known_operators SET last_seen = ?, count = count + 1, name = COALESCE(NULLIF(?, ''), name) WHERE operator = ?"
  ).run(now, disp, key);
  if (upd.changes) return false;
  prep('INSERT OR IGNORE INTO known_operators (operator, name, first_seen, last_seen, count) VALUES (?,?,?,?,1)').run(key, disp, now, now);
  return true;
}

// ---------------------------------------------------------------- the Hangar
// Remember an airframe. A new visit is counted when it was away for longer than a
// session gap, the same rule as for sightings.
export function upsertHangar(ac, now) {
  prep(
    `INSERT INTO hangar (hex, registration, type, airline, operator, category, callsign, first_seen, last_seen, visits)
     VALUES (?,?,?,?,?,?,?,?,?,1)
     ON CONFLICT(hex) DO UPDATE SET
       visits = visits + (excluded.last_seen - last_seen >= ${SESSION_GAP_MS}),
       last_seen = MAX(last_seen, excluded.last_seen),
       registration = COALESCE(excluded.registration, registration),
       type = COALESCE(excluded.type, type),
       -- a bare three-letter code (name not looked up yet) never replaces a full name
       airline = CASE WHEN excluded.airline IS NULL OR (LENGTH(excluded.airline) <= 3 AND LENGTH(airline) > 3) THEN airline ELSE excluded.airline END,
       operator = COALESCE(excluded.operator, operator),
       category = COALESCE(excluded.category, category),
       callsign = COALESCE(excluded.callsign, callsign)`
  ).run(ac.hex, ac.registration || null, ac.type ? String(ac.type).trim().toUpperCase() : null, ac.airline || null, ac.operator || null,
    ac.classification || null, ac.flight || null, ac.firstSeen || now, now);
}

const HANGAR_CATS = new Set(['airline', 'military', 'private', 'business']);
// Everything the Hangar page needs for its cards: one entry per type and per airline
// (or operator, for aircraft without an airline callsign). `photo` is an airframe of
// that group with a cached photo if there is one, else the one seen last.
export function hangarOverview({ category = '' } = {}) {
  const cat = HANGAR_CATS.has(category) ? category : '';
  const w = cat ? 'AND h.category = ?' : '', arg = cat ? [cat] : [];
  const group = (key, extra) => prep(
    `SELECT ${key} AS key, COUNT(*) AS airframes, SUM(h.visits) AS visits, MIN(h.first_seen) AS first, MAX(h.last_seen) AS last,
        ${extra}
     FROM hangar h WHERE ${key} IS NOT NULL AND ${key} <> '' ${w} GROUP BY ${key}`);
  const pickHex = (key) => new Map(prep(
    `SELECT k, hex, has FROM (SELECT ${key} AS k, h.hex AS hex, (p.thumb IS NOT NULL AND p.thumb <> '') AS has,
        ROW_NUMBER() OVER (PARTITION BY ${key} ORDER BY (p.thumb IS NOT NULL AND p.thumb <> '') DESC, h.last_seen DESC) AS rn
       FROM hangar h LEFT JOIN photos p ON p.hex = h.hex WHERE ${key} IS NOT NULL AND ${key} <> '' ${w}) WHERE rn = 1`
  ).all(...arg).map((r) => [r.k, r]));
  const T = 'h.type', O = "COALESCE(NULLIF(h.airline,''), h.operator)";
  const names = new Map(prep(
    `SELECT type, type_long FROM (SELECT UPPER(type) AS type, type_long, ROW_NUMBER() OVER (PARTITION BY UPPER(type) ORDER BY COUNT(*) DESC, type_long) AS rn
       FROM aircraft_db WHERE type_long IS NOT NULL AND type_long <> '' AND UPPER(type) IN (SELECT DISTINCT type FROM hangar)
       GROUP BY UPPER(type), type_long) WHERE rn = 1`
  ).all().map((r) => [r.type, r.type_long]));
  const shape = (rows, photos, name) => rows.map((r) => ({ ...r, name: name(r.key), photo: photos.get(r.key)?.hex || null, cached: !!photos.get(r.key)?.has }));
  const types = shape(group(T, `COUNT(DISTINCT ${O}) AS others`).all(...arg), pickHex(T), (k) => names.get(k) || null);
  const operators = shape(group(O, 'COUNT(DISTINCT h.type) AS others').all(...arg), pickHex(O), (k) => k);
  // types only the older all-time ledger remembers (history pruned before the Hangar existed)
  if (!cat) {
    const have = new Set(types.map((t) => t.key));
    for (const k of prep('SELECT type, first_seen, last_seen, count FROM known_types').all()) {
      if (!have.has(k.type)) types.push({ key: k.type, name: names.get(k.type) || null, airframes: 0, visits: k.count, first: k.first_seen, last: k.last_seen, others: 0, photo: null });
      else { const t = types.find((x) => x.key === k.type); t.first = Math.min(t.first, k.first_seen); }
    }
  }
  const tot = prep(`SELECT COUNT(*) AS airframes, MIN(h.first_seen) AS since, SUM(h.visits) AS visits FROM hangar h WHERE 1=1 ${w}`).get(...arg);
  return { totals: { ...tot, types: types.length, operators: operators.length }, types, operators };
}

// The airframes of one type or one airline/operator, most recent first.
export function hangarAirframes({ type = '', operator = '', limit = 500 } = {}) {
  const cond = type ? 'h.type = ?' : "COALESCE(NULLIF(h.airline,''), h.operator) = ?";
  return prep(
    `SELECT h.hex, h.registration, h.type, COALESCE(NULLIF(h.airline,''), h.operator) AS operator, h.category, h.callsign,
        h.first_seen AS first, h.last_seen AS last, h.visits
     FROM hangar h WHERE ${cond} ORDER BY h.last_seen DESC LIMIT ?`
  ).all(type || operator, limit);
}

export function statsSummary(days = 7) {
  const since = Date.now() - days * 86400000;
  const perDay = db
    .prepare(
      `SELECT date(first_seen/1000, 'unixepoch') AS day,
              COUNT(*) AS sightings, COUNT(DISTINCT hex) AS aircraft
       FROM sightings WHERE first_seen >= ? GROUP BY day ORDER BY day`
    )
    .all(since);
  const topTypes = db
    .prepare(
      `SELECT type, COUNT(DISTINCT hex) AS count FROM sightings
       WHERE first_seen >= ? AND type IS NOT NULL AND type != ''
       GROUP BY type ORDER BY count DESC LIMIT 15`
    )
    .all(since);
  const topAirlines = db
    .prepare(
      `SELECT airline, COUNT(*) AS count FROM sightings
       WHERE first_seen >= ? AND airline IS NOT NULL AND airline != ''
       GROUP BY airline ORDER BY count DESC LIMIT 15`
    )
    .all(since);
  const categories = db
    .prepare(
      `SELECT category, COUNT(DISTINCT hex) AS count FROM sightings
       WHERE first_seen >= ? AND category IS NOT NULL AND category != ''
       GROUP BY category ORDER BY count DESC`
    )
    .all(since);
  const topDestinations = db
    .prepare(
      `SELECT destination AS code, COUNT(*) AS count FROM sightings
       WHERE first_seen >= ? AND destination IS NOT NULL AND destination != ''
       GROUP BY destination ORDER BY count DESC LIMIT 15`
    )
    .all(since);
  const topOrigins = db
    .prepare(
      `SELECT origin AS code, COUNT(*) AS count FROM sightings
       WHERE first_seen >= ? AND origin IS NOT NULL AND origin != ''
       GROUP BY origin ORDER BY count DESC LIMIT 15`
    )
    .all(since);
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS sightings, COUNT(DISTINCT hex) AS aircraft FROM sightings WHERE first_seen >= ?`
    )
    .get(since);
  // "New to your coverage" — operators/types whose all-time first sighting falls
  // inside the selected period, plus the all-time distinct totals.
  const newOperators = db
    .prepare('SELECT name, first_seen, count FROM known_operators WHERE first_seen >= ? ORDER BY first_seen DESC LIMIT 25')
    .all(since);
  const newTypes = db
    .prepare('SELECT type, first_seen, count FROM known_types WHERE first_seen >= ? ORDER BY first_seen DESC LIMIT 25')
    .all(since);
  const firstSeen = {
    newOperators, newTypes,
    totalOperators: db.prepare('SELECT COUNT(*) AS n FROM known_operators').get().n,
    totalTypes: db.prepare('SELECT COUNT(*) AS n FROM known_types').get().n
  };
  return { days, perDay, topTypes, topAirlines, categories, topDestinations, topOrigins, totals, firstSeen };
}

// Distinct aircraft seen since `since`, aggregated per hex (latest callsign,
// session count, first/last seen, max alt/speed, closest distance). Used by the
// "Spotted" tab after filtering to plane-alert-db members.
export function spottedSince(since, limit = 1000) {
  return db
    .prepare(
      `SELECT s.hex,
              COUNT(*) AS sessions,
              MIN(s.first_seen) AS first_seen,
              MAX(s.last_seen) AS last_seen,
              MAX(s.max_alt) AS max_alt,
              MAX(s.max_speed) AS max_speed,
              MIN(s.min_dist_km) AS min_dist_km,
              (SELECT callsign FROM sightings x
                 WHERE x.hex = s.hex AND x.callsign IS NOT NULL AND x.callsign != ''
                 ORDER BY x.last_seen DESC LIMIT 1) AS callsign,
              (SELECT registration FROM sightings x
                 WHERE x.hex = s.hex AND x.registration IS NOT NULL AND x.registration != ''
                 ORDER BY x.last_seen DESC LIMIT 1) AS registration
       FROM sightings s
       WHERE s.last_seen >= ?
       GROUP BY s.hex
       ORDER BY MAX(s.last_seen) DESC
       LIMIT ?`
    )
    .all(since, limit);
}

// All sighting sessions since `since`, raw columns, for CSV export. Capped so a
// huge history can't exhaust memory.
export function exportSightings(since, limit = 100000) {
  return db
    .prepare(
      `SELECT hex, callsign, registration, type, category, airline, origin, destination,
              first_seen, last_seen, max_alt, max_speed, min_dist_km
       FROM sightings WHERE first_seen >= ?
       ORDER BY first_seen ASC
       LIMIT ?`
    )
    .all(since, limit);
}

export function pruneOldData(retentionDays) {
  const cutoff = Date.now() - retentionDays * 86400000;
  db.prepare('DELETE FROM sightings WHERE last_seen < ?').run(cutoff);
  db.prepare('DELETE FROM alerts WHERE ts < ?').run(cutoff);
}

// The retention-governed "log" data: the spotted/stats history (sightings),
// the alert log, and the replay position trail. Reference/cache tables
// (aircraft_db, photos, airport_freqs) are deliberately excluded — they're not
// time-based logs and are expensive to rebuild.
const LOG_TABLES = ['sightings', 'alerts', 'tracks', 'datalink_msgs'];

// On-disk footprint of the log data plus the whole database file. Uses SQLite's
// dbstat virtual table to attribute pages (incl. indexes) to the log tables.
export function logStorageInfo() {
  const file = path.join(DATA_DIR, 'vliegmasjien.db');
  let fileBytes = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    try { fileBytes += fs.statSync(file + suffix).size; } catch { /* missing is fine */ }
  }
  // every DB object (the log tables themselves + their indexes) that counts as log
  const logNames = new Set(LOG_TABLES);
  for (const r of db.prepare("SELECT name, tbl_name FROM sqlite_master WHERE type = 'index'").all()) {
    if (LOG_TABLES.includes(r.tbl_name)) logNames.add(r.name);
  }
  let logBytes = null;
  try {
    db.exec('PRAGMA wal_checkpoint(PASSIVE)'); // fold WAL pages in so dbstat is current
    logBytes = 0;
    for (const r of db.prepare('SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name').all()) {
      if (logNames.has(r.name)) logBytes += r.bytes || 0;
    }
  } catch { logBytes = null; }
  const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  return {
    fileBytes,
    logBytes,
    sightings: count('sightings'),
    alerts: count('alerts'),
    tracks: count('tracks'),
    datalink: count('datalink_msgs')
  };
}

// --- backup / restore -------------------------------------------------------

// Write a consistent, defragmented single-file snapshot of the database (used by
// the backup ZIP). VACUUM INTO folds in the WAL and produces one clean .db file.
export function backupDatabaseTo(dest) {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
}

// Which tables belong to each restore category.
export const RESTORE_TABLE_GROUPS = {
  history: ['sightings', 'alerts', 'known_types', 'known_operators', 'hangar', 'datalink_msgs'],
  tracks: ['tracks'],
  reference: ['aircraft_db', 'photos', 'airport_freqs']
};

// Restore the given table groups from a backup .db file into the live database,
// without closing the connection. Copies only the columns both schemas share, so
// a backup from a slightly different app version still restores safely. Returns
// the list of tables actually restored.
export function restoreTablesFrom(srcPath, groups) {
  const restored = [];
  db.exec(`ATTACH '${srcPath.replace(/'/g, "''")}' AS bak`);
  try {
    withTransaction(() => {
      for (const g of groups) {
        for (const t of RESTORE_TABLE_GROUPS[g] || []) {
          const srcHas = db.prepare("SELECT 1 FROM bak.sqlite_master WHERE type='table' AND name=?").get(t);
          const dstHas = db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name=?").get(t);
          if (!srcHas || !dstHas) continue;
          const srcCols = new Set(db.prepare(`PRAGMA bak.table_info(${t})`).all().map((r) => r.name));
          const cols = db.prepare(`PRAGMA main.table_info(${t})`).all().map((r) => r.name).filter((c) => srcCols.has(c));
          if (!cols.length) continue;
          const list = cols.map((c) => `"${c}"`).join(',');
          db.exec(`DELETE FROM main.${t}`);
          db.exec(`INSERT INTO main.${t} (${list}) SELECT ${list} FROM bak.${t}`);
          restored.push(t);
        }
      }
    });
  } finally {
    try { db.exec('DETACH bak'); } catch { /* ignore */ }
  }
  return restored;
}

// Manually clear all retention-governed log data and reclaim the disk space.
export function purgeLogs() {
  for (const t of LOG_TABLES) db.prepare(`DELETE FROM ${t}`).run();
  db.exec('VACUUM'); // rebuild the db file compactly, handing freed pages back to the OS
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); // and shrink the -wal file back to 0 on disk
  return logStorageInfo();
}

// --- replay (position time-series) ------------------------------------------

const insertTrackStmt = () =>
  prep('INSERT INTO tracks (ts, hex, lat, lon, alt, gs, trk, callsign, src) VALUES (?,?,?,?,?,?,?,?,?)');

// Insert track rows WITHOUT opening a transaction — for calling inside an existing
// one (e.g. the per-poll sightings transaction), so a poll commits just once.
export function insertTrackRows(rows) {
  if (!rows.length) return 0;
  const stmt = insertTrackStmt();
  for (const r of rows) {
    stmt.run(r.ts, r.hex, r.lat, r.lon, r.alt ?? null, r.gs ?? null, r.trk ?? null, r.callsign ?? null, r.src ?? null);
  }
  return rows.length;
}

export function insertTracks(rows) {
  if (!rows.length) return 0;
  db.exec('BEGIN');
  try {
    insertTrackRows(rows);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return rows.length;
}

export function replayBounds() {
  const r = db.prepare('SELECT MIN(ts) AS min, MAX(ts) AS max, COUNT(*) AS count FROM tracks').get();
  return { min: r.min || null, max: r.max || null, count: r.count || 0 };
}

// Latest known position per aircraft within (at-windowMs, at].
export function replayFrame(at, windowMs, limit = 800) {
  return db
    .prepare(
      `SELECT t.hex, t.lat, t.lon, t.alt, t.gs, t.trk, t.callsign, t.src, t.ts
       FROM tracks t
       JOIN (SELECT hex, MAX(ts) AS mts FROM tracks WHERE ts > ? AND ts <= ? GROUP BY hex) m
         ON t.hex = m.hex AND t.ts = m.mts
       LIMIT ?`
    )
    .all(at - windowMs, at, limit);
}

export function pruneTracks(retentionDays) {
  const cutoff = Date.now() - retentionDays * 86400000;
  db.prepare('DELETE FROM tracks WHERE ts < ?').run(cutoff);
}

// Recorded position track for one aircraft within a time window (a past sighting
// session). Ordered oldest→newest. Only spans as far back as the replay retention
// (config.replayRetentionDays); older sightings have no stored track.
export function getAircraftTrack(hex, from, to, limit = 8000) {
  return prep(
    'SELECT ts, lat, lon, alt, gs, trk, callsign FROM tracks WHERE hex = ? AND ts >= ? AND ts <= ? ORDER BY ts LIMIT ?'
  ).all((hex || '').toLowerCase(), from, to, limit);
}

// All recorded track points since `since`, grouped by aircraft (ordered hex, ts),
// for GeoJSON export. Capped so a huge window can't exhaust memory.
export function exportTracks(since, limit = 200000) {
  return prep(
    'SELECT hex, ts, lat, lon, alt, callsign FROM tracks WHERE ts >= ? ORDER BY hex, ts LIMIT ?'
  ).all(since, limit);
}

// ---------------------------------------------------------------- logbook
export function getNote(hex) {
  const r = prep('SELECT favorite, note FROM aircraft_notes WHERE hex = ?').get((hex || '').toLowerCase());
  return r ? { favorite: !!r.favorite, note: r.note || '' } : { favorite: false, note: '' };
}

export function setNote(hex, favorite, note) {
  hex = (hex || '').toLowerCase();
  const fav = favorite ? 1 : 0;
  const txt = (note || '').trim();
  if (!fav && !txt) {
    prep('DELETE FROM aircraft_notes WHERE hex = ?').run(hex); // nothing to keep
    return { favorite: false, note: '' };
  }
  prep(`INSERT INTO aircraft_notes (hex, favorite, note, updated) VALUES (?,?,?,?)
        ON CONFLICT(hex) DO UPDATE SET favorite = excluded.favorite, note = excluded.note, updated = excluded.updated`)
    .run(hex, fav, txt, Date.now());
  return { favorite: !!fav, note: txt };
}

// The logbook: every favourited / noted aircraft, newest first, enriched with
// the cached registration/type/operator when known.
export function listNotes() {
  return db.prepare(
    `SELECT n.hex, n.favorite, n.note, n.updated,
            a.registration, a.type, a.type_long, a.operator
     FROM aircraft_notes n LEFT JOIN aircraft_db a ON a.hex = n.hex
     ORDER BY n.favorite DESC, n.updated DESC`
  ).all().map((r) => ({ ...r, favorite: !!r.favorite }));
}

export function favoriteHexes() {
  return prep('SELECT hex FROM aircraft_notes WHERE favorite = 1').all().map((r) => r.hex);
}

// Records (highest/fastest/closest/farthest) + weekday/hour activity trends over
// the window. Distances make this location-revealing, so it's served auth-only.
export function recordsSummary(days = 30) {
  const since = Date.now() - days * 86400000;
  const cols = 'hex, callsign, registration, type, airline';
  const one = (order, where) => db
    .prepare(`SELECT ${cols}, ${where.col} AS val FROM sightings WHERE first_seen >= ? AND ${where.col} IS NOT NULL ${where.extra || ''} ORDER BY ${where.col} ${order} LIMIT 1`)
    .get(since);
  const highest = one('DESC', { col: 'max_alt' });
  const fastest = one('DESC', { col: 'max_speed' });
  const closest = one('ASC', { col: 'min_dist_km', extra: 'AND min_dist_km > 0' });
  const farthest = one('DESC', { col: 'min_dist_km' });
  const byWeekday = Array(7).fill(0);
  for (const r of db.prepare("SELECT CAST(strftime('%w', first_seen/1000, 'unixepoch', 'localtime') AS INT) AS w, COUNT(*) AS c FROM sightings WHERE first_seen >= ? GROUP BY w").all(since)) {
    if (r.w >= 0 && r.w < 7) byWeekday[r.w] = r.c;
  }
  const byHour = Array(24).fill(0);
  for (const r of db.prepare("SELECT CAST(strftime('%H', first_seen/1000, 'unixepoch', 'localtime') AS INT) AS h, COUNT(*) AS c FROM sightings WHERE first_seen >= ? GROUP BY h").all(since)) {
    if (r.h >= 0 && r.h < 24) byHour[r.h] = r.c;
  }
  return { highest, fastest, closest, farthest, byWeekday, byHour };
}

// Density heatmap: bin recorded positions (since `sinceMs`) onto a `grid`-degree
// grid and count how many position reports fell in each cell. Returns the busiest
// cells (capped) as [latCenter, lonCenter, count] plus the peak count and the
// total number of points in the window.
export function heatmapCells(sinceMs, grid = 0.01, limit = 80000) {
  const total = db.prepare('SELECT COUNT(*) AS c FROM tracks WHERE ts >= ?').get(sinceMs).c;
  const rows = db.prepare(
    `SELECT CAST(lat / ? AS INT) AS gy, CAST(lon / ? AS INT) AS gx, COUNT(*) AS c
     FROM tracks WHERE ts >= ?
     GROUP BY gy, gx
     ORDER BY c DESC
     LIMIT ?`
  ).all(grid, grid, sinceMs, limit);
  let max = 0;
  const cells = rows.map((r) => {
    if (r.c > max) max = r.c;
    return [+((r.gy + 0.5) * grid).toFixed(5), +((r.gx + 0.5) * grid).toFixed(5), r.c];
  });
  return { cells, max, count: cells.length, total, grid, capped: rows.length >= limit };
}

export function tracksCount() {
  return db.prepare('SELECT COUNT(*) AS c FROM tracks').get().c;
}

// --- datalink (ACARS / VDL2 / CPDLC) ----------------------------------------

export function insertDatalinkRows(rows) {
  if (!rows.length) return 0;
  withTransaction(() => {
    const stmt = prep(`INSERT INTO datalink_msgs (ts, src, hex, reg, flight, callsign, kind, label, sublabel, dir,
      freq, sig, station, msgno, text, decoded) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const m of rows) {
      stmt.run(m.ts, m.src ?? null, m.hex ?? null, m.reg ?? null, m.flight ?? null, m.callsign ?? null, m.kind,
        m.label ?? null, m.sublabel ?? null, m.dir ?? null, m.freq ?? null, m.sig ?? null, m.station ?? null,
        m.msgno ?? null, m.text ?? null, m.decoded ? JSON.stringify(m.decoded) : null);
    }
  });
  return rows.length;
}

export function pruneDatalink(retentionDays) {
  const cutoff = Date.now() - Math.max(1, retentionDays) * 86400000;
  return prep('DELETE FROM datalink_msgs WHERE ts < ?').run(cutoff).changes;
}

export function hexForRegistration(reg) {
  const key = String(reg || '').toUpperCase().replace(/-/g, '');
  if (!key) return null;
  const r = prep("SELECT hex FROM aircraft_db WHERE REPLACE(UPPER(registration),'-','') = ? LIMIT 1").get(key);
  return r?.hex || null;
}

function dlRow(r) {
  let decoded = null;
  if (r.decoded) { try { decoded = JSON.parse(r.decoded); } catch { decoded = null; } }
  return { ...r, decoded };
}

const DL_SORT = {
  ts: ['ts', 'desc'],
  reg: ['reg', 'asc', true],
  hex: ['hex', 'asc', true],
  flight: ["COALESCE(NULLIF(flight,''), callsign)", 'asc', true],
  kind: ['kind', 'asc', true],
  label: ['label', 'asc', true],
  dir: ['dir', 'asc', true],
  freq: ['freq', 'asc'],
  sig: ['sig', 'desc']
};
export const DATALINK_SORT_KEYS = Object.keys(DL_SORT);
export function datalinkSortDefaultDir(sort) { return (DL_SORT[sort] || DL_SORT.ts)[1]; }

// Paginated, searchable datalink message log. Filters: q (text/reg/flight/hex/
// label), hex, kind, dir, label, since (ms), hideEmpty (drop ACARS with no text
// and nothing decoded — acknowledgements, link tests).
export function datalinkRows({ q = '', hex = '', kind = '', dir = '', label = '', since = 0, hideEmpty = false,
  limit = 50, offset = 0, sort = 'ts', order = '' } = {}) {
  const conds = [];
  const args = [];
  const term = String(q || '').trim().toLowerCase();
  if (term) {
    const like = `%${term}%`;
    conds.push(`(LOWER(COALESCE(text,'')) LIKE ? OR LOWER(COALESCE(reg,'')) LIKE ? OR LOWER(COALESCE(flight,'')) LIKE ?
      OR LOWER(COALESCE(callsign,'')) LIKE ? OR LOWER(COALESCE(hex,'')) LIKE ? OR LOWER(COALESCE(label,'')) = ?
      OR LOWER(COALESCE(decoded,'')) LIKE ?)`);
    args.push(like, like, like, like, like, term, like);
  }
  if (hex) { conds.push('hex = ?'); args.push(String(hex).toLowerCase()); }
  if (kind) { conds.push('kind = ?'); args.push(kind); }
  if (dir) { conds.push('dir = ?'); args.push(dir); }
  if (label) { conds.push('label = ?'); args.push(label); }
  if (since) { conds.push('ts >= ?'); args.push(since); }
  if (hideEmpty) conds.push("(COALESCE(text,'') <> '' OR decoded IS NOT NULL)");
  const w = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const [expr, defDir, isText] = DL_SORT[sort] || DL_SORT.ts;
  const d = (order === 'asc' || order === 'desc' ? order : defDir).toUpperCase();
  const total = prep(`SELECT COUNT(*) AS n FROM datalink_msgs ${w}`).get(...args).n;
  const rows = prep(
    `SELECT * FROM datalink_msgs ${w}
     ORDER BY (${expr}) IS NULL, (${expr})${isText ? ' COLLATE NOCASE' : ''} ${d}, ts DESC, id DESC
     LIMIT ? OFFSET ?`
  ).all(...args, Math.max(1, Math.min(200, limit)), Math.max(0, offset));
  return { total, rows: rows.map(dlRow) };
}

export function datalinkForHex(hex, limit = 20) {
  return prep('SELECT * FROM datalink_msgs WHERE hex = ? ORDER BY ts DESC, id DESC LIMIT ?')
    .all(String(hex || '').toLowerCase(), Math.max(1, Math.min(200, limit))).map(dlRow);
}

export function datalinkSummary(since) {
  const kinds = prep('SELECT kind, COUNT(*) AS n FROM datalink_msgs WHERE ts >= ? GROUP BY kind').all(since);
  const labels = prep(`SELECT label, COUNT(*) AS n FROM datalink_msgs WHERE label IS NOT NULL AND label <> ''
    GROUP BY label ORDER BY n DESC LIMIT 60`).all();
  const aircraft = prep('SELECT COUNT(DISTINCT COALESCE(hex, reg)) AS n FROM datalink_msgs WHERE ts >= ?').get(since).n;
  const total = prep('SELECT COUNT(*) AS n FROM datalink_msgs').get().n;
  const last = prep('SELECT MAX(ts) AS t FROM datalink_msgs').get().t || null;
  return { kinds, labels, aircraft, total, last };
}
