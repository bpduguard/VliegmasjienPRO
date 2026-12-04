import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate the config store BEFORE importing (config.js reads DATA_DIR at import).
process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'vmp-auth-'));
const { authed, authMode, proxyUser, setPassword, makeToken, COOKIE } = await import('../server/auth.js');

const req = (headers = {}) => ({ headers });

beforeEach(() => {
  delete process.env.AUTH_MODE;
  delete process.env.AUTH_PROXY_HEADER;
});

test('default mode is password: no password set → nobody is authed', () => {
  assert.equal(authMode(), 'password');
  assert.equal(authed(req()), false);
  assert.equal(authed(req({ 'remote-user': 'alice' })), false, 'proxy header is ignored in password mode');
});

test('unknown AUTH_MODE falls back to password (fail closed)', () => {
  process.env.AUTH_MODE = 'yolo';
  assert.equal(authMode(), 'password');
  assert.equal(authed(req()), false);
});

test('proxy mode without a header requirement trusts every request', () => {
  process.env.AUTH_MODE = 'proxy';
  assert.equal(authMode(), 'proxy');
  assert.equal(authed(req()), true);
  assert.equal(proxyUser(req()), null);
});

test('proxy mode with AUTH_PROXY_HEADER requires a non-empty header', () => {
  process.env.AUTH_MODE = 'PROXY';
  process.env.AUTH_PROXY_HEADER = 'Remote-User';
  assert.equal(authed(req()), false, 'missing header → public view');
  assert.equal(authed(req({ 'remote-user': '   ' })), false, 'blank header → public view');
  assert.equal(authed(req({ 'remote-user': 'alice' })), true);
  assert.equal(proxyUser(req({ 'remote-user': ' alice ' })), 'alice');
});

test('proxy mode ignores password cookies (the proxy is the only gate)', () => {
  setPassword('correct horse battery');
  const cookie = `${COOKIE}=${encodeURIComponent(makeToken())}`;
  assert.equal(authed(req({ cookie })), true, 'sanity: cookie works in password mode');
  process.env.AUTH_MODE = 'proxy';
  process.env.AUTH_PROXY_HEADER = 'Remote-User';
  assert.equal(authed(req({ cookie })), false, 'a valid cookie alone is not enough in proxy+header mode');
});
