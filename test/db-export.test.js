import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate the DB in a fresh temp dir before importing db.js (it reads DATA_DIR
// at import time; initDb() opens the file).
process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'vmp-db-'));
const db = await import('../server/db.js');
db.initDb();

test('exportSightings returns an inserted sighting within the window', () => {
  const now = Date.now();
  db.upsertSighting({
    hex: 'abc123', flight: 'KLM1', registration: 'PH-XXX', type: 'B738',
    classification: 'airline', airline: 'KLM', origin: 'EHAM', destination: 'LEMD',
    alt_baro: 35000, gs: 450, distKm: 12
  }, now);
  const rows = db.exportSightings(now - 86400000);
  const r = rows.find((x) => x.hex === 'abc123');
  assert.ok(r, 'inserted row is returned');
  assert.equal(r.callsign, 'KLM1');
  assert.equal(r.origin, 'EHAM');
  assert.equal(r.destination, 'LEMD');
  assert.equal(r.max_alt, 35000);
});

test('exportSightings excludes rows before the window', () => {
  const old = Date.now() - 10 * 86400000;
  db.upsertSighting({ hex: 'old999', flight: 'OLD', alt_baro: 1000 }, old);
  const recent = db.exportSightings(Date.now() - 86400000);
  assert.ok(!recent.find((x) => x.hex === 'old999'), 'old row is outside the recent window');
});

test('recordsSummary reports highest/fastest/closest and weekday/hour arrays', () => {
  const r = db.recordsSummary(30);
  assert.equal(r.highest.val, 35000, 'highest altitude record');
  assert.equal(r.fastest.val, 450, 'fastest ground speed record');
  assert.ok(r.closest && r.closest.val > 0, 'closest approach is a positive distance');
  assert.equal(r.byWeekday.length, 7);
  assert.equal(r.byHour.length, 24);
  assert.ok(r.byWeekday.reduce((a, b) => a + b, 0) >= 1, 'weekday counts are populated');
});

test('logbook: setNote/getNote roundtrip, favorites, and cleanup', () => {
  assert.deepEqual(db.getNote('aa11bb'), { favorite: false, note: '' }); // default for an unknown hex
  db.setNote('AA11BB', true, '  wanted this one  ');
  const n = db.getNote('aa11bb');
  assert.equal(n.favorite, true);
  assert.equal(n.note, 'wanted this one', 'note trimmed, hex lower-cased');
  assert.ok(db.favoriteHexes().includes('aa11bb'));
  assert.ok(db.listNotes().some((x) => x.hex === 'aa11bb'));
  // clearing both the favourite and the note removes the row
  db.setNote('aa11bb', false, '');
  assert.deepEqual(db.getNote('aa11bb'), { favorite: false, note: '' });
  assert.ok(!db.favoriteHexes().includes('aa11bb'));
});
