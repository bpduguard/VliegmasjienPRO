/* SpoormasjienPRO: the train map. Loaded on demand by modes.js the first time the
 * train mode opens, so flight-only users never download or run it.
 *
 * Self-contained on purpose (own map, list, detail panel, strings and helpers):
 * the only things it shares with the flight UI are Leaflet (global L), the page
 * CSS variables and the #tab-spoor container.
 */

const $ = (sel, root = document) => root.querySelector(sel);
// Train numbers, station names and categories come from third-party feeds: escape
// everything before it goes into innerHTML.
const esc = (v) => (v == null ? '' : String(v).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

const STR = {
  en: {
    trains: 'trains', search: 'Train number, type…', all: 'All', noKey: 'No NS API key yet: add one in Settings → SpoormasjienPRO to see the Dutch trains.',
    feedErr: 'Train feed unavailable', stale: 'showing the last known positions', loading: 'Loading…', from: 'From', to: 'To',
    stops: 'Stops', showPassing: 'also show stations it passes', delay: 'delay', track: 'track', cancelled: 'cancelled', speed: 'Speed',
    noDetail: 'No journey details for this train (extra trains and empty runs have no timetable).', follow: 'Follow', close: 'Close',
    stock: 'Rolling stock', seats: 'seats', gps: 'GPS position', stations: 'Stations', railways: 'Railways (OpenRailwayMap)', trainsLayer: 'Trains',
    none: 'No trains in view.', accuracy: 'accuracy', estimated: 'Estimated position (timetable)', estimatedRt: 'Estimated position (timetable + live delay)',
    loadingBe: 'Loading the Belgian timetable…', estNote: 'Hollow = estimated from the timetable', photoBy: 'Photo', board: 'Departures',
    next: 'next', at: 'at'
  },
  nl: {
    trains: 'treinen', search: 'Treinnummer, type…', all: 'Alle', noKey: 'Nog geen NS API-key: vul er een in bij Settings → SpoormasjienPRO om de Nederlandse treinen te zien.',
    feedErr: 'Treinfeed niet beschikbaar', stale: 'laatst bekende posities', loading: 'Laden…', from: 'Van', to: 'Naar',
    stops: 'Haltes', showPassing: 'ook stations waar hij doorrijdt', delay: 'vertraging', track: 'spoor', cancelled: 'vervallen', speed: 'Snelheid',
    noDetail: 'Geen ritinformatie voor deze trein (extra treinen en materieelritten hebben geen dienstregeling).', follow: 'Volgen', close: 'Sluiten',
    stock: 'Materieel', seats: 'zitplaatsen', gps: 'GPS-positie', stations: 'Stations', railways: 'Spoorlijnen (OpenRailwayMap)', trainsLayer: 'Treinen',
    none: 'Geen treinen in beeld.', accuracy: 'nauwkeurigheid', estimated: 'Geschatte positie (dienstregeling)', estimatedRt: 'Geschatte positie (dienstregeling + live vertraging)',
    loadingBe: 'Belgische dienstregeling wordt geladen…', estNote: 'Hol = geschat uit de dienstregeling', photoBy: 'Foto', board: 'Vertrekken',
    next: 'volgende', at: 'in'
  }
};
const lang = () => { try { return localStorage.getItem('vmp-lang') === 'nl' ? 'nl' : 'en'; } catch { return 'en'; } };
const t = (k) => STR[lang()][k] ?? STR.en[k] ?? k;

// Category colours, close to the operators' own: NS yellow for intercity-type
// trains, blue for local trains, red for international high speed.
const CAT_COLOR = { IC: '#ffc917', ICD: '#ffc917', ICE: '#ef4444', EC: '#ffc917', ECD: '#ffc917', EST: '#ef4444', EUR: '#ef4444', TGV: '#ef4444', THA: '#ef4444', NS: '#ffc917', SPR: '#38bdf8', L: '#38bdf8', ST: '#38bdf8', P: '#a78bfa' };
const catColor = (c) => CAT_COLOR[c] || (/^S\d*$/.test(c || '') ? '#38bdf8' : '#94a3b8');
const IC_RE = /^(IC|ICD|ICE|EC|ECD|EST|EUR|TGV|THA|NS|OTC)/;
const SPR_RE = /^(SPR|S\d*|L|ST)$/;
const STATION_MIN_ZOOM = 9;
const MAX_GLIDE_S = 60; // dead-reckon at most this long after the last fix

const st = {
  built: false, visible: false, map: null, status: null,
  trains: new Map(), markers: new Map(), selected: null, follow: false,
  filter: 'all', country: 'all', query: '', timer: null, glideTimer: null, lastFetch: 0,
  stationsLayer: null, trainsLayer: null, routeLayer: null, journey: null, showPassing: false
};

// ------------------------------------------------------------------ layout
function build() {
  const root = $('#tab-spoor');
  root.innerHTML = `
    <div id="sp-map"></div>
    <div id="sp-banner" class="sp-banner hidden" role="status"></div>
    <div id="sp-list-panel" class="sp-panel">
      <div class="panel-head"><span id="sp-count">— ${t('trains')}</span></div>
      <div class="sp-tools">
        <input id="sp-search" type="search" placeholder="${esc(t('search'))}" autocomplete="off" />
        <div class="seg sp-filter" id="sp-filter">
          <button class="filt active" data-f="all">${esc(t('all'))}</button>
          <button class="filt" data-f="ic" title="Intercity / international"><span class="sp-dot" style="background:${catColor('IC')}"></span>IC</button>
          <button class="filt" data-f="spr" title="Sprinter / local"><span class="sp-dot" style="background:${catColor('SPR')}"></span>SPR</button>
        </div>
        <div class="seg sp-filter" id="sp-country">
          <button class="filt active" data-c="all">NL + BE</button>
          <button class="filt" data-c="NL"><span class="fi fi-nl"></span> NL</button>
          <button class="filt" data-c="BE"><span class="fi fi-be"></span> BE</button>
        </div>
      </div>
      <div id="sp-list" class="sp-list"></div>
      <div class="sp-foot muted"><span class="sp-pill sp-est" style="--c:#94a3b8">BE</span> ${esc(t('estNote'))}</div>
    </div>
    <aside id="sp-detail" class="sp-detail hidden" aria-live="polite"></aside>`;

  const map = st.map = L.map('sp-map', { center: [51.6, 4.9], zoom: 8, zoomControl: false, preferCanvas: true });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  const proxied = !!st.status?.basemapProxied;
  const dark = L.tileLayer(proxied ? '/api/basemap/dark_all/{z}/{x}/{y}{r}.png' : 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; OpenStreetMap &copy; CARTO', maxZoom: 19
  }).addTo(map);
  const light = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap', maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin'
  });
  const rails = L.tileLayer('https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png', {
    attribution: 'Style: CC-BY-SA 2.0 <a href="https://www.openrailwaymap.org/" target="_blank" rel="noopener">OpenRailwayMap</a>',
    maxZoom: 19, opacity: 0.85,
    // The app sends no Referer anywhere (Referrer-Policy: no-referrer), but the
    // OpenStreetMap-hosted tile servers refuse tile requests without one. Send just
    // this site's origin (no path) for these tiles only.
    referrerPolicy: 'strict-origin-when-cross-origin'
  }).addTo(map);
  st.stationsLayer = L.layerGroup().addTo(map);
  st.trainsLayer = L.layerGroup().addTo(map);
  st.routeLayer = L.layerGroup().addTo(map);
  L.control.layers({ Dark: dark, Light: light }, {
    [t('railways')]: rails, [t('stations')]: st.stationsLayer, [t('trainsLayer')]: st.trainsLayer
  }, { position: 'bottomright' }).addTo(map);

  map.on('zoomend', updateStationVisibility);
  map.on('moveend', renderList);
  map.on('dragstart', () => { st.follow = false; renderFollow(); });

  $('#sp-search').addEventListener('input', (e) => { st.query = e.target.value.trim().toLowerCase(); renderAll(); });
  $('#sp-filter').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    st.filter = b.dataset.f;
    for (const x of $('#sp-filter').querySelectorAll('[data-f]')) x.classList.toggle('active', x === b);
    renderAll();
  });
  $('#sp-country').addEventListener('click', (e) => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    st.country = b.dataset.c;
    for (const x of $('#sp-country').querySelectorAll('[data-c]')) x.classList.toggle('active', x === b);
    renderAll();
  });
  $('#sp-list').addEventListener('click', (e) => {
    const row = e.target.closest('[data-id]'); if (row) select(row.dataset.id, { pan: true });
  });
  $('#sp-detail').addEventListener('click', (e) => {
    if (e.target.closest('#sp-close')) return deselect();
    if (e.target.closest('#sp-follow')) { st.follow = !st.follow; renderFollow(); if (st.follow) panToSelected(); }
  });
  $('#sp-detail').addEventListener('change', (e) => {
    if (e.target.id === 'sp-passing') { st.showPassing = e.target.checked; renderDetail(); }
  });
  st.built = true;
  loadStations();
}

