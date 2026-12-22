// Web Push: notifications straight to a phone or computer, also when the app is
// closed, without Pushover or Telegram. A browser that subscribes hands us an address
// at its maker's push service (Google, Apple, Mozilla, Microsoft); we send each message
// there, encrypted so that only that browser can read it.
//
// Written on node:crypto, no dependency: message encryption is RFC 8291 (aes128gcm),
// the server's identity is VAPID (RFC 8292). Our key pair and the subscribed devices
// live in DATA_DIR/push.json; the private key never leaves the server.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './config.js';

const FILE = path.join(DATA_DIR, 'push.json');
const SUBJECT = 'https://github.com/bpduguard/vliegmasjienpro'; // who to contact about these pushes
const MAX_DEVICES = 20;
const MAX_TEXT = 1500;
const b64u = (b) => Buffer.from(b).toString('base64url');
const unb = (s) => Buffer.from(String(s || ''), 'base64url');

let store = null;
function load() {
  if (store) return store;
  try { store = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { store = {}; }
  if (!Array.isArray(store.devices)) store.devices = [];
  return store;
}
function save() {
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}
export function reloadPush() { store = null; }

function keys() {
  const s = load();
  if (!s.publicKey || !s.privateKey) {
    const e = crypto.createECDH('prime256v1');
    e.generateKeys();
    // getPrivateKey() drops leading zero bytes; the key is always 32 bytes
    s.privateKey = b64u(Buffer.concat([Buffer.alloc(32), e.getPrivateKey()]).subarray(-32));
    s.publicKey = b64u(e.getPublicKey());
    save();
  }
  return s;
}

// Only the push services of the browser makers: the address comes from the browser,
// and the server must never be talked into calling something else (SSRF).
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^[a-z0-9-]+\.google\.com$/,
  /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/
];
export function validEndpoint(u) {
  if (typeof u !== 'string' || u.length > 1000) return false;
  let url;
  try { url = new URL(u); } catch { return false; }
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && PUSH_HOSTS.some((re) => re.test(url.hostname));
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
// RFC 8291: encrypt for one browser. `asKey` and `salt` are only given by the tests.
export function encryptPayload(text, p256dh, auth, { asKey = null, salt = crypto.randomBytes(16) } = {}) {
  const ua = unb(p256dh), secret = unb(auth);
  const e = crypto.createECDH('prime256v1');
  if (asKey) e.setPrivateKey(asKey); else e.generateKeys();
  const as = e.getPublicKey();
  const ikm = hmac(hmac(secret, e.computeSecret(ua)), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(5);
  head.writeUInt32BE(4096, 0);
  head[4] = as.length;
  return Buffer.concat([salt, head, as, body]);
}

// RFC 8292: the signed "this is my server" header for one push service.
export function vapidHeader(endpoint, { publicKey, privateKey }, now = Date.now()) {
  const pub = unb(publicKey);
  const key = crypto.createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: privateKey }
  });
  const body = [{ typ: 'JWT', alg: 'ES256' }, { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: SUBJECT }]
    .map((o) => b64u(JSON.stringify(o))).join('.');
  const sig = crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${body}.${b64u(sig)}, k=${publicKey}`;
}

const idOf = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 16);

export function addDevice(sub, name = '') {
  const endpoint = sub?.endpoint, p256dh = sub?.keys?.p256dh, auth = sub?.keys?.auth;
  if (!validEndpoint(endpoint)) throw Object.assign(new Error('this browser uses an unknown push service'), { status: 400 });
  const pub = unb(p256dh);
  let onCurve = pub.length === 65 && pub[0] === 4 && unb(auth).length === 16;
  if (onCurve) { try { crypto.ECDH.convertKey(pub, 'prime256v1'); } catch { onCurve = false; } }
  if (!onCurve) throw Object.assign(new Error('invalid subscription keys'), { status: 400 });
  const s = keys(), id = idOf(endpoint);
  const old = s.devices.find((d) => d.id === id);
  if (!old && s.devices.length >= MAX_DEVICES) throw Object.assign(new Error(`at most ${MAX_DEVICES} devices; remove one first`), { status: 400 });
  const dev = { id, endpoint, p256dh, auth, name: String(name || '').trim().slice(0, 60) || 'Device', created: old?.created || Date.now(), lastOk: old?.lastOk || null };
  s.devices = [...s.devices.filter((d) => d.id !== id), dev];
  save();
  return { id };
}
export function removeDevice(id) {
  const s = load(), n = s.devices.length;
  s.devices = s.devices.filter((d) => d.id !== id);
  if (s.devices.length !== n) save();
  return s.devices.length !== n;
}
// For the Settings page: never the endpoint or keys (an endpoint is a secret address).
export function pushStatus() {
  const s = keys();
  return { publicKey: s.publicKey, devices: s.devices.map(({ id, name, created, lastOk, error }) => ({ id, name, created, lastOk, error: error || null })) };
}
export const hasPushDevices = () => load().devices.length > 0;

// Send to every device (or one). A subscription the push service no longer knows
// (404/410: app removed, permission withdrawn) is dropped.
export async function sendPush(msg, { only = null, ttlSec = 3600, fetchFn = fetch } = {}) {
  const s = keys();
  const devices = s.devices.filter((d) => !only || d.id === only);
  const cut = (t) => { const v = String(t || ''); return v.length > MAX_TEXT ? `${v.slice(0, MAX_TEXT)}…` : v; };
  const text = JSON.stringify({ ...msg, title: cut(msg.title).slice(0, 200), body: cut(msg.body) });
  let sent = 0, changed = false;
  await Promise.all(devices.map(async (d) => {
    try {
      if (!validEndpoint(d.endpoint)) return;
      const res = await fetchFn(d.endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: {
          authorization: vapidHeader(d.endpoint, s), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream',
          ttl: String(ttlSec), urgency: 'high'
        },
        body: encryptPayload(text, d.p256dh, d.auth)
      });
      if (res.ok) { sent++; d.lastOk = Date.now(); delete d.error; changed = true; }
      else if (res.status === 404 || res.status === 410) { s.devices = s.devices.filter((x) => x !== d); changed = true; }
      else { d.error = `HTTP ${res.status}`; changed = true; console.warn('[push]', new URL(d.endpoint).hostname, res.status); }
      await res.body?.cancel?.();
    } catch (e) { d.error = 'unreachable'; changed = true; console.warn('[push]', e.message); }
  }));
  if (changed && store === s) { try { save(); } catch (e) { console.warn('[push] save:', e.message); } }
  return { sent, devices: devices.length };
}
