import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate the config store in a fresh temp dir BEFORE importing config.js
// (config.js reads DATA_DIR at import time).
process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'vmp-cfg-'));
const { saveConfig, getConfig, publicConfig } = await import('../server/config.js');

test('publicConfig: secrets are masked, never sent in the clear', () => {
  saveConfig({ pushover: { enabled: true, token: 'SECRET-TOKEN', user: 'SECRET-USER' }, discord: { webhookUrl: 'https://x/secret' } });
  const pub = publicConfig();
  assert.equal(pub.pushover.token, '••••');
  assert.equal(pub.pushover.user, '••••');
  assert.equal(pub.discord.webhookUrl, '••••');
  // the raw config still holds the real values
  assert.equal(getConfig().pushover.token, 'SECRET-TOKEN');
  // and the whole public blob must not leak the secret anywhere
  assert.ok(!JSON.stringify(pub).includes('SECRET-TOKEN'));
  assert.ok(!('auth' in pub), 'auth/password hash is never exposed');
});

test('publicConfig: API keys are reduced to presence booleans', () => {
  saveConfig({ weather: { openWeatherMapKey: 'owm-key' }, basemap: { cartoKey: 'carto-key' } });
  const pub = publicConfig();
  assert.equal(pub.weather.hasOwmKey, true);
  assert.equal(pub.basemap.hasKey, true);
  assert.ok(!JSON.stringify(pub).includes('owm-key'));
  assert.ok(!JSON.stringify(pub).includes('carto-key'));
});

test('saveConfig/deepMerge: partial patch keeps untouched keys', () => {
  saveConfig({ retentionDays: 99 });
  saveConfig({ pollIntervalMs: 1234 });
  const c = getConfig();
  assert.equal(c.retentionDays, 99, 'earlier patch preserved');
  assert.equal(c.pollIntervalMs, 1234);
});

test('saveConfig/deepMerge: arrays are replaced wholesale, not merged', () => {
  saveConfig({ zones: [{ id: 'a' }, { id: 'b' }] });
  saveConfig({ zones: [{ id: 'c' }] });
  assert.deepEqual(getConfig().zones, [{ id: 'c' }]);
});

test('publicConfig: the NS API key of the train mode is never exposed', () => {
  saveConfig({ spoor: { enabled: true, nsKey: 'NS-SECRET-KEY' } });
  const pub = publicConfig();
  assert.equal(pub.spoor.enabled, true);
  assert.equal(pub.spoor.hasNsKey, true);
  assert.ok(!JSON.stringify(pub).includes('NS-SECRET-KEY'));
});