// ------------------------------------------------------------------ stations
let stationMarkers = [];
async function loadStations() {
  try {
    const r = await fetch('/api/spoor/stations');
    const d = await r.json();
    stationMarkers = (d.stations || []).map((s) => L.circleMarker([s.lat, s.lon], {
      radius: 4, weight: 1.5, color: '#e2e8f0', fillColor: '#0b1220', fillOpacity: 1
    }).bindTooltip(`${esc(s.name)}${s.code ? ` <span class="muted">${esc(s.code)}</span>` : ''}<br><span class="muted">🚉 ${esc(t('board'))}</span>`, { direction: 'top', offset: [0, -4] })
      .on('click', () => openBoard(s.uic)));
    updateStationVisibility();
  } catch { /* stations are a nice-to-have: the map works without them */ }
}
function updateStationVisibility() {
  const show = st.map.getZoom() >= STATION_MIN_ZOOM;
  if (show && !st.stationsLayer.getLayers().length) stationMarkers.forEach((m) => m.addTo(st.stationsLayer));
  if (!show && st.stationsLayer.getLayers().length) st.stationsLayer.clearLayers();
}

// ------------------------------------------------------------------ trains
function matches(tr) {
  const c = tr.category || '';
  if (st.filter === 'ic' && !IC_RE.test(c)) return false;
  if (st.filter === 'spr' && !SPR_RE.test(c)) return false;
  if (st.country !== 'all' && tr.country !== st.country) return false;
  if (st.query && !`${c} ${tr.nr} ${tr.destination || ''} ${tr.origin || ''}`.toLowerCase().includes(st.query) && !`${c}${tr.nr}`.toLowerCase().includes(st.query.replace(/\s+/g, ''))) return false;
  return true;
}

