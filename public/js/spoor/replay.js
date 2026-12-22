/* Replay on the train map: plays back the positions the server kept once a minute.
 * Loads them a quarter of an hour at a time, moves the trains in between, and hands the
 * list to spoor.js, which draws it like the live one. For the logged-in owner. */
import { esc } from '../shared/maptools.js';

const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);
const CHUNK = 15 * 60000, MAX_GAP = 5 * 60000, TICK = 250;
const SPEEDS = [1, 10, 30, 60, 120, 300];

// The trains at moment t from two frames (g may be missing): { idx → [lat, lon, delay, heading, km/h] }.
export function between(f, g, t) {
  const out = new Map(), next = new Map();
  const ok = g && g.day === f.day && g.ts - f.ts <= MAX_GAP;
  if (!ok && t - f.ts > 90000) return out; // nothing recorded here
  if (ok) for (let i = 0; i < g.t.length; i += 4) next.set(g.t[i], i);
  const k = ok ? (t - f.ts) / (g.ts - f.ts) : 0;
  for (let i = 0; i < f.t.length; i += 4) {
    const [idx, lat, lon, delay] = [f.t[i], f.t[i + 1], f.t[i + 2], f.t[i + 3]];
    const j = next.get(idx);
    if (j == null) { out.set(idx, [lat, lon, delay, null, 0]); continue; }
    const dLat = g.t[j + 1] - lat, dLon = g.t[j + 2] - lon, x = dLon * Math.cos(lat * Math.PI / 180);
    const km = Math.hypot(dLat, x) * 111.2, speed = km / ((g.ts - f.ts) / 3600000);
    if (speed > 400) { out.set(idx, [lat, lon, delay, null, 0]); continue; } // a jump, not a ride
    out.set(idx, [lat + dLat * k, lon + dLon * k, delay, speed > 3 ? (Math.atan2(x, dLat) * 180 / Math.PI + 360) % 360 : null, Math.round(speed)]);
  }
  return out;
}

export async function startReplay({ bar, show, exit }) {
  const info = await fetch('/api/spoor/replay', { cache: 'no-store' }).then((r) => r.json()).catch((e) => ({ error: e.message }));
  let day = null, t = 0, playing = false, speed = 60, timer = null, last = 0, lastFull = 0, lastFrame = null, closed = false;
  const chunks = new Map(); // start → { frames, trains } | 'busy'
  const dayName = (d) => new Date(d.first).toLocaleDateString(nl() ? 'nl-NL' : undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const days = info.days || [];
  bar.classList.remove('hidden');
  const stop = () => { closed = true; clearInterval(timer); bar.classList.add('hidden'); bar.innerHTML = ''; bar.onclick = bar.oninput = bar.onchange = null; exit(); };
  if (!days.length) {
    const why = info.error ? esc(info.error) : info.keepDays === 0 ? esc(L('Replay is switched off (Settings → SpoormasjienPRO).', 'Terugspelen staat uit (Instellingen → SpoormasjienPRO).')) : esc(L('Nothing recorded yet. Positions are kept while the train map is open, or all day with background tracking on.', 'Nog niets opgenomen. Posities worden bewaard zolang de treinkaart open staat, of de hele dag met achtergrond-tracking aan.'));
    bar.innerHTML = `<span>${why}</span><button type="button" data-r="live">✕</button>`;
    bar.onclick = (e) => { if (e.target.closest('[data-r]')) stop(); };
    return { stop };
  }
  bar.innerHTML = `<b>⏮ ${esc(L('Replay', 'Terugspelen'))}</b>
    <select data-r="day" aria-label="${esc(L('Day', 'Dag'))}">${days.map((d) => `<option value="${esc(d.day)}">${esc(dayName(d))}</option>`).join('')}</select>
    <button type="button" data-r="play" aria-label="${esc(L('Play / pause', 'Afspelen / pauze'))}">▶</button>
    <input type="range" data-r="at" step="60000" aria-label="${esc(L('Time', 'Tijd'))}" /><output data-r="time"></output>
    <select data-r="speed" aria-label="${esc(L('Speed', 'Snelheid'))}">${SPEEDS.map((s) => `<option value="${s}"${s === speed ? ' selected' : ''}>${s}×</option>`).join('')}</select>
    <button type="button" data-r="live">✕ Live</button>`;
  const $ = (k) => bar.querySelector(`[data-r="${k}"]`);

  async function chunk(at) {
    const k = Math.floor(at / CHUNK) * CHUNK;
    if (chunks.has(k)) return;
    chunks.set(k, 'busy');
    // a minute and a half extra on both sides, so every moment has a frame before and after it
    const d = await fetch(`/api/spoor/replay?from=${k - 90000}&to=${k + CHUNK + MAX_GAP}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (closed) return;
    if (!d) { chunks.delete(k); return; }
    chunks.set(k, d);
    for (const old of [...chunks.keys()]) if (chunks.size > 6 && Math.abs(old - t) > 2 * CHUNK) chunks.delete(old);
    if (k === Math.floor(t / CHUNK) * CHUNK) draw(true);
  }
  function draw(force = false) {
    $('time').textContent = new Date(t).toLocaleTimeString(nl() ? 'nl-NL' : undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    $('at').value = t;
    const c = chunks.get(Math.floor(t / CHUNK) * CHUNK);
    if (!c || c === 'busy') return false;
    let i = c.frames.length - 1;
    while (i > 0 && c.frames[i].ts > t) i--;
    const f = c.frames[i]?.ts <= t ? c.frames[i] : null, now = Date.now();
    const full = force || (f !== lastFrame && now - lastFull > 700);
    if (full) { lastFull = now; lastFrame = f; }
    const list = f ? [...between(f, c.frames[i + 1], t)].map(([idx, [lat, lon, delay, heading, kmh]]) => {
      const m = c.trains[f.day]?.[idx];
      return m && { ...m, lat, lon, heading, speed: kmh, delayMin: delay, realtime: delay != null, glideLat: lat, glideLon: lon };
    }).filter(Boolean) : [];
    show(list, full);
    return true;
  }
  function setDay(d) {
    day = days.find((x) => x.day === d) || days[0];
    Object.assign($('at'), { min: day.first, max: day.last });
    go(day.first);
  }
  function go(at) { t = Math.max(day.first, Math.min(day.last, at)); chunk(t); draw(true); }
  function play(on) { playing = on; last = Date.now(); $('play').textContent = on ? '⏸' : '▶'; }
  timer = setInterval(() => {
    const now = Date.now(), dt = now - last;
    last = now;
    if (!playing || document.hidden || !bar.offsetParent) return; // not while another page is open
    const c = chunks.get(Math.floor(t / CHUNK) * CHUNK);
    if (!c || c === 'busy') { chunk(t); return; } // wait for the data
    t = Math.min(day.last, t + Math.min(dt, 1000) * speed);
    chunk(t); if (t + CHUNK <= day.last) chunk(t + CHUNK);
    draw();
    if (t >= day.last) play(false);
  }, TICK);
  bar.onclick = (e) => {
    const k = e.target.closest('button[data-r]')?.dataset.r;
    if (k === 'live') stop();
    if (k === 'play') { if (!playing && t >= day.last) go(day.first); play(!playing); }
  };
  bar.oninput = (e) => { if (e.target.dataset.r === 'at') go(Number(e.target.value)); };
  bar.onchange = (e) => { if (e.target.dataset.r === 'day') setDay(e.target.value); if (e.target.dataset.r === 'speed') speed = Number(e.target.value) || 60; };
  setDay(days[0].day);
  play(true);
  return { stop, at: () => t };
}
