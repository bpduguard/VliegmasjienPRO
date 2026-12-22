import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vmp-push-'));
const { encryptPayload, vapidHeader, validEndpoint, addDevice, removeDevice, pushStatus, sendPush, reloadPush } = await import('../server/webpush.js');

test('encryption gives the example of RFC 8291', () => {
  const out = encryptPayload('When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
    { asKey: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'), salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') });
  assert.equal(out.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('only the push services of browser makers are called', () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) assert.ok(validEndpoint(ok), ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://localhost/x', 'https://192.168.1.1/x', 'https://a@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://evilpush.apple.com.example/', 'file:///etc/passwd', '', null]) assert.ok(!validEndpoint(bad), String(bad));
});

function browser() {
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  const auth = crypto.randomBytes(16);
  return { e, auth, keys: { p256dh: e.getPublicKey('base64url'), auth: auth.toString('base64url') } };
}
// what a browser does with a push message
function decrypt(body, { e, auth }) {
  const h = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const salt = body.subarray(0, 16), as = body.subarray(21, 86), ct = body.subarray(86);
  const ikm = h(h(auth, e.computeSecret(as)), Buffer.concat([Buffer.from('WebPush: info\0'), e.getPublicKey(), as, Buffer.from([1])]));
  const prk = h(salt, ikm);
  const d = crypto.createDecipheriv('aes-128-gcm', h(prk, 'Content-Encoding: aes128gcm\0\x01').subarray(0, 16), h(prk, 'Content-Encoding: nonce\0\x01').subarray(0, 12));
  d.setAuthTag(ct.subarray(-16));
  return Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]).subarray(0, -1).toString();
}

test('a device gets a readable, signed message and is dropped when it is gone', async () => {
  const b = browser(), endpoint = 'https://web.push.apple.com/dev1';
  assert.throws(() => addDevice({ endpoint: 'https://192.168.1.1/', keys: b.keys }));
  assert.throws(() => addDevice({ endpoint, keys: { ...b.keys, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url') } }));
  const { id } = addDevice({ endpoint, keys: b.keys }, 'Phone');
  addDevice({ endpoint, keys: b.keys }, 'Phone'); // again: still one device
  const st = pushStatus();
  assert.equal(st.devices.length, 1);
  assert.ok(!JSON.stringify(st).includes('dev1') && !JSON.stringify(st).includes(b.keys.auth));

  let req;
  const ok = async (u, o) => { req = { u, ...o }; return { ok: true, status: 201 }; };
  assert.deepEqual(await sendPush({ title: 'Hé ✈', body: 'x'.repeat(9000) }, { fetchFn: ok }), { sent: 1, devices: 1 });
  assert.ok(req.body.length < 4096);
  assert.equal(req.redirect, 'error');
  const msg = JSON.parse(decrypt(req.body, b));
  assert.equal(msg.title, 'Hé ✈');

  const [, jwt, k] = /^vapid t=(\S+), k=(\S+)$/.exec(req.headers.authorization);
  const [h, p, s] = jwt.split('.'), pub = Buffer.from(k, 'base64url');
  assert.equal(k, st.publicKey);
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://web.push.apple.com');
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));

  reloadPush(); // survives a restart, with the same key
  assert.equal(pushStatus().publicKey, st.publicKey);
  await sendPush({ title: 'x' }, { fetchFn: async () => ({ ok: false, status: 500 }) });
  assert.equal(pushStatus().devices[0].error, 'HTTP 500');
  await sendPush({ title: 'x' }, { fetchFn: async () => ({ ok: false, status: 410 }) });
  assert.equal(pushStatus().devices.length, 0);
  assert.equal(removeDevice(id), false);
  assert.equal(fs.statSync(path.join(process.env.DATA_DIR, 'push.json')).mode & 0o077, 0);
});
