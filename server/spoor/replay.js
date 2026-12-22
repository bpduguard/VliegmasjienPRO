// Replay: where every train was, once a minute, so a past day can be played back on
// the map. In its own file (DATA_DIR/spoor-replay.db): it is large next to spoor.db
// and left out of backups. A train takes 7 bytes per minute, so a day of both
// countries is a few megabytes; days older than `replayDays` are dropped.
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// One frame: per train its number in the `trains` table (2 bytes), latitude and
// longitude (2 bytes each, about 13 m) and delay in minutes (1 byte, -128 = unknown).
const LAT0 = 47, LAT_SPAN = 8, LON0 = 0, LON_SPAN = 11, BYTES = 7, MAX_IDX = 65535;
export function packFrame(list) {
  const ok = list.filter((t) => t.idx >= 0 && t.idx <= MAX_IDX && t.lat >= LAT0 && t.lat <= LAT0 + LAT_SPAN && t.lon >= LON0 && t.lon <= LON0 + LON_SPAN);
  const b = Buffer.alloc(ok.length * BYTES);
  ok.forEach((t, i) => {
    const o = i * BYTES;
    b.writeUInt16LE(t.idx, o);
    b.writeUInt16LE(Math.round((t.lat - LAT0) / LAT_SPAN * 65535), o + 2);
    b.writeUInt16LE(Math.round((t.lon - LON0) / LON_SPAN * 65535), o + 4);
    b.writeInt8(Number.isFinite(t.delay) ? Math.max(-127, Math.min(127, Math.round(t.delay))) : -128, o + 6);
  });
  return b;
}
// → [idx, lat, lon, delay | null, idx, lat, …] (flat: the browser gets thousands)
export function unpackFrame(buf) {
  const b = Buffer.from(buf), out = [];
  for (let o = 0; o + BYTES <= b.length; o += BYTES) {
    const d = b.readInt8(o + 6);
    out.push(b.readUInt16LE(o), +(LAT0 + b.readUInt16LE(o + 2) / 65535 * LAT_SPAN).toFixed(5), +(LON0 + b.readUInt16LE(o + 4) / 65535 * LON_SPAN).toFixed(5), d === -128 ? null : d);
  }
  return out;
}

export function openReplay(dataDir, file = 'spoor-replay.db') {
  const db = new DatabaseSync(file === ':memory:' ? ':memory:' : path.join(dataDir, file));
  db.exec(`
    PRAGMA journal_mode = DELETE;
    CREATE TABLE IF NOT EXISTS frames (ts INTEGER PRIMARY KEY, day TEXT NOT NULL, data BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS frames_day ON frames(day);
    CREATE TABLE IF NOT EXISTS trains (
      day TEXT NOT NULL, idx INTEGER NOT NULL, id TEXT NOT NULL, nr TEXT NOT NULL, country TEXT NOT NULL,
      category TEXT, op TEXT, origin TEXT, destination TEXT, source TEXT, PRIMARY KEY (day, idx), UNIQUE (day, id)
    ) WITHOUT ROWID;`);
  const st = {
    frame: db.prepare('INSERT OR REPLACE INTO frames (ts, day, data) VALUES (?, ?, ?)'),
    train: db.prepare(`INSERT INTO trains (day, idx, id, nr, country, category, op, origin, destination, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day, id) DO UPDATE SET origin = COALESCE(excluded.origin, origin), destination = COALESCE(excluded.destination, destination), op = COALESCE(excluded.op, op)`),
    known: db.prepare('SELECT id, idx, origin, destination FROM trains WHERE day = ?'),
    days: db.prepare('SELECT day, MIN(ts) AS first, MAX(ts) AS last, COUNT(*) AS frames FROM frames GROUP BY day ORDER BY day DESC'),
    range: db.prepare('SELECT ts, day, data FROM frames WHERE ts >= ? AND ts <= ? ORDER BY ts'),
    trainsOf: db.prepare('SELECT idx, id, nr, country, category, op, origin, destination, source FROM trains WHERE day = ?'),
    dropFrames: db.prepare('DELETE FROM frames WHERE day < ?'), dropTrains: db.prepare('DELETE FROM trains WHERE day < ?')
  };
  let day = null, known = new Map(); // id → { idx, end }
  return {
    record(today, trains, now = Date.now()) {
      if (day !== today) { day = today; known = new Map(st.known.all(today).map((r) => [r.id, { idx: r.idx, end: `${r.origin}|${r.destination}` }])); }
      const list = [];
      db.exec('BEGIN');
      try {
        for (const t of trains) {
          if (!Number.isFinite(t.lat) || !Number.isFinite(t.lon)) continue;
          let k = known.get(t.id);
          const end = `${t.origin || null}|${t.destination || null}`;
          if (!k || (k.end !== end && (t.origin || t.destination))) { // new, or it now has a destination
            const idx = k ? k.idx : known.size;
            st.train.run(today, idx, t.id, t.nr, t.country, t.category || '', t.op || null, t.origin || null, t.destination || null, t.source || null);
            known.set(t.id, (k = { idx, end }));
          }
          const delayKnown = t.source === 'estimated' ? t.realtime : t.delayMin != null;
          list.push({ idx: k.idx, lat: t.lat, lon: t.lon, delay: delayKnown ? t.delayMin : null });
        }
        if (list.length) st.frame.run(now, today, packFrame(list));
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); day = null; throw e; }
      return list.length;
    },
    days: () => st.days.all(),
    // frames between two moments, plus the trains of each day they fall on
    range(from, to) {
      const frames = st.range.all(from, to), trains = {};
      for (const d of new Set(frames.map((f) => f.day))) trains[d] = Object.fromEntries(st.trainsOf.all(d).map(({ idx, ...t }) => [idx, t]));
      return { trains, frames: frames.map((f) => ({ ts: f.ts, day: f.day, t: unpackFrame(f.data) })) };
    },
    prune(keepDays, today) {
      const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6, 8)) - (keepDays - 1) * 86400000).toISOString().slice(0, 10).replace(/-/g, '');
      st.dropFrames.run(d); st.dropTrains.run(d);
    },
    close: () => db.close()
  };
}
