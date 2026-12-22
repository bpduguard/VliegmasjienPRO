// SpoormasjienPRO's own SQLite file (DATA_DIR/spoor.db), separate from the flight
// database so the train mode can be lifted out on its own. Holds:
//   sightings: one row per train per day (first/last seen, worst and last delay)
//   watchlist: trains, categories or routes to be told about
//   seen_alerts: which watch alerts were already sent today (no repeats)
//   commutes: the owner's regular journeys ("My journey")
//   spots: passing-alarm points (private: they may be someone's home)
//   stock: every unit of rolling stock ever seen (the Depot), with its last run
//   stock_runs: the runs of each unit, kept as long as the statistics
//   punctuality: per Belgian train per day its final and worst delay (Infrabel)
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openSpoorDb(dataDir, file = 'spoor.db') {
  const db = new DatabaseSync(file === ':memory:' ? ':memory:' : path.join(dataDir, file));
  db.exec(`
    PRAGMA journal_mode = DELETE; -- low write rate; keeps the file itself consistent for the app backup, which copies it as is
    CREATE TABLE IF NOT EXISTS sightings (
      day TEXT NOT NULL, id TEXT NOT NULL, nr TEXT NOT NULL, country TEXT NOT NULL, category TEXT,
      first_ts INTEGER NOT NULL, last_ts INTEGER NOT NULL,
      max_delay INTEGER, last_delay INTEGER, realtime INTEGER DEFAULT 0,
      origin TEXT, destination TEXT,
      PRIMARY KEY (day, id)
    );
    CREATE INDEX IF NOT EXISTS sightings_day ON sightings(day);
    CREATE TABLE IF NOT EXISTS watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('nr', 'category', 'route', 'stock')),
      value TEXT NOT NULL, label TEXT, min_delay INTEGER, notify INTEGER NOT NULL DEFAULT 1,
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seen_alerts (key TEXT PRIMARY KEY, day TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS commutes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_uic TEXT NOT NULL, to_uic TEXT NOT NULL, label TEXT,
      days INTEGER NOT NULL DEFAULT 31, start_time TEXT NOT NULL DEFAULT '07:00', end_time TEXT NOT NULL DEFAULT '09:00',
      min_delay INTEGER NOT NULL DEFAULT 5, notify INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS spots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT, lat REAL NOT NULL, lon REAL NOT NULL,
      lead_min INTEGER NOT NULL DEFAULT 5, notify INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS punctuality (
      day TEXT NOT NULL, nr TEXT NOT NULL, relation TEXT, final_delay INTEGER, max_delay INTEGER,
      PRIMARY KEY (day, nr)
    );
    CREATE TABLE IF NOT EXISTS stock (
      key TEXT PRIMARY KEY, country TEXT NOT NULL, unit TEXT, type TEXT NOT NULL, sub TEXT, family TEXT NOT NULL, op TEXT,
      cars INTEGER, length_m REAL, seats1 INTEGER, seats2 INTEGER, bikes INTEGER, facilities TEXT, image TEXT,
      first_ts INTEGER NOT NULL, last_ts INTEGER NOT NULL, days INTEGER NOT NULL DEFAULT 1, last_day TEXT NOT NULL,
      train_id TEXT, nr TEXT, category TEXT, origin TEXT, destination TEXT
    );
    CREATE INDEX IF NOT EXISTS stock_train ON stock(train_id);
    CREATE TABLE IF NOT EXISTS stock_runs (
      key TEXT NOT NULL, day TEXT NOT NULL, nr TEXT NOT NULL, ts INTEGER NOT NULL,
      category TEXT, origin TEXT, destination TEXT, PRIMARY KEY (key, day, nr)
    );
  `);
  // 1.100: the watchlist also takes rolling stock ('stock'). SQLite can't change a
  // CHECK constraint in place, so rebuild the table once.
  const wl = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'watchlist'").get();
  if (wl && !wl.sql.includes("'stock'")) {
    db.exec(`BEGIN;
      CREATE TABLE watchlist_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK (kind IN ('nr', 'category', 'route', 'stock')),
        value TEXT NOT NULL, label TEXT, min_delay INTEGER, notify INTEGER NOT NULL DEFAULT 1,
        created INTEGER NOT NULL
      );
      INSERT INTO watchlist_new SELECT id, kind, value, label, min_delay, notify, created FROM watchlist;
      DROP TABLE watchlist;
      ALTER TABLE watchlist_new RENAME TO watchlist;
      COMMIT;`);
  }

  const st = {
    upsert: db.prepare(`
      INSERT INTO sightings (day, id, nr, country, category, first_ts, last_ts, max_delay, last_delay, realtime, origin, destination)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day, id) DO UPDATE SET
        last_ts = excluded.last_ts,
        last_delay = COALESCE(excluded.last_delay, last_delay),
        max_delay = MAX(COALESCE(max_delay, -99999), COALESCE(excluded.max_delay, -99999)),
        realtime = MAX(realtime, excluded.realtime),
        origin = COALESCE(excluded.origin, origin),
        destination = COALESCE(excluded.destination, destination),
        category = COALESCE(NULLIF(excluded.category, ''), category)`),
    prune: db.prepare('DELETE FROM sightings WHERE day < ?'),
    pruneAlerts: db.prepare('DELETE FROM seen_alerts WHERE day < ?'),
    watchAll: db.prepare('SELECT * FROM watchlist ORDER BY id'),
    watchAdd: db.prepare('INSERT INTO watchlist (kind, value, label, min_delay, notify, created) VALUES (?, ?, ?, ?, ?, ?)'),
    watchDel: db.prepare('DELETE FROM watchlist WHERE id = ?'),
    alertSeen: db.prepare('SELECT 1 FROM seen_alerts WHERE key = ?'),
    alertMark: db.prepare('INSERT OR IGNORE INTO seen_alerts (key, day) VALUES (?, ?)'),
    commuteAll: db.prepare('SELECT * FROM commutes ORDER BY id'),
    commuteGet: db.prepare('SELECT * FROM commutes WHERE id = ?'),
    commuteAdd: db.prepare('INSERT INTO commutes (from_uic, to_uic, label, days, start_time, end_time, min_delay, notify, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    commuteDel: db.prepare('DELETE FROM commutes WHERE id = ?'),
    spotAll: db.prepare('SELECT * FROM spots ORDER BY id'),
    spotAdd: db.prepare('INSERT INTO spots (label, lat, lon, lead_min, notify, created) VALUES (?, ?, ?, ?, ?, ?)'),
    spotDel: db.prepare('DELETE FROM spots WHERE id = ?'),
    punctUpsert: db.prepare(`INSERT INTO punctuality (day, nr, relation, final_delay, max_delay) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(day, nr) DO UPDATE SET relation = excluded.relation, final_delay = excluded.final_delay, max_delay = excluded.max_delay`),
    punctFor: db.prepare('SELECT day, final_delay, max_delay, relation FROM punctuality WHERE nr = ? ORDER BY day DESC LIMIT ?'),
    punctLastDay: db.prepare('SELECT MAX(day) AS day FROM punctuality'),
    stockUpsert: db.prepare(`
      INSERT INTO stock (key, country, unit, type, sub, family, op, cars, length_m, seats1, seats2, bikes, facilities, image, first_ts, last_ts, last_day, train_id, nr, category, origin, destination)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        type = excluded.type, sub = excluded.sub, family = excluded.family, op = COALESCE(excluded.op, op),
        cars = COALESCE(excluded.cars, cars), length_m = COALESCE(excluded.length_m, length_m),
        seats1 = COALESCE(excluded.seats1, seats1), seats2 = COALESCE(excluded.seats2, seats2), bikes = COALESCE(excluded.bikes, bikes),
        facilities = excluded.facilities, image = COALESCE(NULLIF(excluded.image, ''), image),
        days = days + (last_day <> excluded.last_day), last_day = excluded.last_day, last_ts = excluded.last_ts,
        train_id = excluded.train_id, nr = excluded.nr, category = excluded.category, origin = excluded.origin, destination = excluded.destination`),
    stockRun: db.prepare(`INSERT INTO stock_runs (key, day, nr, ts, category, origin, destination) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key, day, nr) DO UPDATE SET ts = excluded.ts, origin = COALESCE(excluded.origin, origin), destination = COALESCE(excluded.destination, destination)`),
    stockTouch: db.prepare('UPDATE stock SET last_ts = ?, origin = COALESCE(?, origin), destination = COALESCE(?, destination) WHERE train_id = ? AND last_day = ?'),
    stockAll: db.prepare('SELECT * FROM stock ORDER BY last_ts DESC, key'),
    stockStart: db.prepare('SELECT MIN(first_ts) AS ts FROM stock'),
    stockRuns: db.prepare('SELECT day, nr, ts, category, origin, destination FROM stock_runs WHERE key = ? ORDER BY day DESC, ts DESC LIMIT ?'),
    stockRunsPrune: db.prepare('DELETE FROM stock_runs WHERE day < ?'),
    delayFor: db.prepare("SELECT day, last_delay * 60 AS final_delay, max_delay * 60 AS max_delay, origin || ' → ' || destination AS relation FROM sightings WHERE nr = ? AND country = ? AND realtime = 1 AND last_delay IS NOT NULL AND day < ? ORDER BY day DESC LIMIT ?"),
    punctPrune: db.prepare('DELETE FROM punctuality WHERE day < ?')
  };

  return {
    db,
    recordTrains(day, trains, now = Date.now()) {
      db.exec('BEGIN');
      try {
        for (const t of trains) {
          const delay = Number.isFinite(t.delayMin) ? t.delayMin : null;
          st.upsert.run(day, t.id, t.nr, t.country, t.category || '', now, now, delay, delay, t.realtime ? 1 : 0, t.origin || null, t.destination || null);
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    prune(keepDays, today) {
      const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6, 8)) - keepDays * 86400000);
      const cut = d.toISOString().slice(0, 10).replace(/-/g, '');
      st.prune.run(cut);
      st.punctPrune.run(cut);
      st.stockRunsPrune.run(cut);
      st.pruneAlerts.run(today);
    },
    // The units of one train, as compositionUnits() gives them (depot.js).
    recordStock(day, train, units, now = Date.now()) {
      if (!units.length) return;
      const o = train.origin || null, d = train.destination || null;
      db.exec('BEGIN');
      try {
        for (const u of units) {
          st.stockUpsert.run(u.key, train.country, u.unit, u.type, u.sub, u.family, u.op, u.cars, u.lengthM, u.seats1, u.seats2, u.bikes, JSON.stringify(u.facilities), u.image,
            now, now, day, train.id, train.nr, train.category || '', o, d);
          st.stockRun.run(u.key, day, train.nr, now, train.category || '', o, d);
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    // the trains running now: their units were seen now as well
    touchStock(day, trains, now = Date.now()) {
      db.exec('BEGIN');
      try { for (const t of trains) st.stockTouch.run(now, t.origin || null, t.destination || null, t.id, day); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    stock: () => st.stockAll.all(),
    stockStart: () => st.stockStart.get()?.ts || null,
    stockRuns: (key, n = 30) => st.stockRuns.all(key, n),
    // our own record of a train's delays on earlier days (Dutch trains)
    delayHistory: (nr, country, today, days = 14) => st.delayFor.all(String(nr), country, today, days),
    watchlist: () => st.watchAll.all(),
    addWatch({ kind, value, label = '', minDelay = null, notify = true }, now = Date.now()) {
      const r = st.watchAdd.run(kind, value, label, minDelay, notify ? 1 : 0, now);
      return Number(r.lastInsertRowid);
    },
    removeWatch: (id) => st.watchDel.run(id).changes > 0,
    // true the first time a key is seen (per day), false afterwards
    firstAlert(key, day) {
      if (st.alertSeen.get(key)) return false;
      st.alertMark.run(key, day);
      return true;
    },
    stats(days, today) {
      const d0 = new Date(Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6, 8)) - (days - 1) * 86400000)
        .toISOString().slice(0, 10).replace(/-/g, '');
      const perDay = db.prepare(`
        SELECT day, country, COUNT(*) AS trains,
          SUM(CASE WHEN realtime = 1 THEN 1 ELSE 0 END) AS withDelay,
          SUM(CASE WHEN realtime = 1 AND max_delay < 5 THEN 1 ELSE 0 END) AS onTime,
          ROUND(AVG(CASE WHEN realtime = 1 THEN MAX(max_delay, 0) END), 1) AS avgDelay
        FROM sightings WHERE day >= ? GROUP BY day, country ORDER BY day`).all(d0);
      const perCategory = db.prepare(`
        SELECT country, category, COUNT(*) AS trains,
          ROUND(AVG(CASE WHEN realtime = 1 THEN MAX(max_delay, 0) END), 1) AS avgDelay
        FROM sightings WHERE day >= ? GROUP BY country, category ORDER BY trains DESC LIMIT 30`).all(d0);
      const worst = db.prepare(`
        SELECT day, id, nr, country, category, max_delay AS maxDelay, origin, destination
        FROM sightings WHERE day = ? AND realtime = 1 AND max_delay > 0 ORDER BY max_delay DESC LIMIT 10`).all(today);
      return { days, since: d0, perDay, perCategory, worst };
    },
    commutes: () => st.commuteAll.all(),
    commute: (id) => st.commuteGet.get(id) || null,
    addCommute(c, now = Date.now()) {
      return Number(st.commuteAdd.run(c.fromUic, c.toUic, c.label || '', c.days, c.startTime, c.endTime, c.minDelay, c.notify ? 1 : 0, now).lastInsertRowid);
    },
    removeCommute: (id) => st.commuteDel.run(id).changes > 0,
    spots: () => st.spotAll.all(),
    addSpot(p, now = Date.now()) {
      return Number(st.spotAdd.run(p.label || '', p.lat, p.lon, p.leadMin, p.notify ? 1 : 0, now).lastInsertRowid);
    },
    removeSpot: (id) => st.spotDel.run(id).changes > 0,
    // rows from infrabel.aggregatePunctuality
    savePunctuality(rows) {
      db.exec('BEGIN');
      try { for (const r of rows) st.punctUpsert.run(r.day, r.nr, r.relation, r.finalDelay, r.maxDelay); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    punctuality: (nr, days = 14) => st.punctFor.all(String(nr), days),
    punctualityLastDay: () => st.punctLastDay.get()?.day || null,
    close: () => db.close()
  };
}

// Does a train match a watchlist entry?
export function watchMatches(w, t) {
  const v = String(w.value || '').trim().toLowerCase();
  if (!v) return false;
  if (w.kind === 'nr') return t.nr === v.replace(/\D/g, '');
  if (w.kind === 'category') return (t.category || '').toLowerCase() === v;
  if (w.kind === 'route') return `${t.origin || ''} ${t.destination || ''}`.toLowerCase().includes(v);
  if (w.kind === 'stock') return !!t.stockType && t.stockType.toLowerCase().includes(v);
  return false;
}
