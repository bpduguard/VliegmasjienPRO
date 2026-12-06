import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmp-resmon-'));
process.env.DATA_DIR = dir;
const { loadConfig, saveConfig } = await import('../server/config.js');
loadConfig();
const { checkResources, _resetResmon } = await import('../server/resmon.js');

const MB = 1048576;

test('memory alert flips on healthy→high edge and clears with hysteresis', async () => {
  _resetResmon();
  saveConfig({ resourceAlerts: { enabled: true, diskMinMB: 0, memMaxMB: 100 } });
  assert.equal((await checkResources(50 * MB)).memHigh, false, 'below threshold');
  assert.equal((await checkResources(200 * MB)).memHigh, true, 'crosses threshold');
  assert.equal((await checkResources(200 * MB)).memHigh, true, 'stays high');
  assert.equal((await checkResources(90 * MB)).memHigh, true, 'just under threshold still high (hysteresis)');
  assert.equal((await checkResources(70 * MB)).memHigh, false, 'below 80% clears');
});

test('resourceAlerts disabled → never alerts', async () => {
  _resetResmon();
  saveConfig({ resourceAlerts: { enabled: false } });
  assert.equal((await checkResources(999999 * MB)).memHigh, false);
});
