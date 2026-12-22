/* Weather balloons (radiosondes) on the flight map, from SondeHub through our own
 * server (server/sondes.js). Between two updates a balloon drifts on with its last
 * known wind and climb. A click shows its details, its track and the expected landing.
 */
import { esc } from '../shared/maptools.js';

const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);
const REFRESH_MS = 10.2 * 60000; // the server fetches at most once per ten minutes
const PHASE = {
  up: ['#38bdf8', '↑', 'climbing', 'stijgt'], down: ['#f59e0b', '↓', 'falling (balloon burst)', 'daalt (ballon geknapt)'],
  float: ['#a78bfa', '→', 'floating', 'zweeft'], unknown: ['#94a3b8', '', 'in the air', 'in de lucht'], lost: ['#64748b', '·', 'signal lost, probably landed', 'signaal weg, waarschijnlijk geland']
};
const hm = (ts) => new Date(ts).toLocaleTimeString(nl() ? 'nl-NL' : undefined, { hour: '2-digit', minute: '2-digit' });

// Where a balloon is `sec` seconds after its last report. At most until
// the next update, and no further than the ground.
export function drift(s, sec) {
  if (s.phase === 'lost') return { lat: s.lat, lon: s.lon, alt: s.alt };
  const t = Math.max(0, Math.min(660, sec, s.vs < 0 && s.alt != null ? s.alt / -s.vs : Infinity));
  const alt = s.alt == null ? null : Math.max(0, s.alt + (s.vs || 0) * t);
  if (s.speed == null || s.dir == null) return { lat: s.lat, lon: s.lon, alt };
  const m = s.speed * t, a = s.dir * Math.PI / 180;
  return { lat: s.lat + m * Math.cos(a) / 111195, lon: s.lon + m * Math.sin(a) / (111195 * Math.cos(s.lat * Math.PI / 180)), alt };
}

