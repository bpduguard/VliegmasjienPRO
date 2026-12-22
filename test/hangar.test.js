import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vmp-hangar-'));
const db = await import('../server/db.js');

const H = 3600000, T0 = Date.UTC(2026, 11, 1);
const ac = (o) => ({ hex: '484001', registration: 'PH-BXA', type: 'b738', airline: 'KLM', classification: 'airline', flight: 'KLM1', ...o });

test('hangar: starts from the history, counts visits, groups and survives a purge', () => {
  db.initDb();
  db.putAircraftDb({ hex: '484001', registration: 'PH-BXA', type: 'B738', typeLong: 'BOEING 737-800', operator: 'KLM' });
  db.upsertSighting(ac(), T0);
  db.upsertSighting(ac(), T0 + 5 * H);
  db.initDb(); // first start of this version: seeds from the two sightings
  let o = db.hangarOverview();
  assert.equal(o.totals.airframes, 1);
  assert.deepEqual([o.types[0].key, o.types[0].name, o.types[0].visits], ['B738', 'BOEING 737-800', 2]);

  db.upsertHangar(ac(), T0 + 5 * H + 60000);  // same visit
  db.upsertHangar(ac({ flight: 'KLM9', airline: null }), T0 + 9 * H); // a new one; keeps the airline
  db.upsertHangar(ac({ hex: '484002', registration: 'PH-BXB' }), T0 + 9 * H);
  db.upsertHangar({ hex: '43c001', type: 'C17', operator: 'Royal Air Force', classification: 'military' }, T0 + 10 * H);
  db.upsertHangar(ac({ hex: '484002', registration: 'PH-BXB', airline: 'KLM Royal Dutch Airlines' }), T0 + 9 * H);
  db.upsertHangar(ac({ hex: '484002', registration: 'PH-BXB' }), T0 + 9 * H); // only the code known: keep the name
  db.putPhoto('484001', { thumb: 'https://x/y.jpg' });
  o = db.hangarOverview();
  const b = o.types.find((t) => t.key === 'B738');
  assert.deepEqual([b.airframes, b.visits, b.others, b.photo, b.last], [2, 4, 2, '484001', T0 + 9 * H]);
  assert.deepEqual(o.operators.map((x) => x.key).sort(), ['KLM', 'KLM Royal Dutch Airlines', 'Royal Air Force']);
  assert.deepEqual(db.hangarOverview({ category: 'military' }).types.map((t) => t.key), ['C17']);
  assert.equal(db.hangarOverview({ category: "x' OR 1=1" }).totals.airframes, 3); // unknown = no filter
  assert.deepEqual(db.hangarAirframes({ type: 'B738' }).map((a) => a.hex).sort(), ['484001', '484002']);
  assert.equal(db.hangarAirframes({ operator: 'Royal Air Force' })[0].hex, '43c001');

  db.recordKnownType('A388', T0 - 900 * H); // seen before the Hangar existed
  assert.deepEqual(db.hangarOverview().types.filter((t) => !t.airframes).map((t) => t.key), ['A388']);
  db.purgeLogs();
  assert.equal(db.hangarOverview().totals.airframes, 3);
});
