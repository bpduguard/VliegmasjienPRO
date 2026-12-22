/* Settings → Notifications → "This phone or computer": web push, so that alerts arrive
 * without another app and also when this app is closed. See server/webpush.js.
 */
import { esc } from '../shared/maptools.js';

const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);
const when = (ms) => new Date(ms).toLocaleString(nl() ? 'nl-NL' : undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4)), (c) => c.charCodeAt(0));
const post = async (url, body, method = 'POST') => {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || r.status);
  return d;
};
const idOf = async (endpoint) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');

// A name the owner recognises in the list, e.g. "iPhone · Safari".
export function deviceName(ua) {
  const dev = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return [dev, br].filter(Boolean).join(' · ');
}
// Why push cannot work here, or null when it can.
export function obstacle({ secure, sw, push, ua, standalone, denied }) {
  if (!secure) return L('Push needs a secure connection. Open the app through https:// (for example your Cloudflare address), not through a plain http:// address.', 'Push heeft een beveiligde verbinding nodig. Open de app via https:// (bijvoorbeeld je Cloudflare-adres), niet via een gewoon http://-adres.');
  if (/iPhone|iPad/.test(ua) && !standalone) return L('On an iPhone or iPad, first add the app to the home screen (Share → Add to Home Screen) and open it from there. It needs iOS 16.4 or later.', 'Zet de app op een iPhone of iPad eerst op het beginscherm (Deel → Zet op beginscherm) en open hem daar. Nodig is iOS 16.4 of nieuwer.');
  if (!sw || !push) return L('This browser does not support push notifications.', 'Deze browser ondersteunt geen pushmeldingen.');
  if (denied) return L('Notifications are blocked for this site. Allow them in the browser settings first.', 'Meldingen zijn voor deze site geblokkeerd. Sta ze eerst toe in de browserinstellingen.');
  return null;
}
const env = () => ({
  secure: window.isSecureContext, sw: 'serviceWorker' in navigator, push: 'PushManager' in window, ua: navigator.userAgent,
  standalone: navigator.standalone === true || matchMedia('(display-mode: standalone)').matches, denied: 'Notification' in window && Notification.permission === 'denied'
});
const mySub = async () => { try { return await (await navigator.serviceWorker.getRegistration())?.pushManager?.getSubscription() || null; } catch { return null; } };

// Is this browser subscribed? Then the page itself does not have to pop up a second one.
export async function isSubscribed() { return !!(await mySub()); }

let box = null, msg = '';
async function draw() {
  let d;
  try { const r = await fetch('/api/push'); if (!r.ok) throw 0; d = await r.json(); } catch { box.innerHTML = ''; return; }
  const sub = await mySub(), mine = sub && window.isSecureContext ? await idOf(sub.endpoint) : null, on = d.devices.some((x) => x.id === mine);
  const no = on ? null : obstacle(env());
  box.innerHTML = `<p class="muted">${L('Alerts straight to this device, also when the app is closed. No Pushover or Telegram needed. The same alerts and quiet hours apply.', 'Meldingen rechtstreeks op dit apparaat, ook als de app dicht is. Zonder Pushover of Telegram. Dezelfde meldingen en stille uren gelden.')}</p>
    <div class="row wrap">${no ? `<span class="push-no">ℹ️ ${esc(no)}</span>` : on
    ? `<span class="ok">● ${L('On for this device', 'Staat aan op dit apparaat')}</span> <button type="button" data-test="${esc(mine)}">${L('Send a test', 'Stuur een test')}</button> <button type="button" data-off="${esc(mine)}">${L('Turn off', 'Zet uit')}</button>`
    : `<button type="button" id="push-on" class="primary">${L('Turn on for this device', 'Zet aan op dit apparaat')}</button>`} <span class="muted" role="status">${esc(msg)}</span></div>
    ${d.devices.length ? `<ul class="push-list">${d.devices.map((x) => `<li><b>${esc(x.name)}</b>${x.id === mine ? ` (${L('this device', 'dit apparaat')})` : ''} <span class="muted">${L('since', 'sinds')} ${when(x.created)}${x.lastOk ? ` · ${L('last sent', 'laatst verstuurd')} ${when(x.lastOk)}` : ''}${x.error ? ` · ⚠ ${esc(x.error)}` : ''}</span>${x.id === mine ? '' : ` <button type="button" data-off="${esc(x.id)}">${L('Remove', 'Verwijder')}</button>`}</li>`).join('')}</ul>` : ''}`;
  box.dataset.key = d.publicKey; box.dataset.mine = mine || '';
}
async function turnOn() {
  // The permission question must come straight from the click (Safari insists).
  if (await Notification.requestPermission() !== 'granted') throw new Error(L('no permission given', 'geen toestemming gegeven'));
  const reg = await navigator.serviceWorker.ready;
  await (await reg.pushManager.getSubscription())?.unsubscribe(); // perhaps made with an older key
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(box.dataset.key) });
  await post('/api/push/devices', { subscription: sub.toJSON(), name: deviceName(navigator.userAgent) });
}
export function render(el, { onChange = () => {} } = {}) {
  box = el; msg = '';
  if (!el.dataset.wired) {
    el.dataset.wired = '1';
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      b.disabled = true;
      try {
        if (b.id === 'push-on') { await turnOn(); msg = '✓'; }
        else if (b.dataset.test) { const r = await post(`/api/push/devices/${b.dataset.test}/test`); msg = r.ok ? L('sent', 'verstuurd') : L('not delivered', 'niet afgeleverd'); }
        else if (b.dataset.off) {
          if (b.dataset.off === box.dataset.mine) await (await mySub())?.unsubscribe();
          await post(`/api/push/devices/${b.dataset.off}`, null, 'DELETE');
          msg = '';
        }
      } catch (err) { msg = `⚠ ${err.message}`; }
      onChange();
      draw();
    });
  }
  return draw();
}