export function createBalloons(map, { alt = (m) => `${Math.round(m)} m`, onError = () => {} } = {}) {
  const layer = L_().layerGroup(), trackLayer = L_().layerGroup(), marks = new Map();
  let on = false, timer = null, mover = null, at = null, seq = 0, chosen = null, said = false;

  const icon = (s, p) => L_().divIcon({
    className: 'bal-ico', iconSize: [26, 26], iconAnchor: [13, 13],
    html: `<span class="bal-dot" style="--c:${PHASE[s.phase][0]}">🎈</span><span class="bal-lbl">${PHASE[s.phase][1]} ${p.alt == null ? '' : esc(alt(p.alt))}</span>`
  });
  const popup = (s) => {
    const p = drift(s, (Date.now() - s.ts) / 1000), rows = [
      [L('Status', 'Status'), L(PHASE[s.phase][2], PHASE[s.phase][3])],
      [L('Altitude', 'Hoogte'), p.alt == null ? null : alt(p.alt)],
      [L('Climb', 'Stijgsnelheid'), s.vs == null ? null : `${s.vs > 0 ? '+' : ''}${s.vs} m/s`],
      [L('Speed', 'Snelheid'), s.speed == null ? null : `${Math.round(s.speed * 3.6)} km/h`],
      [L('Temperature', 'Temperatuur'), s.temp == null ? null : `${s.temp} °C`], [L('Humidity', 'Vochtigheid'), s.hum == null ? null : `${s.hum}%`],
      [L('Transmits on', 'Zendt op'), s.mhz == null ? null : `${s.mhz} MHz`], [L('Last report', 'Laatste bericht'), `${hm(s.ts)}${Date.now() - s.ts > 90000 && s.phase !== 'lost' ? L(' (position worked out since)', ' (sindsdien doorgerekend)') : ''}`],
      [L('Landing estimate', 'Landing geschat'), s.land ? `± ${hm(s.land.ts)}` : null]
    ].filter((r) => r[1] != null);
    return `<b>🎈 ${esc(s.serial)}</b><div class="muted">${esc([s.maker, s.type].filter(Boolean).join(' '))}</div>
      <table class="bal-t">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>
      <a href="https://sondehub.org/${encodeURIComponent(s.serial)}" target="_blank" rel="noopener">SondeHub ↗</a>`;
  };

  async function choose(e) {
    chosen = e.s.serial;
    trackLayer.clearLayers();
    let d = null;
    try { d = await (await fetch(`/api/sondes/${encodeURIComponent(chosen)}`)).json(); } catch { /* the popup alone will do */ }
    if (!on || !d || chosen !== d.serial) return;
    if (d.track?.length > 1) L_().polyline(d.track.map((p) => [p[0], p[1]]), { color: '#38bdf8', weight: 3, opacity: 0.85 }).addTo(trackLayer);
    if (d.prediction && e.s.phase !== 'lost') {
      L_().polyline(d.prediction.path.map((p) => [p[0], p[1]]), { color: '#f59e0b', weight: 2, dashArray: '6 6' }).addTo(trackLayer);
      const land = d.prediction.land;
      L_().circleMarker([land.lat, land.lon], { radius: 7, color: '#f59e0b', fillOpacity: 0.25 }).addTo(trackLayer)
        .bindTooltip(`${L('Estimated landing', 'Geschatte landing')} ± ${hm(land.ts)}`);
      e.s.land = land;
      e.m.getPopup()?.setContent(popup(e.s));
    }
  }
  function drop(e) { layer.removeLayer(e.m); marks.delete(e.s.serial); }

  function render(list) {
    const now = Date.now(), seen = new Set();
    for (const s of list) {
      seen.add(s.serial);
      const p = drift(s, (now - s.ts) / 1000);
      let e = marks.get(s.serial);
      if (!e) {
        e = { s, m: L_().marker([p.lat, p.lon], { icon: icon(s, p), zIndexOffset: 300, title: s.serial }) };
        e.m.bindPopup(() => popup(e.s), { className: 'bal-pop', autoPanPaddingTopLeft: [20, 70] }).on('popupopen', () => choose(e))
          .on('popupclose', () => { if (chosen === e.s.serial) { chosen = null; trackLayer.clearLayers(); } });
        marks.set(s.serial, e);
        e.m.addTo(layer);
      }
      e.s = { ...s, land: e.s.land };
      e.m.setLatLng([p.lat, p.lon]).setIcon(icon(s, p));
    }
    for (const e of [...marks.values()]) if (!seen.has(e.s.serial)) drop(e);
  }
  async function refresh() {
    if (!on || document.hidden) return;
    const c = map.getCenter().wrap(), my = ++seq;
    at = { lat: c.lat, lon: c.lng, ts: Date.now() };
    try {
      const r = await fetch(`/api/sondes?lat=${c.lat.toFixed(1)}&lon=${c.lng.toFixed(1)}`), d = await r.json();
      if (!r.ok) throw new Error(d.error || r.status);
      if (on && my === seq) render(d.sondes);
      said = false;
    } catch (e) { if (on && my === seq && !said) { said = true; onError(e.message); } }
  }
  const moved = () => { const c = map.getCenter().wrap(); if (!at || Math.abs(c.lat - at.lat) > 1.5 || Math.abs(c.lng - at.lon) > 2) refresh(); };
  function move() {
    const now = Date.now();
    if (document.hidden) return;
    if (at && now - at.ts > REFRESH_MS + 5000) refresh(); // back from the background
    for (const { s, m } of marks.values()) { const p = drift(s, (now - s.ts) / 1000); m.setLatLng([p.lat, p.lon]); }
  }
  return {
    set(v) {
      if (v === on) return;
      on = v;
      if (on) {
        layer.addTo(map); trackLayer.addTo(map); map.attributionControl?.addAttribution(ATTR);
        map.on('moveend', moved); timer = setInterval(refresh, REFRESH_MS); mover = setInterval(move, 2000); refresh();
      } else {
        clearInterval(timer); clearInterval(mover); map.off('moveend', moved); map.attributionControl?.removeAttribution(ATTR);
        layer.remove(); trackLayer.remove(); layer.clearLayers(); trackLayer.clearLayers(); marks.clear(); at = null; seq++;
      }
    }
  };
}
const L_ = () => window.L; // Leaflet (L is the translation helper here)
const ATTR = 'Balloons &copy; <a href="https://sondehub.org" target="_blank" rel="noopener">SondeHub</a> (CC BY-SA)';