function trainIcon(tr) {
  const sel = st.selected === tr.id;
  const arrow = tr.heading != null && (tr.speed ?? 0) > 3
    ? `<span class="sp-arrow" style="transform:rotate(${tr.heading}deg)"></span>` : '';
  return L.divIcon({
    className: 'sp-train-icon',
    html: `<div class="sp-train${sel ? ' sel' : ''}" style="--c:${catColor(tr.category)}">${arrow}<span class="sp-pill${tr.source === 'estimated' ? ' sp-est' : ''}">${esc(tr.category || '')} ${esc(tr.nr)}${tr.delayMin > 0 ? ` <b class="sp-plus">+${esc(tr.delayMin)}</b>` : ''}</span></div>`,
    iconSize: [0, 0]
  });
}

async function poll() {
  clearTimeout(st.timer);
  if (!st.visible) return;
  if (document.hidden) { st.timer = setTimeout(poll, 3000); return; }
  let pollSec = st.status?.pollSec || 15;
  try {
    const r = await fetch('/api/spoor/trains', { cache: 'no-store' });
    const d = await r.json();
    pollSec = d.pollSec || pollSec;
    const now = Date.now();
    const seen = new Set();
    for (const tr of d.trains || []) {
      seen.add(tr.id);
      st.trains.set(tr.id, { ...tr, fixAt: now, glideLat: tr.lat, glideLon: tr.lon });
    }
    for (const id of [...st.trains.keys()]) if (!seen.has(id)) st.trains.delete(id);
    st.lastFetch = now;
    showBanner(d.errors);
  } catch {
    showBanner({ net: t('feedErr') });
  }
  renderAll();
  st.timer = setTimeout(poll, pollSec * 1000);
}

