// SpoormasjienPRO's own SQLite file (DATA_DIR/spoor.db), separate from the flight
// database so the train mode can be lifted out on its own. Holds:
//   sightings: one row per train per day (first/last seen, worst and last delay)
//   watchlist: trains, categories or routes to be told about
//   seen_alerts: which watch alerts were already sent today (no repeats)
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
      kind TEXT NOT NULL CHECK (kind IN ('nr', 'category', 'route')),
      value TEXT NOT NULL, label TEXT, min_delay INTEGER, notify INTEGER NOT NULL DEFAULT 1,
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seen_alerts (key TEXT PRIMARY KEY, day TEXT NOT NULL);
  `);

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
    alertMark: db.prepare('INSERT OR IGNORE INTO seen_alerts (key, day) VALUES (?, ?)')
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
      st.pruneAlerts.run(today);
    },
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
  return false;
}
