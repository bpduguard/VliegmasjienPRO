import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'vmp-ai-'));
const { ollamaBase } = await import('../server/ai.js');
const { migrateAiConfig, saveConfig, getConfig, publicConfig } = await import('../server/config.js');

test('ollamaBase: accepts http(s), normalises the trailing slash', () => {
  assert.equal(ollamaBase('http://192.168.1.20:11434/'), 'http://192.168.1.20:11434');
  assert.equal(ollamaBase('https://ollama.lan'), 'https://ollama.lan');
  assert.equal(ollamaBase(''), 'http://localhost:11434');
});

test('ollamaBase: rejects other schemes, credentials and garbage (SSRF guard)', () => {
  for (const bad of ['file:///etc/passwd', 'ftp://x', 'gopher://x', 'http://u:p@host', 'http://h/?a=1', 'not a url', 'javascript:alert(1)']) {
    assert.equal(ollamaBase(bad), null, bad);
  }
});

test('migrateAiConfig: drops a cloud provider, API key and Claude model', () => {
  const ai = { enabled: true, provider: 'anthropic', model: 'claude-3-5-haiku-latest', apiKey: 'sk-x', baseUrl: 'http://h:11434' };
  assert.equal(migrateAiConfig(ai), true);
  assert.deepEqual(ai, { enabled: true, provider: 'ollama', model: 'llama3.1', baseUrl: 'http://h:11434' });
  assert.equal(migrateAiConfig(ai), false); // already migrated
});

test('saveConfig/publicConfig: AI is Ollama-only and never carries a key', () => {
  saveConfig({ ai: { provider: 'anthropic', apiKey: 'sk-secret', model: 'qwen2.5' } });
  assert.equal(getConfig().ai.provider, 'ollama');
  assert.equal('apiKey' in getConfig().ai, false);
  assert.equal(getConfig().ai.model, 'qwen2.5');
  const pub = publicConfig().ai;
  assert.equal(pub.provider, 'ollama');
  assert.equal('apiKey' in pub, false);
  assert.equal(JSON.stringify(pub).includes('sk-secret'), false);
});
