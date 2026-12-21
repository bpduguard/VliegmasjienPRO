/* Map tools shared by every app mode (VliegmasjienPRO, SpoormasjienPRO…): weather
 * radar, a distance measuring tool and the news ticker view. An ES module with no
 * imports and no knowledge of any mode; it only needs Leaflet (global L) and a map.
 * Third-party text goes through esc() before it reaches the DOM.
 */

export const esc = (v) => (v == null ? '' : String(v).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

const DEG = Math.PI / 180;
export function haversineKm(a, b) {
  const dLat = (b[0] - a[0]) * DEG, dLon = (b[1] - a[1]) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * DEG) * Math.cos(b[0] * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
export function bearingDeg(a, b) {
  const dl = (b[1] - a[1]) * DEG, f1 = a[0] * DEG, f2 = b[0] * DEG;
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (Math.atan2(y, x) / DEG + 360) % 360;
}

// ------------------------------------------------------------------ weather radar
// RainViewer radar (latest frame, through the server's /api/weather/rainviewer),
// plus OpenWeatherMap clouds when the owner has a key. Refreshed every 5 minutes.
export function createWeather(map, { owmClouds = () => false } = {}) {
  const layers = [];
  let on = false, timer = null;
  async function add() {
    try {
      const rv = await (await fetch('/api/weather/rainviewer')).json();
      const frame = rv?.radar?.past?.slice(-1)[0];
      if (frame && on) layers.push(L.tileLayer(`${rv.host}${frame.path}/256/{z}/{x}/{y}/4/1_1.png`, { opacity: 0.7, attribution: 'Radar &copy; RainViewer' }).addTo(map));
    } catch (e) { console.warn('rainviewer failed', e); }
    if (on && owmClouds()) layers.push(L.tileLayer('/api/weather/owm/clouds_new/{z}/{x}/{y}', { opacity: 0.5 }).addTo(map));
  }
  function clear() { layers.forEach((l) => map.removeLayer(l)); layers.length = 0; }
  return {
    get on() { return on; },
    set(v) {
      if (v === on) return;
      on = !!v;
      clearInterval(timer);
      clear();
      if (on) { add(); timer = setInterval(() => { clear(); add(); }, 300000); }
    }
  };
}

// ------------------------------------------------------------------ measuring
// Click points on the map for the distance (km) and the bearing of the last leg;
// right-click starts over. `alongTrack(a, b)` may return a [[lat, lon]…] path to
// measure along (e.g. the railway) instead of a straight line.
export function createMeasure(map, { color = '#38bdf8', alongTrack = null } = {}) {
  const layer = L.layerGroup();
  let pts = [], on = false;
  function legs() {
    const out = [];
    for (let i = 1; i < pts.length; i++) out.push(alongTrack?.(pts[i - 1], pts[i]) || [pts[i - 1], pts[i]]);
    return out;
  }
  function redraw() {
    layer.clearLayers();
    for (const p of pts) L.circleMarker(p, { radius: 4, color, weight: 2, fillColor: color, fillOpacity: 1, interactive: false }).addTo(layer);
    if (pts.length < 2) return;
    let total = 0;
    for (const leg of legs()) {
      L.polyline(leg, { color, weight: 2, dashArray: '5 5', interactive: false }).addTo(layer);
      for (let i = 1; i < leg.length; i++) total += haversineKm(leg[i - 1], leg[i]);
    }
    const last = pts[pts.length - 1], prev = pts[pts.length - 2];
    const label = `${total.toFixed(2)} km · ${Math.round(bearingDeg(prev, last))}°`;
    L.marker(last, { interactive: false, icon: L.divIcon({ className: 'measure-label', html: esc(label), iconSize: [130, 20], iconAnchor: [-8, 10] }) }).addTo(layer);
  }
  const onClick = (e) => { pts.push([e.latlng.lat, e.latlng.lng]); redraw(); };
  const onClear = () => { pts = []; redraw(); };
  return {
    get on() { return on; },
    set(v) {
      if (!!v === on) return;
      on = !!v;
      pts = []; redraw();
      if (on) {
        layer.addTo(map); map.on('click', onClick); map.on('contextmenu', onClear);
        L.DomUtil.addClass(map.getContainer(), 'measuring');
      } else {
        map.off('click', onClick); map.off('contextmenu', onClear); map.removeLayer(layer);
        L.DomUtil.removeClass(map.getContainer(), 'measuring');
      }
    }
  };
}

// ------------------------------------------------------------------ news ticker
// One feed for all modes. Whoever receives an event (the flight client's SSE stream)
// calls publishTicker(); every mode's ticker view listens to the 'vmp:ticker' event
// and reads the shared log. Each item: { ts, title, mode, hex?, train? }.
const LOG_MAX = 12;
const log = (window.vmpTickerLog ||= []);
export function publishTicker(item) {
  if (!item) return;
  log.unshift({ ts: item.ts || Date.now(), title: String(item.title || item.message || 'Event'), mode: item.mode || 'vlieg', hex: item.hex || null, train: item.train || null });
  if (log.length > LOG_MAX) log.length = LOG_MAX;
  document.dispatchEvent(new CustomEvent('vmp:ticker'));
}
export const tickerLog = () => log;

const MODE_ICON = { vlieg: '✈️', spoor: '🚆' };
// Renders the newest items into `el`. `keep(item)` may drop items (e.g. aircraft no
// longer on the map); `onClick(item)` handles a click on an item it marks clickable.
export function createTickerView(el, { enabled = () => true, max = () => 5, autoHideMs = () => 0, keep = () => true, clickable = () => false, onClick = () => {}, showModeIcon = true } = {}) {
  let lastSig = null, shown = [];
  function render() {
    if (!el) return;
    const now = Date.now(), ah = autoHideMs();
    shown = enabled() ? log.filter((it) => keep(it) && (ah === 0 || now - it.ts < ah)).slice(0, max()) : [];
    const sig = shown.map((it) => `${it.ts}:${it.title}`).join('|');
    if (sig === lastSig) return;
    lastSig = sig;
    if (!shown.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    el.classList.remove('hidden');
    el.innerHTML = shown.map((it, i) => {
      const t = new Date(it.ts);
      const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      const icon = showModeIcon && MODE_ICON[it.mode] && !it.title.startsWith(MODE_ICON[it.mode]) ? `${MODE_ICON[it.mode]} ` : '';
      return `<button type="button" class="tick-item${clickable(it) ? ' tick-click' : ''}" data-i="${i}">`
        + `<span class="tick-time">${hhmm}</span><span class="tick-text">${esc(icon + it.title)}</span></button>`;
    }).join('');
  }
  el?.addEventListener('click', (e) => {
    const b = e.target.closest('.tick-click');
    if (b) onClick(shown[Number(b.dataset.i)]);
  });
  document.addEventListener('vmp:ticker', render);
  const timer = setInterval(render, 1000);
  return { render, stop: () => { clearInterval(timer); document.removeEventListener('vmp:ticker', render); } };
}