function showBanner(errors = {}) {
  const el = $('#sp-banner');
  let msg = '';
  const parts = [];
  if (errors.ns === 'no NS API key') parts.push(t('noKey'));
  else if (errors.ns || errors.net) parts.push(`${t('feedErr')} (NS): ${errors.ns || errors.net}${st.trains.size ? ` (${t('stale')})` : ''}`);
  if (errors.be === 'loading timetable') parts.push(t('loadingBe'));
  else if (errors.be) parts.push(`${t('feedErr')} (BE): ${errors.be}`);
  msg = parts.join(' · ');
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

// Between two fixes, move each moving train along its heading at its speed so the
// map doesn't jump every poll. Small, capped, and reset by every new fix.
function glide() {
  if (!st.visible || document.hidden) return;
  const now = Date.now();
  for (const tr of st.trains.values()) {
    const dt = Math.min((now - tr.fixAt) / 1000, MAX_GLIDE_S);
    if (!tr.speed || tr.heading == null || tr.speed < 3) { tr.glideLat = tr.lat; tr.glideLon = tr.lon; continue; }
    const d = (tr.speed / 3.6) * dt; // metres
    const h = tr.heading * Math.PI / 180;
    tr.glideLat = tr.lat + (d * Math.cos(h)) / 111320;
    tr.glideLon = tr.lon + (d * Math.sin(h)) / (111320 * Math.cos(tr.lat * Math.PI / 180));
    st.markers.get(tr.id)?.setLatLng([tr.glideLat, tr.glideLon]);
  }
  if (st.follow) panToSelected();
}

function renderMarkers() {
  for (const [id, m] of st.markers) {
    const tr = st.trains.get(id);
    if (!tr || !matches(tr)) { st.trainsLayer.removeLayer(m); st.markers.delete(id); }
  }
  for (const tr of st.trains.values()) {
    if (!matches(tr)) continue;
    let m = st.markers.get(tr.id);
    if (!m) {
      m = L.marker([tr.glideLat, tr.glideLon], { icon: trainIcon(tr), keyboard: false });
      m.on('click', () => select(tr.id));
      m.addTo(st.trainsLayer);
      st.markers.set(tr.id, m);
    } else {
      m.setLatLng([tr.glideLat, tr.glideLon]);
      m.setIcon(trainIcon(tr));
    }
  }
}

function renderList() {
  if (!st.map) return;
  const bounds = st.map.getBounds().pad(0.05);
  const rows = [...st.trains.values()].filter((tr) => matches(tr) && bounds.contains([tr.glideLat, tr.glideLon]))
    .sort((a, b) => (a.category || '').localeCompare(b.category || '') || Number(a.nr) - Number(b.nr));
  $('#sp-count').textContent = `🚆 ${rows.length} / ${st.trains.size} ${t('trains')}`;
  $('#sp-list').innerHTML = rows.length ? rows.slice(0, 400).map((tr) => `
    <div class="sp-row${st.selected === tr.id ? ' sel' : ''}" data-id="${esc(tr.id)}">
      <span class="sp-badge" style="--c:${catColor(tr.category)}">${esc(tr.category || '?')}</span>
      <span class="sp-nr">${esc(tr.nr)}${tr.destination ? ` <span class="muted">→ ${esc(tr.destination)}</span>` : ''}</span>
      ${tr.delayMin > 0 ? `<span class="sp-late">+${esc(tr.delayMin)}</span>` : `<span class="sp-spd muted">${tr.speed != null && tr.source === 'gps' ? `${tr.speed} km/h` : ''}</span>`}
    </div>`).join('') : `<div class="sp-empty muted">${esc(t('none'))}</div>`;
}

function renderAll() { renderMarkers(); renderList(); if (st.selected) renderDetailLive(); }

// ------------------------------------------------------------------ detail
async function select(id, { pan = false } = {}) {
  const tr = st.trains.get(id);
  if (!tr) return;
  st.selected = id;
  st.journey = { loading: true };
  renderAll();
  if (pan) st.map.panTo([tr.glideLat, tr.glideLon]);
  renderDetail();
  try {
    const r = await fetch(`/api/spoor/train/${encodeURIComponent(tr.country.toLowerCase())}/${encodeURIComponent(tr.nr)}`);
    const d = await r.json();
    if (st.selected !== id) return;
    st.journey = r.ok ? d : { error: d.error || `HTTP ${r.status}` };
  } catch (e) {
    if (st.selected !== id) return;
    st.journey = { error: e.message };
  }
  renderDetail();
}
function deselect() {
  st.selected = null; st.journey = null; st.follow = false;
  st.routeLayer.clearLayers();
  $('#sp-detail').classList.add('hidden');
  $('#tab-spoor').classList.remove('has-detail');
  renderAll();
}
function panToSelected() {
  const tr = st.trains.get(st.selected);
  if (tr) st.map.panTo([tr.glideLat, tr.glideLon], { animate: true });
}
function renderFollow() {
  const b = $('#sp-follow');
  if (b) b.classList.toggle('active', st.follow);
}

const hm = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(lang() === 'nl' ? 'nl-NL' : undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
};
function timeCell(p) {
  if (!p) return '';
  const late = p.delayMin > 0 ? ` <span class="sp-late">+${p.delayMin}</span>` : '';
  return p.cancelled ? `<s>${esc(hm(p.planned))}</s>` : `${esc(hm(p.planned))}${late}`;
}

function renderDetailLive() {
  const tr = st.trains.get(st.selected);
  const el = $('#sp-live');
  if (!tr) { if (el) el.textContent = '—'; return; }
  if (el) el.innerHTML = `${tr.speed != null ? `${esc(tr.speed)} km/h` : '—'}${tr.accuracyM != null ? ` <span class="muted">· ${esc(t('accuracy'))} ±${esc(tr.accuracyM)} m</span>` : ''}`;
}

function renderDetail() {
  const el = $('#sp-detail');
  const tr = st.trains.get(st.selected);
  if (!tr) { el.classList.add('hidden'); return; }
  const j = st.journey || {};
  const cat = j.product?.category || tr.category || '';
  const op = j.product?.operator ? ` · ${esc(j.product.operator)}` : '';
  let body;
  if (j.loading) body = `<div class="muted">${esc(t('loading'))}</div>`;
  else if (j.error || !j.stops?.length) body = `<div class="muted">${esc(t('noDetail'))}</div>`;
  else {
    const stops = j.stops.filter((s) => st.showPassing || !s.passing);
    const photos = (j.stock?.parts || []).filter((p) => p.image);
    const wp = j.photo?.image ? `<figure class="sp-wp"><img src="${esc(j.photo.image)}" alt="${esc(j.stock?.type || '')}" loading="lazy" referrerpolicy="no-referrer" />
      <figcaption class="muted">${esc(t('photoBy'))}: ${j.photo.page ? `<a href="${esc(j.photo.page)}" target="_blank" rel="noopener">Wikipedia – ${esc(j.photo.title)}</a>` : 'Wikipedia'}</figcaption></figure>` : '';
    body = `
      <div class="sp-od"><div><span class="muted">${esc(t('from'))}</span><b>${esc(j.origin)}</b></div><div><span class="muted">${esc(t('to'))}</span><b>${esc(j.destination)}</b></div></div>
      ${wp}
      ${photos.length ? `<div class="sp-photos">${photos.map((p) => `<img src="${esc(p.image)}" alt="${esc(j.stock.type)} ${esc(p.id)}" loading="lazy" referrerpolicy="no-referrer" />`).join('')}</div>` : ''}
      ${j.stock?.type ? `<div class="sp-stock"><span class="muted">${esc(t('stock'))}</span> ${esc(j.stock.type)}${(() => { const ids = (j.stock.parts || []).map((p) => p.id).filter(Boolean); return ids.length ? ` (${ids.map(esc).join(' + ')})` : ''; })()}${j.stock.seats ? ` · ${esc(j.stock.seats)} ${esc(t('seats'))}` : ''}</div>` : ''}
      <h4>${esc(t('stops'))} <label class="sp-passing"><input type="checkbox" id="sp-passing" ${st.showPassing ? 'checked' : ''}/> ${esc(t('showPassing'))}</label></h4>
      <ol class="sp-stops">${stops.map((s) => {
        const p = s.dep || s.arr;
        const cancelled = (s.arr?.cancelled || !s.arr) && (s.dep?.cancelled || !s.dep) && (s.arr || s.dep);
        return `<li class="${s.passing ? 'passing' : ''}${cancelled ? ' cancelled' : ''}">
          <span class="sp-time">${s.passing ? '' : timeCell(s.arr && s.dep ? s.arr : p)}${s.arr && s.dep && !s.passing ? `<br><span class="muted">${timeCell(s.dep)}</span>` : ''}</span>
          <span class="sp-stop">${esc(s.name)}${cancelled ? ` <span class="sp-late">${esc(t('cancelled'))}</span>` : ''}</span>
          <span class="sp-track${p?.trackChanged ? ' changed' : ''}">${p?.track && !s.passing ? `${esc(t('track'))} ${esc(p.track)}` : ''}</span>
        </li>`;
      }).join('')}</ol>`;
  }
  el.innerHTML = `
    <div class="detail-head">
      <div>
        <div class="sp-title"><span class="sp-badge" style="--c:${catColor(cat)}">${esc(cat || '?')}</span> ${esc(tr.nr)}${op}</div>
        <div class="muted">${tr.source === 'gps' ? `${esc(t('gps'))} · ${esc(t('speed'))}: <span id="sp-live"></span>` : esc(tr.realtime ? t('estimatedRt') : t('estimated'))}</div>
      </div>
      <div class="detail-actions">
        <button id="sp-follow" class="${st.follow ? 'active' : ''}" title="${esc(t('follow'))}">📍 ${esc(t('follow'))}</button>
        <button id="sp-close" title="${esc(t('close'))}">✕</button>
      </div>
    </div>
    ${body}`;
  el.classList.remove('hidden');
  $('#tab-spoor').classList.add('has-detail');
  renderDetailLive();
  drawRoute(j);
}

function drawRoute(j) {
  st.routeLayer.clearLayers();
  // Belgian trains: the route along the track (Infrabel), else straight between stops
  const pts = Array.isArray(j?.shape) && j.shape.length > 1 ? j.shape
    : (j?.stops || []).filter((s) => s.lat != null).map((s) => [s.lat, s.lon]);
  if (pts.length < 2) return;
  L.polyline(pts, { color: '#f59e0b', weight: 3, opacity: 0.8, dashArray: '6 6', interactive: false }).addTo(st.routeLayer);
  for (const s of j.stops) {
    if (s.lat == null || s.passing) continue;
    L.circleMarker([s.lat, s.lon], { radius: 5, weight: 2, color: '#f59e0b', fillColor: '#0b1220', fillOpacity: 1 })
      .bindTooltip(esc(s.name), { direction: 'top', offset: [0, -4] }).addTo(st.routeLayer);
  }
}

// ------------------------------------------------------------------ lifecycle
let pages = null;
const loadPages = () => (pages ||= import('./pages.js'));
function openBoard(uic) {
  try { localStorage.setItem('vmp-spoor-board', uic); } catch { /* */ }
  document.querySelector('#tabs button[data-tab="spoor-board"]')?.click();
}

export async function show(tab = 'spoor') {
  if (tab !== 'spoor') {
    hideMap();
    (await loadPages()).show(tab);
    return;
  }
  if (pages) (await pages).hide();
  if (st.visible) return;
  st.visible = true;
  if (!st.status) {
    try { st.status = await (await fetch('/api/spoor/status', { cache: 'no-store' })).json(); } catch { st.status = {}; }
  }
  if (!st.built) build();
  setTimeout(() => st.map.invalidateSize(), 50);
  poll();
  clearInterval(st.glideTimer);
  st.glideTimer = setInterval(glide, 1000);
}

function hideMap() {
  st.visible = false;
  clearTimeout(st.timer);
  clearInterval(st.glideTimer);
}
// leaving the train map (another train page, or another mode): stop all timers
export function hide() {
  hideMap();
  pages?.then((p) => p.hide());
}

document.addEventListener('visibilitychange', () => {
  // back in view after a while: fetch fresh positions straight away
  if (!document.hidden && st.visible && Date.now() - st.lastFetch > 10000) poll();
});
