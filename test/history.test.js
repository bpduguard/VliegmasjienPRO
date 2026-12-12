import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate the DB in a fresh temp dir before importing db.js (it reads DATA_DIR at import).
process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'vmp-hist-'));
const db = await import('../server/db.js');
db.initDb();

const now = Date.now();
db.upsertSighting({ hex: 'aaa111', flight: 'KLM12', registration: 'PH-BXA', type: 'B738', airline: 'KLM Royal Dutch Airlines', alt_baro: 30000 }, now);
db.upsertSighting({ hex: 'bbb222', flight: 'NJE5', registration: 'CS-PHA', type: 'C68A', alt_baro: 20000 }, now - 1000);
db.upsertSighting({ hex: 'ccc333', flight: 'N123', registration: 'N123AB', type: 'C172', alt_baro: 3000 }, now - 2000);
db.putAircraftDb({ hex: 'bbb222', registration: 'CS-PHA', type: 'C68A', operator: 'NetJets Europe' });

test('history search matches the airline', () => {
  const { total, rows } = db.historyRows({ q: 'royal dutch' });
  assert.equal(total, 1);
  assert.equal(rows[0].hex, 'aaa111');
});

test('history search matches the operator cached in aircraft_db and returns it', () => {
  const { total, rows } = db.historyRows({ q: 'netjets' });
  assert.equal(total, 1);
  assert.equal(rows[0].hex, 'bbb222');
  assert.equal(rows[0].db_operator, 'NetJets Europe');
});

test('history search matches extra operator hexes (plane-alert-db)', () => {
  assert.equal(db.historyRows({ q: 'some air force' }).total, 0);
  const { total, rows } = db.historyRows({ q: 'some air force', opHexes: ['ccc333'] });
  assert.equal(total, 1);
  assert.equal(rows[0].hex, 'ccc333');
  assert.equal(db.historyIndex({ q: 'some air force', opHexes: ['ccc333'] }).length, 1);
});

test('history sorts on airline / operator, empty last', () => {
  assert.ok(db.HISTORY_SORT_KEYS.includes('operator'));
  const asc = db.historyRows({ sort: 'operator', dir: 'asc' }).rows.map((r) => r.hex);
  assert.deepEqual(asc, ['aaa111', 'bbb222', 'ccc333']);
  const desc = db.historyRows({ sort: 'operator', dir: 'desc' }).rows.map((r) => r.hex);
  assert.deepEqual(desc, ['bbb222', 'aaa111', 'ccc333']);
});
