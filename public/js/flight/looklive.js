/* Look up (on the Sky Watch page): the sky above the receiver as a round chart with
 * the aircraft in it now, plus the ones about to cross the Sun or the Moon. The server
 * (server/lookup.js) does the sums. For the logged-in owner only.
 */
import { esc } from '../shared/maptools.js';

const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);
const EVERY_MS = 3000;
let timer = null, box = null, deps = {}, last = null, busy = false;

// Compass points in Dutch: O(ost) for E, Z(uid) for S.
export const dirName = (d, dutch = nl()) => (dutch ? String(d).replace(/E/g, 'O').replace(/S/g, 'Z') : d);
const deg = (v) => `${Math.round(v)}°`;
const one = (v) => v.toLocaleString(nl() ? 'nl-NL' : undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const body = { sun: ['☀️', 'the Sun', 'de zon'], moon: ['🌙', 'the Moon', 'de maan'] };
const inTime = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 90 ? `${s}\u00a0s` : `${Math.floor(s / 60)} min ${s % 60} s`; };

// Straight up is the middle, the horizon the edge; north on top, east on the right (as
// on the map).
export function dome(az, el, r = 100) {
  const d = (90 - Math.max(0, el)) / 90 * r, a = az * Math.PI / 180;
  return [d * Math.sin(a), -d * Math.cos(a)];
}
function chart(d) {
  const ring = [30, 60].map((el) => `<circle r="${(90 - el) / 90 * 100}" class="lk-ring"/><text x="2" y="${-(90 - el) / 90 * 100 - 1.5}" class="lk-deg">${el}°</text>`).join('');
  const pts = [['N', 0], ['E', 90], ['S', 180], ['W', 270]].map(([t, a]) => { const [x, y] = dome(a, -9); return `<text x="${x * 1.09}" y="${y * 1.09 + 3.5}" class="lk-card">${dirName(t)}</text>`; }).join('');
  const lamp = ['sun', 'moon'].filter((b) => d[b] && d[b].el > 0).map((b) => { const [x, y] = dome(d[b].az, d[b].el); return `<text x="${x}" y="${y + 4}" class="lk-body">${body[b][0]}</text>`; }).join('');
  const planes = d.planes.map((p) => { const [x, y] = dome(p.az, p.el); return `<g class="lk-p" data-hex="${esc(p.hex)}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"/><text x="${(x + 4).toFixed(1)}" y="${(y + 2).toFixed(1)}">${esc(p.name)}</text></g>`; }).join('');
  return `<svg class="lk-dome" viewBox="-118 -116 236 232" role="img" aria-label="${L('The sky above you', 'De hemel boven je')}"><circle r="100" class="lk-sky"/>${ring}<path d="M-100 0H100M0-100V100" class="lk-ring"/>${pts}${lamp}${planes}</svg>`;
}
function draw() {
  if (!box || !last) return;
  const d = last;
  const hits = d.upcoming.filter((h) => h.sep <= 2).map((h) => `<button type="button" class="lk-hit" data-hex="${esc(h.hex)}">${body[h.body][0]} <b>${esc(h.name)}</b>
      ${h.crosses ? L('crosses', 'schuift voor') : L('passes close to', 'komt vlak langs')} ${L(body[h.body][1], body[h.body][2])}
      ${L('in', 'over')} <b>${inTime(h.ts - d.now)}</b><span class="muted">${dirName(h.dir)} ${deg(h.az)}, ${deg(h.el)} ${L('high', 'hoog')} · ${one(h.sep)}° ${L('from the centre', 'uit het midden')} · ${Math.round(h.km)} km${h.exact ? '' : ` · ${L('rough', 'grof')}`}</span></button>`).join('');
  const old = d.recent.slice(0, 5).map((h) => `<li>${new Date(h.ts).toLocaleTimeString(nl() ? 'nl-NL' : undefined, { hour: '2-digit', minute: '2-digit' })} ${body[h.body][0]} ${esc(h.name)} · ${one(h.sep)}°</li>`).join('');
  const rows = d.planes.slice(0, 12).map((p) => `<tr data-hex="${esc(p.hex)}"><td><b>${esc(p.name)}</b> <span class="muted">${esc(p.type || '')}</span></td><td>${dirName(p.dir)}</td><td>${deg(p.el)}</td><td>${Math.round(p.km)} km</td>
      <td>${p.rising ? `${deg(p.peakEl)} ${L('in', 'over')} ${inTime(p.peakTs - d.now)}` : `<span class="muted">${L('past its highest', 'hoogste punt voorbij')}</span>`}</td></tr>`).join('');
  const bodies = ['sun', 'moon'].map((b) => (d[b] ? `${body[b][0]} ${d[b].el > 0 ? `${dirName(d[b].dir)}, ${deg(d[b].el)} ${L('high', 'hoog')}` : L('below the horizon', 'onder de horizon')}` : '')).filter(Boolean).join(' · ');
  box.innerHTML = `<div class="lk-grid">${chart(d)}<div>
      <p class="muted">${bodies || L('Working it out…', 'Bezig met rekenen…')}</p>
      ${hits ? `<div class="lk-hits">${hits}</div>` : `<p>${L('No aircraft is about to cross the Sun or the Moon in the next minutes.', 'De komende minuten schuift er geen vliegtuig voor de zon of maan.')}</p>`}
      <p class="lk-warn">⚠️ ${L('Never look or aim a camera at the Sun without a proper solar filter.', 'Kijk of richt een camera nooit naar de zon zonder goed zonnefilter.')}</p>
      ${old ? `<details><summary>${L('Recent passes', 'Recent langsgekomen')}</summary><ul class="lk-old">${old}</ul></details>` : ''}
      ${d.alerts.transits || d.alerts.overhead ? '' : `<p class="muted">${L('Want a message for this? Switch it on in Settings → Notifications.', 'Hier een melding van krijgen? Zet die aan bij Instellingen → Notificaties.')}</p>`}
    </div></div>
    ${rows ? `<div class="hg-scroll"><table class="table lk-table"><thead><tr><th>${L('Aircraft', 'Vliegtuig')}</th><th>${L('Look to', 'Kijk naar')}</th><th>${L('Height in the sky', 'Hoogte aan de hemel')}</th><th>${L('Distance', 'Afstand')}</th><th>${L('Highest', 'Hoogste punt')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : d.ready ? `<p class="muted">${L('No aircraft higher than 10° above the horizon now.', 'Nu geen vliegtuig hoger dan 10° boven de horizon.')}</p>` : ''}`;
}
async function tick() {
  if (document.hidden || busy) return;
  busy = true;
  try { const r = await fetch('/api/sky/live'); if (r.ok) { last = await r.json(); draw(); } else if (r.status === 400) stop(); } catch { /* next time */ } finally { busy = false; }
}
export function start(el, d) {
  box = el; deps = d;
  if (!el.dataset.wired) {
    el.dataset.wired = '1';
    el.addEventListener('click', (e) => { const h = e.target.closest('[data-hex]'); if (h) deps.onMap(h.dataset.hex); });
  }
  clearInterval(timer);
  timer = setInterval(tick, EVERY_MS);
  tick();
}
export function stop() { clearInterval(timer); timer = null; }
