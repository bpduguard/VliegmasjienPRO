/* VliegmasjienPRO frontend */
'use strict';

// ----------------------------------------------------------------- state
const state = {
  aircraft: new Map(), // hex -> aircraft
  receiver: null,
  selected: null,
  follow: false,
  autoFollow: false,       // auto-follow the newest aircraft
  autoFollowHex: null,     // hex currently auto-followed
  autoFollowSince: 0,      // when we started following it (for the 10s minimum)
  filter: 'all',
  airlineQuery: '',
  showLabels: true,
  showAllTrails: false,
  zones: [],
  config: null,
  weatherOn: false,
  freqOn: false,
  favorites: new Set(), // logbook: favourited aircraft hexes
  units: 'aviation' // 'aviation' (ft/kt) or 'metric' (m, km/h); distance is always km
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
// Map tools shared by every app mode (weather, measuring, the news ticker): an ES
// module, loaded once at start.
const sharedTools = import('./shared/maptools.js');

// Escape untrusted text before putting it in innerHTML / tooltips. Aircraft
// callsigns are broadcast over the air (attacker-controlled), and operator /
// type / tags / airport names come from third-party feeds — so anything that
// originates outside our own code is escaped. (A strict CSP is the backstop.)
const esc = (v) => (v == null ? '' : String(v).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

// Unit labels for column headers etc.
const unitLabels = () =>
  state.units === 'metric' ? { alt: 'Alt m', spd: 'Spd km/h', vr: 'V/S m/s' } : { alt: 'Alt ft', spd: 'Spd kt', vr: 'V/S fpm' };

// Date/time formatting: always the BROWSER's locale and time zone (Intl default), with
// an optional 24-hour / 12-hour override from Settings (ui.hourCycle). Every time the
// app shows goes through these helpers, so it's consistent everywhere.
function dtOpts(extra = {}) {
  const hc = state.config?.ui?.hourCycle;
  if (hc === 'h23') return { ...extra, hourCycle: 'h23' };
  if (hc === 'h12') return { ...extra, hour12: true };
  return extra;
}

const fmt = {
  // altitude: input is feet (the ADS-B native unit)
  alt: (v) => {
    if (v == null) return '—';
    if (v === 0) return 'ground';
    return state.units === 'metric'
      ? `${Math.round(v * 0.3048).toLocaleString()} m`
      : `${v.toLocaleString()} ft`;
  },
  // raw numeric (for table cells)
  altN: (v) => (v == null ? '—' : v === 0 ? 'gnd' : (state.units === 'metric' ? Math.round(v * 0.3048) : v).toLocaleString()),
  // ground speed: input is knots
  spd: (v) => {
    if (v == null) return '—';
    return state.units === 'metric' ? `${Math.round(v * 1.852)} km/h` : `${Math.round(v)} kt (${Math.round(v * 1.852)} km/h)`;
  },
  spdN: (v) => (v == null ? '—' : Math.round(state.units === 'metric' ? v * 1.852 : v)),
  // vertical rate: input is feet/min
  vr: (v) => {
    if (v == null) return '—';
    return state.units === 'metric'
      ? `${v > 0 ? '+' : ''}${(v * 0.00508).toFixed(1)} m/s`
      : `${v > 0 ? '+' : ''}${v} fpm`;
  },
  vrN: (v) => {
    if (v == null) return '—';
    const val = state.units === 'metric' ? (v * 0.00508).toFixed(1) : v;
    return (v > 0 ? '↑' : v < 0 ? '↓' : '') + Math.abs(val);
  },
  dist: (v) => (v == null ? '—' : `${v} km`),
  dur: (s) => {
    if (s == null) return '—';
    if (s < 60) return `${Math.round(s)}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${Math.round(s % 60)}s`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  },
  time: (ts) => new Date(ts).toLocaleTimeString(undefined, dtOpts()),
  hm: (ts) => new Date(ts).toLocaleTimeString(undefined, dtOpts({ hour: '2-digit', minute: '2-digit' })),
  hms: (ts) => new Date(ts).toLocaleTimeString(undefined, dtOpts({ hour: '2-digit', minute: '2-digit', second: '2-digit' })),
  dateTime: (ts) => new Date(ts).toLocaleString(undefined, dtOpts()),
  dayTime: (ts) => new Date(ts).toLocaleString(undefined, dtOpts({ day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }))
};

// ----------------------------------------------------------------- tabs
$$('#tabs button[data-tab]').forEach((btn) =>
  btn.addEventListener('click', () => {
    $$('#tabs button[data-tab]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    $$('.tab').forEach((t) => t.classList.remove('active'));
    $(`#tab-${btn.dataset.tab}`).classList.add('active');
    if (btn.dataset.tab !== 'arrivals') stopArrivalsBoard(); // stop the board's timers when leaving it
    if (btn.dataset.tab !== 'detections') stopDetections();
    if (btn.dataset.tab === 'map') setTimeout(() => { map.invalidateSize(); renderAircraft(); }, 50);
    if (btn.dataset.tab === 'arrivals') loadArrivals();
    if (btn.dataset.tab === 'detections') loadDetections();
    if (btn.dataset.tab === 'stats') loadStats();
    if (btn.dataset.tab === 'watchlist') loadWatchlist();
    if (btn.dataset.tab === 'spotted') loadSpotted();
    if (btn.dataset.tab === 'history') {
      loadHistory().then(() => { // coming back from a track: restore where the list was
        if (histState.scroll) { $('#tab-history').scrollTop = histState.scroll; histState.scroll = 0; }
      });
    }
    if (btn.dataset.tab === 'datalink') { dlState.newFlag = false; loadDatalink(); }
    if (btn.dataset.tab === 'zones') loadZones();
    if (btn.dataset.tab === 'alerts') loadAlerts();
    if (btn.dataset.tab === 'weather') loadWeatherTab();
    if (btn.dataset.tab === 'hangar') import('./flight/hangar.js').then((m) => m.show($('#tab-hangar'), hangarDeps)).catch(() => {});
    if (btn.dataset.tab === 'skywatch') { loadSkyWatch(); if (isAuthed()) lookLive().then((m) => { if ($('#tab-skywatch').classList.contains('active')) m.start($('#sky-look'), { onMap: showOnMap }); }).catch(() => {}); }
    else if (lookMod) lookMod.then((m) => m.stop()).catch(() => {});
    if (btn.dataset.tab === 'settings') loadSettings();
  })
);
// Tabs that belong together sit in a drop-down (.nav-group): a menu under its button,
// or a sheet at the bottom of a phone. The tab buttons inside work like any other.
function openNavGroup(group) {
  for (const g of $$('#tabs .nav-group')) {
    const on = g === group;
    g.classList.toggle('open', on);
    g.querySelector('.nav-group-btn').setAttribute('aria-expanded', String(on));
  }
  const menu = group?.querySelector('.nav-menu');
  if (!menu) return;
  menu.classList.remove('right');
  if (menu.getBoundingClientRect().right > window.innerWidth) menu.classList.add('right');
}
$$('#tabs .nav-group').forEach((g) => {
  const btn = g.querySelector('.nav-group-btn');
  btn.addEventListener('click', () => openNavGroup(g.classList.contains('open') ? null : g));
  g.querySelector('.nav-menu').addEventListener('click', (e) => { if (e.target.closest('button')) openNavGroup(null); });
  g.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && g.classList.contains('open')) { openNavGroup(null); btn.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (!g.classList.contains('open')) openNavGroup(g);
    const items = [...g.querySelectorAll('.nav-menu button')].filter((b) => b.offsetParent);
    const at = items.indexOf(document.activeElement);
    items[at < 0 ? (e.key === 'ArrowDown' ? 0 : items.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  });
});
// pointerdown, because the map keeps some clicks to itself
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#tabs .nav-group-btn, #tabs .nav-menu')) openNavGroup(null); }, true);
// Pages and layers in their own module (js/flight/), loaded when first used.
let lookMod = null;
const lookLive = () => (lookMod ||= import('./flight/looklive.js'));
// Go to the map and select an aircraft that is in view now.
function showOnMap(hex) {
  if (!state.aircraft.has(hex)) return false;
  $('#tabs button[data-tab="map"]').click();
  setTimeout(() => { map.invalidateSize(); selectAircraft(hex, true); }, 60);
  return true;
}
const hangarDeps = {
  flag: (cc) => flagHtml(cc), isLive: (hex) => state.aircraft.has(hex), onMap: showOnMap,
  onHistory: (q) => { $('#hist-search').value = q; $('#hist-search').dispatchEvent(new Event('input', { bubbles: true })); $('#tabs button[data-tab="history"]').click(); }
};
// Catch up the map view when the page becomes visible again after being hidden.
document.addEventListener('visibilitychange', () => { if (mapVisible()) renderAircraft(); });

// ----------------------------------------------------------------- phone-friendly view
// The compact, touch-optimised layout switches on automatically on phone-sized
// screens (narrow portrait, or a touch screen with a short landscape height) and
// follows rotation/resizes. The 📱 button in the top bar is a manual override,
// remembered per browser; toggling back to what auto-detection would pick clears
// the override again, so the view returns to automatic.
const PHONE_MQ = window.matchMedia('(max-width: 760px), (pointer: coarse) and (max-height: 500px)');
function phoneOverride() {
  try { const v = localStorage.getItem('vmp-phone'); return v === '1' ? true : v === '0' ? false : null; }
  catch { return null; } // storage blocked
}
function applyPhoneMode(on) {
  document.body.classList.toggle('phone-mode', on);
  const btn = $('#phone-btn');
  if (btn) {
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = 'Phone-friendly view: ' + (on ? 'on' : 'off') + (phoneOverride() === null ? ' (automatic)' : ' (manual, press to go back to automatic)');
  }
  refreshFilterbar(); // the toolbar's default collapsed state follows phone mode
  try { if (map) setTimeout(() => map.invalidateSize(), 60); } catch { /* map not created yet */ }
}
function refreshPhoneMode() {
  const o = phoneOverride();
  applyPhoneMode(o === null ? PHONE_MQ.matches : o);
}
(function initPhoneMode() {
  refreshPhoneMode();
  PHONE_MQ.addEventListener?.('change', refreshPhoneMode);
  $('#phone-btn')?.addEventListener('click', () => {
    const next = !document.body.classList.contains('phone-mode');
    try {
      if (next === PHONE_MQ.matches) localStorage.removeItem('vmp-phone'); // back to automatic
      else localStorage.setItem('vmp-phone', next ? '1' : '0');
    } catch { /* storage blocked */ }
    applyPhoneMode(next);
  });
})();

// ----------------------------------------------------------------- collapsible map toolbar
// The ▴/▾ button folds the overlay bar down to just the aircraft-type filters,
// leaving more room for the map. By default it follows the phone-friendly view
// (collapsed on phones, expanded otherwise); pressing the button stores a manual
// override, and pressing it back to what the default would pick clears it again.
function filterbarOverride() {
  try { const v = localStorage.getItem('vmp-filterbar'); return v === '1' ? true : v === '0' ? false : null; }
  catch { return null; } // storage blocked
}
function applyFilterbarCollapsed(collapsed) {
  const bar = $('#filterbar'), btn = $('#filterbar-collapse');
  if (!bar || !btn) return;
  bar.classList.toggle('collapsed', collapsed);
  btn.textContent = collapsed ? '▾' : '▴';
  btn.title = collapsed ? 'Show search & map tools' : 'Hide search & map tools';
  btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  if (collapsed) for (const m of bar.querySelectorAll('.menu-pop')) m.classList.add('hidden');
}
function refreshFilterbar() {
  const o = filterbarOverride();
  applyFilterbarCollapsed(o === null ? document.body.classList.contains('phone-mode') : o);
}
(function initFilterbarCollapse() {
  refreshFilterbar();
  $('#filterbar-collapse')?.addEventListener('click', () => {
    const next = !$('#filterbar').classList.contains('collapsed');
    try {
      if (next === document.body.classList.contains('phone-mode')) localStorage.removeItem('vmp-filterbar'); // back to default
      else localStorage.setItem('vmp-filterbar', next ? '1' : '0');
    } catch { /* storage blocked */ }
    applyFilterbarCollapsed(next);
  });
})();

// Register the service worker (makes the app installable + offline-capable).
// Conservative/network-first, so it never serves stale data; see public/sw.js.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* best-effort */ });
  });
}

// ----------------------------------------------------------------- i18n (English default, Dutch optional)
// Safe & additive: English is the source text that lives in the HTML. A Dutch
// translation is overlaid only for elements that have a matching key; anything
// without a translation stays English, so a missing key can never break the UI.
const I18N = {
  nl: {
    'topbar.kiosk': 'Kioskmodus starten',
    'nav.g.log': 'Logboek', 'nav.g.watch': 'Bewaking', 'nav.g.sky': 'Weer & hemel',
    'nav.map': 'Kaart', 'nav.arrivals': 'Aankomsten', 'nav.stats': 'Statistieken', 'nav.watchlist': 'Volglijst',
    'nav.spotted': 'Gespot', 'nav.history': 'Historie', 'nav.hangar': 'Hangar', 'sky.look': '👀 Nu omhoog kijken', 'layer.balloons': '🎈 Weerballonnen', 'set.push.title': '📲 Deze telefoon of computer', 'nav.zones': 'Zones', 'nav.alerts': 'Waarschuwingen', 'nav.detections': 'Detecties',
    'h2.history': 'Historie <span class="muted">(elk toestel dat je ontvanger heeft gezien)</span>',
    'nav.datalink': 'Datalink',
    'd.look': 'Kijk omhoog', 'd.lookLow': 'onder de horizon', 'd.lookUp': 'recht omhoog', 'd.lookHigh': 'hoog', 'bal.title': 'Weerballonnen', 'push.gone': 'Dit toestel is niet meer in beeld.',
    'h2.datalink': 'Datalink <span class="muted">(ontvangen ACARS- &amp; CPDLC-berichten)</span>',
    'nav.weather': 'Weer', 'nav.skywatch': 'Sterrenkijken', 'nav.settings': 'Instellingen', 'nav.spoorMap': '🚆 Treinkaart', 'nav.spoorBoard': '🚉 Vertrekken', 'nav.spoorDisruptions': '⚠️ Storingen', 'nav.spoorDepot': '🏭 Depot', 'nav.spoorCommute': '🧭 Mijn traject',
    'layergrp.aircraft': 'Vliegtuigen', 'layergrp.receiver': 'Mijn ontvanger', 'layergrp.airspace': 'Luchtruim & luchthavens', 'layergrp.weather': 'Weer', 'layergrp.sky': 'Hemel & ruimte', 'layergrp.tools': 'Hulpmiddelen', 'nav.spoorWatch': '⭐ Watchlist', 'nav.spoorStats': '📊 Statistieken',
    'tb.all': 'Alle', 'tb.searchPh': 'Maatschappij / callsign…', 'tb.source': '📡 Bron ▾',
    'tb.replay': '⏮ Herhaling', 'tb.autofollow': '🎯 Auto-volgen', 'tb.layers': '⧉ Lagen ▾', 'tb.legend': '❔ Legenda',
    'layer.weather': '🌦 Weerradar', 'layer.freq': '📻 Frequenties', 'layer.rings': '⊚ Afstandsringen',
    'layer.range': '📡 Bereikcontour', 'layer.arrivals': '🛬 Aankomsten', 'layer.webcams': '📷 Webcams',
    'layer.airspace': '🛫 Luchtruim (OpenAIP)', 'layer.metar': '🌬 Luchtvaartweer (METAR)',
    'layer.tz': '🕑 Tijdzones (UTC)', 'layer.space': '🛰 Ruimtevaart (ISS, Hubble)', 'layer.heatmap': '🔥 Heatmap',
    'layer.terminator': '🌓 Dag / nacht', 'layer.measure': '📏 Afstand meten',
    'layer.labels': '🏷 Vliegtuiglabels', 'layer.trails': '〰 Sporen van alle vliegtuigen', 'layer.ticker': '📰 Nieuwsticker', 'layer.airportsOnly': 'Alleen vliegvelden',
    'h2.stats': 'Statistieken', 'h2.zones': 'Monitoringzones', 'h2.alerts': 'Waarschuwingslog', 'h2.detections': 'Detecties',
    'h2.watchlist': 'Volglijst <span class="muted">(plane-alert-db-compatibel)</span>',
    'h2.spotted': 'Gespot <span class="muted">(plane-alert-db-vliegtuigen die je ontvanger zag)</span>',
    'h2.weather': 'Weer <span class="muted" style="font-size:0.6em">op de ontvangerlocatie</span>',
    'h2.skywatch': 'Sterrenkijken <span class="muted" style="font-size:0.6em">waarnemingsvoorspelling voor jouw locatie</span>',
    'cat.connection': '<span class="cat-ico">📡</span> Ontvanger &amp; bronnen',
    'cat.display': '<span class="cat-ico">🖥️</span> Weergave',
    'cat.notify': '<span class="cat-ico">🔔</span> Notificaties',
    'cat.detect': '<span class="cat-ico">🛰️</span> Detecties',
    'cat.layers': '<span class="cat-ico">🗺️</span> Kaartlagen',
    'cat.aircraft': '<span class="cat-ico">✈️</span> Vliegtuigdata',
    'cat.storage': '<span class="cat-ico">💾</span> Opslag &amp; backup',
    'btn.save': '💾 Instellingen opslaan', 'lbl.language': 'Taal',
    'navcat.connection': '📡 Ontvanger & bronnen', 'navcat.display': '🖥️ Weergave',
    'navcat.notify': '🔔 Notificaties', 'navcat.detect': '🛰️ Detecties',
    'navcat.layers': '🗺️ Kaartlagen', 'navcat.aircraft': '✈️ Vliegtuigdata',
    'navcat.storage': '💾 Opslag & backup', 'navcat.ai': '✨ AI-assistent', 'navcat.system': '🩺 Systeem',
    'navgrp.general': 'Algemeen', 'grp.general': '<span class="cat-ico">⚙️</span> Algemeen',
    'grp.vlieg': '<span class="cat-ico">✈️</span> VliegmasjienPRO', 'grp.spoor': '<span class="cat-ico">🚆</span> SpoormasjienPRO',
    'navcat.flightdisplay': '🖥️ Weergave vluchten', 'cat.flightdisplay': '<span class="cat-ico">🖥️</span> Weergave vluchten',
    'navcat.spoor': '🚆 Treinen', 'cat.spoor': '<span class="cat-ico">🚆</span> Treinmodus',
    'set.spoor.ownsave': 'Deze instellingen hebben hun eigen Opslaan-knop hieronder; “Instellingen opslaan” hierboven geldt voor de algemene en VliegmasjienPRO-instellingen.',
    'cat.ai': '<span class="cat-ico">✨</span> AI-assistent',
    'cat.system': '<span class="cat-ico">🩺</span> Systeem &amp; monitoring',
    'set.kiosk.title': 'Kioskmodus',
    'set.kiosk.desc': 'Volledig-scherm, automatisch roterende weergave voor een opgehangen scherm — live kaart, wat er nu overhead is, de laatste 24 u en recente vangsten. Esc (of ✕) om te sluiten, ← / → om te wisselen, spatie om te pauzeren.',
    'set.kiosk.start': 'Start kioskmodus', 'set.kiosk.hint': 'of open met <code>?kiosk=1</code>',
    // kiosk runtime
    'kio.airborne': 'in de lucht', 'kio.airborneNow': 'nu in de lucht',
    'kio.closest': 'Dichtstbij', 'kio.highest': 'Hoogste', 'kio.fastest': 'Snelste',
    'kio.overhead': 'Nu overhead', 'kio.flight': 'Vlucht', 'kio.type': 'Type', 'kio.alt': 'Hoogte',
    'kio.speed': 'Snelheid', 'kio.dist': 'Afstand', 'kio.operator': 'Operator',
    'kio.noAircraft': 'Geen vliegtuigen in zicht.', 'kio.last24': 'Laatste 24 uur',
    'kio.aircraft': 'vliegtuigen', 'kio.sightings': 'waarnemingen', 'kio.busiestType': 'drukste type',
    'kio.busiestAirline': 'drukste maatschappij', 'kio.newTypes': 'nieuwe types', 'kio.newOperators': 'nieuwe operators',
    'kio.notAvailable': 'Niet beschikbaar.', 'kio.recentCatches': 'Laatste vangsten',
    'kio.news': 'Nieuwsticker', 'kio.noNews': 'Nog geen recente gebeurtenissen.',
    'kio.noCatches': 'Nog geen vangsten in de laatste 24 uur.',
    'kio.worldtime': 'Wereldtijd', 'kio.city.tokyo': 'Tokio',
    // boarding / loading screen
    'bd.tagline': 'Klaarmaken voor vertrek…', 'bd.skip': 'Direct naar de kaart →', 'bd.gate': 'Aan de gate…',
    'bd.boardingpass': 'Boarding pass', 'bd.checkin': 'Check-in', 'bd.customs': 'Douane · live radar',
    'bd.flightplan': 'Vluchtplan · stats', 'bd.fueling': 'Bijtanken · weer',
    'bd.wait': 'WACHT', 'bd.busy': 'BEZIG', 'bd.ok': 'OK', 'bd.check': 'LET OP',
    'bd.busyPrefix': 'Bezig: ', 'bd.ready': 'Klaar voor vertrek ✈', 'bd.boarded': 'Ingestapt — let op enkele checks',
    'bd.takeoff': 'Opstijgen ✈', 'bd.takeoffWarn': 'Opstijgen — enkele checks overgeslagen',
    // AI assistant panel
    'ai.ph': 'Vraag iets over je data…', 'ai.noAnswer': '(geen antwoord)', 'ai.connFail': '⚠ Verbinding mislukt.',
    'ai.chip.recap': '📋 Dag-recap', 'ai.chip.special': '🪖 Bijzonder', 'ai.chip.overhead': '🛫 Nu overhead',
    'ai.q.recap': 'Geef een korte samenvatting van de laatste 24 uur.',
    'ai.q.special': 'Welke bijzondere of militaire toestellen zijn er nu of recent?',
    'ai.q.overhead': 'Wat is er nu overhead en wat is het dichtstbij?'
  }
};
const _i18nCache = new WeakMap(); // el -> { text, html, ph, title } original (English) values
function _origCache(el, k, cur) { let o = _i18nCache.get(el); if (!o) { o = {}; _i18nCache.set(el, o); } if (!(k in o)) o[k] = cur; return o[k]; }
function applyLang(lang) {
  const d = lang === 'nl' ? I18N.nl : null;
  for (const el of document.querySelectorAll('[data-i18n]')) {
    const orig = _origCache(el, 'text', el.textContent);
    const v = d && d[el.getAttribute('data-i18n')];
    el.textContent = v != null ? v : orig;
  }
  for (const el of document.querySelectorAll('[data-i18n-html]')) {
    const orig = _origCache(el, 'html', el.innerHTML);
    const v = d && d[el.getAttribute('data-i18n-html')];
    el.innerHTML = v != null ? v : orig;
  }
  for (const el of document.querySelectorAll('[data-i18n-ph]')) {
    const orig = _origCache(el, 'ph', el.placeholder);
    const v = d && d[el.getAttribute('data-i18n-ph')];
    el.placeholder = v != null ? v : orig;
  }
  for (const el of document.querySelectorAll('[data-i18n-title]')) {
    const orig = _origCache(el, 'title', el.title);
    const v = d && d[el.getAttribute('data-i18n-title')];
    el.title = v != null ? v : orig;
  }
  try { document.documentElement.lang = lang; } catch { /* ignore */ }
  wrapMenuIcons();
}
// Layers menu labels start with an emoji/symbol, and those differ in width, so the
// text after them started at a different spot on every row. Move the symbol into
// its own fixed-width .menu-ico column next to the label. Runs after every
// language switch, since applyLang rewrites the label text (symbol included).
function wrapMenuIcons() {
  const seg = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
  for (const label of document.querySelectorAll('#layers-menu .menu-item > span[data-i18n]')) {
    const text = label.textContent;
    const first = seg ? seg.segment(text)[Symbol.iterator]().next().value?.segment : [...text][0];
    if (!first || /^[\p{L}\p{N}]/u.test(first)) continue; // already split, or no symbol
    let ico = label.previousElementSibling;
    if (!ico || !ico.classList.contains('menu-ico')) {
      ico = document.createElement('span');
      ico.className = 'menu-ico';
      ico.setAttribute('aria-hidden', 'true');
      label.before(ico);
    }
    ico.textContent = first;
    label.textContent = text.slice(first.length).trimStart();
  }
}
function currentLang() { try { return localStorage.getItem('vmp-lang') === 'nl' ? 'nl' : 'en'; } catch { return 'en'; } }
// Translate a programmatic string: Dutch overlay when the UI is set to Dutch,
// otherwise the English fallback. Mirror of applyLang for JS-built strings.
function tr(key, en) { return (currentLang() === 'nl' && I18N.nl[key] != null) ? I18N.nl[key] : en; }
applyLang(currentLang());
{ const _sl = $('#s-lang'); if (_sl) _sl.value = currentLang(); }
$('#s-lang')?.addEventListener('change', (e) => {
  const l = e.target.value === 'nl' ? 'nl' : 'en';
  try { localStorage.setItem('vmp-lang', l); } catch { /* ignore */ }
  applyLang(l);
});


// ----------------------------------------------------------------- auth (public / private split)
state.auth = { passwordSet: false, authenticated: false };
const isAuthed = () => !!state.auth.authenticated;

// --- Perceived-speed layer (P6): render the last result instantly from
// sessionStorage while a fresh copy is fetched in the background, then re-render.
// Caches are keyed per auth state and wiped on logout, so location-gated data
// (distances, sky-watch) can never be read back in a public view.
const SWR_PREFIX = 'vmp:swr:';
const swrKey = (k) => SWR_PREFIX + (isAuthed() ? 'a:' : 'p:') + k;
function swrRead(k) {
  try { const v = sessionStorage.getItem(swrKey(k)); return v ? JSON.parse(v) : null; } catch { return null; }
}
function swrWrite(k, data) {
  try { sessionStorage.setItem(swrKey(k), JSON.stringify(data)); } catch { /* quota / private mode */ }
}
function clearSwrCache() {
  try { for (const key of Object.keys(sessionStorage)) if (key.startsWith(SWR_PREFIX)) sessionStorage.removeItem(key); } catch { /* ignore */ }
}
// Show cached payload (if any) at once, then fetch fresh, persist it and render
// again. render(data, isStale) runs 0–2 times; throws on a fetch failure with no
// cache (callers keep their existing error handling for that).
async function swr(url, key, render) {
  const cached = swrRead(key);
  if (cached != null) { try { render(cached, true); } catch { /* stale render best-effort */ } }
  const data = await (await fetch(url)).json();
  swrWrite(key, data);
  render(data, false);
  return data;
}

async function loadAuth() {
  try { state.auth = await (await fetch('/api/auth/status')).json(); }
  catch { state.auth = { passwordSet: false, authenticated: false }; }
  applyAuthMode();
}

function applyAuthMode() {
  const authed = isAuthed();
  document.body.classList.toggle('mode-auth', authed);
  document.body.classList.toggle('mode-public', !authed);
  loadFavorites();
  const btn = $('#auth-btn');
  if (btn) { btn.textContent = authed ? '🔓 Logout' : '🔒 Login'; btn.title = authed ? 'Log out' : 'Log in for full access'; }
  // AUTH_MODE=proxy: sign-in/out is the SSO proxy's job, so there is no button.
  // (inline style: the stylesheet only defines element-scoped .hidden rules)
  if (btn) btn.style.display = state.auth.proxyAuth ? 'none' : '';
  renderAuthGate();
}

function gotoSettings() {
  $$('#tabs button[data-tab]').forEach((b) => b.classList.remove('active'));
  $('#tabs button[data-tab="settings"]').classList.add('active');
  $$('.tab').forEach((t) => t.classList.remove('active'));
  $('#tab-settings').classList.add('active');
}

$('#auth-btn').addEventListener('click', () => {
  if (isAuthed()) logout();
  else { gotoSettings(); setTimeout(() => $('#auth-gate input')?.focus(), 60); }
});

function authMsg(t, cls) { const el = $('#auth-msg'); if (el) { el.textContent = t; el.className = 'auth-msg ' + (cls || ''); } }

function renderAuthGate() {
  const gate = $('#auth-gate'); if (!gate) return;
  if (state.auth.proxyAuth) {
    gate.innerHTML = isAuthed()
      ? `<div class="auth-card"><h3>🔓 Signed in via SSO — full access</h3>
          <p class="muted">Authentication is handled by the reverse proxy in front of this app (AUTH_MODE=proxy);
            the built-in password and 2FA are disabled.</p>
          ${state.auth.user ? `<p>Signed in as <strong>${esc(state.auth.user)}</strong></p>` : ''}</div>`
      : `<div class="auth-card"><h3>🔒 Public view</h3>
          <p class="muted">This instance uses single sign-on via its reverse proxy, but this request did not carry a
            signed-in user. Open it through the SSO-protected address for full access.</p></div>`;
    return;
  }
  if (isAuthed()) {
    const twoFA = state.auth.twoFactorEnabled;
    gate.innerHTML = `<div class="auth-card"><h3>🔓 Authenticated — full access</h3>
      <p class="muted">Visitors without the password get the public view: the map, statistics and spotted list, with the
        receiver location and any location-revealing feature (distance rings, range outline, heatmap, distances) hidden.</p>
      <div class="row"><button id="auth-logout">Log out</button><button id="auth-change">Change password…</button></div>
      <div id="auth-change-form" class="hidden">
        <div class="row"><input id="auth-cur" type="password" placeholder="current password" /></div>
        <div class="row"><input id="auth-new" type="password" placeholder="new password (min 8)" />
          <button id="auth-change-save" class="primary">Save</button></div>
      </div>
      <hr style="border:none;border-top:1px solid var(--border);margin:14px 0">
      <div class="row" style="margin-bottom:4px"><strong>Two-factor authentication (2FA)</strong>
        <span class="${twoFA ? 'ok' : 'muted'}" style="font-size:0.85rem">${twoFA ? '● enabled' : '○ disabled'}</span></div>
      ${twoFA
        ? `<p class="muted">A 6-digit authenticator code is required at login.</p>
           <button id="twofa-disable-btn">Disable 2FA…</button>
           <div id="twofa-disable-form" class="hidden" style="margin-top:8px">
             <div class="row"><input id="twofa-dis-pw" type="password" placeholder="password" />
               <input id="twofa-dis-code" inputmode="numeric" maxlength="6" placeholder="2FA code" style="width:120px" />
               <button id="twofa-dis-save" class="danger">Disable</button></div>
           </div>`
        : `<p class="muted">Add a second factor: scan the QR with Google Authenticator / Authy and enter the code to confirm.</p>
           <button id="twofa-enable-btn" class="primary">Enable 2FA…</button>
           <div id="twofa-enroll" class="hidden" style="margin-top:10px"></div>`}
      <div class="auth-msg" id="auth-msg"></div></div>`;
    $('#auth-logout').addEventListener('click', logout);
    $('#auth-change').addEventListener('click', () => $('#auth-change-form').classList.toggle('hidden'));
    $('#auth-change-save').addEventListener('click', changePassword);
    if (twoFA) {
      $('#twofa-disable-btn').addEventListener('click', () => $('#twofa-disable-form').classList.toggle('hidden'));
      $('#twofa-dis-save').addEventListener('click', disable2fa);
    } else {
      $('#twofa-enable-btn').addEventListener('click', begin2faEnroll);
    }
  } else if (state.auth.passwordSet) {
    const twoFA = state.auth.twoFactorEnabled;
    gate.innerHTML = `<div class="auth-card"><h3>🔒 Log in</h3>
      <p class="muted">Enter the password to unlock all features — Settings, Watchlist, Zones, Alerts, the receiver location,
        distance rings, range outline and heatmap.</p>
      <div class="row"><input id="auth-pw" type="password" placeholder="password" /></div>
      ${twoFA ? `<div class="row"><input id="auth-code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="6-digit 2FA code" /></div>` : ''}
      <div class="row"><button id="auth-login" class="primary">Log in</button></div>
      <div class="auth-msg" id="auth-msg"></div></div>`;
    const go = () => login($('#auth-pw').value, $('#auth-code')?.value);
    $('#auth-login').addEventListener('click', go);
    $('#auth-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    $('#auth-code')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  } else {
    gate.innerHTML = `<div class="auth-card"><h3>🔑 Set up a password</h3>
      <p class="muted">No password is configured yet. Create one to protect the private side of this tracker. Until you do,
        everything runs in the restricted <strong>public</strong> view (receiver location hidden).</p>
      <div class="row"><input id="auth-new1" type="password" placeholder="new password (min 8)" /></div>
      <div class="row"><input id="auth-new2" type="password" placeholder="confirm password" />
        <button id="auth-setup" class="primary">Create password</button></div>
      <div class="auth-msg" id="auth-msg"></div></div>`;
    const go = () => setupPassword($('#auth-new1').value, $('#auth-new2').value);
    $('#auth-setup').addEventListener('click', go);
    $('#auth-new2').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  }
}

async function login(pw, code) {
  const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw, code }) });
  if (r.ok) { location.reload(); return; }
  const j = await r.json().catch(() => ({}));
  authMsg(j.error || (r.status === 429 ? 'Too many attempts — please wait.' : 'Login failed'), 'err');
}

// ---- 2FA enrollment / disable (authenticated) ----
async function begin2faEnroll() {
  const box = $('#twofa-enroll');
  box.classList.remove('hidden');
  box.innerHTML = '<span class="muted">Generating…</span>';
  let d = {};
  try { d = await (await fetch('/api/auth/2fa/setup', { method: 'POST' })).json(); } catch { /* ignore */ }
  if (!d.secret) { box.innerHTML = '<span class="auth-msg err">Could not start 2FA setup.</span>'; return; }
  box.innerHTML = `
    ${d.qr ? `<img class="twofa-qr" src="${d.qr}" alt="2FA QR code" />` : ''}
    <div class="muted" style="font-size:0.8rem">Or enter this key manually:</div>
    <div class="twofa-secret">${d.secret.replace(/(.{4})/g, '$1 ').trim()}</div>
    <div class="row" style="margin-top:8px"><input id="twofa-code" inputmode="numeric" maxlength="6" placeholder="code from app" style="width:140px" />
      <button id="twofa-confirm" class="primary">Verify &amp; enable</button></div>`;
  const go = async () => {
    const r = await fetch('/api/auth/2fa/enable', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: $('#twofa-code').value }) });
    if (r.ok) location.reload();
    else authMsg((await r.json().catch(() => ({}))).error || '2FA enable failed', 'err');
  };
  $('#twofa-confirm').addEventListener('click', go);
  $('#twofa-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
}

async function disable2fa() {
  const r = await fetch('/api/auth/2fa/disable', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: $('#twofa-dis-pw').value, code: $('#twofa-dis-code').value })
  });
  if (r.ok) location.reload();
  else authMsg((await r.json().catch(() => ({}))).error || 'Could not disable 2FA', 'err');
}
async function setupPassword(p1, p2) {
  if ((p1 || '').length < 8) return authMsg('Password must be at least 8 characters', 'err');
  if (p1 !== p2) return authMsg('Passwords do not match', 'err');
  const r = await fetch('/api/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: p1 }) });
  if (r.ok) location.reload();
  else authMsg((await r.json().catch(() => ({}))).error || 'Setup failed', 'err');
}
async function logout() {
  await fetch('/api/auth/logout', { method: 'POST' });
  clearSwrCache(); // drop any location-gated payloads before the public reload
  location.reload();
}
async function changePassword() {
  const r = await fetch('/api/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ current: $('#auth-cur').value, password: $('#auth-new').value }) });
  if (r.ok) authMsg('Password changed ✓', 'ok');
  else authMsg((await r.json().catch(() => ({}))).error || 'Change failed', 'err');
}

// ----------------------------------------------------------------- map
// CARTO basemap tiles. When a CARTO Basemaps API key is configured it's kept
// server-side and tiles are loaded through the app's proxy; without a key we use
// CARTO's public tiles directly (the historic default). The map is created before
// config is fetched, so darkTiles starts on the direct URL and applyBasemapKey()
// switches it to the proxy once we know a key is set.
function cartoUrl(style) {
  return state.config?.basemap?.hasKey
    ? `/api/basemap/${style}/{z}/{x}/{y}{r}.png`
    : `https://{s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png`;
}
function applyBasemapKey() {
  if (state.config?.basemap?.hasKey) darkTiles.setUrl(cartoUrl('dark_all'));
}
const darkTiles = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
  attribution: '&copy; OpenStreetMap &copy; CARTO',
  maxZoom: 19
});
const lightTiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; OpenStreetMap',
  maxZoom: 19
});
const map = L.map('map', { center: [52.3, 4.9], zoom: 8, layers: [darkTiles], zoomControl: false });
// Keep plane markers glued to the map while zooming (see .map-zooming in style.css).
// The class comes off a frame after zoomend so the final re-position isn't animated.
map.on('zoomstart', () => map.getContainer().classList.add('map-zooming'));
map.on('zoomend', () => requestAnimationFrame(() => requestAnimationFrame(() => map.getContainer().classList.remove('map-zooming'))));

// ---- zoom behaviour of everything else on the map
// Fixed-size dots as HTML markers: Leaflet's circleMarker is drawn in the vector
// layer, which is scaled like a picture while zooming, so the dots grew/shrank and
// snapped back afterwards. Same options as circleMarker (radius, color, weight,
// fillColor, fillOpacity, interactive).
function dotMarker(latlng, o = {}) {
  const r = o.radius ?? 5, w = o.weight ?? 3, size = 2 * r + w;
  const html = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}"`
    + ` fill="${o.fillColor || o.color || '#38bdf8'}" fill-opacity="${o.fillOpacity ?? 0.2}" stroke="${o.color || '#38bdf8'}" stroke-width="${w}"/></svg>`;
  return L.marker(latlng, {
    interactive: o.interactive ?? false,
    icon: L.divIcon({ className: 'map-dot', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] })
  });
}
// Lines and shapes: while pinch-zooming Leaflet only scales the vector layer, so
// line widths swelled/shrank and snapped back when the fingers lifted. Redraw at
// the live zoom instead. (Leaflet's own animated zoom steps, ~0.25 s, still scale.)
L.Renderer.include({
  _onZoom() {
    if (this._map._animatingZoom) { this._updateTransform(this._map.getCenter(), this._map.getZoom()); return; }
    this._reset();
  }
});
// The heatmap plugin follows Leaflet's animated zoom but not a pinch: its canvas
// stayed put and was only redrawn once the pinch ended. While pinching, move/scale
// the last drawing with the map on every frame (cheap) and redraw it properly at
// the live zoom every ~60 ms (a 32k-cell heatmap takes ~25 ms on a phone-class CPU).
if (L.HeatLayer) {
  const heatReset = L.HeatLayer.prototype._reset;
  const heatOnAdd = L.HeatLayer.prototype.onAdd;
  const heatOnRemove = L.HeatLayer.prototype.onRemove;
  const HEAT_PINCH_REDRAW_MS = 60;
  L.HeatLayer.include({
    _reset() {
      heatReset.call(this);
      this._drawZoom = this._map.getZoom();
      this._drawOrigin = this._map.containerPointToLatLng([0, 0]);
      this._drawnAt = performance.now();
    },
    _pinchZoom() {
      if (this._map._animatingZoom || this._drawOrigin == null) return;
      const scale = this._map.getZoomScale(this._map.getZoom(), this._drawZoom);
      L.DomUtil.setTransform(this._canvas, this._map.latLngToLayerPoint(this._drawOrigin), scale);
      if (this._pinchRedraw) return;
      const wait = Math.max(0, HEAT_PINCH_REDRAW_MS - (performance.now() - (this._drawnAt || 0)));
      this._pinchRedraw = setTimeout(() => requestAnimationFrame(() => {
        this._pinchRedraw = null;
        if (this._map && !this._map._animatingZoom) this._reset();
      }), wait);
    },
    onAdd(m) { heatOnAdd.call(this, m); m.on('zoom', this._pinchZoom, this); },
    onRemove(m) { m.off('zoom', this._pinchZoom, this); clearTimeout(this._pinchRedraw); this._pinchRedraw = null; heatOnRemove.call(this, m); }
  });
}
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.layers({ Dark: darkTiles, Light: lightTiles }, {}, { position: 'bottomright' }).addTo(map);

// ----------------------------------------------------------------- warm-up (no loading screen)
// The old boarding/loading overlay was removed — it came back too often and felt
// slow. The map shows immediately now. Caches are warmed server-side on startup
// (warmCaches in index.js); we give them one gentle, non-blocking nudge here. The
// no-op stub keeps any older window.__boarding.step() calls harmless.
(function initWarmup() {
  window.__boarding = { step: () => {}, authed: () => {} };
  try { fetch('/api/warmup', { cache: 'no-store' }).catch(() => {}); } catch { /* */ }
})();

let receiverMarker = null;
let centeredOnce = false;

// weather overlays (RainViewer radar + OWM clouds), shared with the other modes
let weatherTool = null;
$('#weather-toggle').addEventListener('change', async (e) => {
  state.weatherOn = e.target.checked;
  weatherTool ||= (await sharedTools).createWeather(map, { owmClouds: () => !!state.config?.weather?.hasOwmKey });
  weatherTool.set(state.weatherOn && e.target.checked);
});

$('#labels-toggle').addEventListener('change', (e) => {
  state.showLabels = e.target.checked;
  renderAircraft();
});
$('#trails-toggle').addEventListener('change', (e) => {
  state.showAllTrails = e.target.checked;
  if (!state.showAllTrails) clearAllTrails();
  renderAircraft();
  refreshTrackHud();
  refreshLayersBtn();
});

// ---- remember the Layers menu between visits (one JSON object in localStorage).
// Measure distance is left out on purpose: it's a one-off tool, not a view setting.
// Sub-options come before their layer so the layer is drawn with them applied.
const LAYER_PREFS_KEY = 'vmp-layers';
const LAYER_PREF_IDS = [
  'weather-toggle', 'freq-toggle', 'rings-toggle', 'range-toggle', 'arrivals-toggle',
  'webcam-airports-only', 'webcam-toggle', 'airspace-toggle', 'metar-toggle', 'tz-toggle',
  'terminator-toggle', 'space-toggle', 'balloon-toggle', 'hm-range', 'hm-opacity', 'heatmap-toggle', 'labels-toggle', 'trails-toggle', 'ticker-toggle'
];
function readLayerPrefs() {
  try { return JSON.parse(localStorage.getItem(LAYER_PREFS_KEY)) || {}; } catch { return {}; }
}
// Location-revealing layers only exist for a logged-in user: don't restore them in
// the public view, and don't let the public view overwrite what was saved for them.
const layerPrefUsable = (el) => !el.closest('.auth-only') || isAuthed();
function saveLayerPrefs() {
  const prefs = readLayerPrefs();
  for (const id of LAYER_PREF_IDS) {
    const el = document.getElementById(id);
    if (el && layerPrefUsable(el)) prefs[id] = el.type === 'checkbox' ? el.checked : el.value;
  }
  try { localStorage.setItem(LAYER_PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage blocked */ }
}
let layerPrefsRestoring = false;
// Re-apply saved choices by setting each control and firing its normal change
// handler. Distance rings wait until the receiver location is known (they need it).
function restoreLayerPrefs(ids = LAYER_PREF_IDS) {
  const prefs = readLayerPrefs();
  layerPrefsRestoring = true;
  try {
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || !(id in prefs) || !layerPrefUsable(el)) continue;
      if (id === 'rings-toggle' && prefs[id] && state.receiver?.lat == null) continue;
      const cur = el.type === 'checkbox' ? el.checked : el.value;
      if (cur === prefs[id]) continue;
      if (el.type === 'checkbox') el.checked = !!prefs[id]; else el.value = prefs[id];
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  } finally { layerPrefsRestoring = false; }
}
// Bubbles up after each control's own handler, so a layer that switched itself
// back off (e.g. no frequency data yet) is saved as off.
$('#layers-menu').addEventListener('change', () => { if (!layerPrefsRestoring) saveLayerPrefs(); });

// layers dropdown (Weather / Frequencies / Labels)
function refreshLayersBtn() {
  const anyOn = $('#weather-toggle').checked || $('#freq-toggle').checked || $('#rings-toggle').checked
    || $('#range-toggle').checked || $('#arrivals-toggle').checked || $('#space-toggle').checked || $('#balloon-toggle').checked
    || $('#heatmap-toggle').checked || $('#airspace-toggle').checked || $('#metar-toggle').checked
    || $('#webcam-toggle').checked || $('#tz-toggle').checked
    || $('#terminator-toggle').checked || $('#measure-toggle').checked || $('#trails-toggle').checked
    || $('#ticker-toggle')?.checked;
  $('#layers-btn').classList.toggle('has-active', anyOn);
}
// Heatmap opacity (a CSS variable on the map, so it also applies to a heatmap drawn later)
function applyHeatOpacity() {
  const v = Math.min(100, Math.max(10, parseInt($('#hm-opacity').value, 10) || 100));
  map.getContainer().style.setProperty('--hm-opacity', String(v / 100));
  $('#hm-opacity-val').textContent = `${v}%`;
}
$('#hm-opacity').addEventListener('input', applyHeatOpacity);
$('#hm-opacity').addEventListener('change', applyHeatOpacity); // also fired when restoring the saved value

// The menu is taller than a phone screen (or a short window) once sub-options are
// open: cap it above the bottom-of-map controls and let it scroll.
function fitLayersMenu() {
  const menu = $('#layers-menu');
  if (menu.classList.contains('hidden')) return;
  const top = menu.getBoundingClientRect().top;
  menu.style.maxHeight = `${Math.max(160, window.innerHeight - top - 96)}px`;
}
$('#layers-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  $('#layers-menu').classList.toggle('hidden');
  fitLayersMenu();
});
window.addEventListener('resize', fitLayersMenu);
// close the menu when clicking elsewhere
document.addEventListener('click', (e) => {
  if (!e.target.closest('.menu')) $$('.menu-pop').forEach((m) => m.classList.add('hidden'));
});
['#weather-toggle', '#freq-toggle'].forEach((sel) => $(sel).addEventListener('change', refreshLayersBtn));

// legend
function setLegendOpen(open) {
  $('#legend-body').classList.toggle('hidden', !open);
  $('#legend').classList.toggle('open', open);
}
// close on a tap/click anywhere outside the legend, or on Escape
document.addEventListener('click', (e) => { if (!e.target.closest('#legend')) setLegendOpen(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setLegendOpen(false); });
$('#legend-toggle').addEventListener('click', () => {
  const body = $('#legend-body');
  setLegendOpen(body.classList.contains('hidden'));
  if (!body.dataset.filled) {
    $$('#legend-body .leg-ico').forEach((el) => {
      const kind = el.dataset.kind;
      const color = kind === 'military' ? CLASS_COLORS.military : '#cbd5e1';
      el.innerHTML = planeSvg(kind, color, 0, kind === 'ground');
    });
    body.dataset.filled = '1';
  }
});

// zone circles on map
let zoneCircles = [];
function drawZones() {
  zoneCircles.forEach((c) => map.removeLayer(c));
  zoneCircles = state.zones.map((z) =>
    L.circle([z.lat, z.lon], {
      radius: z.radiusKm * 1000,
      color: z.color || '#3b82f6',
      weight: 1.5,
      fillOpacity: 0.06,
      dashArray: '6 4'
    })
      .bindTooltip(`${z.name} (${z.radiusKm} km)`, { sticky: true })
      .addTo(map)
  );
}

// ----------------------------------------------------------------- distance rings
const RING_KM = [10, 25, 50, 100, 200, 400];
const ringsLayer = L.layerGroup();

function drawRings() {
  ringsLayer.clearLayers();
  const r = state.receiver;
  if (!r || r.lat == null) return;
  for (const km of RING_KM) {
    L.circle([r.lat, r.lon], {
      radius: km * 1000,
      color: '#64748b',
      weight: 1,
      opacity: 0.55,
      fill: false,
      dashArray: '3 5',
      interactive: false
    }).addTo(ringsLayer);
    // km label at the top of each ring
    const labelLat = r.lat + km / 111.32;
    L.marker([labelLat, r.lon], {
      interactive: false,
      icon: L.divIcon({ className: 'ring-label', html: `${km} km`, iconSize: [40, 14], iconAnchor: [20, 7] })
    }).addTo(ringsLayer);
  }
}

$('#rings-toggle').addEventListener('change', (e) => {
  state.ringsOn = e.target.checked;
  if (state.ringsOn) {
    if (state.receiver?.lat == null) {
      e.target.checked = false; state.ringsOn = false;
      toast({ kind: 'test', title: 'No receiver location', message: 'Set the receiver lat/lon in Settings to use distance rings.' });
      return;
    }
    drawRings();
    ringsLayer.addTo(map);
  } else {
    map.removeLayer(ringsLayer);
  }
  refreshLayersBtn();
});

// ----------------------------------------------------------------- range outline
// The actual reception coverage (farthest aircraft seen per bearing).
const rangeLayer = L.layerGroup();
let rangePoly = null;

async function drawRange() {
  try {
    const data = await (await fetch('/api/range')).json();
    const pts = (data.points || []).map((p) => [p.lat, p.lon]);
    rangeLayer.clearLayers();
    rangePoly = null;
    if (pts.length < 3) {
      if (state.rangeOn) toast({ kind: 'test', title: 'Range outline still building', message: 'Not enough coverage recorded yet — let the receiver run a while.' });
      return;
    }
    rangePoly = L.polygon(pts, {
      color: '#22d3ee', weight: 2, opacity: 0.9, fillColor: '#22d3ee', fillOpacity: 0.05, interactive: true
    }).bindTooltip(`Reception range · max ${data.meta?.maxKm ?? '?'} km · ${data.meta?.sectors ?? 0} sectors`, { sticky: true });
    rangePoly.addTo(rangeLayer);
  } catch { /* ignore */ }
}

$('#range-toggle').addEventListener('change', (e) => {
  state.rangeOn = e.target.checked;
  if (state.rangeOn) {
    rangeLayer.addTo(map);
    drawRange();
  } else {
    map.removeLayer(rangeLayer);
  }
  refreshLayersBtn();
});
// refresh the outline periodically while shown (it grows over time)
setInterval(() => { if (state.rangeOn) drawRange(); }, 60000);

// ----------------------------------------------------------------- arrivals layer
// Destination airports of currently-tracked aircraft, each marker carrying a
// table of inbound flights (arrival time, time-to-go, origin, type/operator).
const arrivalsLayer = L.layerGroup();
let arrivalsTimer = null;

function arrivalsPopupHtml(ap, arrivals) {
  const rows = arrivals.map((a) => {
    const op = esc([a.operator, a.type].filter(Boolean).join(' · '));
    const from = esc(a.origin ? (a.origin.iata || a.origin.icao || a.origin.name || '?') : '?');
    const fromTitle = esc(a.origin ? [a.origin.name, a.origin.country].filter(Boolean).join(', ') : 'unknown origin');
    return `<tr data-hex="${esc(a.hex)}">
      <td><b>${esc(a.callsign)}</b>${op ? `<br><span class="muted">${op}</span>` : ''}</td>
      <td title="${fromTitle}">${from}</td>
      <td>${fmt.time(a.arrivalMs)}</td>
      <td>${a.etaSec != null ? fmt.dur(a.etaSec) : '—'}</td>
    </tr>`;
  }).join('');
  const title = esc([ap.iata || ap.icao, ap.name].filter(Boolean).join(' · ') || 'Airport');
  return `<div class="arr-popup">
    <div class="arr-title">🛬 ${title}${ap.country ? ` <span class="muted">${esc(ap.country)}</span>` : ''}</div>
    <table class="arr-table">
      <thead><tr><th>Flight</th><th>From</th><th>Arr</th><th>In</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

async function drawArrivals() {
  try {
    const data = await (await fetch('/api/arrivals')).json();
    arrivalsLayer.clearLayers();
    for (const grp of data.airports || []) {
      const ap = grp.airport;
      if (ap.lat == null || ap.lon == null) continue;
      const code = ap.iata || ap.icao || '✈';
      const icon = L.divIcon({
        className: 'airport-icon',
        html: `<div class="airport-pin"><span class="airport-code">🛬 ${code}</span><span class="airport-badge">${grp.arrivals.length}</span></div>`,
        iconSize: [60, 22], iconAnchor: [30, 11]
      });
      const m = L.marker([ap.lat, ap.lon], { icon, zIndexOffset: 1000 }).addTo(arrivalsLayer);
      m.bindPopup(arrivalsPopupHtml(ap, grp.arrivals), { maxWidth: 360, className: 'arr-leaflet-popup' });
      // clicking a row selects that aircraft (if it's live)
      m.on('popupopen', (e) => {
        e.popup.getElement()?.querySelectorAll('.arr-table tr[data-hex]').forEach((tr) =>
          tr.addEventListener('click', () => { if (state.aircraft.has(tr.dataset.hex)) selectAircraft(tr.dataset.hex, true); }));
      });
    }
  } catch { /* ignore */ }
}

$('#arrivals-toggle').addEventListener('change', (e) => {
  state.arrivalsOn = e.target.checked;
  if (state.arrivalsOn) {
    arrivalsLayer.addTo(map);
    drawArrivals();
    // refresh while shown, but don't yank a popup the user is reading
    arrivalsTimer = setInterval(() => {
      const open = arrivalsLayer.getLayers().some((l) => l.isPopupOpen && l.isPopupOpen());
      if (!open) drawArrivals();
    }, 15000);
  } else {
    map.removeLayer(arrivalsLayer);
    arrivalsLayer.clearLayers();
    if (arrivalsTimer) { clearInterval(arrivalsTimer); arrivalsTimer = null; }
  }
  refreshLayersBtn();
});

// ----------------------------------------------------------------- airport webcams layer
// Markers at airports/locations with known webcam feeds; clicking embeds the live
// feed in-app with a switcher when a location has several. Built-in list + Windy.
const webcamLayer = L.layerGroup();
let webcamTimer = null;
let wcFeeds = [], wcIdx = 0; // the currently-open location's feeds + selected index

const wcShort = (s) => (s && s.length > 18 ? s.slice(0, 17) + '…' : (s || 'Webcam'));

async function drawWebcams() {
  const b = map.getBounds();
  try {
    const url = `/api/webcams?n=${b.getNorth()}&s=${b.getSouth()}&e=${b.getEast()}&w=${b.getWest()}`;
    const data = await (await fetch(url)).json();
    webcamLayer.clearLayers();
    const list = (data.webcams || []).filter((c) => !state.webcamAirportsOnly || c.isAirport);
    for (const c of list) {
      if (c.lat == null || c.lon == null) continue;
      const nFeeds = c.feeds.length;
      const label = esc(c.icao || wcShort(c.name));
      const icon = L.divIcon({
        className: 'webcam-icon',
        html: `<div class="webcam-pin${c.isAirport ? ' is-airport' : ''}"><span class="webcam-code">📷 ${label}</span>${nFeeds > 1 ? `<span class="webcam-badge">${nFeeds}</span>` : ''}</div>`,
        iconSize: [64, 22], iconAnchor: [32, 11]
      });
      L.marker([c.lat, c.lon], { icon, zIndexOffset: 900 })
        .addTo(webcamLayer)
        .on('click', () => openWebcam(c));
    }
    if (!list.length && !state.webcamHinted) {
      state.webcamHinted = true;
      toast({ kind: 'test', title: 'Webcams',
        message: state.webcamAirportsOnly
          ? 'No webcams at airports in this area. Turn off “Airports only”, or pan to a field.'
          : data.hasKey
            ? 'No webcams found in this area. Pan/zoom around.'
            : 'No feeds here yet. Add your own in Settings → Webcams, or add a free Windy Webcams API key to discover more.' });
    }
  } catch { /* ignore */ }
}

function openWebcam(c) {
  wcFeeds = c.feeds || [];
  wcIdx = 0;
  if (!wcFeeds.length) return;
  let title = c.icao ? `📷 ${c.name} (${c.icao})` : `📷 ${c.name}`;
  if (c.near && !c.icao) title += ` · near ${c.near.icao || c.near.name} (${c.near.distKm} km)`;
  $('#wc-title').textContent = title;
  $('#webcam-panel').classList.remove('hidden');
  showWebcamFeed();
}
function showWebcamFeed() {
  const f = wcFeeds[wcIdx];
  if (!f) return;
  $('#wc-frame').src = f.embed;
  $('#wc-open').href = f.embed;
  $('#wc-count').textContent = `${wcIdx + 1}/${wcFeeds.length}`;
  $('#wc-feedtitle').textContent = f.title || '';
  const multi = wcFeeds.length > 1;
  $('#wc-prev').style.visibility = multi ? 'visible' : 'hidden';
  $('#wc-next').style.visibility = multi ? 'visible' : 'hidden';
  $('#wc-count').style.visibility = multi ? 'visible' : 'hidden';
}
function closeWebcam() {
  $('#webcam-panel').classList.add('hidden');
  $('#wc-frame').src = 'about:blank'; // stop the stream
}
$('#wc-prev').addEventListener('click', () => { wcIdx = (wcIdx - 1 + wcFeeds.length) % wcFeeds.length; showWebcamFeed(); });
$('#wc-next').addEventListener('click', () => { wcIdx = (wcIdx + 1) % wcFeeds.length; showWebcamFeed(); });
$('#wc-close').addEventListener('click', closeWebcam);

$('#webcam-toggle').addEventListener('change', (e) => {
  state.webcamOn = e.target.checked;
  $('#webcam-opts').classList.toggle('hidden', !state.webcamOn);
  if (state.webcamOn) {
    webcamLayer.addTo(map);
    drawWebcams();
    map.on('moveend', drawWebcams);
  } else {
    map.off('moveend', drawWebcams);
    map.removeLayer(webcamLayer);
    webcamLayer.clearLayers();
    closeWebcam();
  }
  refreshLayersBtn();
});
$('#webcam-airports-only').addEventListener('change', (e) => {
  state.webcamAirportsOnly = e.target.checked;
  state.webcamHinted = false;
  if (state.webcamOn) drawWebcams();
});

// Settings: manage custom webcam feeds
async function loadWebcamCustom() {
  try {
    const { custom } = await (await fetch('/api/webcams/custom')).json();
    $('#wc-custom-list').innerHTML = (custom && custom.length)
      ? custom.map((e) => {
          const f = (e.feeds && e.feeds[0]) || {};
          const ap = [e.icao, e.name].filter(Boolean).join(' · ') || '—';
          return `<div class="wc-custom-row">
            <span class="wc-c-ap">${esc(ap)}</span>
            <span class="wc-c-title">${esc(f.title || '')}</span>
            <span class="wc-c-embed muted" title="${esc(f.embed || '')}">${esc(f.embed || '')}</span>
            ${e.id ? `<button class="wc-c-del" data-id="${esc(e.id)}">delete</button>` : ''}
          </div>`;
        }).join('')
      : '<span class="muted">No custom feeds yet.</span>';
  } catch { /* not authed / offline */ }
}
$('#wc-add-lookup').addEventListener('click', async () => {
  const ident = $('#wc-add-icao').value.trim();
  if (!ident) return;
  try {
    const r = await fetch(`/api/airports/lookup?ident=${encodeURIComponent(ident)}`);
    if (!r.ok) { $('#wc-add-msg').textContent = 'Airport not found — load the frequency database (below) or enter coordinates manually.'; return; }
    const a = await r.json();
    $('#wc-add-name').value = a.name || '';
    $('#wc-add-lat').value = a.lat; $('#wc-add-lon').value = a.lon;
    $('#wc-add-msg').textContent = `Found ${a.ident} — ${a.name}`;
  } catch { /* ignore */ }
});
$('#wc-add-btn').addEventListener('click', async () => {
  const body = {
    icao: $('#wc-add-icao').value.trim(), name: $('#wc-add-name').value.trim(),
    lat: $('#wc-add-lat').value.trim(), lon: $('#wc-add-lon').value.trim(),
    title: $('#wc-add-title').value.trim(), embed: $('#wc-add-embed').value.trim()
  };
  const r = await fetch('/api/webcams/custom', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { $('#wc-add-msg').textContent = data.error || 'Failed to add.'; return; }
  ['#wc-add-icao', '#wc-add-name', '#wc-add-lat', '#wc-add-lon', '#wc-add-title', '#wc-add-embed'].forEach((s) => ($(s).value = ''));
  $('#wc-add-msg').textContent = data.warning || '✓ Feed added.';
  loadWebcamCustom();
  if (state.webcamOn) drawWebcams();
});
$('#wc-custom-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('.wc-c-del');
  if (!btn) return;
  await fetch(`/api/webcams/custom/${btn.dataset.id}`, { method: 'DELETE' });
  loadWebcamCustom();
  if (state.webcamOn) drawWebcams();
});

// Settings: manage extra data sources (second/mobile receiver feeds)
async function loadExtraSources() {
  try {
    const [{ sources }, status] = await Promise.all([
      (await fetch('/api/sources/extra')).json(),
      (await fetch('/api/status')).json().catch(() => ({}))
    ]);
    const stById = {};
    for (const st of status.extraSources || []) stById[st.id] = st;
    $('#src-list').innerHTML = (sources && sources.length)
      ? sources.map((s) => {
          const st = stById[s.id];
          const health = !s.enabled ? '<span class="muted">disabled</span>'
            : st?.error ? `<span class="src-bad">✗ ${esc(st.error)}</span>`
            : st ? `<span class="src-ok">✓ ${st.count} aircraft</span>`
            : '<span class="muted">…</span>';
          return `<div class="wc-custom-row" data-id="${esc(s.id)}">
            <label class="src-en"><input type="checkbox" class="src-toggle"${s.enabled ? ' checked' : ''} /> </label>
            <span class="wc-c-ap">${esc(s.name)}</span>
            <span class="wc-c-embed muted" title="${esc(s.url)}">${esc(s.url)}</span>
            <span class="src-health">${health}</span>
            <button class="wc-c-del src-del">delete</button>
          </div>`;
        }).join('')
      : '<span class="muted">No extra sources. Add your second/mobile receiver below.</span>';
  } catch { /* not authed */ }
}
$('#src-add-btn').addEventListener('click', async () => {
  const body = { name: $('#src-add-name').value.trim(), url: $('#src-add-url').value.trim() };
  const r = await fetch('/api/sources/extra', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { $('#src-add-msg').textContent = data.error || 'Failed to add.'; return; }
  $('#src-add-name').value = ''; $('#src-add-url').value = '';
  $('#src-add-msg').textContent = '✓ Source added — merging on the next poll.';
  loadExtraSources();
});
$('#src-list').addEventListener('click', async (e) => {
  const row = e.target.closest('.wc-custom-row'); if (!row) return;
  const id = row.dataset.id;
  if (e.target.closest('.src-del')) {
    await fetch(`/api/sources/extra/${id}`, { method: 'DELETE' });
    loadExtraSources();
  }
});
$('#src-list').addEventListener('change', async (e) => {
  const t = e.target.closest('.src-toggle'); if (!t) return;
  const id = e.target.closest('.wc-custom-row').dataset.id;
  await fetch(`/api/sources/extra/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: t.checked }) });
  loadExtraSources();
});

// ----------------------------------------------------------------- arrivals board (FIDS tab)
// A live airport-style arrivals board. Data (routes + ETA) is refreshed from the
// server every ~12s; the clock and ETA countdowns tick every second in between so
// the board feels live without hammering the backend.
const arrivalsBoardState = { data: [], filter: 'all', dataTimer: null, tickTimer: null };
const STATUS_CLASS = { 'Landing': 'st-landing', 'Approaching': 'st-appr', 'Descending': 'st-desc', 'En route': 'st-enroute' };

function loadArrivals() {
  stopArrivalsBoard();
  fetchArrivalsBoard();
  arrivalsBoardState.dataTimer = setInterval(fetchArrivalsBoard, 12000);
  arrivalsBoardState.tickTimer = setInterval(renderArrivalsBoard, 1000);
}
function stopArrivalsBoard() {
  if (arrivalsBoardState.dataTimer) { clearInterval(arrivalsBoardState.dataTimer); arrivalsBoardState.dataTimer = null; }
  if (arrivalsBoardState.tickTimer) { clearInterval(arrivalsBoardState.tickTimer); arrivalsBoardState.tickTimer = null; }
}
async function fetchArrivalsBoard() {
  try {
    const d = await (await fetch('/api/arrivals/board')).json();
    arrivalsBoardState.data = d.arrivals || [];
    refreshArrDestFilter();
    renderArrivalsBoard();
  } catch { /* keep last-known board */ }
}

// Populate the destination dropdown from the current data, preserving selection.
function refreshArrDestFilter() {
  const sel = $('#arr-dest-filter');
  const dests = new Map(); // code -> label
  for (const a of arrivalsBoardState.data) {
    const code = a.destination.iata || a.destination.icao;
    if (code && !dests.has(code)) dests.set(code, a.destination.name ? `${code} — ${a.destination.name}` : code);
  }
  const cur = arrivalsBoardState.filter;
  const opts = ['<option value="all">All destinations</option>']
    .concat([...dests.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([code, label]) => `<option value="${esc(code)}">${esc(label)}</option>`));
  sel.innerHTML = opts.join('');
  sel.value = [...dests.keys()].includes(cur) || cur === 'all' ? cur : 'all';
  arrivalsBoardState.filter = sel.value;
}

function renderArrivalsBoard() {
  const now = Date.now();
  $('#arr-clock').textContent = fmt.time(now);
  const filter = arrivalsBoardState.filter;
  const rows = arrivalsBoardState.data.filter((a) =>
    filter === 'all' || a.destination.iata === filter || a.destination.icao === filter);
  $('#arr-count').textContent = `${rows.length} inbound`;

  const empty = $('#arr-empty');
  if (!rows.length) {
    $('#arr-rows').innerHTML = '';
    empty.textContent = arrivalsBoardState.data.length
      ? 'No inbound flights for this destination right now.'
      : 'No inbound flights with a known route yet — routes are looked up as airliners are tracked.';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  $('#arr-rows').innerHTML = rows.map((a) => {
    const eta = a.arrivalMs - now;              // live countdown
    const mins = Math.round(eta / 60000);
    const count = eta <= 0 ? 'due' : mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}`;
    const from = a.origin ? (a.origin.iata || a.origin.icao || '???') : '???';
    const fromTitle = esc(a.origin ? [a.origin.name, a.origin.country].filter(Boolean).join(', ') : 'unknown origin');
    const to = a.destination.iata || a.destination.icao || '???';
    const toTitle = esc([a.destination.name, a.destination.country].filter(Boolean).join(', ') || 'unknown');
    const acLine = esc([a.operator, a.typeName || a.type].filter(Boolean).join(' · ') || (a.registration || ''));
    const prog = a.progress != null ? Math.round(a.progress * 100) : null;
    const progBar = prog == null
      ? '<span class="muted">—</span>'
      : `<div class="arr-prog" title="${prog}% of route flown"><div class="arr-prog-fill" style="width:${prog}%"></div><span class="arr-plane" style="left:${prog}%">✈</span></div>`;
    const stCls = STATUS_CLASS[a.status] || 'st-enroute';
    return `<tr data-hex="${esc(a.hex)}" title="Show ${esc(a.callsign)} on the map">
      <td class="arr-eta"><b>${fmt.time(a.arrivalMs)}</b><span class="arr-count">${count}</span></td>
      <td class="arr-flight">${esc(a.callsign)}${a.registration ? `<span class="arr-reg">${esc(a.registration)}</span>` : ''}</td>
      <td class="col-ac"><span class="muted">${acLine || '—'}</span></td>
      <td class="arr-code" title="${fromTitle}">${esc(from)}</td>
      <td class="arr-code" title="${toTitle}">${esc(to)}</td>
      <td class="col-dist">${a.flownKm != null ? esc(fmt.dist(a.flownKm)) : '—'}</td>
      <td class="col-dist">${esc(fmt.dist(a.toGoKm))}</td>
      <td class="col-prog">${progBar}</td>
      <td><span class="arr-status ${stCls}">${esc(a.status)}</span></td>
    </tr>`;
  }).join('');
}

// Row click → jump to the map and select that aircraft (if still live).
$('#arr-rows').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-hex]');
  if (!tr) return;
  const hex = tr.dataset.hex;
  $('#tabs button[data-tab="map"]').click();
  if (state.aircraft.has(hex)) selectAircraft(hex, true);
});
$('#arr-dest-filter').addEventListener('change', (e) => {
  arrivalsBoardState.filter = e.target.value;
  renderArrivalsBoard();
});

// ----------------------------------------------------------------- aerospace layer
// ISS + Hubble, propagated from CelesTrak TLEs with satellite.js (SGP4) in the
// browser: live markers + ~95-min ground tracks. (Only Earth-orbiting craft with
// a meaningful ground track are tracked here.)
const SPACE_DEFS = [
  { key: 'iss', name: 'ISS (ZARYA)', icon: '🛰', color: '#34d399' },
  { key: 'hst', name: 'Hubble Space Telescope', icon: '🔭', color: '#f472b6' }
];
const spaceLayer = L.layerGroup();        // satellite markers
const spaceTrackLayer = L.layerGroup();   // ground-track polylines
let spaceObjs = [];                        // [{ key, name, icon, color, satrec }]
const spaceMarkers = new Map();            // key -> L.marker
let spaceTimer = null;
let spaceTick = 0;
let spaceMeta = null;                       // { fetchedAt, source }

function satGeo(satrec, date) {
  let pv;
  try { pv = satellite.propagate(satrec, date); } catch { return null; }
  if (!pv || !pv.position) return null;
  const g = satellite.eciToGeodetic(pv.position, satellite.gstime(date));
  const v = pv.velocity;
  return {
    lat: satellite.degreesLat(g.latitude),
    lon: satellite.degreesLong(g.longitude),
    altKm: g.height,
    speedKms: v ? Math.hypot(v.x, v.y, v.z) : null
  };
}

// Ground track from ~35 min ago to ~60 min ahead, split at the ±180° meridian
// so the line doesn't smear across the whole map.
function spaceGroundTrack(satrec) {
  const now = Date.now();
  const segs = []; let seg = []; let prevLon = null;
  for (let s = -35 * 60; s <= 60 * 60; s += 30) {
    const p = satGeo(satrec, new Date(now + s * 1000));
    if (!p) { if (seg.length > 1) segs.push(seg); seg = []; prevLon = null; continue; }
    if (prevLon != null && Math.abs(p.lon - prevLon) > 180) { if (seg.length > 1) segs.push(seg); seg = []; }
    seg.push([p.lat, p.lon]); prevLon = p.lon;
  }
  if (seg.length > 1) segs.push(seg);
  return segs;
}

function updateSpace() {
  if (!state.spaceOn || !spaceObjs.length) return;
  if (!mapVisible()) return; // skip propagation while the map isn't on screen
  const now = new Date();
  for (const o of spaceObjs) {
    const p = satGeo(o.satrec, now);
    if (!p) continue;
    let m = spaceMarkers.get(o.key);
    if (!m) {
      const icon = L.divIcon({
        className: 'sat-icon',
        html: `<div class="sat-pin" style="border-color:${o.color}">${o.icon}<span class="sat-code">${o.key.toUpperCase()}</span></div>`,
        iconSize: [56, 22], iconAnchor: [28, 11]
      });
      m = L.marker([p.lat, p.lon], { icon, zIndexOffset: 2000 }).addTo(spaceLayer);
      spaceMarkers.set(o.key, m);
    } else {
      m.setLatLng([p.lat, p.lon]);
    }
    const age = spaceMeta?.fetchedAt ? fmt.time(spaceMeta.fetchedAt) : '?';
    m.bindPopup(`<div class="arr-title">${o.icon} ${o.name}</div>
      <table class="arr-table"><tbody>
        <tr><td>Latitude</td><td>${p.lat.toFixed(2)}°</td></tr>
        <tr><td>Longitude</td><td>${p.lon.toFixed(2)}°</td></tr>
        <tr><td>Altitude</td><td>${Math.round(p.altKm).toLocaleString()} km</td></tr>
        <tr><td>Speed</td><td>${p.speedKms ? Math.round(p.speedKms * 3600).toLocaleString() + ' km/h' : '—'}</td></tr>
      </tbody></table>
      <div class="muted" style="margin-top:6px">Orbit via CelesTrak TLE · updated ${age}</div>`);
  }
  if (spaceTick % 60 === 0) { // refresh the ground track ~once a minute
    spaceTrackLayer.clearLayers();
    for (const o of spaceObjs) {
      for (const seg of spaceGroundTrack(o.satrec)) {
        L.polyline(seg, { color: o.color, weight: 1.5, opacity: 0.6, dashArray: '4 6' }).addTo(spaceTrackLayer);
      }
    }
  }
  spaceTick++;
}

async function enableSpace() {
  if (typeof satellite === 'undefined') {
    toast({ kind: 'test', title: 'Aerospace unavailable', message: 'The satellite.js library failed to load.' });
    $('#space-toggle').checked = false; state.spaceOn = false; return;
  }
  let data = null;
  try { data = await (await fetch('/api/aerospace/tle')).json(); } catch { /* ignore */ }
  if (!data || !data.sats || !Object.keys(data.sats).length) {
    toast({ kind: 'test', title: 'Aerospace data unavailable', message: (data && data.error) || 'Could not load orbital elements (the server needs internet to reach CelesTrak).' });
    $('#space-toggle').checked = false; state.spaceOn = false; refreshLayersBtn(); return;
  }
  spaceMeta = { fetchedAt: data.fetchedAt, source: data.source };
  spaceObjs = [];
  for (const def of SPACE_DEFS) {
    const s = data.sats[def.key];
    if (!s) continue;
    try { spaceObjs.push({ ...def, satrec: satellite.twoline2satrec(s.line1, s.line2) }); } catch { /* skip bad TLE */ }
  }
  spaceLayer.addTo(map); spaceTrackLayer.addTo(map);
  spaceTick = 0;
  updateSpace();
  spaceTimer = setInterval(updateSpace, 1000);
}

function disableSpace() {
  if (spaceTimer) { clearInterval(spaceTimer); spaceTimer = null; }
  map.removeLayer(spaceLayer); map.removeLayer(spaceTrackLayer);
  spaceLayer.clearLayers(); spaceTrackLayer.clearLayers();
  spaceMarkers.clear(); spaceObjs = [];
}

$('#space-toggle').addEventListener('change', (e) => {
  state.spaceOn = e.target.checked;
  if (state.spaceOn) enableSpace(); else disableSpace();
  refreshLayersBtn();
});

// ----------------------------------------------------------------- weather balloons
let balloons = null;
$('#balloon-toggle').addEventListener('change', async (e) => {
  refreshLayersBtn();
  try {
    balloons ||= (await import('./flight/balloons.js')).createBalloons(map, {
      alt: (m) => fmt.alt(Math.max(1, Math.round(m / 0.3048))),
      onError: (m) => toast({ kind: 'test', title: tr('bal.title', 'Weather balloons'), message: m })
    });
    balloons.set($('#balloon-toggle').checked);
  } catch { e.target.checked = false; refreshLayersBtn(); }
});

// ----------------------------------------------------------------- heatmap layer
// Density of recorded aircraft positions (the replay track log), aggregated
// server-side and drawn with leaflet.heat — the tar1090-style position heatmap.
const HEAT_GRADIENT = { 0.0: '#2c3e9e', 0.3: '#2c7fb8', 0.5: '#41b6c4', 0.65: '#a1dab4', 0.78: '#fdae61', 0.9: '#f46d43', 1.0: '#d7191c' };
let heatLayer = null;
let heatLoadToken = 0;

function heatmapSinceMs() {
  const hours = parseInt($('#hm-range').value, 10) || 6;
  return Date.now() - hours * 3600000;
}

async function drawHeatmap() {
  if (!state.heatmapOn) return;
  if (typeof L.heatLayer !== 'function') {
    $('#hm-info').textContent = 'Heatmap library failed to load.';
    return;
  }
  const token = ++heatLoadToken;
  $('#hm-info').textContent = 'Loading…';
  let data;
  try { data = await (await fetch(`/api/heatmap?since=${heatmapSinceMs()}`)).json(); }
  catch { $('#hm-info').textContent = 'Failed to load.'; return; }
  if (token !== heatLoadToken || !state.heatmapOn) return;
  // log-compress counts so busy areas near the receiver don't wash out the rest
  const lmax = Math.log1p(data.max || 1) || 1;
  const points = (data.cells || []).map((c) => [c[0], c[1], Math.log1p(c[2])]);
  if (heatLayer) { map.removeLayer(heatLayer); heatLayer = null; }
  heatLayer = L.heatLayer(points, {
    radius: 18, blur: 16, minOpacity: 0.25, maxZoom: 9, max: lmax, gradient: HEAT_GRADIENT
  }).addTo(map);
  $('#hm-info').textContent = data.total
    ? `${data.total.toLocaleString()} points · ${data.count.toLocaleString()} cells${data.capped ? ' (capped)' : ''}`
    : 'No recorded positions in this period yet.';
}

$('#heatmap-toggle').addEventListener('change', (e) => {
  state.heatmapOn = e.target.checked;
  $('#heatmap-opts').classList.toggle('hidden', !state.heatmapOn);
  if (state.heatmapOn) {
    drawHeatmap();
  } else if (heatLayer) {
    map.removeLayer(heatLayer); heatLayer = null;
  }
  refreshLayersBtn();
});
$('#hm-range').addEventListener('change', drawHeatmap);

// ----------------------------------------------------------------- airspace (OpenAIP)
// Controlled-airspace tile overlay, proxied through the server (key stays server-side).
let airspaceLayer = null;

async function enableAirspace() {
  if (!state.config) { try { state.config = await (await fetch('/api/config')).json(); } catch { /* ignore */ } }
  if (!state.config?.openAip?.hasKey) {
    toast({ kind: 'test', title: 'OpenAIP key needed', message: 'Add a free OpenAIP API key in Settings → Aeronautical layers to show controlled airspace.' });
    $('#airspace-toggle').checked = false; state.airspaceOn = false; refreshLayersBtn();
    return;
  }
  airspaceLayer = L.tileLayer('/api/airspace/tiles/{z}/{x}/{y}', {
    opacity: 0.85, maxZoom: 14, tileSize: 256, zIndex: 350, attribution: 'Airspace &copy; OpenAIP'
  }).addTo(map);
}
function disableAirspace() {
  if (airspaceLayer) { map.removeLayer(airspaceLayer); airspaceLayer = null; }
}
$('#airspace-toggle').addEventListener('change', (e) => {
  state.airspaceOn = e.target.checked;
  if (state.airspaceOn) enableAirspace(); else disableAirspace();
  refreshLayersBtn();
});

// ----------------------------------------------------------------- aviation weather (METAR)
// Colour-coded METAR station markers from aviationweather.gov (no key).
const metarLayer = L.layerGroup();
let metarLoadToken = 0;
const FLT_CAT_COLORS = { VFR: '#22c55e', MVFR: '#3b82f6', IFR: '#ef4444', LIFR: '#d946ef' };

// ---- METAR decoder: turn a raw report into a token-by-token explanation ----
const METAR_KEYWORDS = new Set(['METAR', 'SPECI', 'COR', 'AUTO', 'NOSIG', 'CAVOK', 'BECMG', 'TEMPO',
  'NSC', 'NCD', 'SKC', 'CLR', 'NSW', 'RMK']);
const WX_DESC = { MI: 'shallow', BC: 'patches of', PR: 'partial', DR: 'low drifting', BL: 'blowing', SH: 'showers of', TS: 'thunderstorm', FZ: 'freezing' };
const WX_PHEN = { DZ: 'drizzle', RA: 'rain', SN: 'snow', SG: 'snow grains', IC: 'ice crystals', PL: 'ice pellets', GR: 'hail', GS: 'small hail', UP: 'unknown precip', BR: 'mist', FG: 'fog', FU: 'smoke', VA: 'volcanic ash', DU: 'widespread dust', SA: 'sand', HZ: 'haze', PY: 'spray', PO: 'dust/sand whirls', SQ: 'squalls', FC: 'funnel cloud', SS: 'sandstorm', DS: 'duststorm' };
const CLOUD_COVER = { FEW: 'Few clouds', SCT: 'Scattered clouds', BKN: 'Broken clouds', OVC: 'Overcast', VV: 'Vertical visibility' };

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// Returns a plain-English weather string (e.g. "+TSRA" -> "heavy thunderstorm rain") or null.
function describeWx(s) {
  let str = s, prefix = '';
  const im = /^(-|\+|VC)/.exec(str);
  if (im) { prefix = { '-': 'light ', '+': 'heavy ', VC: 'in the vicinity: ' }[im[1]]; str = str.slice(im[1].length); }
  const words = []; let matched = false;
  while (str.length >= 2) {
    const code = str.slice(0, 2);
    if (WX_DESC[code]) words.push(WX_DESC[code]);
    else if (WX_PHEN[code]) words.push(WX_PHEN[code]);
    else break;
    matched = true; str = str.slice(2);
  }
  if (!matched || str.length) return null;
  return (prefix + words.join(' ')).trim();
}

function describeMetarToken(t, couldBeStation) {
  let m;
  if (couldBeStation && /^[A-Z]{4}$/.test(t)) return 'Reporting station';
  if ((m = /^(\d{2})(\d{2})(\d{2})Z$/.exec(t))) return `Observed on the ${ordinal(+m[1])} at ${m[2]}:${m[3]} UTC`;
  if ((m = /^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)$/.exec(t))) {
    const unit = { KT: 'kt', MPS: 'm/s', KMH: 'km/h' }[m[4]];
    if (m[1] === '000' && m[2] === '00') return 'Wind calm';
    const dir = m[1] === 'VRB' ? 'variable direction' : `from ${parseInt(m[1], 10)}°`;
    return `Wind ${dir} at ${parseInt(m[2], 10)} ${unit}${m[3] ? `, gusting ${parseInt(m[3], 10)} ${unit}` : ''}`;
  }
  if ((m = /^(\d{3})V(\d{3})$/.exec(t))) return `Wind direction varying between ${parseInt(m[1], 10)}° and ${parseInt(m[2], 10)}°`;
  if ((m = /^(\d{4})(NDV)?$/.exec(t))) return m[1] === '9999' ? 'Visibility 10 km or more' : `Visibility ${parseInt(m[1], 10).toLocaleString()} m`;
  if ((m = /^(M)?(\d+(?:\/\d+)?)SM$/.exec(t))) return `Visibility ${m[1] ? 'less than ' : ''}${m[2]} statute mile(s)`;
  if ((m = /^R(\d{2}[LCR]?)\/([MP]?)(\d{3,4})/.exec(t))) return `Runway ${m[1]} visual range ${m[2] === 'M' ? 'less than ' : m[2] === 'P' ? 'more than ' : ''}${parseInt(m[3], 10)} m/ft`;
  if ((m = /^(FEW|SCT|BKN|OVC|VV)(\d{3})(CB|TCU)?$/.exec(t))) {
    const alt = (parseInt(m[2], 10) * 100).toLocaleString();
    if (m[1] === 'VV') return `Vertical visibility ${alt} ft`;
    const type = m[3] === 'CB' ? ' (cumulonimbus)' : m[3] === 'TCU' ? ' (towering cumulus)' : '';
    return `${CLOUD_COVER[m[1]]} at ${alt} ft${type}`;
  }
  if ((m = /^(M)?(\d{2})\/(M)?(\d{2})$/.exec(t))) return `Temperature ${(m[1] ? '-' : '') + parseInt(m[2], 10)}°C, dew point ${(m[3] ? '-' : '') + parseInt(m[4], 10)}°C`;
  if ((m = /^(M)?(\d{2})\/+$/.exec(t))) return `Temperature ${(m[1] ? '-' : '') + parseInt(m[2], 10)}°C, dew point not reported`;
  if ((m = /^Q(\d{3,4})$/.exec(t))) return `Altimeter (QNH) ${parseInt(m[1], 10)} hPa`;
  if ((m = /^A(\d{4})$/.exec(t))) return `Altimeter ${(parseInt(m[1], 10) / 100).toFixed(2)} inHg`;
  if ((m = /^RE(.+)$/.exec(t))) return `Recent ${describeWx(m[1]) || m[1]}`;
  if (/^WS/.test(t)) return 'Wind shear';
  return describeWx(t) || '—';
}

function decodeMetar(raw) {
  if (!raw) return [];
  const rows = [];
  let stationSeen = false, inRmk = false;
  for (const t of raw.trim().split(/\s+/)) {
    if (inRmk) { rows.push([t, '(remark)']); continue; }
    let d;
    switch (t) {
      case 'METAR': d = 'Routine aerodrome weather report'; break;
      case 'SPECI': d = 'Special (unscheduled) report'; break;
      case 'COR': d = 'Corrected report'; break;
      case 'AUTO': d = 'Automated report (no human observer)'; break;
      case 'CAVOK': d = 'Ceiling & visibility OK — vis ≥10 km, no cloud below 5000 ft / no CB, no significant weather'; break;
      case 'NOSIG': d = 'No significant change expected in the next 2 hours'; break;
      case 'BECMG': d = 'Becoming — a lasting change is expected'; break;
      case 'TEMPO': d = 'Temporary fluctuations expected'; break;
      case 'NSC': d = 'No significant cloud'; break;
      case 'NCD': d = 'No cloud detected (automatic station)'; break;
      case 'SKC': case 'CLR': d = 'Sky clear'; break;
      case 'NSW': d = 'No significant weather'; break;
      case 'RMK': d = 'Remarks follow'; inRmk = true; break;
      default: d = describeMetarToken(t, !stationSeen);
    }
    if (!stationSeen && /^[A-Z]{4}$/.test(t) && !METAR_KEYWORDS.has(t)) stationSeen = true;
    rows.push([t, d || '—']);
  }
  return rows;
}

function metarPopup(m) {
  const color = FLT_CAT_COLORS[m.fltCat] || '#94a3b8';
  const rows = [];
  if (m.wspd != null) {
    const wind = m.wspd === 0 ? 'calm'
      : `${m.wdir == null || m.wdir === 'VRB' ? 'VRB' : m.wdir + '°'} @ ${m.wspd} kt${m.wgst ? ' G' + m.wgst : ''}`;
    rows.push(['Wind', wind]);
  }
  if (m.visib != null) rows.push(['Visibility', `${m.visib} sm`]);
  if (m.temp != null) rows.push(['Temp / dew', `${Math.round(m.temp)}° / ${m.dewp != null ? Math.round(m.dewp) + '°' : '—'} C`]);
  if (m.altim != null) rows.push(['Altimeter', `${Math.round(m.altim)} hPa · ${(m.altim / 33.8639).toFixed(2)} inHg`]);
  const body = rows.map(([k, v]) => `<tr><td class="muted">${k}</td><td>${v}</td></tr>`).join('');
  const decoded = decodeMetar(m.raw);
  const decodeTable = decoded.length
    ? `<div class="metar-decode-h muted">Decoded report</div>
       <table class="metar-decode"><tbody>${decoded.map(([tok, desc]) =>
         `<tr><td class="mt-tok">${esc(tok)}</td><td>${esc(desc)}</td></tr>`).join('')}</tbody></table>`
    : '';
  return `<div class="metar-pop">
    <div class="arr-title">${esc(m.id)}${m.name ? ` · ${esc(m.name)}` : ''}</div>
    <div><span class="fltcat" style="background:${color}">${esc(m.fltCat) || '—'}</span></div>
    <table class="arr-table"><tbody>${body}</tbody></table>
    ${m.raw ? `<div class="metar-raw">${esc(m.raw)}</div>` : ''}
    ${decodeTable}
  </div>`;
}

// `announce` surfaces failures as a toast (on toggle), so the layer never just
// silently does nothing — METAR comes from aviationweather.gov, which can be
// unreachable or block a server's IP.
async function loadMetar(announce = false) {
  if (!state.metarOn) return;
  const b = map.getBounds();
  const token = ++metarLoadToken;
  let res, data;
  try {
    const p = new URLSearchParams({ s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() });
    res = await fetch(`/api/avwx/metar?${p}`);
    data = await res.json().catch(() => ({}));
  } catch {
    if (announce) toast({ kind: 'test', title: 'METAR unavailable', message: 'Could not reach the server.' });
    return;
  }
  if (token !== metarLoadToken || !state.metarOn) return;
  if (!res.ok || data.error) {
    if (announce) toast({ kind: 'test', title: 'METAR unavailable', message: data.error || `error ${res.status} from aviationweather.gov` });
    return;
  }
  metarLayer.clearLayers();
  const stations = data.stations || [];
  for (const m of stations) {
    dotMarker([m.lat, m.lon], {
      radius: 6, color: '#0b1220', weight: 1, fillColor: FLT_CAT_COLORS[m.fltCat] || '#94a3b8', fillOpacity: 0.95, interactive: true
    }).bindPopup(metarPopup(m), { maxWidth: 340, maxHeight: 360 }).bindTooltip(m.id, { direction: 'top' }).addTo(metarLayer);
  }
  if (announce && !stations.length) toast({ kind: 'test', title: 'METAR', message: 'No stations reporting in this view — try zooming out or panning over an airport.' });
}
$('#metar-toggle').addEventListener('change', (e) => {
  state.metarOn = e.target.checked;
  if (state.metarOn) { metarLayer.addTo(map); loadMetar(true); }
  else { map.removeLayer(metarLayer); metarLayer.clearLayers(); }
  refreshLayersBtn();
});
map.on('moveend', () => { if (state.metarOn) loadMetar(false); });

// ----------------------------------------------------------------- time-zone layer
// Nautical/theoretical UTC time-zone bands: a boundary line every 15° of
// longitude (= 1 hour), with a label per band showing the UTC offset and the
// current clock time there. These are the idealised 15° bands — real zones
// follow political borders and DST — so it's a rough guide, labelled as such.
const tzLineLayer = L.layerGroup();   // the static meridian boundaries
const tzLabelLayer = L.layerGroup();  // offset/time labels, repositioned on pan
const tzLayer = L.layerGroup([tzLineLayer, tzLabelLayer]);

function buildTzLines() {
  tzLineLayer.clearLayers();
  // boundaries sit halfway between band centres: …,-7.5, 7.5, 22.5,… and ±180
  for (let b = -180; b <= 180; b += 15) {
    const lon = b === -180 || b === 180 ? b : b - 7.5;
    const dateLine = Math.abs(lon) > 179;
    L.polyline([[-85, lon], [85, lon]], {
      color: dateLine ? '#f59e0b' : '#38bdf8',
      weight: dateLine ? 1.6 : 1,
      opacity: dateLine ? 0.6 : 0.3,
      dashArray: '3 7', interactive: false
    }).addTo(tzLineLayer);
  }
}

function tzOffsetLabel(off) {
  const sign = off > 0 ? '+' : off < 0 ? '−' : '±';
  return `UTC${sign}${Math.abs(off)}`;
}
function rebuildTzLabels() {
  tzLabelLayer.clearLayers();
  const b = map.getBounds();
  const labelLat = b.getNorth() - (b.getNorth() - b.getSouth()) * 0.14; // below the top edge, clear of the toolbar
  const utcNow = Date.now() + new Date().getTimezoneOffset() * 60000;
  const west = b.getWest(), east = b.getEast();
  for (let lon = -180; lon <= 180; lon += 15) {
    if (lon < west - 7.5 || lon > east + 7.5) continue; // only what's in view
    const off = Math.round(lon / 15);
    const t = new Date(utcNow + off * 3600000);
    const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    L.marker([labelLat, lon], {
      interactive: false,
      icon: L.divIcon({ className: 'tz-label', html: `<b>${tzOffsetLabel(off)}</b><span>${hhmm}</span>`, iconSize: [54, 30], iconAnchor: [27, 0] })
    }).addTo(tzLabelLayer);
  }
}
let tzClock = null;
$('#tz-toggle').addEventListener('change', (e) => {
  state.tzOn = e.target.checked;
  if (state.tzOn) {
    buildTzLines();
    rebuildTzLabels();
    tzLayer.addTo(map);
    if (tzClock) clearInterval(tzClock);
    tzClock = setInterval(() => { if (state.tzOn) rebuildTzLabels(); }, 30000); // keep the clocks fresh
  } else {
    map.removeLayer(tzLayer);
    if (tzClock) { clearInterval(tzClock); tzClock = null; }
  }
  refreshLayersBtn();
});
map.on('moveend', () => { if (state.tzOn) rebuildTzLabels(); });

// ----------------------------------------------------------------- day/night terminator
// Faithful port of the Leaflet.Terminator algorithm (MIT): shade the night side.
const terminatorLayer = L.layerGroup();
let terminatorTimer = null;
const DEG = Math.PI / 180;
function termJulian(date) { return date.getTime() / 86400000 + 2440587.5; }
function termGMST(jd) { return (18.697374558 + 24.06570982441908 * (jd - 2451545.0)) % 24; } // hours
function termSunEcliptic(jd) {
  const n = jd - 2451545.0;
  const L = (280.460 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * DEG;
  return (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG; // lambda (rad)
}
function termSunEquatorial(lambda, jd) {
  const ob = (23.439 - 0.0000004 * (jd - 2451545.0)) * DEG;
  const alpha = Math.atan2(Math.cos(ob) * Math.sin(lambda), Math.cos(lambda)) / DEG; // deg
  const delta = Math.asin(Math.sin(ob) * Math.sin(lambda)) / DEG; // deg
  return { alpha, delta };
}
function terminatorLatLngs(date = new Date()) {
  const jd = termJulian(date), gst = termGMST(jd);
  const sun = termSunEquatorial(termSunEcliptic(jd), jd);
  const pts = [];
  for (let i = 0; i <= 720; i++) {
    const lng = -360 + i;
    const ha = ((gst + lng / 15) * 15 - sun.alpha); // hour angle, deg
    const lat = Math.atan(-Math.cos(ha * DEG) / Math.tan(sun.delta * DEG)) / DEG;
    pts.push([lat, lng]);
  }
  const pole = sun.delta < 0 ? 90 : -90; // close toward the dark pole
  pts.unshift([pole, -360]); pts.push([pole, 360]);
  return pts;
}
function drawTerminator() {
  terminatorLayer.clearLayers();
  L.polygon(terminatorLatLngs(), { stroke: false, fillColor: '#0b1020', fillOpacity: 0.32, interactive: false, className: 'terminator' }).addTo(terminatorLayer);
}
$('#terminator-toggle').addEventListener('change', (e) => {
  state.terminatorOn = e.target.checked;
  if (state.terminatorOn) {
    drawTerminator();
    terminatorLayer.addTo(map);
    if (terminatorTimer) clearInterval(terminatorTimer);
    terminatorTimer = setInterval(() => { if (state.terminatorOn) drawTerminator(); }, 120000);
  } else {
    map.removeLayer(terminatorLayer);
    if (terminatorTimer) { clearInterval(terminatorTimer); terminatorTimer = null; }
  }
  refreshLayersBtn();
});

// ----------------------------------------------------------------- measure tool
// Shared with the other modes (js/shared/maptools.js): click points for the distance
// and bearing, right-click to start over.
let measureTool = null;
$('#measure-toggle').addEventListener('change', async (e) => {
  state.measureOn = e.target.checked;
  measureTool ||= (await sharedTools).createMeasure(map);
  measureTool.set(state.measureOn && e.target.checked);
  refreshLayersBtn();
});


const freqLayer = L.layerGroup();
let freqLoadToken = 0;

const freqIcon = L.divIcon({
  className: 'freq-icon',
  html: '<div class="freq-pin">📻</div>',
  iconSize: [20, 20],
  iconAnchor: [10, 10]
});

// group frequencies by type and format the popup
function freqPopup(ap) {
  const ORDER = ['TWR', 'GND', 'APP', 'DEP', 'ATIS', 'CTAF', 'UNICOM', 'AFIS', 'CLD', 'A/D'];
  const rank = (t) => {
    const i = ORDER.indexOf((t || '').toUpperCase());
    return i < 0 ? ORDER.length : i;
  };
  const list = [...ap.freqs].sort((a, b) => rank(a.type) - rank(b.type));
  const rows = list
    .map((f) => `<tr><td class="ft">${esc(f.type || '')}</td><td>${esc(f.mhz)}</td><td class="fd">${esc(f.description || '')}</td></tr>`)
    .join('');
  const where = esc([ap.municipality, ap.country].filter(Boolean).join(', '));
  const atc = /^[A-Za-z0-9]{3,4}$/.test(ap.ident || '')
    ? `<div class="freq-atc"><a href="https://www.liveatc.net/search/?icao=${encodeURIComponent(ap.ident)}" target="_blank" rel="noopener">🎧 Listen on LiveATC</a></div>`
    : '';
  return `<div class="freq-pop"><div class="freq-h"><b>${esc(ap.ident)}</b> ${esc(ap.name || '')}<div class="muted">${where}</div></div>
    <table class="freq-tbl">${rows}</table>${atc}</div>`;
}

async function loadFrequencies() {
  if (!state.freqOn) return;
  const b = map.getBounds();
  const token = ++freqLoadToken;
  try {
    const params = new URLSearchParams({
      n: b.getNorth(), s: b.getSouth(), e: b.getEast(), w: b.getWest()
    });
    const { airports } = await (await fetch(`/api/frequencies?${params}`)).json();
    if (token !== freqLoadToken || !state.freqOn) return; // superseded by a newer pan/zoom
    freqLayer.clearLayers();
    for (const ap of airports || []) {
      L.marker([ap.lat, ap.lon], { icon: freqIcon, interactive: true })
        .bindPopup(freqPopup(ap), { maxWidth: 320 })
        .addTo(freqLayer);
    }
  } catch { /* ignore */ }
}

$('#freq-toggle').addEventListener('change', async (e) => {
  state.freqOn = e.target.checked;
  if (state.freqOn) {
    const meta = await (await fetch('/api/frequencies/meta')).json();
    if (!meta.count) {
      e.target.checked = false;
      state.freqOn = false;
      toast({ kind: 'test', title: 'No frequency data yet', message: 'Download it first: Settings → Communication frequencies.' });
      return;
    }
    freqLayer.addTo(map);
    loadFrequencies();
  } else {
    map.removeLayer(freqLayer);
    freqLayer.clearLayers();
  }
});
map.on('moveend', () => { if (state.freqOn) loadFrequencies(); });

// ----------------------------------------------------------------- reception source
// How the position was picked up (colours roughly match tar1090's source legend).
const SOURCE_INFO = {
  adsb:  { label: 'ADS-B',  color: '#22c55e' },
  uat:   { label: 'UAT',    color: '#10b981' },
  adsr:  { label: 'ADS-R',  color: '#84cc16' },
  tisb:  { label: 'TIS-B',  color: '#a855f7' },
  mlat:  { label: 'MLAT',   color: '#eab308' },
  modes: { label: 'Mode-S', color: '#38bdf8' },
  adsc:  { label: 'ADS-C',  color: '#14b8a6' },
  other: { label: 'Other',  color: '#64748b' }
};
const sourceColor = (s) => (SOURCE_INFO[s] || SOURCE_INFO.other).color;
const sourceLabel = (s) => (SOURCE_INFO[s] || SOURCE_INFO.other).label;

// ISO 3166-1 alpha-2 country code -> bundled SVG flag (renders everywhere,
// including Windows, unlike flag emoji).
function flagHtml(code) {
  if (!code || code.length !== 2) return '';
  const c = code.toLowerCase();
  return `<span class="fi fi-${c} acflag" title="${code}"></span> `;
}
// Airline logo chip for a callsign (shown in front of labels / list / detail when
// the Airhex logo feature is on). The callsign's 3-letter ICAO airline prefix keys
// it; private/GA callsigns (not AAA1-shaped) and non-airline codes get nothing. The
// <img> 404s silently for unknown logos — a delegated error handler hides those.
function airlineLogoHtml(flight) {
  if (!state.config?.airlineLogos?.enabled) return '';
  const m = /^([A-Z]{3})\d/.exec(String(flight || '').toUpperCase());
  if (!m) return '';
  const v = state.config?.airlineLogos?.v || '';
  return `<img class="airline-logo" src="/api/airline-logo/${m[1]}?v=${encodeURIComponent(v)}" alt="" />`;
}
// A missing logo 404s; hide that <img> so no broken-image icon shows. One capturing
// listener (error events don't bubble) covers every logo img, present and future —
// no inline onerror (which the CSP would block).
document.addEventListener('error', (e) => {
  const t = e.target;
  if (!t || t.tagName !== 'IMG') return;
  if (t.classList.contains('airline-logo')) t.classList.add('no-logo');
  else if (t.classList.contains('kio-news-img')) t.style.visibility = 'hidden';
}, true);

// Reception-source filter: which sources are shown (default: all).
state.sourceEnabled = new Set(Object.keys(SOURCE_INFO));

(function buildSourceMenu() {
  const menu = $('#source-menu');
  menu.innerHTML =
    Object.entries(SOURCE_INFO)
      .map(
        ([k, v]) =>
          `<label class="menu-item"><input type="checkbox" data-src="${k}" checked>
             <span><span class="leg-dot" style="background:${v.color}"></span> ${v.label}</span></label>`
      )
      .join('') +
    `<div class="menu-actions"><button id="src-all">All</button><button id="src-none">None</button></div>`;

  function syncFromMenu() {
    state.sourceEnabled = new Set(
      [...menu.querySelectorAll('input[data-src]')].filter((c) => c.checked).map((c) => c.dataset.src)
    );
    $('#source-btn').classList.toggle('has-active', state.sourceEnabled.size < Object.keys(SOURCE_INFO).length);
    renderAircraft();
  }
  menu.querySelectorAll('input[data-src]').forEach((c) => c.addEventListener('change', syncFromMenu));
  $('#src-all').addEventListener('click', () => {
    menu.querySelectorAll('input[data-src]').forEach((c) => (c.checked = true));
    syncFromMenu();
  });
  $('#src-none').addEventListener('click', () => {
    menu.querySelectorAll('input[data-src]').forEach((c) => (c.checked = false));
    syncFromMenu();
  });
})();

$('#source-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  $('#source-menu').classList.toggle('hidden');
});

// ----------------------------------------------------------------- plane icons
const CLASS_COLORS = {
  airline: '#38bdf8',
  military: '#4ade80',
  private: '#facc15',
  business: '#c084fc',
  helicopter: '#fb923c',
  glider: '#5eead4',
  drone: '#f472b6',
  emergency: '#ef4444',
  other: '#94a3b8',
  unknown: '#64748b'
};

// Distinct silhouettes per aircraft kind. All drawn nose-up in a 26×26 box and
// rotated by ground track. Helicopters get a rotor cross; light/GA get straight
// wings; jets swept wings with their engine pods (two for airliners and widebody
// twins, four for 747/A380/A340-class heavies); military a delta; etc.
const SHAPES = {
  airliner:
    'M13 1.4 C14.1 1.4 14.4 3 14.4 4.5 L14.4 10 L23.8 15.4 L23.8 17.4 L14.4 14.8 L14.2 20.4 L17.6 22.9 L17.6 24.5 L13 23.5 L8.4 24.5 L8.4 22.9 L11.8 20.4 L11.6 14.8 L2.2 17.4 L2.2 15.4 L11.6 10 L11.6 4.5 C11.6 3 11.9 1.4 13 1.4 Z',
  // straight wings + straight tailplane = light / general-aviation
  light:
    'M13 3 L13.9 10 L23 11.3 L23 12.7 L13.9 12 L13.7 18 L16.6 20.4 L16.6 21.6 L13 20.6 L9.4 21.6 L9.4 20.4 L12.3 18 L12.1 12 L3 12.7 L3 11.3 L12.1 10 Z',
  // strong delta = military / fast jet
  military:
    'M13 1.5 L14 12 L22.5 21 L22.5 22.4 L13.6 18.4 L13.4 22 L15.4 24.4 L15.4 25.4 L13 24.2 L10.6 25.4 L10.6 24.4 L12.6 22 L12.4 18.4 L3.5 22.4 L3.5 21 L12 12 Z',
  // heavy: wider body and longer span than the airliner (heavy4 shares this outline)
  heavy:
    'M13 0.8 C14.3 0.8 14.7 2.4 14.7 4 L14.7 9.4 L25.2 16 L25.2 17.8 L14.7 14.6 L14.4 20.6 L18.4 23.3 L18.4 24.9 L13 23.8 L7.6 24.9 L7.6 23.3 L11.6 20.6 L11.3 14.6 L0.8 17.8 L0.8 16 L11.3 9.4 L11.3 4 C11.3 2.4 11.7 0.8 13 0.8 Z',
  glider:
    'M13 4 L13.7 11 L24 12 L24 13 L13.7 12.6 L13.5 19 L15.5 21 L15.5 22 L13 21.2 L10.5 22 L10.5 21 L12.5 19 L12.3 12.6 L2 13 L2 12 L12.3 11 Z'
};
SHAPES.heavy4 = SHAPES.heavy;
// Engine pods hung under the wing (drawn first, so the wing covers their back
// half), sticking out ahead of the leading edge:
// [centre x, top y, width, length].
const ENGINES = {
  airliner: [[7.4, 9.0, 2.5, 5], [18.6, 9.0, 2.5, 5]],
  heavy: [[7.2, 9.3, 2.6, 5.2], [18.8, 9.3, 2.6, 5.2]],
  heavy4: [[8.5, 7.8, 2.2, 4.6], [4.6, 10.3, 2.2, 4.6], [17.5, 7.8, 2.2, 4.6], [21.4, 10.3, 2.2, 4.6]]
};

function planeSvg(kind, color, track, onGround) {
  const rot = track ?? 0;
  const stroke = `stroke="#0b1220" stroke-width="0.8"`;
  let shape;
  if (onGround) {
    shape = `<circle cx="13" cy="13" r="5" fill="${color}" stroke="#0b1220" stroke-width="1.2"/>`;
  } else if (kind === 'heli') {
    // body + tail boom + main rotor cross + tail rotor
    shape = `<g transform="rotate(${rot} 13 13)">
      <rect x="12.3" y="12.5" width="1.4" height="11" rx="0.6" fill="${color}" ${stroke}/>
      <circle cx="13" cy="13" r="3.2" fill="${color}" ${stroke}/>
      <rect x="3.5" y="12.3" width="19" height="1.4" rx="0.7" fill="${color}"/>
      <rect x="12.3" y="3.5" width="1.4" height="19" rx="0.7" fill="${color}"/>
      <rect x="9.5" y="22.6" width="7" height="1.3" rx="0.6" fill="${color}"/>
    </g>`;
  } else if (kind === 'balloon') {
    shape = `<g><circle cx="13" cy="11" r="7" fill="${color}" ${stroke}/><rect x="11" y="18" width="4" height="4" rx="1" fill="${color}" ${stroke}/></g>`;
  } else if (kind === 'drone') {
    shape = `<g transform="rotate(${rot} 13 13)"><circle cx="6" cy="6" r="3" fill="${color}"/><circle cx="20" cy="6" r="3" fill="${color}"/><circle cx="6" cy="20" r="3" fill="${color}"/><circle cx="20" cy="20" r="3" fill="${color}"/><rect x="5" y="11.5" width="16" height="3" rx="1.5" fill="${color}"/><rect x="11.5" y="5" width="3" height="16" rx="1.5" fill="${color}"/></g>`;
  } else {
    const k = SHAPES[kind] ? kind : 'airliner';
    const pods = (ENGINES[k] || []).map(([x, y, w, h]) =>
      `<rect x="${x - w / 2}" y="${y}" width="${w}" height="${h}" rx="${w / 2}" fill="${color}" ${stroke}/>`).join('');
    shape = `<g transform="rotate(${rot} 13 13)">${pods}<path fill="${color}" ${stroke} d="${SHAPES[k]}"/></g>`;
  }
  return `<svg width="26" height="26" viewBox="0 0 26 26" xmlns="http://www.w3.org/2000/svg">${shape}</svg>`;
}

const markers = new Map(); // hex -> { marker, trail }

// Selected-aircraft trail. Accumulated from the live snapshots (recent tail) and
// seeded with the full history from the detail endpoint, keyed by timestamp so it
// never shortens while the plane is tracked. Gaps (long time jumps between
// consecutive points) are drawn as dashed connectors so signal loss is visible.
const selTrailLayer = L.layerGroup().addTo(map);
let selTrailHex = null;
let selTrailPoints = new Map(); // ts -> [lat, lon, alt, ts]
const TRAIL_GAP_MS = 20000; // a jump larger than this between points = a gap

function clearSelTrail() {
  selTrailLayer.clearLayers();
  selTrailPoints = new Map();
  selTrailHex = null;
  refreshTrackHud();
}

function mergeSelTrail(points) {
  for (const p of points || []) {
    if (Array.isArray(p) && p.length >= 4 && p[3] != null && !selTrailPoints.has(p[3])) {
      selTrailPoints.set(p[3], p);
    }
  }
}

// Seed the selected trail with the full history returned by the detail endpoint.
function seedSelTrail(hex, fullTrail) {
  if (hex !== state.selected) return;
  if (selTrailHex !== hex) { clearSelTrail(); selTrailHex = hex; }
  mergeSelTrail(fullTrail);
  const ac = state.aircraft.get(hex);
  if (ac) drawSelTrail();
}

// ---- altitude-graded track colouring (shared by the live selected trail and the
// historical tracks). Aviation convention: low altitude = warm, high = cool.
const ALT_MAX = 40000; // ft — top of the colour scale
function altColor(alt) {
  if (alt == null) return '#9aa7bd';
  const a = Math.max(0, Math.min(ALT_MAX, alt));
  return `hsl(${Math.round((a / ALT_MAX) * 280)}, 85%, 55%)`;
}
const altBand = (alt) => (alt == null ? -1 : Math.round(Math.max(0, Math.min(ALT_MAX, alt)) / ALT_MAX * 24));
const ALT_GRADIENT = (() => {
  const s = [];
  for (let i = 0; i <= 10; i++) s.push(`${altColor((i / 10) * ALT_MAX)} ${i * 10}%`);
  return `linear-gradient(to right, ${s.join(',')})`;
})();

// Draw `pts` ([lat,lon,alt,ts]) into `layer`, one polyline per altitude band so
// the path reads as a smooth gradient without thousands of layers. A time gap
// becomes a dashed amber connector with end dots.
function drawAltTrack(layer, pts, weight) {
  const P = pts.filter((p) => p[0] != null && p[1] != null);
  if (!P.length) return;
  let seg = [[P[0][0], P[0][1]]], band = altBand(P[0][2]), segAlt = P[0][2];
  const flush = () => { if (seg.length >= 2) L.polyline(seg, { color: altColor(segAlt), weight, opacity: 0.9 }).addTo(layer); };
  for (let i = 1; i < P.length; i++) {
    if (P[i][3] - P[i - 1][3] > TRAIL_GAP_MS) {
      flush();
      const a = [P[i - 1][0], P[i - 1][1]], b = [P[i][0], P[i][1]];
      L.polyline([a, b], { color: '#fbbf24', weight: 2, opacity: 0.85, dashArray: '3 8' })
        .bindTooltip('Signal gap', { sticky: true }).addTo(layer);
      dotMarker(a, { radius: 3, color: '#fbbf24', weight: 1.5, fillColor: '#1b2238', fillOpacity: 1 }).addTo(layer);
      dotMarker(b, { radius: 3, color: '#fbbf24', weight: 1.5, fillColor: '#1b2238', fillOpacity: 1 }).addTo(layer);
      seg = [[P[i][0], P[i][1]]]; band = altBand(P[i][2]); segAlt = P[i][2];
    } else {
      seg.push([P[i][0], P[i][1]]);
      const b = altBand(P[i][2]);
      if (b !== band) { flush(); seg = [[P[i][0], P[i][1]]]; band = b; segAlt = P[i][2]; }
    }
  }
  flush();
}

// The live selected trail, coloured by altitude.
function drawSelTrail() {
  selTrailLayer.clearLayers();
  const pts = [...selTrailPoints.values()].sort((a, b) => a[3] - b[3]);
  if (pts.length >= 1) drawAltTrack(selTrailLayer, pts, 2.5);
  refreshTrackHud();
}

// "Trails for all aircraft" layer: every plane's recent trail (the tail the live
// feed already carries), thinner than the selected trail and drawn on one shared
// canvas so dozens of them stay cheap. A plane's trail is only rebuilt when it
// gained a point; signal gaps just break the line (no markers, to limit clutter).
const allTrailsRenderer = L.canvas({ padding: 0.3 });
function drawAllTrail(entry, ac) {
  const P = (ac.trail || []).filter((p) => p && p[0] != null && p[1] != null);
  const key = P.length ? `${P.length}:${P[P.length - 1][3]}` : '';
  if (entry.trail && entry.trailKey === key) return;
  if (entry.trail) map.removeLayer(entry.trail);
  entry.trail = null; entry.trailKey = key;
  if (P.length < 2) return;
  const group = L.layerGroup();
  const opts = (alt) => ({ renderer: allTrailsRenderer, color: altColor(alt), weight: 1.6, opacity: 0.75, interactive: false });
  let seg = [[P[0][0], P[0][1]]], band = altBand(P[0][2]), segAlt = P[0][2];
  const flush = () => { if (seg.length >= 2) L.polyline(seg, opts(segAlt)).addTo(group); };
  for (let i = 1; i < P.length; i++) {
    const pt = [P[i][0], P[i][1]];
    if (P[i][3] - P[i - 1][3] > TRAIL_GAP_MS) { flush(); seg = [pt]; band = altBand(P[i][2]); segAlt = P[i][2]; continue; }
    seg.push(pt);
    const b = altBand(P[i][2]);
    if (b !== band) { flush(); seg = [pt]; band = b; segAlt = P[i][2]; }
  }
  flush();
  entry.trail = group.addTo(map);
}
function removeAllTrail(entry) {
  if (entry.trail) map.removeLayer(entry.trail);
  entry.trail = null; entry.trailKey = '';
}
function clearAllTrails() { for (const entry of markers.values()) removeAllTrail(entry); }

// Historical track: the recorded path of a *past* sighting session, drawn when
// the user clicks a date in the "seen before" list. Its own layer + style so it's
// clearly distinct from the live trail. Only one shown at a time.
const histTrackLayer = L.layerGroup().addTo(map);
const scrubLayer = L.layerGroup().addTo(map); // the moving scrubber marker
let histTrackKey = null;   // `${hex}:${from}` currently shown, or null
let histTrackPts = [];     // raw track objects {lat,lon,alt,ts,gs} for the scrubber

function clearHistTrack() {
  histTrackLayer.clearLayers();
  histTrackPts = [];
  histTrackKey = null;
  hideTrackScrub();
  refreshTrackHud();
  $$('#d-history .hist-line.active').forEach((r) => r.classList.remove('active'));
  if (typeof clearFlightTracks === 'function') clearFlightTracks();
}

async function toggleHistTrack(hex, from, to, row) {
  const key = `${hex}:${from}`;
  if (histTrackKey === key) { clearHistTrack(); return; } // clicking the active date hides it
  clearHistTrack();
  row.classList.add('active');
  try {
    const r = await fetch(`/api/aircraft/${hex}/track?from=${from}&to=${to}`);
    if (state.selected !== hex) return;
    if (!r.ok) { row.classList.remove('active'); return; }
    const { track } = await r.json();
    const pts = (track || []).filter((p) => p.lat != null && p.lon != null);
    if (pts.length < 2) {
      row.classList.remove('active');
      toast({ kind: 'test', title: 'Historical track',
        message: 'No recorded track for this session — it is older than the replay retention window (see Settings).' });
      return;
    }
    histTrackKey = key;
    drawHistTrack(pts);
  } catch { row.classList.remove('active'); }
}

function drawHistTrack(track) {
  histTrackLayer.clearLayers();
  histTrackPts = track.filter((p) => p.lat != null && p.lon != null);
  const pts = histTrackPts.map((p) => [p.lat, p.lon, p.alt, p.ts]);
  if (!pts.length) return;
  drawAltTrack(histTrackLayer, pts, 3.5); // coloured by altitude
  const start = pts[0], end = pts[pts.length - 1];
  dotMarker([start[0], start[1]], { radius: 5, color: '#22c55e', weight: 2, fillColor: '#0a1024', fillOpacity: 1, interactive: true })
    .bindTooltip(`Track start · ${fmt.dateTime(start[3])}`).addTo(histTrackLayer);
  dotMarker([end[0], end[1]], { radius: 5, color: '#ef4444', weight: 2, fillColor: '#0a1024', fillOpacity: 1, interactive: true })
    .bindTooltip(`Track end · ${fmt.dateTime(end[3])}`).addTo(histTrackLayer);
  // Stop following the live plane so the fit doesn't get yanked away, then frame it.
  state.follow = false; $('#d-follow').classList.remove('active');
  if (state.autoFollow) { state.autoFollow = false; $('#autofollow-btn').classList.remove('active'); }
  if (!$('#tab-map').classList.contains('active')) $('#tabs button[data-tab="map"]').click();
  setTimeout(() => map.fitBounds(L.latLngBounds(pts.map((p) => [p[0], p[1]])), { padding: [40, 40], maxZoom: 11 }), 60);
  showTrackScrub();
  refreshTrackHud();
}

// ---- altitude legend + historical-track time scrubber (one bottom-of-map HUD)
// The legend shows whenever any trail is drawn; the scrubber only for a
// historical track (it has a fixed, finite set of timestamped points).
function refreshTrackHud() {
  const hud = $('#track-hud');
  const hasHist = histTrackLayer.getLayers().length > 0;
  const hasSel = selTrailLayer.getLayers().length > 0 || state.showAllTrails;
  if (!hasHist && !hasSel) { hud.classList.add('hidden'); return; }
  $('#hud-bar').style.background = ALT_GRADIENT;
  $('#hud-hi').textContent = state.units === 'metric' ? `${Math.round(ALT_MAX * 0.3048 / 100) / 10} km` : `${ALT_MAX / 1000}k ft`;
  $('#hud-lo').textContent = 'grd';
  hud.classList.toggle('has-scrub', hasHist);
  hud.classList.remove('hidden');
  placeTrackHud();
}
// On narrow screens the detail panel is a bottom sheet sitting right where the
// HUD lives (and the HUD is stacked above it). Lift the HUD to just above the
// sheet instead of drawing it over the aircraft details.
function placeTrackHud() {
  const hud = $('#track-hud');
  const detail = $('#detail');
  hud.style.bottom = '';
  if (hud.classList.contains('hidden') || detail.classList.contains('hidden')) return;
  const d = detail.getBoundingClientRect();
  const h = hud.getBoundingClientRect();
  const box = $('#tab-map').getBoundingClientRect();
  const overlapsX = d.left < h.right && d.right > h.left;
  const isBottomSheet = d.top > box.top + box.height * 0.3; // desktop panel runs full height
  if (overlapsX && isBottomSheet) hud.style.bottom = `${Math.round(box.bottom - d.top + 8)}px`;
}
new ResizeObserver(placeTrackHud).observe($('#detail'));
window.addEventListener('resize', placeTrackHud);
function showTrackScrub() {
  const slider = $('#scrub-range');
  if (histTrackPts.length < 2) return;
  slider.max = histTrackPts.length - 1;
  slider.value = histTrackPts.length - 1; // start at the latest point
  updateTrackScrub(histTrackPts.length - 1);
}
function updateTrackScrub(idx) {
  scrubLayer.clearLayers();
  const p = histTrackPts[idx];
  if (!p) return;
  dotMarker([p.lat, p.lon], { radius: 7, color: '#fff', weight: 2, fillColor: altColor(p.alt), fillOpacity: 1 })
    .addTo(scrubLayer);
  const parts = [fmt.dateTime(p.ts), fmt.alt(p.alt)];
  if (p.gs != null) parts.push(fmt.spd(p.gs));
  $('#scrub-readout').textContent = parts.join(' · ');
}
function hideTrackScrub() { scrubLayer.clearLayers(); $('#scrub-readout').textContent = ''; }
$('#scrub-range').addEventListener('input', (e) => updateTrackScrub(+e.target.value));

// Delegated click handler for the "seen before" rows (attached once).
$('#d-history').addEventListener('click', (e) => {
  const row = e.target.closest('.hist-line[data-from]');
  if (!row || !state.selected) return;
  toggleHistTrack(state.selected, +row.dataset.from, +row.dataset.to, row);
});

function classifiedVisible(ac) {
  if (state.filter !== 'all') {
    if (state.filter === 'emergency' && !ac.emergency) return false;
    if (state.filter !== 'emergency' && ac.classification !== state.filter) return false;
  }
  if (state.sourceEnabled && !state.sourceEnabled.has(ac.source || 'other')) return false;
  if (state.airlineQuery) {
    const q = state.airlineQuery.toLowerCase();
    const hay = `${ac.airline || ''} ${ac.airlineCallsign || ''} ${ac.flight || ''} ${ac.operator || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

// The map + list are only visible on the Map tab. Skip the (relatively costly)
// marker/list DOM rebuild when the map isn't on screen — another tab is open or
// the browser tab is backgrounded. Live state still updates from the SSE feed;
// the view is refreshed on the way back (tab switch / visibilitychange).
function mapVisible() {
  return !document.hidden && $('#tab-map').classList.contains('active');
}

// ----------------------------------------------------------------- smooth motion
// Between feed updates — and through short reception gaps — each aircraft is
// dead-reckoned along its track at its groundspeed, and its marker GLIDES there (a
// CSS transition exactly one tick long), so planes move continuously instead of
// standing still and then "sprinting" to catch up. When a real fix arrives, the gap
// between prediction and reality is blended out at no more than ~aircraft speed, so a
// correction never looks like a sprint either. Labels use the same transition, so
// they stay glued to their plane. Toggle: Settings → Display (ui.smoothMotion).
const GLIDE_MS = 1000;    // tick and transition length while smoothing
const MAX_DR_MS = 30000;  // never extrapolate further than this past the last real fix
const SNAP_KM = 15;       // a correction bigger than this snaps (long gap / bad data)
const STALE_MS = 10000;   // no update for this long (map hidden, tab in background): start over
const motion = new Map(); // hex -> motion state (see motionUpdate)
let motionResync = false; // set on a full snapshot (stream (re)connect): place every plane afresh
const smoothOn = () => state.config?.ui?.smoothMotion !== false;

// Predicted position at time t: anchor + velocity·dt (capped at MAX_DR_MS after the
// last real fix), plus any pending correction offset that fades to zero.
function motionPredict(m, t, withOffset = true) {
  let lat = m.aLat, lon = m.aLon;
  if (m.dr) {
    const end = Math.min(t, m.rawTs + MAX_DR_MS);
    const dt = Math.max(0, end - m.aTs) / 1000;
    const d = m.gs * 0.514444 * dt; // knots → metres
    const tr = (m.trk * Math.PI) / 180;
    lat += (d * Math.cos(tr)) / 111320;
    lon += (d * Math.sin(tr)) / (111320 * Math.cos((lat * Math.PI) / 180));
  }
  if (withOffset && m.offTs) {
    const k = Math.max(0, 1 - (t - m.offTs) / m.blendMs);
    lat += m.offLat * k; lon += m.offLon * k;
  }
  return [lat, lon];
}
// Returns { m, snap }: snap = true when the marker must be put in place directly,
// without gliding there (new plane, start-over after a gap, or a too-large correction).
function motionUpdate(ac, now) {
  const fixTs = now - (Number.isFinite(ac.posAge) ? ac.posAge : 0);
  const dr = !ac.onGround && Number.isFinite(ac.gs) && ac.gs >= 40 && Number.isFinite(ac.track);
  let m = motion.get(ac.hex);
  if (!m || motionResync || now - m.updTs > STALE_MS) {
    m = { rawLat: ac.lat, rawLon: ac.lon, rawTs: fixTs, aLat: ac.lat, aLon: ac.lon, aTs: fixTs,
      gs: ac.gs || 0, trk: ac.track || 0, dr, offLat: 0, offLon: 0, offTs: 0, blendMs: 2000, updTs: now };
    motion.set(ac.hex, m);
    return { m, snap: true };
  }
  m.updTs = now;
  let snap = false;
  if (ac.lat !== m.rawLat || ac.lon !== m.rawLon) {
    // New real position: re-anchor on it, and carry the difference to where the
    // marker is shown right now as an offset that fades out (no jump).
    const [pl, pn] = motionPredict(m, now);
    Object.assign(m, { rawLat: ac.lat, rawLon: ac.lon, rawTs: fixTs, aLat: ac.lat, aLon: ac.lon, aTs: fixTs,
      gs: ac.gs || 0, trk: ac.track || 0, dr });
    const [nl, nn] = motionPredict(m, now, false);
    const offLat = pl - nl, offLon = pn - nn;
    const offKm = Math.hypot(offLat * 111.32, offLon * 111.32 * Math.cos((nl * Math.PI) / 180));
    if (offKm > SNAP_KM) { m.offTs = 0; m.offLat = 0; m.offLon = 0; snap = true; }
    else {
      m.offLat = offLat; m.offLon = offLon; m.offTs = now;
      m.blendMs = Math.min(10000, Math.max(2000, offKm * 4000)); // ≤ ~250 m/s visual correction
    }
  } else if (dr && (Math.abs((ac.gs || 0) - m.gs) > 1 || Math.abs((ac.track ?? m.trk) - m.trk) > 0.5)) {
    // Speed/heading changed without a new position: re-base the anchor on the current
    // prediction first, so the path bends instead of jumping sideways.
    const [al, an] = motionPredict(m, now, false);
    Object.assign(m, { aLat: al, aLon: an, aTs: now, gs: ac.gs || 0, trk: ac.track ?? m.trk, dr });
  } else {
    m.dr = dr;
  }
  return { m, snap };
}
function motionTick() {
  if (!smoothOn() || !mapVisible() || state.replay?.active) return;
  const t = Date.now() + GLIDE_MS; // aim where it should be when this glide finishes
  for (const [hex, entry] of markers) {
    const m = motion.get(hex);
    if (m) entry.marker.setLatLng(motionPredict(m, t));
  }
}
setInterval(motionTick, GLIDE_MS);
// Marker + label glide length follows the mode (smooth: one tick; off: a short ease).
function applyMotionMode() {
  try { map.getContainer().style.setProperty('--glide', smoothOn() ? `${GLIDE_MS / 1000}s` : '0.5s'); } catch { /* */ }
}
// The glide (CSS transition on `transform`) only applies with the .glide class. It is
// added after the marker (and its label) has been drawn in place, so a new plane — or
// one that is snapped to a new spot — just appears there instead of flying in across
// the map from wherever its element was before.
function glideOn(entry) {
  const els = () => [entry.marker.getElement(), entry.marker.getTooltip()?.getElement()].filter(Boolean);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (markers.get(entry.hex) === entry) for (const el of els()) el.classList.add('glide');
  }));
}
// Put a marker at a position directly, without gliding there.
function snapMarker(entry, latlng) {
  for (const el of [entry.marker.getElement(), entry.marker.getTooltip()?.getElement()]) el?.classList.remove('glide');
  entry.marker.setLatLng(latlng);
  glideOn(entry);
}

function renderAircraft() {
  if (!mapVisible()) return;
  // During replay we freeze the live planes and show historical frames instead;
  // keep the list updating with live data though.
  if (state.replay && state.replay.active) { renderList(); return; }
  const live = new Set();
  let visibleCount = 0;
  for (const ac of state.aircraft.values()) {
    if (ac.lat == null || ac.lon == null) continue;
    if (!classifiedVisible(ac)) continue;
    visibleCount++;
    live.add(ac.hex);
    const color = ac.emergency ? CLASS_COLORS.emergency : CLASS_COLORS[ac.classification] || CLASS_COLORS.unknown;
    const html = planeSvg(ac.iconKind || 'airliner', color, ac.track, ac.onGround);
    let entry = markers.get(ac.hex);
    const labelText = airlineLogoHtml(ac.flight) + esc(ac.flight || ac.registration || ac.hex.toUpperCase());
    const smooth = smoothOn();
    const mu = smooth ? motionUpdate(ac, Date.now()) : (motion.delete(ac.hex), null);
    if (!entry) {
      const icon = L.divIcon({ className: 'plane-icon', html, iconSize: [26, 26], iconAnchor: [13, 13] });
      const start = smooth ? motionPredict(mu.m, Date.now()) : [ac.lat, ac.lon];
      const marker = L.marker(start, { icon }).addTo(map);
      marker.on('click', () => selectAircraft(ac.hex));
      entry = { hex: ac.hex, marker, trail: null, lastHtml: html, labeled: false };
      markers.set(ac.hex, entry);
      glideOn(entry);
    } else {
      if (mu?.snap) snapMarker(entry, motionPredict(mu.m, Date.now()));
      else if (!smooth) entry.marker.setLatLng([ac.lat, ac.lon]); // smooth mode: motionTick moves it
      if (entry.lastHtml !== html) {
        entry.marker.setIcon(L.divIcon({ className: 'plane-icon', html, iconSize: [26, 26], iconAnchor: [13, 13] }));
        entry.lastHtml = html;
      }
    }
    // label
    if (state.showLabels && !entry.labeled) {
      entry.marker.bindTooltip(labelText, {
        permanent: true, direction: 'right', offset: [14, 0], className: 'plane-label'
      });
      entry.labeled = true;
      glideOn(entry); // label glides with its plane (same transition) — no lag/jitter
    } else if (!state.showLabels && entry.labeled) {
      entry.marker.unbindTooltip();
      entry.labeled = false;
    } else if (entry.labeled && entry.marker.getTooltip()?.getContent() !== labelText) {
      entry.marker.setTooltipContent(labelText);
    }
    if (state.showAllTrails && state.selected !== ac.hex) drawAllTrail(entry, ac);
    else if (entry.trail) removeAllTrail(entry);
    // selected: accumulate + draw the full trail (with visible gaps) + follow
    if (state.selected === ac.hex && !state.flightDetail) {
      if (selTrailHex !== ac.hex) { clearSelTrail(); selTrailHex = ac.hex; }
      mergeSelTrail(ac.trail);
      drawSelTrail();
      if (state.follow) map.panTo(centerShowing([ac.lat, ac.lon]), { animate: true });
      updateDetailLive(ac);
    }
  }
  motionResync = false;
  // remove stale markers
  for (const [hex, entry] of markers) {
    if (!live.has(hex)) {
      map.removeLayer(entry.marker);
      removeAllTrail(entry);
      markers.delete(hex);
      motion.delete(hex);
    }
  }
  // the selected plane's trail persists until it actually leaves the map
  // (expires from tracking) — keep it across brief signal gaps.
  if (selTrailHex && !state.aircraft.has(selTrailHex)) clearSelTrail();
  renderList(visibleCount);
  autoFollowTick();
}

// ------------------------------------------------------ auto-follow newest plane
const AUTO_FOLLOW_MIN_MS = 10000; // hold each plane at least this long before switching

// Pick the newest visible aircraft and follow it; switch to a newer arrival only
// after the current one has been followed for AUTO_FOLLOW_MIN_MS. Called at the
// end of every renderAircraft pass (i.e. on each live snapshot).
function autoFollowTick() {
  if (!state.autoFollow) return;
  // newest visible aircraft = latest firstSeen, with a position and not filtered out
  let newest = null;
  for (const ac of state.aircraft.values()) {
    if (ac.lat == null || ac.lon == null || !classifiedVisible(ac)) continue;
    if (!newest || (ac.firstSeen || 0) > (newest.firstSeen || 0)) newest = ac;
  }
  if (!newest) return;

  const cur = state.autoFollowHex ? state.aircraft.get(state.autoFollowHex) : null;
  const curVisible = cur && cur.lat != null && cur.lon != null && classifiedVisible(cur);
  const heldLongEnough = Date.now() - state.autoFollowSince >= AUTO_FOLLOW_MIN_MS;

  let target = null;
  if (!curVisible) target = newest; // current plane gone — jump to newest now
  else if (heldLongEnough && (newest.firstSeen || 0) > (cur.firstSeen || 0)) target = newest;

  if (target && target.hex !== state.autoFollowHex) {
    state.autoFollowHex = target.hex;
    state.autoFollowSince = Date.now();
    autoSelect(target.hex, target);
  }
}

// Select + follow a plane without re-entering renderAircraft (avoids recursion
// when called from inside the render pass). Mirrors selectAircraft's side panel.
function autoSelect(hex, ac) {
  if (state.flightDetail) { clearHistTrack(); leaveFlightMode(); }
  state.selected = hex;
  state.follow = true;
  $('#detail').classList.remove('hidden');
  $('#d-follow').classList.add('active');
  if (ac.lat != null) { const z = Math.max(map.getZoom(), 9); map.setView(centerShowing([ac.lat, ac.lon], z), z); }
  try { updateDetailLive(ac); } catch (e) { console.warn('detail render error', e); }
  refreshWatchButtons();
  loadDetailExtras(hex);
  loadNote(hex);
}

function setAutoFollow(on) {
  state.autoFollow = on;
  $('#autofollow-btn').classList.toggle('active', on);
  if (on) {
    if (state.replay?.active) closeReplay(); // replay and auto-follow don't mix
    state.autoFollowHex = null;
    state.autoFollowSince = 0;
    renderAircraft(); // pick + follow the newest immediately
  } else {
    state.follow = false;
    $('#d-follow').classList.remove('active');
  }
}

$('#autofollow-btn').addEventListener('click', () => setAutoFollow(!state.autoFollow));

// ----------------------------------------------------------------- aircraft list
state.listExpanded = false;
state.listSort = { key: 'distKm', dir: 1 };

// label can be a string or a function (for unit-dependent headers).
const LIST_COLUMNS = [
  ['flight', 'Callsign', (ac) => `${flagHtml(ac.country)}${esc(ac.flight || ac.registration || ac.hex.toUpperCase())}`],
  ['registration', 'Reg', (ac) => esc(ac.registration) || '—'],
  ['type', 'Type', (ac) => esc(ac.type) || '—'],
  ['airline', 'Airline / operator', (ac) => esc(ac.airline || ac.operator) || '—'],
  ['alt', () => unitLabels().alt, (ac) => fmt.altN(ac.alt)],
  ['gs', () => unitLabels().spd, (ac) => fmt.spdN(ac.gs)],
  ['vr', () => unitLabels().vr, (ac) => fmt.vrN(ac.vr)],
  ['distKm', 'Dist km', (ac) => ac.distKm ?? '—'],
  ['squawk', 'Squawk', (ac) => esc(ac.squawk) || '—'],
  ['source', 'Source', (ac) => `<span style="color:${sourceColor(ac.source)}">${sourceLabel(ac.source)}</span>`]
];

function sortRows(rows) {
  const { key, dir } = state.listSort;
  return rows.sort((a, b) => {
    let va = a[key], vb = b[key];
    if (key === 'flight') { va = a.flight || a.registration || a.hex; vb = b.flight || b.registration || b.hex; }
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'string') return va.localeCompare(vb) * dir;
    return (va - vb) * dir;
  });
}

function rowClasses(ac, base) {
  return [
    base,
    ac.classification === 'military' ? 'mil' : '',
    ac.emergency ? 'emerg' : '',
    state.selected === ac.hex ? 'sel' : ''
  ].join(' ');
}

// Keyed, incremental list update. Rows are reused and only patched where something
// changed (class, style, text), and only moved when the order changes — the panel is
// never wiped and rebuilt, so no scrollbar flash, and scroll position / hover stay put.
const listDom = { mode: '', head: '', parent: null, rows: new Map() };
function syncListRows(parent, items, tag) {
  const seen = new Set();
  let prev = null;
  for (const it of items) {
    seen.add(it.key);
    let el = listDom.rows.get(it.key);
    if (!el) { el = document.createElement(tag); el.dataset.hex = it.key; listDom.rows.set(it.key, el); }
    if (el.className !== it.cls) el.className = it.cls;
    if (el._style !== it.style) { el.setAttribute('style', it.style); el._style = it.style; }
    if (it.title != null && el._title !== it.title) { el.title = it.title; el._title = it.title; }
    if (el._inner !== it.inner) { el.innerHTML = it.inner; el._inner = it.inner; }
    const want = prev ? prev.nextSibling : parent.firstChild;
    if (want !== el) parent.insertBefore(el, want);
    prev = el;
  }
  for (const [k, el] of listDom.rows) if (!seen.has(k)) { el.remove(); listDom.rows.delete(k); }
}

function renderList() {
  const all = [...state.aircraft.values()].filter(classifiedVisible);
  $('#ac-count').textContent = `${all.length} aircraft`;
  const rows = sortRows(all).slice(0, 250);
  const box = $('#ac-list');
  const mode = state.listExpanded ? 'table' : 'compact';
  if (listDom.mode !== mode || !listDom.parent || !box.contains(listDom.parent)) {
    // (re)build the skeleton only when switching between compact and table view
    box.innerHTML = mode === 'table' ? '<table class="ac-table"><thead><tr></tr></thead><tbody></tbody></table>' : '';
    listDom.mode = mode; listDom.head = ''; listDom.rows = new Map();
    listDom.parent = mode === 'table' ? box.querySelector('tbody') : box;
  }

  if (mode === 'table') {
    const { key, dir } = state.listSort;
    // hide the distance-from-receiver column for public (anonymous) viewers
    const cols = isAuthed() ? LIST_COLUMNS : LIST_COLUMNS.filter(([k]) => k !== 'distKm');
    const head = cols.map(
      ([k, label]) => {
        const text = typeof label === 'function' ? label() : label;
        return `<th data-key="${k}" class="${k === key ? 'sorted' : ''}">${text}${k === key ? (dir > 0 ? ' ▲' : ' ▼') : ''}</th>`;
      }
    ).join('');
    if (head !== listDom.head) { box.querySelector('thead tr').innerHTML = head; listDom.head = head; }
    syncListRows(listDom.parent, rows.map((ac) => ({
      key: ac.hex,
      cls: rowClasses(ac, ''),
      style: `box-shadow: inset 4px 0 0 ${sourceColor(ac.source)}`,
      inner: cols.map(([, , render]) => `<td>${render(ac)}</td>`).join('')
    })), 'tr');
    return;
  }

  syncListRows(listDom.parent, rows.slice(0, 150).map((ac) => ({
    key: ac.hex,
    cls: rowClasses(ac, 'ac-row'),
    style: `border-left:4px solid ${sourceColor(ac.source)}`,
    title: `Source: ${sourceLabel(ac.source)}`,
    inner: `<div>
          <div class="cs">${state.favorites.has(ac.hex) ? '⭐ ' : ''}${flagHtml(ac.country)}${esc(ac.flight || ac.registration || ac.hex.toUpperCase())}</div>
          <div class="meta">${esc(ac.type || ac.typeName || '')}</div>
        </div>
        <div class="meta">${fmt.alt(ac.alt)}<br>${ac.distKm != null ? ac.distKm + ' km' : ''}</div>`
  })), 'div');
}

$('#ac-list').addEventListener('click', (e) => {
  const th = e.target.closest('th[data-key]');
  if (th) {
    const key = th.dataset.key;
    if (state.listSort.key === key) state.listSort.dir *= -1;
    else state.listSort = { key, dir: 1 };
    renderAircraft();
    return;
  }
  const row = e.target.closest('[data-hex]');
  if (row) selectAircraft(row.dataset.hex, true);
});
$('#ac-list-collapse').addEventListener('click', () => $('#ac-list-panel').classList.toggle('collapsed'));
$('#ac-list-expand').addEventListener('click', () => {
  state.listExpanded = !state.listExpanded;
  $('#ac-list-panel').classList.toggle('expanded', state.listExpanded);
  $('#ac-list-expand').classList.toggle('active', state.listExpanded);
  $('#ac-list-panel').classList.remove('collapsed');
  renderAircraft();
});

// ----------------------------------------------------------------- replay
const replayLayer = L.layerGroup();
let replayRaf = null;
state.replay = { active: false, playing: false, vt: 0, dayStart: 0, dayEnd: 0, speed: 30, lastWall: 0, lastFetch: 0, fetchToken: 0, fetching: false };

function clearLiveMarkers() {
  for (const [, entry] of markers) {
    map.removeLayer(entry.marker);
    if (entry.trail) map.removeLayer(entry.trail);
  }
  markers.clear();
  clearSelTrail();
}

function ymdLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function openReplay() {
  const bounds = await (await fetch('/api/replay/bounds')).json();
  if (!bounds.count) {
    toast({ kind: 'test', title: 'No replay data yet', message: 'Track recording has just started — let it run a while, then try again.' });
    return;
  }
  if (state.autoFollow) { state.autoFollow = false; $('#autofollow-btn').classList.remove('active'); }
  state.replay.active = true;
  state.replay.bounds = bounds;
  $('#replay-open').classList.add('active');
  $('#replay-bar').classList.remove('hidden');
  clearLiveMarkers();
  replayLayer.addTo(map);
  // default to the day of the most recent data (usually today)
  const last = new Date(bounds.max);
  $('#rb-date').value = ymdLocal(last);
  $('#rb-date').max = ymdLocal(new Date());
  setReplayDay($('#rb-date').value);
}

function closeReplay() {
  pauseReplay();
  state.replay.active = false;
  $('#replay-open').classList.remove('active');
  $('#replay-bar').classList.add('hidden');
  map.removeLayer(replayLayer);
  replayLayer.clearLayers();
  renderAircraft(); // resume live
}

function setReplayDay(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const start = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  state.replay.dayStart = start;
  state.replay.dayEnd = start + 86400000;
  // start at the beginning of available data within the day
  state.replay.vt = Math.min(state.replay.dayEnd, Math.max(start, state.replay.bounds.min));
  updateScrub();
  fetchReplayFrame();
}

function updateScrub() {
  const { dayStart, dayEnd, vt } = state.replay;
  const frac = (vt - dayStart) / (dayEnd - dayStart);
  $('#rb-scrub').value = String(Math.round(Math.max(0, Math.min(1, frac)) * 1000));
  $('#rb-clock').textContent = fmt.hms(vt);
}

async function fetchReplayFrame() {
  const token = ++state.replay.fetchToken;
  state.replay.fetching = true;
  const at = Math.round(state.replay.vt);
  try {
    const { aircraft } = await (await fetch(`/api/replay/frame?at=${at}&window=60000`, { signal: AbortSignal.timeout(8000) })).json();
    if (token !== state.replay.fetchToken || !state.replay.active) return;
    replayLayer.clearLayers();
    for (const a of aircraft || []) {
      const color = sourceColor(a.src);
      const icon = L.divIcon({ className: 'plane-icon', html: planeSvg('airliner', color, a.trk, false), iconSize: [26, 26], iconAnchor: [13, 13] });
      const m = L.marker([a.lat, a.lon], { icon }).addTo(replayLayer);
      const label = a.callsign || a.hex.toUpperCase();
      if (state.showLabels) m.bindTooltip(airlineLogoHtml(a.callsign) + esc(label), { permanent: true, direction: 'right', offset: [14, 0], className: 'plane-label' });
      m.bindPopup(`<b>${label}</b><br>${fmt.alt(a.alt)} · ${fmt.spdN(a.gs)} ${unitLabels().spd.split(' ')[1] || ''}<br>${sourceLabel(a.src)}`);
    }
    $('#rb-count').textContent = `${(aircraft || []).length} aircraft`;
  } catch { /* ignore */ } finally {
    // Only the latest fetch clears the in-flight flag and (re)starts the throttle
    // window — measured from completion, so a slow frame query can't cause the
    // play loop to launch overlapping requests that pile up and starve rendering.
    if (token === state.replay.fetchToken) {
      state.replay.fetching = false;
      state.replay.lastFetch = performance.now();
    }
  }
}

function replayLoop() {
  if (!state.replay.playing) return;
  const wall = performance.now();
  const dt = wall - state.replay.lastWall;
  state.replay.lastWall = wall;
  state.replay.vt += dt * state.replay.speed;
  if (state.replay.vt >= state.replay.dayEnd) {
    state.replay.vt = state.replay.dayEnd;
    updateScrub();
    fetchReplayFrame();
    pauseReplay();
    return;
  }
  updateScrub();
  if (!state.replay.fetching && wall - state.replay.lastFetch > 350) fetchReplayFrame();
  replayRaf = requestAnimationFrame(replayLoop);
}

function playReplay() {
  if (state.replay.vt >= state.replay.dayEnd) setReplayDay($('#rb-date').value);
  state.replay.playing = true;
  state.replay.lastWall = performance.now();
  $('#rb-play').textContent = '⏸';
  replayLoop();
}
function pauseReplay() {
  state.replay.playing = false;
  if (replayRaf) cancelAnimationFrame(replayRaf);
  $('#rb-play').textContent = '▶';
}

$('#replay-open').addEventListener('click', () => { state.replay.active ? closeReplay() : openReplay(); });
$('#rb-close').addEventListener('click', closeReplay);
$('#rb-play').addEventListener('click', () => { state.replay.playing ? pauseReplay() : playReplay(); });
$('#rb-speed').addEventListener('change', (e) => { state.replay.speed = parseInt(e.target.value, 10) || 30; });
$('#rb-date').addEventListener('change', (e) => { pauseReplay(); setReplayDay(e.target.value); });
$('#rb-scrub').addEventListener('input', (e) => {
  pauseReplay();
  const frac = parseInt(e.target.value, 10) / 1000;
  state.replay.vt = state.replay.dayStart + frac * (state.replay.dayEnd - state.replay.dayStart);
  $('#rb-clock').textContent = fmt.hms(state.replay.vt);
  fetchReplayFrame();
});

// ----------------------------------------------------------------- filters
$$('.filt').forEach((b) =>
  b.addEventListener('click', () => {
    $$('.filt').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    state.filter = b.dataset.filter;
    renderAircraft();
  })
);
$('#airline-filter').addEventListener('input', (e) => {
  state.airlineQuery = e.target.value.trim();
  renderAircraft();
});

// ----------------------------------------------------------------- detail panel
// ---- keep the selected plane out from under the detail panel.
// The part of the map that is actually visible, in map-container pixels: minus the
// detail panel (a bottom sheet on phones / narrow screens, a right-hand column on
// desktop), the aircraft list on the left and the filter toolbar over the top. The bottom sheet grows to its
// max-height once the photo / route load, so plan for that height up front.
function visibleMapBox() {
  const box = map.getContainer().getBoundingClientRect();
  const v = { top: 0, left: 0, right: box.width, bottom: box.height };
  const fb = $('#filterbar')?.getBoundingClientRect();
  if (fb && fb.height && fb.bottom > box.top && fb.top < box.top + box.height / 2) v.top = fb.bottom - box.top;
  const list = $('#ac-list-panel')?.getBoundingClientRect(); // desktop aircraft list (left)
  if (list && list.width && list.right - box.left < box.width * 0.5) v.left = list.right - box.left;
  const det = $('#detail');
  if (!det.classList.contains('hidden')) {
    const d = det.getBoundingClientRect();
    if (d.top - box.top > box.height * 0.3) { // bottom sheet
      let h = d.height;
      const mh = getComputedStyle(det).maxHeight;
      if (mh.endsWith('%') && det.offsetParent) h = Math.max(h, (parseFloat(mh) / 100) * det.offsetParent.clientHeight);
      else if (mh.endsWith('px')) h = Math.max(h, parseFloat(mh));
      v.bottom = Math.min(v.bottom, d.bottom - box.top - h);
    } else if (d.left - box.left > box.width * 0.3) { // right-hand panel
      v.right = Math.min(v.right, d.left - box.left);
    }
  }
  if (v.bottom - v.top < 80) v.top = 0; // tiny screen: don't over-constrain
  return v;
}
// Map centre that puts `ll` in the middle of the visible part at zoom `z`.
function centerShowing(ll, z = map.getZoom()) {
  const v = visibleMapBox(), size = map.getSize();
  const off = L.point((v.left + v.right) / 2 - size.x / 2, (v.top + v.bottom) / 2 - size.y / 2);
  return map.unproject(map.project(L.latLng(ll), z).subtract(off), z);
}
function inVisibleMap(ll, margin = 24) {
  const p = map.latLngToContainerPoint(L.latLng(ll)), v = visibleMapBox();
  return p.x >= v.left + margin && p.x <= v.right - margin && p.y >= v.top + margin && p.y <= v.bottom - margin;
}

async function selectAircraft(hex, pan = false) {
  // A manual pick takes over from auto-follow.
  if (state.autoFollow) { state.autoFollow = false; $('#autofollow-btn').classList.remove('active'); }
  if (hex !== state.selected || state.flightDetail) clearHistTrack(); // drop a previous plane's historical track
  leaveFlightMode();
  state.selected = hex;
  state.follow = false;
  $('#d-follow').classList.remove('active');
  $('#detail').classList.remove('hidden');
  const ac = state.aircraft.get(hex);
  // Centre it in the part of the map the panel leaves free: always when jumping to
  // it from elsewhere (list, Arrivals, a toast…), and for a tap on the map only if
  // the panel that just opened covers it.
  if (ac && ac.lat != null && (pan || !inVisibleMap([ac.lat, ac.lon]))) map.panTo(centerShowing([ac.lat, ac.lon]));
  renderAircraft();
  // Guard the live panel so a render glitch can never block the route / photo /
  // "seen before" fetches that follow.
  try { updateDetailLive(ac); } catch (e) { console.warn('detail render error', e); }
  refreshWatchButtons();
  loadDetailExtras(hex);
  loadNote(hex);
}

// "Look up": the direction and height in the sky from the receiver (logged in only:
// the public view never gets the receiver location).
function lookCell(ac) {
  const r = state.receiver, ft = ac.altGeom ?? ac.alt;
  if (r?.lat == null || ac.lat == null || ac.onGround || !Number.isFinite(ft)) return [];
  const km = kmBetween(r, ac);
  const up = ft * 0.0003048 - km * km / 12742; // the Earth curves away under it
  const el = Math.atan2(up, km) * 180 / Math.PI;
  const name = tr('d.look', 'Look up');
  if (el < 0) return [[name, tr('d.lookLow', 'below the horizon')]];
  const az = bearingDeg(r, ac);
  let dir = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(((az % 360) + 360) % 360 / 22.5) % 16];
  if (currentLang() === 'nl') dir = dir.replace(/E/g, 'O').replace(/S/g, 'Z');
  return [[name, el > 85 ? tr('d.lookUp', 'straight up') : `${dir} · ${Math.round(el)}° ${tr('d.lookHigh', 'high')}`]];
}
let lastDetailCs = null; // avoid rewriting the header (and reloading the logo img) every live frame
function updateDetailLive(ac) {
  if (!ac) return;
  const csRaw = ac.flight || ac.registration || ac.hex.toUpperCase();
  const csKey = `${ac.hex}|${csRaw}`;
  if (csKey !== lastDetailCs) {
    lastDetailCs = csKey;
    $('#d-callsign').innerHTML = airlineLogoHtml(ac.flight) + esc(csRaw);
  }
  const subParts = [ac.hex.toUpperCase(), ac.registration, ac.typeName || ac.type, ac.airline || ac.operator].filter(Boolean);
  $('#d-sub').textContent = subParts.join(' · ');

  const badges = [];
  badges.push(`<span class="badge ${badgeClass(ac)}">${ac.classification}</span>`);
  if (ac.source) badges.push(`<span class="badge" style="border-color:${sourceColor(ac.source)};color:${sourceColor(ac.source)}">${sourceLabel(ac.source)}</span>`);
  if (ac.emergency) badges.push(`<span class="badge emerg">EMERGENCY ${esc(ac.squawk || '')}</span>`);
  if (ac.padbCategory) badges.push(`<span class="badge">${esc(ac.padbCategory)}</span>`);
  (ac.padbTags || []).forEach((t) => badges.push(`<span class="badge">${esc(t)}</span>`));
  $('#d-badges').innerHTML = badges.join('');

  const cells = [
    ['Altitude', fmt.alt(ac.alt)],
    ['Ground speed', fmt.spd(ac.gs)],
    ['Vertical rate', fmt.vr(ac.vr)],
    ['Track', ac.track != null ? Math.round(ac.track) + '°' : '—'],
    ['Squawk', esc(ac.squawk) || '—'],
    // distance-from-receiver only for authenticated viewers
    ...(isAuthed() ? [['Distance', fmt.dist(ac.distKm)], ...lookCell(ac)] : []),
    ['Signal', ac.rssi != null ? ac.rssi + ' dBFS' : '—'],
    ['Messages', ac.messages?.toLocaleString() ?? '—'],
    // Only meaningful when more than one receiver feeds the map.
    ...(ac.receivers && ac.receivers.length ? [['Received by', esc(ac.receivers.join(', '))]] : []),
    ['First seen', fmt.time(ac.firstSeen)],
    ['Position', ac.lat != null ? `${ac.lat.toFixed(3)}, ${ac.lon.toFixed(3)}` : '—']
  ];
  $('#d-grid').innerHTML = cells
    .map(([k, v]) => `<div class="d-cell"><div class="k">${k}</div><div class="v">${v}</div></div>`)
    .join('');

  // zones
  const zhtml = (ac.zones || [])
    .filter((z) => z.inside || z.etaSec != null)
    .map(
      (z) => `<div class="zone-line"><span>${z.name}</span>
        ${z.inside ? '<span class="in">INSIDE</span>' : `<span class="eta">enters in ${fmt.dur(z.etaSec)}</span>`}
      </div>`
    )
    .join('');
  $('#d-zones').innerHTML = zhtml || '<span class="muted">Not inside or approaching any zone</span>';
  $('#d-zones-section').style.display = state.zones.length ? '' : 'none';
  try { renderAltChart(ac); } catch { /* chart is best-effort */ }
}

// Compact altitude-vs-time sparkline from the aircraft's recent trail
// ([lat, lon, alt, ts] points). Coloured by altitude like the map tracks.
function renderAltChart(ac, spanLabel = null) {
  const box = $('#d-alt-chart');
  if (!box) return;
  const pts = (ac.trail || [])
    .filter((p) => Array.isArray(p) && Number.isFinite(p[3]))
    .map((p) => ({ alt: Number.isFinite(p[2]) ? p[2] : 0, ts: p[3] }));
  if (pts.length < 2) { box.innerHTML = '<span class="muted">Not enough track data yet.</span>'; return; }
  const t0 = pts[0].ts, t1 = pts[pts.length - 1].ts, span = Math.max(1, t1 - t0);
  const alts = pts.map((p) => p.alt);
  let amin = Math.min(...alts), amax = Math.max(...alts);
  if (amax - amin < 100) amax = amin + 100; // avoid a divide-by-zero on level flight
  const W = 300, H = 60, pad = 2;
  const X = (ts) => pad + ((ts - t0) / span) * (W - 2 * pad);
  const Y = (a) => pad + (1 - (a - amin) / (amax - amin)) * (H - 2 * pad);
  let segs = '';
  for (let i = 1; i < pts.length; i++) {
    const c = altColor(pts[i].alt);
    segs += `<line x1="${X(pts[i - 1].ts).toFixed(1)}" y1="${Y(pts[i - 1].alt).toFixed(1)}" x2="${X(pts[i].ts).toFixed(1)}" y2="${Y(pts[i].alt).toFixed(1)}" stroke="${c}" stroke-width="2" stroke-linecap="round" />`;
  }
  const mins = Math.max(1, Math.round(span / 60000));
  box.innerHTML =
    `<svg class="alt-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="altitude over time">${segs}</svg>` +
    `<div class="alt-chart-meta"><span>${esc(fmt.alt(amin))}</span><span>peak ${esc(fmt.alt(amax))}</span><span>${spanLabel ? esc(spanLabel) : `last ${mins} min`}</span></div>`;
}

function badgeClass(ac) {
  if (ac.emergency) return 'emerg';
  if (ac.classification === 'military') return 'mil';
  if (ac.classification === 'airline') return 'airline';
  return '';
}

// ---------------------------------------------------------------- logbook (notes/favourites)
async function loadFavorites() {
  if (!isAuthed()) { state.favorites = new Set(); return; }
  try {
    const d = await (await fetch('/api/notes')).json();
    state.favorites = new Set(d.favorites || []);
  } catch { /* best-effort */ }
}
function setFavBtn(on) {
  const b = $('#d-fav'); if (!b) return;
  b.textContent = on ? '⭐' : '☆';
  b.classList.toggle('on', !!on);
}
async function loadNote(hex) {
  if (!isAuthed() || !$('#d-note')) return;
  setFavBtn(state.favorites.has(hex)); $('#d-note').value = '';
  try {
    const n = await (await fetch(`/api/aircraft/${hex}/note`)).json();
    if (state.selected !== hex) return; // user moved on
    setFavBtn(!!n.favorite);
    $('#d-note').value = n.note || '';
  } catch { /* best-effort */ }
}
async function saveNote() {
  const hex = state.selected;
  if (!hex || !isAuthed()) return;
  const favorite = $('#d-fav')?.classList.contains('on');
  const note = $('#d-note')?.value || '';
  try {
    const r = await (await fetch(`/api/aircraft/${hex}/note`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ favorite, note })
    })).json();
    if (r.favorite) state.favorites.add(hex); else state.favorites.delete(hex);
  } catch { /* best-effort */ }
}
$('#d-fav')?.addEventListener('click', async () => {
  setFavBtn(!$('#d-fav').classList.contains('on'));
  await saveNote();
  renderAircraft(); // reflect the ⭐ in the list immediately
});
$('#d-note')?.addEventListener('change', saveNote);
$('#d-note')?.addEventListener('blur', saveNote);

async function loadDetailExtras(hex, { route = true } = {}) {
  // photo (image via the cached proxy; metadata for the credit/link)
  $('#d-photo').innerHTML = '';
  fetch(`/api/aircraft/${hex}/photo`)
    .then((r) => r.json())
    .then(({ photo }) => {
      if (state.selected !== hex) return;
      if (photo?.thumb) {
        // only allow http(s) links (no javascript: URLs); escape the credit text
        const link = /^https?:\/\//i.test(photo.link || '') ? esc(photo.link) : '#';
        $('#d-photo').innerHTML = `<a href="${link}" target="_blank" rel="noopener">
          <img src="/api/photo/${esc(hex)}" alt="aircraft photo" /></a>
          <div class="credit">© ${esc(photo.photographer)} / planespotters.net</div>`;
      }
    })
    .catch(() => {});

  // route + ETA (live aircraft only; a recorded flight fills its own route)
  if (route) $('#d-route').textContent = 'Looking up route…';
  if (route) fetch(`/api/aircraft/${hex}`)
    .then((r) => r.json())
    .then((d) => {
      if (state.selected !== hex) return;
      seedSelTrail(hex, d.trailFull); // fill in the full pre-click history
      if (!d.route) {
        $('#d-route').innerHTML = d.routeError
          ? `<span class="muted">Route unavailable — ${d.routeError}. Check the container's internet access.</span>`
          : d.flight
            ? '<span class="muted">No route data for this callsign</span>'
            : '<span class="muted">No callsign yet — route needs a flight number</span>';
        return;
      }
      const o = d.route.origin, dst = d.route.destination;
      const low = d.routeConfidence === 'low';
      let html = '';
      if (d.route.airline?.name) html += `<div class="muted" style="margin-bottom:6px">${esc(d.route.airline.name)}</div>`;
      html += `<div class="route-box${low ? ' route-suspect' : ''}">
        <div class="route-airport"><div class="code">${esc(o?.iata || o?.icao || '?')}</div>
          <div class="name">${o ? esc(`${o.municipality || o.name}, ${o.country}`) : 'Unknown'}</div></div>
        <div class="route-arrow">→</div>
        <div class="route-airport" style="text-align:right"><div class="code">${esc(dst?.iata || dst?.icao || '?')}</div>
          <div class="name">${dst ? esc(`${dst.municipality || dst.name}, ${dst.country}`) : 'Unknown'}</div></div>
      </div>`;
      const srcLabel = (d.routeSources || []).join(' + ') || 'database';
      if (low) {
        html += `<div class="route-warn">⚠ This route looks inaccurate for this flight —
          ${d.routeIssue || 'the geometry does not match'}. Treat it with caution.</div>`;
      } else if (d.routeConfidence === 'confirmed') {
        html += `<div class="route-ok">✓ Confirmed by two sources (adsbdb + hexdb) and consistent with the aircraft's position.</div>`;
      }
      const etas = [];
      if (!low) {
        if (d.distFromOriginKm != null) etas.push(`${d.distFromOriginKm} km flown from origin`);
        if (d.distToDestKm != null) etas.push(`${d.distToDestKm} km to go`);
        if (d.etaDestSec != null) {
          const eta = new Date(Date.now() + d.etaDestSec * 1000);
          etas.push(`<b>ETA ${fmt.hm(eta)}</b> (~${fmt.dur(d.etaDestSec)})`);
        }
      }
      etas.push(`tracked since ${fmt.time(d.firstSeen)}`);
      etas.push(`source: ${srcLabel}`);
      html += `<div class="route-eta muted">${etas.join(' · ')}</div>`;
      $('#d-route').innerHTML = html;
    })
    .catch(() => { $('#d-route').innerHTML = '<span class="muted">Route lookup failed</span>'; });

  // history
  $('#d-history').textContent = 'Loading…';
  fetch(`/api/aircraft/${hex}/history`)
    .then((r) => r.json())
    .then(({ history }) => {
      if (state.selected !== hex) return;
      if (!history?.length) { $('#d-history').textContent = 'First time seen.'; return; }
      // Rows are clickable (auth-only) to draw that session's recorded track.
      const clickable = isAuthed();
      $('#d-history').innerHTML = history
        .slice(0, 12)
        .map(
          (h) => `<div class="hist-line${clickable ? ' hist-clickable' : ''}"${clickable ? ` data-from="${h.first_seen}" data-to="${h.last_seen}"` : ''}>${fmt.dateTime(h.first_seen)} — ${fmt.dur((h.last_seen - h.first_seen) / 1000)}${h.callsign ? ' · ' + esc(h.callsign) : ''}${h.max_alt ? ' · max ' + fmt.alt(h.max_alt) : ''}${h.min_dist_km != null ? ' · closest ' + h.min_dist_km.toFixed(1) + ' km' : ''}${clickable ? '<span class="hist-track-hint">▸ track</span>' : ''}</div>`
        )
        .join('');
    })
    .catch(() => {});

  loadDetailDatalink(hex);
}

// Leaving a recorded flight's details for a live aircraft: restore the live-only bits.
function leaveFlightMode() {
  if (!state.flightDetail) return;
  state.flightDetail = null;
  document.body.classList.remove('fl-detail');
  if ($('#d-follow')) $('#d-follow').style.display = '';
  $('#d-zones-section').style.display = state.zones.length ? '' : 'none';
}
$('#d-close').addEventListener('click', () => {
  // A recorded flight: just close its details, keep the tracks to pick another one.
  if (state.flightDetail) { closeFlightDetail(); return; }
  if (state.autoFollow) { state.autoFollow = false; $('#autofollow-btn').classList.remove('active'); }
  state.selected = null;
  state.follow = false;
  clearSelTrail();
  clearHistTrack();
  $('#detail').classList.add('hidden');
  renderAircraft();
});
// Tapping/clicking empty map closes the details too. Leaflet doesn't pass marker
// clicks on to the map, so tapping another plane still just switches selection;
// left alone while measuring, where map clicks place points.
map.on('click', () => {
  if (Date.now() - flightClickAt < 400) return; // that click was on a recorded flight
  if (state.measureOn || $('#detail').classList.contains('hidden')) return;
  $('#d-close').click();
});
$('#d-follow').addEventListener('click', () => {
  state.follow = !state.follow;
  $('#d-follow').classList.toggle('active', state.follow);
  const ac = state.aircraft.get(state.selected);
  if (state.follow && ac?.lat != null) { const z = Math.max(map.getZoom(), 9); map.setView(centerShowing([ac.lat, ac.lon], z), z); }
});
$('#d-watch-add').addEventListener('click', async () => {
  const ac = selectedAc();
  if (!ac) return;
  const r = await fetch('/api/watchlist', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      icao: ac.hex, registration: ac.registration || '', callsign: ac.flight || '',
      operator: ac.operator || ac.airline || '', type: ac.typeName || ac.type || '',
      icaoType: ac.type || '', category: ac.category || '', notify: true
    })
  }).catch(() => null);
  if (!r?.ok) { toast({ kind: 'test', title: 'Watchlist', message: 'Could not add to the watchlist.' }); return; }
  toast({ kind: 'watchlist', title: 'Added to watchlist', message: ac.registration || ac.flight || ac.hex.toUpperCase() });
  await refreshWatchState();
});
$('#d-watch-remove').addEventListener('click', async () => {
  const ac = selectedAc();
  const entry = watchEntryFor(ac);
  if (!entry) return;
  const r = await fetch(`/api/watchlist/${encodeURIComponent(entry.id)}`, { method: 'DELETE' }).catch(() => null);
  if (!r?.ok) { toast({ kind: 'test', title: 'Watchlist', message: 'Could not remove from the watchlist.' }); return; }
  toast({ kind: 'watchlist', title: 'Removed from watchlist', message: ac.registration || ac.flight || ac.hex.toUpperCase() });
  await refreshWatchState();
});

// ----------------------------------------------------------------- SSE live feed
// The live stream. 'live' = aircraft updates + alerts; 'alerts' = alerts only, used
// while the tab is in the background (see the visibilitychange handler below).
let stream = null, streamMode = null;
function connectStream(mode = 'live') {
  if (stream) { stream.onerror = null; stream.close(); }
  streamMode = mode;
  const es = stream = new EventSource(mode === 'alerts' ? '/api/stream?aircraft=0' : '/api/stream');
  es.addEventListener('aircraft', (e) => {
    const snap = JSON.parse(e.data);
    // Boarding: mark "live radar" done only when the feed poll actually succeeded.
    try { if (window.__boarding && !snap.status?.lastPollError) window.__boarding.step('feed', 'done'); } catch { /* */ }
    // After the first (full) snapshot the server only sends each plane's new trail
    // points (trailAdd); extend the trails we already have, capped at trailMax.
    if (snap.delta) {
      const max = snap.trailMax || 120;
      for (const a of snap.aircraft) {
        const prev = state.aircraft.get(a.hex)?.trail || [];
        const lastTs = prev.length ? prev[prev.length - 1][3] : -Infinity;
        const add = (a.trailAdd || []).filter((p) => p[3] > lastTs);
        let trail = add.length ? prev.concat(add) : prev;
        if (trail.length > max) trail = trail.slice(-max);
        a.trail = trail;
        delete a.trailAdd;
      }
    }
    state.receiver = snap.receiver;
    state.aircraft = new Map(snap.aircraft.map((a) => [a.hex, a]));
    if (!snap.delta) motionResync = true; // full snapshot after (re)connect: place planes afresh
    $('#conn-status').classList.toggle('ok', !snap.status.lastPollError);
    $('#conn-status').title = snap.status.lastPollError
      ? `dump1090 unreachable: ${snap.status.lastPollError}`
      : `Connected · ${snap.aircraft.length} aircraft`;
    if (!centeredOnce && snap.receiver?.lat != null) {
      // authenticated: centre on (and mark) the receiver
      centeredOnce = true;
      map.setView([snap.receiver.lat, snap.receiver.lon], 9);
      // An HTML marker (not a vector circleMarker): vector layers are scaled with
      // the map while zooming and snap back afterwards; this keeps its size.
      receiverMarker = L.marker([snap.receiver.lat, snap.receiver.lon], {
        icon: L.divIcon({ className: 'receiver-dot', iconSize: [15, 15], iconAnchor: [7.5, 7.5], tooltipAnchor: [8, 0] })
      }).bindTooltip('Receiver', { direction: 'right' }).addTo(map);
      if (state.ringsOn) drawRings(); // receiver now known
      else restoreLayerPrefs(['rings-toggle']); // saved as on: needed the receiver first
      loadWeather(); // location available -> fetch local weather
    } else if (!centeredOnce && !isAuthed()) {
      // public: no receiver location — fit the view to the aircraft instead
      const pts = snap.aircraft.filter((a) => a.lat != null).map((a) => [a.lat, a.lon]);
      if (pts.length) { centeredOnce = true; try { map.fitBounds(L.latLngBounds(pts).pad(0.25)); } catch { /* ignore */ } }
    }
    renderAircraft();
    sweepTicker(); // drop ticker items whose aircraft just left the map
    if (kiosk.active()) kiosk.onData(); // keep live kiosk scenes fresh
  });
  es.addEventListener('alert', (e) => {
    const a = JSON.parse(e.data);
    toast(a);
    pushTicker(a); // also surface it in the optional news ticker
    // (a device with web push gets the message from the service worker instead)
    if (a.browser && !state.pushOn && 'Notification' in window && Notification.permission === 'granted') {
      new Notification(a.title, { body: a.message, icon: '/favicon.ico', tag: a.kind + (a.hex || '') });
    }
    if (state.config?.speakAlerts && a.loud) speakAlert(a);
  });
  // Ticker-only events (new catches, aircraft on approach): no toast/push.
  es.addEventListener('ticker', (e) => { try { pushTicker(JSON.parse(e.data)); } catch { /* ignore */ } });
  es.addEventListener('datalink', (e) => { try { onDatalinkLive(JSON.parse(e.data)); } catch { /* ignore */ } });
  es.onerror = () => {
    es.onerror = null; // fires repeatedly during an outage — only schedule one reconnect
    $('#conn-status').classList.remove('ok');
    setTimeout(() => { es.close(); if (stream === es) connectStream(streamMode); }, 5000);
  };
}

// Don't keep downloading aircraft updates for a tab nobody is looking at (data and
// battery): after a short grace period in the background (so a quick app switch
// doesn't reconnect), drop to an alerts-only stream, which keeps toasts, browser
// notifications and spoken alerts working. Public visitors get no alerts, so they
// disconnect entirely. Back in view, reconnect; that starts with a full snapshot,
// so planes and trails are complete again at once.
const HIDDEN_PAUSE_MS = 15000;
let hiddenTimer = null;
// Another app mode (SpoormasjienPRO…) on screen counts as "not looking at planes".
const flightModeOn = () => !window.vmpModes || window.vmpModes.isFlight();
function onStreamVisibility() {
  clearTimeout(hiddenTimer);
  const watching = !document.hidden && flightModeOn();
  if (watching) {
    if (streamMode !== 'live') connectStream('live');
    return;
  }
  hiddenTimer = setTimeout(() => {
    if ((!document.hidden && flightModeOn()) || streamMode !== 'live') return;
    if (isAuthed()) connectStream('alerts');
    else { if (stream) { stream.onerror = null; stream.close(); } stream = null; streamMode = null; }
  }, HIDDEN_PAUSE_MS);
}
document.addEventListener('visibilitychange', onStreamVisibility);
document.addEventListener('vmp:modechange', onStreamVisibility);

// ----------------------------------------------------------------- news ticker
// Optional rolling feed just below the toolbar: recent events (new catches, watchlist
// hits, weather warnings, alerts/detections, aircraft on approach, and the events of
// the other modes, such as SpoormasjienPRO trains), newest on top. Click an item to
// select that aircraft (or switch to the train map for a train). Fed by the SSE
// 'alert' + 'ticker' events. The log and the view live in js/shared/maptools.js,
// shared by every mode; the Kiosk "news" scene reads the same log.
const tickerLog = (window.vmpTickerLog ||= []);
const tickerEnabled = () => !!$('#ticker-toggle')?.checked;
const tickerMax = () => Math.max(1, Math.min(10, state.config?.ticker?.maxItems || 5));
const tickerAutoHideMs = () => Math.max(0, state.config?.ticker?.autoHideSec || 0) * 1000;
function pushTicker(ev) {
  if (!ev) return;
  sharedTools.then((m) => m.publishTicker({ ...ev, mode: ev.mode || (ev.kind === 'train' ? 'spoor' : 'vlieg') }));
}
let tickerView = null;
sharedTools.then((m) => {
  tickerView = m.createTickerView($('#ticker'), {
    enabled: tickerEnabled, max: tickerMax, autoHideMs: tickerAutoHideMs,
    // flight items: only while the aircraft is still on the map (weather etc. stay)
    keep: (it) => it.mode !== 'vlieg' || !it.hex || state.aircraft.has(it.hex),
    clickable: (it) => !!it.hex || (it.mode === 'spoor' && !!window.vmpModes),
    onClick: (it) => {
      if (!it) return;
      if (it.mode === 'spoor') {
        window.vmpModes?.setMode('spoor');
        if (it.train) setTimeout(() => document.dispatchEvent(new CustomEvent('vmp:spoor-select', { detail: { id: it.train } })), 600);
      } else if (it.hex && state.aircraft.has(it.hex)) selectAircraft(it.hex, true);
      else toast({ kind: 'test', title: 'News ticker', message: 'That aircraft is no longer in view.' });
    }
  });
});
function renderTicker() { tickerView?.render(); }
function sweepTicker() { renderTicker(); }
// another mode's ticker asks for a flight: switch back and select it
document.addEventListener('vmp:select-aircraft', (e) => {
  const hex = e.detail?.hex;
  if (hex && state.aircraft.has(hex)) selectAircraft(hex, true);
});
$('#ticker-toggle')?.addEventListener('change', () => { renderTicker(); refreshLayersBtn(); });

// ----------------------------------------------------------------- toasts
// Speak an alert's title aloud via the browser's speech synthesis (opt-in,
// fully client-side — no external service). Emoji are stripped.
function speakAlert(a) {
  try {
    if (!('speechSynthesis' in window)) return;
    const text = String(a.title || '').replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}️]/gu, '').replace(/\s+/g, ' ').trim() || 'Alert';
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1; u.volume = 1;
    window.speechSynthesis.speak(u);
  } catch { /* speech is best-effort */ }
}
function toast({ kind, title, message, hex }) {
  const el = document.createElement('div');
  el.className = `toast ${typeof kind === 'string' ? kind.replace(/[^\w-]/g, '') : ''}`;
  el.innerHTML = `<div class="t">${esc(title)}</div><div class="m">${esc(message || '')}</div>`;
  if (hex) {
    el.style.cursor = 'pointer';
    el.addEventListener('click', () => { selectAircraft(hex, true); el.remove(); });
  }
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 9000);
}

// ----------------------------------------------------------------- stats
async function loadStats() {
  const days = $('#stats-days').value;
  const exp = $('#stats-export'); if (exp) exp.href = `/api/sightings/export.csv?days=${encodeURIComponent(days)}`;
  const expg = $('#stats-export-geo'); if (expg) expg.href = `/api/tracks/export.geojson?days=${encodeURIComponent(days)}`;
  await swr(`/api/stats?days=${days}`, `stats:${days}`, renderStats);
  // Records & activity trends (auth-only — distance records are location data).
  if (isAuthed()) {
    try { await swr(`/api/stats/records?days=${encodeURIComponent(days)}`, `records:${days}`, renderStatsRecords); }
    catch { /* records are best-effort */ }
  }
}

function renderStatsRecords(r) {
  renderRecords(r);
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  hbar('#chart-weekday', (r.byWeekday || []).map((c, i) => [WD[i], c]));
  hbar('#chart-hour', (r.byHour || []).map((c, i) => [String(i).padStart(2, '0') + 'h', c]));
}

function renderStats(s) {
  $('#stats-cards').innerHTML = `
    <div class="card"><div class="num">${s.totals.aircraft.toLocaleString()}</div><div class="lbl">unique aircraft</div></div>
    <div class="card"><div class="num">${s.totals.sightings.toLocaleString()}</div><div class="lbl">sightings</div></div>
    <div class="card"><div class="num">${state.aircraft.size}</div><div class="lbl">live right now</div></div>
    <div class="card"><div class="num">${(s.firstSeen?.totalOperators ?? 0).toLocaleString()}</div><div class="lbl">operators (all-time)</div></div>
    <div class="card"><div class="num">${(s.firstSeen?.totalTypes ?? 0).toLocaleString()}</div><div class="lbl">types (all-time)</div></div>`;

  // Aircraft per day — vertical bars, value on hover, sparse date labels.
  const nDays = s.perDay.length;
  const maxDay = Math.max(1, ...s.perDay.map((d) => d.aircraft));
  const labelEvery = Math.max(1, Math.ceil(nDays / 8));
  $('#chart-perday').innerHTML = nDays
    ? s.perDay
        .map(
          (d, i) => `<div class="day-col" title="${esc(d.day)}: ${d.aircraft.toLocaleString()} aircraft · ${d.sightings.toLocaleString()} sightings">
            <div class="day-val">${d.aircraft.toLocaleString()}</div>
            <div class="day-track"><div class="day-fill" style="height:${Math.max(2, (d.aircraft / maxDay) * 100)}%"></div></div>
            <div class="day-x">${i % labelEvery === 0 ? esc(d.day.slice(5)) : ''}</div>
          </div>`
        )
        .join('')
    : '<span class="muted">No data yet</span>';

  hbar('#chart-types', s.topTypes.map((t) => [t.type, t.count]));
  hbar('#chart-airlines', s.topAirlines.map((t) => [t.airline, t.count]));
  hbar('#chart-dest', (s.topDestinations || []).map((t) => [t.code, t.count]),
    { empty: 'No routes resolved yet — this fills in as flights are looked up.' });
  hbar('#chart-origin', (s.topOrigins || []).map((t) => [t.code, t.count]),
    { empty: 'No routes resolved yet — this fills in as flights are looked up.' });
  // Categories are coloured by their map colour (identity), not rank.
  hbar('#chart-categories', s.categories.map((t) => [t.category, t.count, CLASS_COLORS[t.category] || CLASS_COLORS.unknown]));

  // "New to your coverage" — first-ever sightings that fall in the selected period.
  const fs = s.firstSeen || {};
  fsList('#fs-operators', fs.newOperators || [], 'name');
  fsList('#fs-types', fs.newTypes || [], 'type');
}

function renderRecords(r) {
  const box = $('#chart-records');
  if (!box) return;
  const who = (x) => (x ? esc(x.callsign || x.registration || x.hex.toUpperCase()) + (x.type ? ` · ${esc(x.type)}` : '') : '—');
  const km = (v) => (v != null ? v.toFixed(1) + ' km' : '—');
  const items = [
    ['⛰️ Highest', r.highest, (v) => fmt.alt(v)],
    ['⚡ Fastest', r.fastest, (v) => fmt.spd(v)],
    ['🎯 Closest', r.closest, km],
    ['📡 Farthest', r.farthest, km]
  ];
  box.innerHTML = items.map(([label, rec, fmtv]) =>
    `<div class="record"><div class="rec-k">${label}</div>` +
    `<div class="rec-v">${rec ? esc(fmtv(rec.val)) : '—'}</div>` +
    `<div class="rec-ac">${who(rec)}</div></div>`
  ).join('');
}

// A dated list of "first seen this period" entries (operators or types).
function fsList(sel, rows, key) {
  const el = $(sel);
  el.innerHTML = rows.length
    ? rows.map((r) => `<div class="fs-row" title="First seen ${esc(fmt.dateTime(r.first_seen))}">
        <span class="fs-name">${esc(r[key] || '—')}</span>
        <span class="fs-meta">${esc(new Date(r.first_seen).toLocaleDateString())}${r.count > 1 ? ` · ${Number(r.count).toLocaleString()}×` : ''}</span>
      </div>`).join('')
    : '<span class="muted">Nothing new in this period.</span>';
}

// Horizontal magnitude bars. rows = [[label, count, colorOverride?], …].
function hbar(sel, rows, opts = {}) {
  const el = $(sel);
  if (!rows.length) { el.innerHTML = `<span class="muted">${esc(opts.empty || 'No data yet')}</span>`; return; }
  const max = Math.max(1, ...rows.map((r) => r[1]));
  el.innerHTML = rows
    .map(([lbl, cnt, color]) => {
      const pct = Math.max(1.5, (cnt / max) * 100);
      const fill = color
        ? `background:${color}`
        : 'background:linear-gradient(90deg,#38bdf8,#0ea5e9)';
      return `<div class="hbar-row" title="${esc(lbl)}: ${Number(cnt).toLocaleString()}">
        <div class="hbar-label">${esc(lbl)}</div>
        <div class="hbar-track"><div class="hbar-fill" style="width:${pct}%;${fill}"></div></div>
        <div class="hbar-val">${Number(cnt).toLocaleString()}</div>
      </div>`;
    })
    .join('');
}
$('#stats-days').addEventListener('change', loadStats);

// ----------------------------------------------------------------- watchlist
// The matching watchlist entry for an aircraft (by hex / registration / callsign), or null.
function watchEntryFor(ac) {
  if (!ac) return null;
  const hex = (ac.hex || '').toLowerCase();
  const reg = (ac.registration || '').toUpperCase();
  const cs = (ac.flight || '').toUpperCase();
  return (state.watchlist || []).find((w) =>
    (w.icao && w.icao.toLowerCase() === hex)
    || (w.registration && reg && w.registration.toUpperCase() === reg)
    || (w.callsign && cs && w.callsign.toUpperCase() === cs)) || null;
}
// Show "Add" or "Remove from watchlist" in the detail panel for the selected aircraft.
// The aircraft the details panel shows: live, or the recorded flight's aircraft.
function selectedAc() {
  if (state.flightDetail) return state.aircraft.get(state.selected) || state.flightDetail.ac;
  return state.aircraft.get(state.selected);
}
function refreshWatchButtons() {
  const ac = selectedAc();
  const onList = !!watchEntryFor(ac);
  $('#d-watch-add')?.classList.toggle('hidden', onList);
  $('#d-watch-remove')?.classList.toggle('hidden', !onList);
}
async function refreshWatchState() {
  try { state.watchlist = (await (await fetch('/api/watchlist')).json()).watchlist || []; } catch { state.watchlist = []; }
  refreshWatchButtons();
}
async function loadWatchlist() {
  const { watchlist } = await (await fetch('/api/watchlist')).json();
  state.watchlist = watchlist || [];
  refreshWatchButtons();
  $('#wl-table tbody').innerHTML = watchlist
    .map(
      (w) => `<tr>
        <td>${esc(w.icao) || '—'}</td><td>${esc(w.registration) || '—'}</td><td>${esc(w.callsign) || '—'}</td>
        <td>${esc(w.operator) || '—'}</td><td>${esc(w.type) || '—'}</td><td>${esc(w.category) || '—'}</td>
        <td>${w.notify ? '🔔' : '—'}</td>
        <td><button class="del" data-id="${esc(w.id)}">delete</button></td>
      </tr>`
    )
    .join('');
  $$('#wl-table .del').forEach((b) =>
    b.addEventListener('click', async () => {
      await fetch(`/api/watchlist/${b.dataset.id}`, { method: 'DELETE' });
      loadWatchlist();
    })
  );
}
$('#wl-add').addEventListener('click', async () => {
  const body = {
    icao: $('#wl-icao').value.trim(),
    registration: $('#wl-reg').value.trim(),
    callsign: $('#wl-callsign').value.trim(),
    operator: $('#wl-operator').value.trim(),
    notify: true
  };
  const res = await fetch('/api/watchlist', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  if (!res.ok) return alert((await res.json()).error);
  ['#wl-icao', '#wl-reg', '#wl-callsign', '#wl-operator'].forEach((s) => ($(s).value = ''));
  loadWatchlist();
});
$('#padb-search-btn').addEventListener('click', doPadbSearch);
$('#padb-search').addEventListener('keydown', (e) => e.key === 'Enter' && doPadbSearch());
async function doPadbSearch() {
  const q = $('#padb-search').value.trim();
  if (q.length < 2) return;
  const { results } = await (await fetch(`/api/planedb/search?q=${encodeURIComponent(q)}`)).json();
  $('#padb-results').innerHTML = results.length
    ? results
        .map(
          (r) => `<div class="padb-hit"><b>${esc(r.icao)}</b><span>${esc(r.registration)}</span>
          <span class="grow">${esc(r.operator)} — ${esc(r.type)} <span class="muted">(${esc(r.category)})</span></span>
          <button data-icao="${esc(r.icao)}" class="padb-add">+ watch</button></div>`
        )
        .join('')
    : '<span class="muted">No matches in plane-alert-db (refresh it in Settings if empty)</span>';
  $$('.padb-add').forEach((b) =>
    b.addEventListener('click', async () => {
      const entry = results.find((r) => r.icao === b.dataset.icao);
      await fetch('/api/watchlist', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...entry, notify: true })
      });
      b.textContent = '✓ added';
      loadWatchlist();
    })
  );
}
$('#wl-enrich-btn')?.addEventListener('click', async () => {
  const btn = $('#wl-enrich-btn'); const old = btn.textContent;
  btn.disabled = true; btn.textContent = '✨ Filling in…';
  try {
    const r = await (await fetch('/api/watchlist/enrich', { method: 'POST' })).json();
    toast({ kind: 'watchlist', title: 'Watchlist', message: r.changed ? 'Details filled in where possible.' : 'Nothing to fill in.' });
    loadWatchlist();
  } catch { toast({ kind: 'test', title: 'Watchlist', message: 'Could not fill in details.' }); }
  finally { btn.disabled = false; btn.textContent = old; }
});
$('#wl-import-btn').addEventListener('click', () => $('#wl-import-file').click());
$('#wl-import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const csv = await file.text();
  const res = await (await fetch('/api/watchlist/import', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv })
  })).json();
  toast({ kind: 'watchlist', title: 'CSV import', message: `${res.added} aircraft added to watchlist` });
  loadWatchlist();
});

// ----------------------------------------------------------------- zones
async function loadZones() {
  const { zones } = await (await fetch('/api/zones')).json();
  state.zones = zones;
  drawZones();
  $('#z-table tbody').innerHTML = zones
    .map(
      (z) => `<tr>
        <td><span style="color:${z.color}">●</span> ${z.name}</td>
        <td>${z.lat.toFixed(4)}, ${z.lon.toFixed(4)}</td>
        <td>${z.radiusKm} km</td>
        <td><input type="checkbox" data-id="${z.id}" class="z-notify" ${z.notify !== false ? 'checked' : ''}></td>
        <td><button class="del" data-id="${z.id}">delete</button></td>
      </tr>`
    )
    .join('');
  $$('#z-table .del').forEach((b) =>
    b.addEventListener('click', async () => {
      await fetch(`/api/zones/${b.dataset.id}`, { method: 'DELETE' });
      loadZones();
    })
  );
  $$('#z-table .z-notify').forEach((cb) =>
    cb.addEventListener('change', () =>
      fetch(`/api/zones/${cb.dataset.id}`, {
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notify: cb.checked })
      })
    )
  );
}
$('#z-add').addEventListener('click', async () => {
  const body = {
    name: $('#z-name').value.trim() || 'Zone',
    lat: parseFloat($('#z-lat').value),
    lon: parseFloat($('#z-lon').value),
    radiusKm: parseFloat($('#z-radius').value),
    color: $('#z-color').value,
    notify: true
  };
  const res = await fetch('/api/zones', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  if (!res.ok) return alert((await res.json()).error);
  ['#z-name', '#z-lat', '#z-lon', '#z-radius'].forEach((s) => ($(s).value = ''));
  loadZones();
});
$('#z-use-map').addEventListener('click', () => {
  const c = map.getCenter();
  $('#z-lat').value = c.lat.toFixed(4);
  $('#z-lon').value = c.lng.toFixed(4);
});

// ----------------------------------------------------------------- alerts
state.alerts = [];
state.alertsPage = 1;

function alertsPageSize() {
  const v = $('#alerts-pagesize').value;
  return v === 'all' ? Infinity : parseInt(v, 10) || 25;
}

async function loadAlerts() {
  $('#alerts-count').textContent = 'Loading…';
  try {
    const { alerts } = await (await fetch('/api/alerts')).json();
    state.alerts = alerts || [];
  } catch {
    $('#alerts-count').textContent = 'Failed to load.';
    return;
  }
  state.alertsPage = 1;
  renderAlerts();
}

function renderAlerts() {
  const size = alertsPageSize();
  const total = state.alerts.length;
  const totalPages = size === Infinity ? 1 : Math.max(1, Math.ceil(total / size));
  if (state.alertsPage > totalPages) state.alertsPage = totalPages;
  if (state.alertsPage < 1) state.alertsPage = 1;
  const start = size === Infinity ? 0 : (state.alertsPage - 1) * size;
  const end = size === Infinity ? total : Math.min(total, start + size);
  const rows = state.alerts.slice(start, end);

  $('#alerts-count').textContent = total
    ? `${total} alert${total === 1 ? '' : 's'}${total > rows.length ? ` · showing ${start + 1}–${end}` : ''}`
    : '0 alerts';

  $('#alerts-table tbody').innerHTML = rows.length
    ? rows
        .map(
          (a) => `<tr><td>${fmt.dateTime(a.ts)}</td><td>${esc(a.kind)}</td>
        <td>${esc(a.callsign || a.hex || '—')}</td><td>${esc(a.message)}</td></tr>`
        )
        .join('')
    : '<tr><td colspan="4" class="muted">No alerts yet</td></tr>';

  renderPager($('#alerts-pager'), totalPages, state.alertsPage, (p) => {
    state.alertsPage = p;
    renderAlerts();
  });
}

$('#alerts-pagesize').addEventListener('change', () => {
  state.alertsPage = 1;
  renderAlerts();
});

// ----------------------------------------------------------------- detections
const detState = { data: [], filter: 'all', timer: null };
const DET_META = {
  squawk:    { icon: '🆘', label: 'Squawk' },
  orbit:     { icon: '🔄', label: 'Orbit / loiter' },
  descent:   { icon: '⚠️', label: 'Emergency descent' },
  integrity: { icon: '🛑', label: 'Data integrity' },
  rarity:    { icon: '✨', label: 'Rarity' },
  survey:    { icon: '🗺️', label: 'Survey / patrol' },
  goaround:  { icon: '🛫', label: 'Go-around' },
  military:  { icon: '🪖', label: 'Military' }
};

function loadDetections() {
  stopDetections();
  fetchDetections();
  detState.timer = setInterval(fetchDetections, 6000);
}
function stopDetections() {
  if (detState.timer) { clearInterval(detState.timer); detState.timer = null; }
}
async function fetchDetections() {
  try {
    const { detections } = await (await fetch('/api/detections')).json();
    detState.data = detections || [];
    renderDetections();
  } catch { /* keep last */ }
}
function renderDetections() {
  const now = Date.now();
  const rows = detState.data.filter((d) => detState.filter === 'all' || d.type === detState.filter);
  $('#det-count').textContent = rows.length ? `${rows.length} shown` : '';
  if (!rows.length) {
    $('#det-list').innerHTML = `<div class="det-empty muted">${detState.data.length
      ? 'No detections of this type.'
      : 'No anomalies detected yet. Detectors run continuously on the live stream — squawk emergencies, orbits, emergency descents, spoofing signatures and rarities will appear here.'}</div>`;
    return;
  }
  $('#det-list').innerHTML = rows.map((d) => {
    const m = DET_META[d.type] || { icon: '•', label: d.type };
    const metrics = d.metrics
      ? Object.entries(d.metrics).map(([k, v]) => `<span class="det-metric">${esc(k)}: <b>${esc(String(v))}</b></span>`).join('')
      : '';
    const ac = d.callsign || d.registration || (d.hex ? d.hex.toUpperCase() : '');
    return `<div class="det-card sev-${esc(d.severity)}"${d.hex ? ` data-hex="${esc(d.hex)}"` : ''}>
      <div class="det-ico">${m.icon}</div>
      <div class="det-body">
        <div class="det-title">${esc(d.title)}</div>
        <div class="det-detail">${esc(d.detail)}</div>
        <div class="det-meta"><span class="det-sev sev-${esc(d.severity)}">${esc(d.severity)}</span>
          <span class="det-type">${esc(m.label)}</span>
          ${ac ? `<span class="det-ac">${esc(ac)}</span>` : ''}
          <span class="det-time">${fmt.dateTime(d.ts)}</span>${metrics}</div>
      </div>
    </div>`;
  }).join('');
}
$('#det-filters').addEventListener('click', (e) => {
  const chip = e.target.closest('.det-chip');
  if (!chip) return;
  detState.filter = chip.dataset.dtype;
  $$('#det-filters .det-chip').forEach((c) => c.classList.toggle('active', c === chip));
  renderDetections();
});
$('#det-list').addEventListener('click', (e) => {
  const card = e.target.closest('.det-card[data-hex]');
  if (!card) return;
  const hex = card.dataset.hex;
  $('#tabs button[data-tab="map"]').click();
  if (state.aircraft.has(hex)) selectAircraft(hex, true);
});

// ----------------------------------------------------------------- spotted
function spottedSinceMs(range) {
  if (range === 'today') { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
  if (range === 'month') return Date.now() - 30 * 86400000;
  if (range === 'all') return 0; // everything still retained (matches the log/stats retention)
  return Date.now() - 7 * 86400000; // week
}

state.spotted = [];
state.spottedSort = { key: 'lastSeen', dir: -1 }; // default: most recent first
state.spottedPage = 1;
const spottedRoute = new Map(); // callsign -> route | null

function spottedPageSize() {
  const v = $('#spotted-pagesize').value;
  return v === 'all' ? Infinity : parseInt(v, 10) || 25;
}

// small concurrency-limited runner so we don't hammer planespotters / adsbdb
async function runPool(items, worker, concurrency = 4) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length) await worker(queue.shift());
  });
  await Promise.all(runners);
}

async function loadSpotted() {
  const range = $('#spotted-range').value;
  const since = spottedSinceMs(range);
  if (!swrRead(`spotted:${range}`)) $('#spotted-count').textContent = 'Loading…';
  const apply = (data) => { state.spotted = data.spotted || []; state.spottedPage = 1; renderSpotted(); };
  try {
    await swr(`/api/spotted?since=${since}`, `spotted:${range}`, apply);
  } catch {
    if (!state.spotted || !state.spotted.length) $('#spotted-count').textContent = 'Failed to load.';
  }
}

function sortSpotted(rows) {
  const { key, dir } = state.spottedSort;
  return [...rows].sort((a, b) => {
    let va = key === 'callsign' ? (a.callsign || a.registration || a.hex) : a[key];
    let vb = key === 'callsign' ? (b.callsign || b.registration || b.hex) : b[key];
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'string') return va.localeCompare(vb) * dir;
    return (va - vb) * dir;
  });
}

function spottedRouteHtml(cs) {
  if (!cs) return '<span class="muted">—</span>';
  if (!spottedRoute.has(cs)) return '<span class="muted">…</span>';
  const entry = spottedRoute.get(cs);
  const route = entry?.route;
  if (route && (route.origin || route.destination)) {
    const o = route.origin, d = route.destination;
    const badge = entry.agreement === 'confirmed'
      ? ' <span class="rt-ok" title="confirmed by adsbdb + hexdb">✓</span>'
      : entry.agreement === 'conflict'
        ? ' <span class="rt-warn" title="route databases disagree — treat with caution">⚠</span>'
        : '';
    return `<span title="${esc(o ? o.name + ', ' + o.country : '?')} → ${esc(d ? d.name + ', ' + d.country : '?')}">${esc(o?.iata || o?.icao || '?')} → ${esc(d?.iata || d?.icao || '?')}</span>${badge}`;
  }
  return '<span class="muted">no route</span>';
}

function spottedPhotoHtml(s) {
  // Load straight from the server-side image proxy (cached on disk, reliable).
  // onerror swaps in a ✈ placeholder when there's no photo.
  const hex = esc(String(s.hex || '').replace(/[^0-9a-fA-F]/g, '').slice(0, 6));
  return `<a href="https://www.planespotters.net/hex/${hex.toUpperCase()}" target="_blank" rel="noopener" title="photos on planespotters.net">
    <img class="spotted-thumb" src="/api/photo/${hex}" loading="lazy" alt="" data-fallback="1"></a>`;
}

function renderSpotted() {
  // header sort indicators
  $$('#spotted-table th[data-sort]').forEach((th) => {
    const k = th.dataset.sort;
    th.classList.toggle('sorted', k === state.spottedSort.key);
    th.dataset.arrow = k === state.spottedSort.key ? (state.spottedSort.dir > 0 ? ' ▲' : ' ▼') : '';
  });

  const sorted = sortSpotted(state.spotted);
  const size = spottedPageSize();
  const total = sorted.length;
  const totalPages = size === Infinity ? 1 : Math.max(1, Math.ceil(total / size));
  if (state.spottedPage > totalPages) state.spottedPage = totalPages;
  if (state.spottedPage < 1) state.spottedPage = 1;
  const start = size === Infinity ? 0 : (state.spottedPage - 1) * size;
  const end = size === Infinity ? total : Math.min(total, start + size);
  const rows = sorted.slice(start, end);

  $('#spotted-count').textContent = total
    ? `${total} aircraft${total > rows.length ? ` · showing ${start + 1}–${end}` : ''}`
    : '0 aircraft';

  $('#spotted-table tbody').innerHTML = rows.length
    ? rows
        .map((s) => {
          const tags = (s.tags || []).filter(Boolean).map((t) => `<span class="badge">${esc(t)}</span>`).join(' ');
          const label = esc(s.callsign || s.registration || s.hex.toUpperCase());
          const closest = s.minDistKm != null ? `${s.minDistKm.toFixed(1)} km` : '—';
          const link = /^https?:\/\//i.test(s.link || '') ? esc(s.link) : '';
          return `<tr data-hex="${esc(s.hex)}" data-cs="${esc(s.callsign || '')}">
            <td class="spotted-photo" data-hex="${esc(s.hex)}">${spottedPhotoHtml(s)}</td>
            <td>${flagHtml(s.country)}<b>${label}</b>${s.registration && s.registration !== (s.callsign || s.registration || s.hex.toUpperCase()) ? ` <span class="muted">${esc(s.registration)}</span>` : ''}
              ${link ? ` <a href="${link}" target="_blank" rel="noopener" title="plane-alert-db link">↗</a>` : ''}</td>
            <td>${esc(s.operator) || '—'}</td>
            <td>${esc(s.type || s.icaoType) || '—'}</td>
            <td>${esc(s.category) || '—'}</td>
            <td>${tags || '—'}</td>
            <td>${s.sessions}×</td>
            <td>${fmt.dateTime(s.firstSeen)}</td>
            <td>${fmt.dateTime(s.lastSeen)}</td>
            <td class="auth-only">${closest}</td>
            <td class="spotted-route" data-cs="${esc(s.callsign || '')}">${spottedRouteHtml(s.callsign)}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="11" class="muted">No plane-alert-db aircraft seen in this period.</td></tr>`;

  // clicking a row (not a link) selects the plane if it's live
  $$('#spotted-table tbody tr[data-hex]').forEach((tr) =>
    tr.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      const hex = tr.dataset.hex;
      if (state.aircraft.has(hex)) {
        $$('#tabs button[data-tab]').forEach((b) => b.classList.remove('active'));
        $('#tabs button[data-tab="map"]').classList.add('active');
        $$('.tab').forEach((t) => t.classList.remove('active'));
        $('#tab-map').classList.add('active');
        setTimeout(() => { map.invalidateSize(); selectAircraft(hex, true); }, 60);
      }
    })
  );

  renderSpottedPager(totalPages);
  // only the rows actually on screen need their routes fetched
  hydrateSpotted(rows);
}

// Reusable windowed pager: « Prev  1 … 4 [5] 6 … 12  Next » — capped to a few
// numbers around the current page. Calls go(page) when a page button is clicked.
function renderPager(el, totalPages, current, go) {
  if (!el) return;
  if (totalPages <= 1) { el.innerHTML = ''; return; }
  const cur = current;
  const pages = [];
  const window = 2; // pages either side of current
  const lo = Math.max(1, cur - window);
  const hi = Math.min(totalPages, cur + window);
  if (lo > 1) { pages.push(1); if (lo > 2) pages.push('…'); }
  for (let p = lo; p <= hi; p++) pages.push(p);
  if (hi < totalPages) { if (hi < totalPages - 1) pages.push('…'); pages.push(totalPages); }

  const btn = (label, page, opts = {}) => {
    const { disabled = false, active = false } = opts;
    return `<button class="pager-btn${active ? ' active' : ''}"${disabled ? ' disabled' : ''} data-page="${page}">${label}</button>`;
  };

  el.innerHTML =
    btn('‹ Prev', cur - 1, { disabled: cur <= 1 }) +
    pages.map((p) => (p === '…' ? '<span class="pager-gap">…</span>' : btn(String(p), p, { active: p === cur }))).join('') +
    btn('Next ›', cur + 1, { disabled: cur >= totalPages });

  el.querySelectorAll('.pager-btn[data-page]').forEach((b) =>
    b.addEventListener('click', () => {
      const p = parseInt(b.dataset.page, 10);
      if (!Number.isFinite(p) || p === cur) return;
      go(p);
    })
  );
}

function renderSpottedPager(totalPages) {
  renderPager($('#spotted-pager'), totalPages, state.spottedPage, (p) => {
    state.spottedPage = p;
    renderSpotted();
  });
}

// Photos load directly from the cached image proxy (<img src>), so only the
// routes need background fetching here. Hydrates just the rows passed in (the
// current page), so we don't fetch routes for aircraft that aren't visible.
function hydrateSpotted(rows) {
  const needRoute = (rows || []).filter((s) => s.callsign && !spottedRoute.has(s.callsign));
  runPool(needRoute, async (s) => {
    let entry = { route: null, agreement: null };
    try {
      const r = await (await fetch(`/api/route/${encodeURIComponent(s.callsign)}`)).json();
      entry = { route: r.route, agreement: r.agreement };
    } catch { /* ignore */ }
    spottedRoute.set(s.callsign, entry);
    // Match by dataset value (no CSS-selector interpolation — a callsign with a
    // quote would break the selector and is an injection vector).
    $$('#spotted-table td.spotted-route').forEach((c) => {
      if (c.dataset.cs === s.callsign) c.innerHTML = spottedRouteHtml(s.callsign);
    });
  });
}

// Replace a broken/absent photo with a ✈ placeholder. Done via a capture-phase
// listener (image 'error' doesn't bubble) instead of an inline onerror handler,
// so the strict Content-Security-Policy (no inline scripts) stays intact.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img && img.tagName === 'IMG' && img.dataset.fallback) {
    const cell = img.closest('.spotted-photo') || img.parentElement;
    if (cell) cell.innerHTML = '<span class="ph-skel ph-none">✈</span>';
  }
}, true);

$('#spotted-range').addEventListener('change', loadSpotted);
$('#spotted-pagesize').addEventListener('change', () => {
  state.spottedPage = 1;
  renderSpotted();
});
$$('#spotted-table th[data-sort]').forEach((th) =>
  th.addEventListener('click', () => {
    const k = th.dataset.sort;
    if (state.spottedSort.key === k) state.spottedSort.dir *= -1;
    else state.spottedSort = { key: k, dir: k === 'lastSeen' || k === 'firstSeen' || k === 'sessions' ? -1 : 1 };
    state.spottedPage = 1;
    renderSpotted();
  })
);

// ----------------------------------------------------------------- history page
// Every aircraft the receiver has logged, aggregated per hex, searchable + paginated
// (server-side). Click a photo to enlarge; "track" draws the recorded path on the map.
// Default direction per sortable column (text A→Z, "max"/dates newest first, closest first).
const HIST_DEFAULT_DIR = {
  reg: 'asc', hex: 'asc', type: 'asc', callsign: 'asc', operator: 'asc', route: 'asc', zones: 'asc',
  maxAlt: 'desc', minAlt: 'asc', maxSpeed: 'desc', dist: 'asc', first: 'desc', last: 'desc', visits: 'desc', flags: 'desc'
};
const histState = { q: '', sort: 'last', dir: 'desc', pageSize: 50, page: 1, total: 0, rows: [], lastHex: null, scroll: 0 };
try {
  const saved = JSON.parse(localStorage.getItem('vmp-hist-sort') || 'null');
  if (saved && HIST_DEFAULT_DIR[saved.sort]) { histState.sort = saved.sort; histState.dir = saved.dir === 'asc' ? 'asc' : 'desc'; }
} catch { /* storage unavailable */ }
let histSearchTimer = null;
let histLoadSeq = 0;
async function loadHistory() {
  const params = new URLSearchParams({ q: histState.q, sort: histState.sort, dir: histState.dir, limit: histState.pageSize, page: histState.page });
  const seq = ++histLoadSeq;
  let data;
  try { data = await (await fetch(`/api/history?${params}`)).json(); } catch { return false; }
  if (seq !== histLoadSeq) return false; // a newer request (typing, sort click) superseded this one
  histState.total = data.total || 0;
  histState.rows = data.rows || [];
  renderHistory(histState.rows);
  return true;
}
function setHistSort(key, dir) {
  histState.sort = key;
  histState.dir = dir || HIST_DEFAULT_DIR[key] || 'desc';
  histState.page = 1;
  try { localStorage.setItem('vmp-hist-sort', JSON.stringify({ sort: histState.sort, dir: histState.dir })); } catch { /* */ }
  loadHistory();
}
function syncHistSortUI() {
  const sel = $('#hist-sort'); if (sel) sel.value = histState.sort;
  const db = $('#hist-dir');
  if (db) {
    db.textContent = histState.dir === 'asc' ? '↑' : '↓';
    db.title = histState.dir === 'asc' ? 'Ascending — click for descending' : 'Descending — click for ascending';
  }
  $$('#hist-table th[data-sort]').forEach((th) => {
    const on = th.dataset.sort === histState.sort;
    th.classList.toggle('sorted', on);
    th.dataset.arrow = on ? (histState.dir === 'asc' ? ' ▲' : ' ▼') : '';
  });
}
function renderHistory(rows) {
  syncHistSortUI();
  const tb = $('#hist-table tbody');
  if (!rows.length) {
    tb.innerHTML = `<tr><td colspan="17" class="muted">${histState.q ? 'No matches.' : 'No aircraft logged yet.'}</td></tr>`;
    $('#hist-count').textContent = ''; $('#hist-pager').innerHTML = '';
    return;
  }
  tb.innerHTML = rows.map((r) => {
    const label = r.registration || r.callsign || r.hex.toUpperCase();
    const route = (r.origin || r.destination) ? `${esc(r.origin || '?')} → ${esc(r.destination || '?')}` : '—';
    const flags = [
      r.spotted ? '<span class="badge" title="In the Spotted list (plane-alert-db)">📖</span>' : '',
      r.favorite ? '<span class="badge" title="Favourite (logbook)">♥</span>' : '',
      r.note ? `<span class="badge" title="Logbook: ${esc(r.note)}">📝</span>` : '',
      r.watch ? `<button class="hist-unwatch" data-id="${esc(r.watch.id)}" title="On your watchlist — click to remove">⭐✕</button>` : ''
    ].filter(Boolean).join(' ') || '—';
    const zones = (r.zones && r.zones.length) ? esc(r.zones.join(', ')) : '—';
    // Airline (from the callsign) first; the registered operator underneath when it differs
    // (wet lease, private/military/state aircraft without an airline callsign).
    const opDiff = r.operator && (!r.airline || r.operator.toLowerCase() !== r.airline.toLowerCase());
    const operator = r.airline
      ? esc(r.airline) + (opDiff ? `<br><span class="muted hist-op" title="Operator">${esc(r.operator)}</span>` : '')
      : (r.operator ? esc(r.operator) : '—');
    return `<tr data-hex="${esc(r.hex)}" data-from="${r.firstSeen}" data-to="${r.lastSeen}"${r.hex === histState.lastHex ? ' class="hist-last"' : ''}>
      <td class="hist-photo"><img class="hist-thumb" src="/api/photo/${esc(r.hex)}" loading="lazy" alt="" data-fallback="1" data-label="${esc(label)}"></td>
      <td>${esc(r.registration) || '—'}</td>
      <td class="mono">${esc(r.hex.toUpperCase())}</td>
      <td>${esc(r.type) || '—'}</td>
      <td>${esc(r.callsign) || '—'}</td>
      <td class="hist-operator">${operator}</td>
      <td>${route}</td>
      <td>${r.maxAlt != null ? fmt.alt(r.maxAlt) : '—'}</td>
      <td>${r.minAlt != null ? fmt.alt(r.minAlt) : '—'}</td>
      <td>${r.maxSpeed != null ? fmt.spd(r.maxSpeed) : '—'}</td>
      <td>${r.minDistKm != null ? fmt.dist(+r.minDistKm.toFixed(1)) : '—'}</td>
      <td>${fmt.dateTime(r.firstSeen)}</td>
      <td>${fmt.dateTime(r.lastSeen)}</td>
      <td>${r.visits}</td>
      <td class="hist-zones">${zones}</td>
      <td class="hist-flags">${flags}</td>
      <td><button class="hist-track" title="Show the recorded track on the map">🛰 track</button></td>
    </tr>`;
  }).join('');
  const from = (histState.page - 1) * histState.pageSize + 1;
  $('#hist-count').textContent = `${from}–${from + rows.length - 1} of ${histState.total.toLocaleString()}`;
  const pages = Math.max(1, Math.ceil(histState.total / histState.pageSize)), p = histState.page;
  $('#hist-pager').innerHTML =
    `<button class="hp" data-p="1" ${p <= 1 ? 'disabled' : ''}>« First</button>`
    + `<button class="hp" data-p="${p - 1}" ${p <= 1 ? 'disabled' : ''}>‹ Prev</button>`
    + `<span class="muted">Page ${p} / ${pages}</span>`
    + `<button class="hp" data-p="${p + 1}" ${p >= pages ? 'disabled' : ''}>Next ›</button>`
    + `<button class="hp" data-p="${pages}" ${p >= pages ? 'disabled' : ''}>Last »</button>`;
}
// Draw a logged aircraft's recorded track on the map, SPLIT INTO SEPARATE FLIGHTS so
// multiple passes (a scheduled flight several times a day) or back-and-forth sessions
// don't read as one tangled line. A gap > 30 min between points = a new flight; a
// short gap (signal loss) is kept within the flight and drawn dashed. Each flight gets
// its own colour + a numbered start marker; clicking one opens its details pane.
const FLIGHT_GAP_MS = 30 * 60 * 1000;
const FLIGHT_COLORS = ['#38bdf8', '#f59e0b', '#a855f7', '#22c55e', '#f43f5e', '#ec4899', '#14b8a6', '#eab308', '#60a5fa', '#fb923c'];
let flightLayers = [];
let flightData = null;      // { hex, label, flights: [[pt,…],…] } for the tracks on the map
let flightClickAt = 0;      // a track click must not also count as an empty-map click
function clearFlightTracks() {
  for (const l of flightLayers) { try { map.removeLayer(l); } catch { /* */ } }
  flightLayers = [];
  flightData = null;
  document.getElementById('flight-legend')?.remove();
  histState.fromHistory = false;
}
async function showHistoryTrack(hex, from, to, label) {
  clearHistTrack(); // also clears any flight tracks (hooked into clearHistTrack)
  let pts;
  try {
    const r = await fetch(`/api/aircraft/${hex}/track?from=${from}&to=${to}`);
    if (!r.ok) { toast({ kind: 'test', title: 'Track', message: 'No recorded track for this aircraft.' }); return; }
    pts = ((await r.json()).track || []).filter((p) => p.lat != null && p.lon != null).sort((a, b) => a.ts - b.ts);
  } catch { toast({ kind: 'test', title: 'Track', message: 'Could not load the track.' }); return; }
  if (pts.length < 2) { toast({ kind: 'test', title: 'Track', message: 'No recorded track — older than the replay retention window (see Settings).' }); return; }
  const flights = []; let cur = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].ts - pts[i - 1].ts > FLIGHT_GAP_MS) { flights.push(cur); cur = []; }
    cur.push(pts[i]);
  }
  if (cur.length) flights.push(cur);
  const bounds = [];
  flights.forEach((fp, idx) => {
    const color = FLIGHT_COLORS[idx % FLIGHT_COLORS.length];
    const layer = L.featureGroup();
    let seg = [];
    const flush = () => { if (seg.length >= 2) L.polyline(seg, { color, weight: 3, opacity: 0.9, bubblingMouseEvents: false, className: 'flight-line' }).addTo(layer); };
    const SIGNAL_LOSS_MS = 120000; // within a flight, a gap longer than this = signal loss (dashed)
    for (let i = 0; i < fp.length; i++) {
      const ll = [fp[i].lat, fp[i].lon]; bounds.push(ll);
      if (i > 0 && fp[i].ts - fp[i - 1].ts > SIGNAL_LOSS_MS) { // signal loss within the flight
        flush();
        L.polyline([[fp[i - 1].lat, fp[i - 1].lon], ll], { color, weight: 1.5, opacity: 0.45, dashArray: '4 6', bubblingMouseEvents: false, className: 'flight-line' }).addTo(layer);
        seg = [ll]; continue;
      }
      seg.push(ll);
    }
    flush();
    const f0 = fp[0], f1 = fp[fp.length - 1];
    // Direction arrows along the flight, so you can see which way it went.
    for (const a of flightArrows(fp)) {
      L.marker([a.lat, a.lon], { interactive: false, keyboard: false,
        icon: L.divIcon({ className: 'flight-arrow', html: `<span style="color:${color};transform:rotate(${Math.round(a.brg)}deg)">▲</span>`, iconSize: [14, 14], iconAnchor: [7, 7] }) })
        .addTo(layer);
    }
    // Start: the numbered badge with a green ring; end: a red square. Both carry a time
    // label, shown permanently for a few flights or for the one that is highlighted.
    const startM = L.marker([f0.lat, f0.lon], { zIndexOffset: 600, icon: L.divIcon({ className: 'flight-num flight-start', html: `<span style="background:${color}">${idx + 1}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }) })
      .bindTooltip(`▶ Start ${fmt.hm(f0.ts)}`, { direction: 'top', offset: [0, -12], className: 'flight-tip flight-tip-start' }).addTo(layer);
    const endM = L.marker([f1.lat, f1.lon], { zIndexOffset: 500, icon: L.divIcon({ className: 'flight-num flight-end', html: `<span style="border-color:${color}">■</span>`, iconSize: [20, 20], iconAnchor: [10, 10] }) })
      .bindTooltip(`■ End ${fmt.hm(f1.ts)}`, { direction: 'bottom', offset: [0, 10], className: 'flight-tip flight-tip-end' }).addTo(layer);
    startM.options.flightLabel = true; endM.options.flightLabel = true;
    // A 3 px line is nearly impossible to hit with a mouse, let alone a finger: an
    // invisible, wide copy of the whole flight takes the clicks (and the hover tooltip).
    L.polyline(fp.map((p) => [p.lat, p.lon]), { color, weight: 18, opacity: 0, hit: true, bubblingMouseEvents: false, className: 'flight-hit' })
      .bindTooltip(`Flight ${idx + 1} · click for details`, { sticky: true }).addTo(layer);
    layer.on('click', (e) => {
      flightClickAt = Date.now();
      if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
      showFlightDetail(idx);
    });
    layer.addTo(map); flightLayers.push(layer);
  });
  flightData = { hex, label: label || hex.toUpperCase(), flights };
  setFlightLabels(null);
  buildFlightLegend(label || hex.toUpperCase(), flights);
  state.follow = false; $('#d-follow')?.classList.remove('active');
  if (bounds.length) { try { map.fitBounds(L.latLngBounds(bounds).pad(0.15), { maxZoom: 11 }); } catch { /* */ } }
}
// Evenly spaced points (with the local heading) along a flight for direction arrows:
// about one per 8 km, at least 1 and at most 8, never right on the start or end.
function flightArrows(fp) {
  const cum = [0];
  for (let i = 1; i < fp.length; i++) cum.push(cum[i - 1] + kmBetween(fp[i - 1], fp[i]));
  const total = cum[cum.length - 1];
  if (!(total > 0.5)) return [];
  const n = Math.max(1, Math.min(8, Math.round(total / 8)));
  const out = []; let j = 1;
  for (let k = 1; k <= n; k++) {
    const d = total * k / (n + 1);
    while (j < fp.length - 1 && cum[j] < d) j++;
    const a = fp[j - 1], b = fp[j], seg = cum[j] - cum[j - 1];
    if (!(seg > 0)) continue;
    const f = (d - cum[j - 1]) / seg;
    out.push({ lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, brg: bearingDeg(a, b) });
  }
  return out;
}
function bearingDeg(a, b) {
  const r = Math.PI / 180, dl = (b.lon - a.lon) * r;
  const y = Math.sin(dl) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
}
// Start/end time labels: always on when there are only a few flights, otherwise
// only for the highlighted flight (hover still shows them for the others).
function setFlightLabels(idx) {
  const few = flightLayers.length <= 3;
  flightLayers.forEach((layer, j) => {
    const show = idx != null ? j === idx : few;
    layer.eachLayer((l) => {
      if (!l.options.flightLabel) return;
      const t = l.getTooltip(); if (!t) return;
      l.unbindTooltip();
      l.bindTooltip(t.getContent(), { ...t.options, permanent: show });
      if (show) l.openTooltip();
    });
  });
}
// Return from a History "track" to the History page, where you left it (same page,
// search, sort and scroll position), with the aircraft you just viewed highlighted.
function backToHistory() {
  if (state.flightDetail) closeFlightDetail();
  clearHistTrack();
  document.querySelector('#tabs button[data-tab="history"]')?.click();
}
function buildFlightLegend(title, flights) {
  document.getElementById('flight-legend')?.remove();
  const el = document.createElement('div');
  el.id = 'flight-legend';
  const rows = flights.map((fp, idx) => {
    const color = FLIGHT_COLORS[idx % FLIGHT_COLORS.length];
    const t0 = new Date(fp[0].ts), t1 = new Date(fp[fp.length - 1].ts);
    const sameDay = t0.toDateString() === t1.toDateString();
    const d = (t) => fmt.dayTime(t);
    const when = `${d(t0)} – ${sameDay ? fmt.hm(t1) : d(t1)}`;
    return `<button class="fl-row" data-i="${idx}"><span class="fl-dot" style="background:${color}"></span><span class="fl-n">${idx + 1}</span><span class="fl-when">${esc(when)}</span></button>`;
  }).join('');
  el.innerHTML = `<div class="fl-head"><span>🛰 ${esc(title)} · ${flights.length} flight${flights.length > 1 ? 's' : ''}</span><button class="fl-close" title="Hide tracks">✕</button></div>`
    + `<div class="fl-body">${rows}</div>`
    + '<div class="fl-hint muted">Click a flight (here or on the map) for its details</div>';
  document.body.appendChild(el);
  el.querySelector('.fl-close').addEventListener('click', () => {
    if (state.flightDetail) closeFlightDetail();
    clearFlightTracks();
  });
  el.querySelectorAll('.fl-row').forEach((b) => b.addEventListener('click', () => {
    const i = +b.dataset.i;
    if (state.flightDetail && state.flightDetail.idx === i) closeFlightDetail();
    else showFlightDetail(i);
  }));
}

// ---- details pane for one recorded flight (History → track → click a flight)
// Reuses the aircraft details panel, filled from the recorded track points plus the
// matching sighting, instead of live data. Closing it keeps the tracks on the map, so
// another flight can be picked straight away.
function highlightFlight(idx) {
  flightLayers.forEach((layer, j) => {
    const on = idx == null || j === idx;
    layer.eachLayer((l) => {
      if (l.setStyle && !l.options.hit) l.setStyle({ opacity: on ? (l.options.dashArray ? 0.45 : 0.9) : 0.15 });
      else if (l.setOpacity) l.setOpacity(on ? 1 : 0.3); // start/end markers and direction arrows
    });
    if (on && idx != null) layer.eachLayer((l) => l.bringToFront?.());
  });
  document.querySelectorAll('#flight-legend .fl-row').forEach((r) => r.classList.toggle('active', idx != null && +r.dataset.i === idx));
  setFlightLabels(idx);
}
function closeFlightDetail() {
  state.flightDetail = null;
  document.body.classList.remove('fl-detail');
  state.selected = null;
  if ($('#d-follow')) $('#d-follow').style.display = '';
  $('#detail').classList.add('hidden');
  highlightFlight(null);
  renderAircraft();
}
async function showFlightDetail(idx) {
  if (!flightData || !flightData.flights[idx]) return;
  const { hex, flights } = flightData;
  const fp = flights[idx];
  if (state.autoFollow) { state.autoFollow = false; $('#autofollow-btn').classList.remove('active'); }
  clearSelTrail();
  state.selected = hex;
  state.follow = false;
  const stats = flightStats(fp);
  state.flightDetail = { hex, idx, stats, ac: { hex, flight: stats.callsign || '' } };
  $('#d-follow').classList.remove('active');
  $('#d-follow').style.display = 'none'; // nothing to follow on a past flight
  $('#detail').classList.remove('hidden');
  document.body.classList.add('fl-detail');
  highlightFlight(idx);
  fitFlight(fp);
  renderFlightDetail(null);
  renderAircraft();
  refreshWatchButtons();
  loadDetailExtras(hex, { route: false });
  loadNote(hex);
  // The sighting that overlaps this flight holds registration, type, operator, route.
  try {
    const { history } = await (await fetch(`/api/aircraft/${hex}/history`)).json();
    if (state.flightDetail?.hex !== hex || state.flightDetail.idx !== idx) return;
    renderFlightDetail(matchSighting(history || [], fp[0].ts, fp[fp.length - 1].ts));
  } catch { /* the track-based details are already shown */ }
}
// Frame one flight in the part of the map the details pane leaves free (a side
// panel on desktop, a bottom sheet on phones).
function fitFlight(fp) {
  try {
    const box = $('#map').getBoundingClientRect(), d = $('#detail').getBoundingClientRect();
    const sheet = d.top > box.top + box.height * 0.3;
    const br = sheet ? [20, Math.max(20, box.bottom - d.top + 20)] : [Math.max(20, box.right - d.left + 20), 20];
    map.fitBounds(L.latLngBounds(fp.map((p) => [p.lat, p.lon])), { paddingTopLeft: [20, 70], paddingBottomRight: br, maxZoom: 11 });
  } catch { /* */ }
}
// Pick the sighting session that overlaps [t0, t1] the most (null when none does).
function matchSighting(history, t0, t1) {
  let best = null, bestOv = -Infinity;
  for (const h of history) {
    const ov = Math.min(h.last_seen, t1) - Math.max(h.first_seen, t0);
    if (ov > -120000 && ov > bestOv) { best = h; bestOv = ov; }
  }
  return best;
}
function kmBetween(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}
function flightStats(fp) {
  const alts = fp.map((p) => p.alt).filter(Number.isFinite);
  const spds = fp.map((p) => p.gs).filter(Number.isFinite);
  let km = 0, gaps = 0;
  for (let i = 1; i < fp.length; i++) {
    km += kmBetween(fp[i - 1], fp[i]);
    if (fp[i].ts - fp[i - 1].ts > 120000) gaps++;
  }
  const cs = {};
  for (const p of fp) if (p.callsign) cs[p.callsign.trim()] = (cs[p.callsign.trim()] || 0) + 1;
  const callsign = Object.entries(cs).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  return {
    t0: fp[0].ts, t1: fp[fp.length - 1].ts, points: fp.length, km, gaps, callsign,
    maxAlt: alts.length ? Math.max(...alts) : null, minAlt: alts.length ? Math.min(...alts) : null,
    maxGs: spds.length ? Math.max(...spds) : null,
    avgGs: spds.length ? Math.round(spds.reduce((a, b) => a + b, 0) / spds.length) : null,
    start: fp[0], end: fp[fp.length - 1],
    trail: fp.map((p) => [p.lat, p.lon, p.alt, p.ts])
  };
}
function renderFlightDetail(sighting) {
  const fd = state.flightDetail; if (!fd) return;
  const { hex, idx, stats: st } = fd;
  const callsign = st.callsign || sighting?.callsign || null;
  fd.ac = {
    hex, flight: callsign || '', registration: sighting?.registration || '', type: sighting?.type || '',
    airline: sighting?.airline || '', category: sighting?.category || ''
  };
  lastDetailCs = null; // the live header cache must not skip the next live render
  $('#d-callsign').innerHTML = airlineLogoHtml(callsign) + esc(callsign || sighting?.registration || hex.toUpperCase());
  $('#d-sub').textContent = [hex.toUpperCase(), sighting?.registration, sighting?.type, sighting?.airline].filter(Boolean).join(' · ');
  const color = FLIGHT_COLORS[idx % FLIGHT_COLORS.length];
  const badges = [`<span class="badge" style="border-color:${color};color:${color}">Recorded flight ${idx + 1}</span>`];
  if (sighting?.category) badges.push(`<span class="badge">${esc(sighting.category)}</span>`);
  $('#d-badges').innerHTML = badges.join('');
  const sameDay = new Date(st.t0).toDateString() === new Date(st.t1).toDateString();
  const cells = [
    ['Start', esc(fmt.dateTime(st.t0))],
    ['End', esc(sameDay ? fmt.time(st.t1) : fmt.dateTime(st.t1))],
    ['Duration', fmt.dur((st.t1 - st.t0) / 1000)],
    ['Distance tracked', `${st.km.toFixed(1)} km`],
    ['Max altitude', fmt.alt(st.maxAlt)],
    ['Min altitude', fmt.alt(st.minAlt)],
    ['Max speed', fmt.spd(st.maxGs)],
    ['Avg speed', fmt.spd(st.avgGs)],
    ...(isAuthed() && sighting?.min_dist_km != null ? [['Closest', fmt.dist(Math.round(sighting.min_dist_km * 10) / 10)]] : []),
    ['Positions', `${st.points.toLocaleString()}${st.gaps ? ` · ${st.gaps} gap${st.gaps > 1 ? 's' : ''}` : ''}`],
    ['First position', `${st.start.lat.toFixed(3)}, ${st.start.lon.toFixed(3)}`],
    ['Last position', `${st.end.lat.toFixed(3)}, ${st.end.lon.toFixed(3)}`]
  ];
  $('#d-grid').innerHTML = cells.map(([k, v]) => `<div class="d-cell"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
  try { renderAltChart({ trail: st.trail }, fmt.dur((st.t1 - st.t0) / 1000)); } catch { /* best-effort */ }
  const o = sighting?.origin, d = sighting?.destination;
  $('#d-route').innerHTML = (o || d)
    ? `<div class="route-box"><div class="route-airport"><div class="code">${esc(o || '?')}</div></div>
        <div class="route-arrow">→</div>
        <div class="route-airport" style="text-align:right"><div class="code">${esc(d || '?')}</div></div></div>
       <div class="route-eta muted">Route as looked up while the aircraft was tracked</div>`
    : '<span class="muted">No route recorded for this flight</span>';
  $('#d-zones-section').style.display = 'none';
  refreshWatchButtons();
}
// Photo lightbox. Opened from History it can browse: ‹ › (or ←/→) step to the
// previous/next aircraft in the list, turning the page at either end.
const imgNav = { active: false, idx: 0, busy: false };
function openImgModal(src, caption, nav = false) {
  imgNav.active = !!nav;
  const img = $('#img-modal-img');
  $('#img-modal-none')?.classList.add('hidden');
  img.classList.remove('hidden');
  img.src = src; $('#img-modal-cap').textContent = caption || '';
  $('#img-modal-prev')?.classList.toggle('hidden', !nav);
  $('#img-modal-next')?.classList.toggle('hidden', !nav);
  $('#img-modal').classList.remove('hidden');
  if (nav) updateImgNavButtons();
}
function closeImgModal() { $('#img-modal')?.classList.add('hidden'); imgNav.active = false; }
function histLabel(r) { return r.registration || r.callsign || r.hex.toUpperCase(); }
function histCaption(r, i) {
  const n = (histState.page - 1) * histState.pageSize + i + 1;
  const bits = [histLabel(r), r.type, r.callsign && r.callsign !== histLabel(r) ? r.callsign : null].filter(Boolean);
  return `${bits.join(' · ')}  —  ${n.toLocaleString()} / ${histState.total.toLocaleString()}`;
}
function showHistPhoto(i) {
  const r = histState.rows[i]; if (!r) return;
  imgNav.idx = i;
  histState.lastHex = r.hex;
  $$('#hist-table tr.hist-last').forEach((t) => t.classList.remove('hist-last'));
  const tr = $(`#hist-table tr[data-hex="${r.hex}"]`);
  if (tr) { tr.classList.add('hist-last'); tr.scrollIntoView({ block: 'nearest' }); }
  openImgModal(`/api/photo/${r.hex}`, histCaption(r, i), true);
}
function updateImgNavButtons() {
  const abs = (histState.page - 1) * histState.pageSize + imgNav.idx;
  const p = $('#img-modal-prev'), n = $('#img-modal-next');
  if (p) p.disabled = abs <= 0;
  if (n) n.disabled = abs >= histState.total - 1;
}
async function stepHistPhoto(delta) {
  if (!imgNav.active || imgNav.busy) return;
  let i = imgNav.idx + delta;
  if (i >= 0 && i < histState.rows.length) { showHistPhoto(i); return; }
  const pages = Math.max(1, Math.ceil(histState.total / histState.pageSize));
  const target = histState.page + (delta > 0 ? 1 : -1);
  if (target < 1 || target > pages) return;
  imgNav.busy = true;
  histState.page = target;
  const ok = await loadHistory();
  imgNav.busy = false;
  if (!ok || !histState.rows.length) return;
  showHistPhoto(delta > 0 ? 0 : histState.rows.length - 1);
}
$('#img-modal-img')?.addEventListener('error', () => {
  if ($('#img-modal').classList.contains('hidden')) return;
  $('#img-modal-img').classList.add('hidden');
  $('#img-modal-none')?.classList.remove('hidden');
});
$('#img-modal-prev')?.addEventListener('click', (e) => { e.stopPropagation(); stepHistPhoto(-1); });
$('#img-modal-next')?.addEventListener('click', (e) => { e.stopPropagation(); stepHistPhoto(1); });

$('#hist-search')?.addEventListener('input', (e) => { histState.q = e.target.value; histState.page = 1; clearTimeout(histSearchTimer); histSearchTimer = setTimeout(loadHistory, 300); });
$('#hist-sort')?.addEventListener('change', (e) => setHistSort(e.target.value));
$('#hist-dir')?.addEventListener('click', () => setHistSort(histState.sort, histState.dir === 'asc' ? 'desc' : 'asc'));
$$('#hist-table th[data-sort]').forEach((th) => th.addEventListener('click', () => {
  const k = th.dataset.sort;
  if (k === histState.sort) setHistSort(k, histState.dir === 'asc' ? 'desc' : 'asc');
  else setHistSort(k);
}));
$('#hist-pagesize')?.addEventListener('change', (e) => { histState.pageSize = parseInt(e.target.value, 10) || 50; histState.page = 1; loadHistory(); });
$('#hist-pager')?.addEventListener('click', (e) => { const b = e.target.closest('.hp'); if (!b || b.disabled) return; histState.page = Math.max(1, parseInt(b.dataset.p, 10) || 1); loadHistory(); });
$('#hist-table')?.addEventListener('click', async (e) => {
  const tr = e.target.closest('tr[data-hex]'); if (!tr) return;
  const hex = tr.dataset.hex;
  if (e.target.closest('.hist-thumb') || e.target.closest('.hist-photo')) {
    const i = histState.rows.findIndex((r) => r.hex === hex);
    if (i >= 0) showHistPhoto(i);
  } else if (e.target.closest('.hist-track')) {
    const label = tr.children[1]?.textContent?.trim() || tr.children[4]?.textContent?.trim() || hex.toUpperCase();
    histState.lastHex = hex;
    histState.scroll = $('#tab-history')?.scrollTop || 0;
    try { document.querySelector('#tabs button[data-tab="map"]')?.click(); } catch { /* */ }
    setTimeout(async () => {
      await showHistoryTrack(hex, +tr.dataset.from, +tr.dataset.to, label);
      // showHistoryTrack clears old tracks first (resetting the flag), so set it after
      // and add the back button to the freshly built legend.
      histState.fromHistory = true;
      const lg = document.getElementById('flight-legend');
      if (lg && !lg.querySelector('.fl-back')) {
        const b = document.createElement('button');
        b.className = 'fl-back'; b.title = 'Back to the History list'; b.textContent = '← Back to History';
        b.addEventListener('click', backToHistory);
        lg.querySelector('.fl-head')?.after(b);
      }
    }, 160);
  } else if (e.target.closest('.hist-unwatch')) {
    await fetch(`/api/watchlist/${e.target.closest('.hist-unwatch').dataset.id}`, { method: 'DELETE' });
    await refreshWatchState(); loadHistory();
  }
});
$('#img-modal-close')?.addEventListener('click', closeImgModal);
$('#img-modal')?.addEventListener('click', (e) => { if (e.target.id === 'img-modal' || e.target.id === 'img-modal-none') closeImgModal(); });
document.addEventListener('keydown', (e) => {
  if ($('#img-modal')?.classList.contains('hidden')) return;
  if (e.key === 'Escape') closeImgModal();
  else if (imgNav.active && e.key === 'ArrowRight') { e.preventDefault(); stepHistPhoto(1); }
  else if (imgNav.active && e.key === 'ArrowLeft') { e.preventDefault(); stepHistPhoto(-1); }
});

// ----------------------------------------------------------------- datalink
// ACARS / VDL2 / CPDLC messages from an optional dumpvdl2 / acarsdec / acars_router
// feed (configured in Settings). Owner-only, and hidden entirely (tab + detail
// section) until the feature is enabled with an input — body.dl-on drives that.
const dlActive = () => isAuthed() && !!state.config?.datalink?.active;
function applyDatalinkUI() {
  const on = dlActive();
  document.body.classList.toggle('dl-on', on);
  // Feature switched off while its tab was open: fall back to the map.
  if (!on && $('#tab-datalink')?.classList.contains('active')) document.querySelector('#tabs button[data-tab="map"]')?.click();
}
const DL_KIND = { acars: 'ACARS', cpdlc: 'CPDLC', adsc: 'ADS-C', cm: 'CPDLC logon' };
const DL_DEFAULT_DIR = { ts: 'desc', reg: 'asc', hex: 'asc', flight: 'asc', kind: 'asc', dir: 'asc', label: 'asc', freq: 'asc', sig: 'desc' };
const dlState = {
  q: '', kind: '', direction: '', label: '', hours: 0, hideEmpty: true, hex: '', hexLabel: '',
  sort: 'ts', dir: 'desc', pageSize: 50, page: 1, total: 0, rows: [], open: new Set(), newFlag: false, labelsLoaded: false
};
let dlSearchTimer = null;
let dlLoadSeq = 0;
let dlLiveTimer = null;

function dlLabelHtml(m) {
  if (!m.label) return '—';
  const t = m.labelText ? ` title="${esc(m.labelText)}"` : '';
  return `<span class="dl-label${m.labelText ? ' known' : ''}"${t}>${esc(m.label)}${m.sublabel ? '/' + esc(m.sublabel) : ''}</span>`;
}
function dlDirHtml(d) {
  if (d === 'down') return '<span class="dl-dir down" title="From aircraft (downlink)">↓</span>';
  if (d === 'up') return '<span class="dl-dir up" title="To aircraft (uplink)">↑</span>';
  return '—';
}
function dlKindHtml(k) { return `<span class="dl-kind dl-kind-${esc(k)}">${esc(DL_KIND[k] || k)}</span>`; }
// One-line preview of the message: the ACARS text, else the decoded summary.
function dlPreview(m) {
  const t = (m.text || '').replace(/\s+/g, ' ').trim();
  if (t) return t;
  if (m.decoded?.lines?.length) return m.decoded.lines.join(' · ');
  return m.labelText || '';
}
function dlFullHtml(m) {
  const parts = [];
  if (m.text) parts.push(`<pre class="dl-text">${esc(m.text)}</pre>`);
  if (m.decoded?.lines?.length) {
    parts.push(`<div class="dl-decoded"><div class="muted">Decoded ${esc(String(m.decoded.type || '').replace(/_/g, ' '))}</div>`
      + `<ul>${m.decoded.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>`);
  }
  const meta = [
    m.labelText ? `Label ${esc(m.label)}: ${esc(m.labelText)}` : null,
    m.msgno ? `msg no. ${esc(m.msgno)}` : null,
    m.src ? `via ${esc(String(m.src).toUpperCase())}` : null,
    m.station ? `station ${esc(m.station)}` : null,
    m.callsign && m.callsign !== m.flight ? `ADS-B callsign ${esc(m.callsign)}` : null
  ].filter(Boolean).join(' · ');
  if (meta) parts.push(`<div class="muted dl-meta">${meta}</div>`);
  return parts.join('') || '<span class="muted">No message content (acknowledgement / link-layer message).</span>';
}

async function loadDatalink() {
  if (!dlActive()) return false;
  const params = new URLSearchParams({
    q: dlState.q, kind: dlState.kind, direction: dlState.direction, label: dlState.label, hours: dlState.hours,
    hideEmpty: dlState.hideEmpty ? '1' : '0', hex: dlState.hex, sort: dlState.sort, dir: dlState.dir,
    limit: dlState.pageSize, page: dlState.page
  });
  const seq = ++dlLoadSeq;
  let data;
  try {
    const r = await fetch(`/api/datalink/messages?${params}`);
    if (!r.ok) return false;
    data = await r.json();
  } catch { return false; }
  if (seq !== dlLoadSeq) return false;
  dlState.total = data.total || 0;
  dlState.rows = data.rows || [];
  dlState.newFlag = false;
  $('#dl-new')?.classList.add('hidden');
  renderDatalink();
  loadDatalinkSummary();
  return true;
}
async function loadDatalinkSummary() {
  let st;
  try { st = await (await fetch('/api/datalink/status')).json(); } catch { return; }
  const sm = st.summary || {};
  const k = Object.fromEntries((sm.kinds || []).map((r) => [r.kind, r.n]));
  const n24 = (sm.kinds || []).reduce((a, r) => a + r.n, 0);
  const up = (st.inputs || []).filter((i) => i.connected).length;
  const chip = (v, l) => `<div class="dl-chip"><b>${(v || 0).toLocaleString()}</b><span>${l}</span></div>`;
  $('#dl-summary').innerHTML =
    chip(n24, 'messages · 24 h') + chip(sm.aircraft, 'aircraft · 24 h')
    + chip(k.acars, 'ACARS · 24 h') + chip((k.cpdlc || 0) + (k.cm || 0), 'CPDLC · 24 h') + chip(k.adsc, 'ADS-C · 24 h')
    + chip(sm.total, 'stored in total')
    + `<div class="dl-chip"><b class="${up ? 'ok' : 'bad'}">${up}/${(st.inputs || []).length}</b><span>inputs online</span></div>`
    + (sm.last ? `<div class="dl-chip"><b>${fmt.hm(sm.last)}</b><span>last message</span></div>` : '');
  // Label filter: fill once with the labels seen (most frequent first).
  if (!dlState.labelsLoaded && sm.labels?.length) {
    const sel = $('#dl-label');
    const names = st.labels || {};
    sel.innerHTML = '<option value="">All</option>' + sm.labels
      .map((r) => `<option value="${esc(r.label)}">${esc(r.label)}${names[r.label] ? ' — ' + esc(names[r.label]) : ''} (${r.n})</option>`).join('');
    sel.value = dlState.label;
    dlState.labelsLoaded = true;
  }
}
function syncDlSortUI() {
  const sel = $('#dl-sort'); if (sel) sel.value = dlState.sort;
  const b = $('#dl-dir');
  if (b) { b.textContent = dlState.dir === 'asc' ? '↑' : '↓'; b.title = dlState.dir === 'asc' ? 'Ascending — click for descending' : 'Descending — click for ascending'; }
  $$('#dl-table th[data-sort]').forEach((th) => {
    const on = th.dataset.sort === dlState.sort;
    th.classList.toggle('sorted', on);
    th.dataset.arrow = on ? (dlState.dir === 'asc' ? ' ▲' : ' ▼') : '';
  });
  const ch = $('#dl-clear-hex');
  if (ch) { ch.classList.toggle('hidden', !dlState.hex); ch.textContent = `✕ Only ${dlState.hexLabel || dlState.hex.toUpperCase()}`; }
}
function renderDatalink() {
  syncDlSortUI();
  const tb = $('#dl-table tbody');
  const rows = dlState.rows;
  if (!rows.length) {
    const filtered = dlState.q || dlState.kind || dlState.direction || dlState.label || dlState.hours || dlState.hex;
    tb.innerHTML = `<tr><td colspan="11" class="muted">${filtered ? 'No messages match these filters.' : 'No messages received yet — check the input status in Settings.'}</td></tr>`;
    $('#dl-count').textContent = ''; $('#dl-pager').innerHTML = '';
    return;
  }
  tb.innerHTML = rows.map((m) => {
    const open = dlState.open.has(m.id);
    const live = m.hex && state.aircraft.has(m.hex);
    return `<tr class="dl-row${open ? ' open' : ''}" data-id="${m.id}" data-hex="${esc(m.hex || '')}" data-ts="${m.ts}">
      <td>${fmt.dateTime(m.ts)}</td>
      <td>${esc(m.reg) || '—'}</td>
      <td class="mono">${m.hex ? esc(m.hex.toUpperCase()) : '—'}</td>
      <td>${esc(m.flight || m.callsign) || '—'}</td>
      <td>${dlKindHtml(m.kind)}</td>
      <td>${dlDirHtml(m.dir)}</td>
      <td>${dlLabelHtml(m)}</td>
      <td>${m.freq != null ? m.freq.toFixed(3) : '—'}</td>
      <td>${m.sig != null ? m.sig.toFixed(1) : '—'}</td>
      <td class="dl-msg">${esc(dlPreview(m)) || '<span class="muted">—</span>'}</td>
      <td>${m.hex ? `<button class="dl-map" title="${live ? 'Show this aircraft on the map' : 'Show its recorded track around this time'}">${live ? '📍' : '🛰'} map</button>` : ''}</td>
    </tr>${open ? `<tr class="dl-detail" data-for="${m.id}"><td colspan="11">${dlFullHtml(m)}</td></tr>` : ''}`;
  }).join('');
  const from = (dlState.page - 1) * dlState.pageSize + 1;
  $('#dl-count').textContent = `${from}–${from + rows.length - 1} of ${dlState.total.toLocaleString()}`;
  const pages = Math.max(1, Math.ceil(dlState.total / dlState.pageSize)), p = dlState.page;
  $('#dl-pager').innerHTML =
    `<button class="hp" data-p="1" ${p <= 1 ? 'disabled' : ''}>« First</button>`
    + `<button class="hp" data-p="${p - 1}" ${p <= 1 ? 'disabled' : ''}>‹ Prev</button>`
    + `<span class="muted">Page ${p} / ${pages}</span>`
    + `<button class="hp" data-p="${p + 1}" ${p >= pages ? 'disabled' : ''}>Next ›</button>`
    + `<button class="hp" data-p="${pages}" ${p >= pages ? 'disabled' : ''}>Last »</button>`;
}
function setDlSort(key, dir) {
  dlState.sort = key;
  dlState.dir = dir || DL_DEFAULT_DIR[key] || 'desc';
  dlState.page = 1;
  loadDatalink();
}
// Open the Datalink tab filtered to one aircraft (from the detail panel).
function openDatalinkFor(hex, label) {
  dlState.hex = hex; dlState.hexLabel = label || hex.toUpperCase(); dlState.page = 1;
  document.querySelector('#tabs button[data-tab="datalink"]')?.click();
}

// Detail panel: the latest messages for the selected aircraft.
async function loadDetailDatalink(hex) {
  const box = $('#d-datalink');
  if (!box) return;
  if (!dlActive()) { box.textContent = '—'; $('#d-dl-count').textContent = ''; return; }
  box.textContent = 'Loading…';
  let data;
  try {
    const r = await fetch(`/api/aircraft/${hex}/datalink?limit=5`);
    if (!r.ok) throw new Error();
    data = await r.json();
  } catch { if (state.selected === hex) box.textContent = 'Datalink unavailable.'; return; }
  if (state.selected !== hex) return;
  renderDetailDatalink(data.messages || [], data.total || 0);
}
function renderDetailDatalink(msgs, total) {
  const box = $('#d-datalink');
  $('#d-dl-count').textContent = total ? `(${total.toLocaleString()})` : '';
  $('#d-dl-all')?.classList.toggle('hidden', !total);
  if (!msgs.length) { box.innerHTML = '<span class="muted">No datalink messages from this aircraft yet.</span>'; return; }
  box.innerHTML = msgs.map((m) => `<div class="dl-line" title="${esc(m.labelText || '')}">
      <div class="dl-line-head">${dlDirHtml(m.dir)} ${dlKindHtml(m.kind)} ${dlLabelHtml(m)}
        <span class="muted">${fmt.dayTime(m.ts)}${m.flight ? ' · ' + esc(m.flight) : ''}</span></div>
      <div class="dl-line-text">${esc(dlPreview(m)) || '<span class="muted">(no text)</span>'}</div>
    </div>`).join('');
  box.dataset.total = String(total);
}
// Live push (SSE 'datalink'): update the open detail panel and flag the tab.
function onDatalinkLive(m) {
  if (!dlActive()) return;
  if (m.hex && state.selected === m.hex) {
    clearTimeout(dlLiveTimer);
    dlLiveTimer = setTimeout(() => loadDetailDatalink(m.hex), 1500); // debounce bursts
  }
  if ($('#tab-datalink')?.classList.contains('active')) {
    // Only auto-refresh the live view (newest first, first page); otherwise just flag it.
    if (dlState.sort === 'ts' && dlState.dir === 'desc' && dlState.page === 1 && !dlState.open.size) {
      clearTimeout(dlState.refreshTimer);
      dlState.refreshTimer = setTimeout(loadDatalink, 2000);
    } else {
      dlState.newFlag = true;
      $('#dl-new')?.classList.remove('hidden');
    }
  }
}

$('#dl-search')?.addEventListener('input', (e) => { dlState.q = e.target.value; dlState.page = 1; clearTimeout(dlSearchTimer); dlSearchTimer = setTimeout(loadDatalink, 300); });
for (const [id, key, num] of [['#dl-kind', 'kind'], ['#dl-direction', 'direction'], ['#dl-label', 'label'], ['#dl-hours', 'hours', true]]) {
  $(id)?.addEventListener('change', (e) => { dlState[key] = num ? parseInt(e.target.value, 10) || 0 : e.target.value; dlState.page = 1; loadDatalink(); });
}
$('#dl-hide-empty')?.addEventListener('change', (e) => { dlState.hideEmpty = e.target.checked; dlState.page = 1; loadDatalink(); });
$('#dl-sort')?.addEventListener('change', (e) => setDlSort(e.target.value));
$('#dl-dir')?.addEventListener('click', () => setDlSort(dlState.sort, dlState.dir === 'asc' ? 'desc' : 'asc'));
$$('#dl-table th[data-sort]').forEach((th) => th.addEventListener('click', () => {
  const k = th.dataset.sort;
  if (k === dlState.sort) setDlSort(k, dlState.dir === 'asc' ? 'desc' : 'asc');
  else setDlSort(k);
}));
$('#dl-pagesize')?.addEventListener('change', (e) => { dlState.pageSize = parseInt(e.target.value, 10) || 50; dlState.page = 1; loadDatalink(); });
$('#dl-pager')?.addEventListener('click', (e) => { const b = e.target.closest('.hp'); if (!b || b.disabled) return; dlState.page = Math.max(1, parseInt(b.dataset.p, 10) || 1); dlState.open.clear(); loadDatalink(); });
$('#dl-clear-hex')?.addEventListener('click', () => { dlState.hex = ''; dlState.hexLabel = ''; dlState.page = 1; loadDatalink(); });
$('#dl-new')?.addEventListener('click', () => { dlState.page = 1; dlState.open.clear(); loadDatalink(); });
$('#dl-table')?.addEventListener('click', (e) => {
  const tr = e.target.closest('tr.dl-row'); if (!tr) return;
  const hex = tr.dataset.hex;
  if (e.target.closest('.dl-map')) {
    if (!hex) return;
    document.querySelector('#tabs button[data-tab="map"]')?.click();
    if (state.aircraft.has(hex)) {
      setTimeout(() => selectAircraft(hex, true), 120);
    } else {
      const ts = +tr.dataset.ts;
      const label = tr.children[1]?.textContent?.trim() !== '—' ? tr.children[1].textContent.trim() : hex.toUpperCase();
      setTimeout(() => showHistoryTrack(hex, ts - 3 * 3600000, ts + 3 * 3600000, label), 160);
    }
    return;
  }
  const id = +tr.dataset.id;
  if (dlState.open.has(id)) dlState.open.delete(id); else dlState.open.add(id);
  renderDatalink();
});
$('#d-dl-all')?.addEventListener('click', () => {
  const hex = state.selected; if (!hex) return;
  const ac = state.aircraft.get(hex);
  openDatalinkFor(hex, ac?.registration || ac?.flight?.trim() || hex.toUpperCase());
});

// Settings: input health under the datalink settings block.
async function loadDatalinkStatus() {
  const el = $('#s-dl-status'); if (!el) return;
  if (!isAuthed()) { el.textContent = ''; return; }
  let st;
  try { st = await (await fetch('/api/datalink/status')).json(); } catch { el.textContent = ''; return; }
  if (!st.inputs?.length) {
    el.innerHTML = state.config?.datalink?.enabled
      ? '⚠ Enabled, but no valid input yet — enter a UDP port and/or a TCP host:port, then Save settings.'
      : 'Off.';
    return;
  }
  const rows = st.inputs.map((i) => {
    const state_ = i.connected ? '<span class="ok">● online</span>' : `<span class="bad">● ${i.kind === 'tcp' ? 'not connected' : 'not listening'}</span>`;
    const last = i.lastTs ? ` · last data ${fmt.hms(i.lastTs)}` : ' · no data yet';
    return `<div>${i.kind.toUpperCase()} ${esc(i.target)} — ${state_} · ${i.messages.toLocaleString()} messages / ${i.frames.toLocaleString()} frames${last}${i.error ? ` · <span class="bad">${esc(i.error)}</span>` : ''}</div>`;
  }).join('');
  el.innerHTML = rows + `<div>Since start: ${st.kept.toLocaleString()} kept, ${st.dropped.toLocaleString()} link-layer/duplicate frames skipped${st.parseErrors ? `, ${st.parseErrors} unreadable` : ''}.</div>`;
}

// ----------------------------------------------------------------- settings
// ----------------------------------------------------------------- settings
// In-app changelog (rendered in the Settings page next to the auth/2FA card).
// Markdown comes from the server's CHANGELOG.md; we render a safe subset only.
function clInline(s) {
  let h = esc(s); // escape first — then layer a safe markdown subset on top
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, t, u) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`);
  h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
  h = h.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<i>$2</i>');
  return h;
}
function renderChangelog(md) {
  const lines = md.split('\n');
  let html = '', latest = null, inList = false, curLi = null;
  const closeLi = () => { if (curLi != null) { html += `<li>${curLi}</li>`; curLi = null; } };
  const closeList = () => { closeLi(); if (inList) { html += '</ul>'; inList = false; } };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (/^#\s/.test(line)) continue;                      // top "# Changelog" title
    const ver = line.match(/^##\s+(.+)$/);
    if (ver) { closeList(); const v = ver[1].trim(); if (!latest) latest = v; html += `<div class="cl-ver">${esc(v)}</div>`; continue; }
    const bullet = line.match(/^\s*-\s+(.*)$/);
    if (bullet) { closeLi(); if (!inList) { html += '<ul>'; inList = true; } curLi = clInline(bullet[1]); continue; }
    if (/^\s+\S/.test(line) && curLi != null) { curLi += ' ' + clInline(line.trim()); continue; } // wrapped bullet
    if (line.trim() === '') { closeList(); continue; }
    closeList();
    if (/version is shown in/i.test(line)) continue;      // skip the standing intro line
    html += `<p>${clInline(line.trim())}</p>`;
  }
  closeList();
  return { html, latest };
}
let changelogLoaded = false;
async function loadChangelog(force) {
  const body = $('#changelog-body');
  if (!body || (changelogLoaded && !force)) return;
  try {
    const res = await fetch('/api/changelog');
    if (!res.ok) throw new Error('http ' + res.status);
    const { html, latest } = renderChangelog(await res.text());
    body.innerHTML = html || '<p class="muted">No changelog yet.</p>';
    if (latest) $('#cl-version').textContent = 'v' + latest;
    changelogLoaded = true;
  } catch {
    body.innerHTML = '<p class="muted">Changelog unavailable.</p>';
  }
}

const hItem = (k, v) => `<div class="health-item"><span class="hk">${esc(k)}</span><span class="hv">${v}</span></div>`;
// Read-only System-health panel (Settings → Storage & backup).
async function loadHealth() {
  const el = $('#s-health'), abEl = $('#s-ab-status');
  if (!el) return;
  try {
    const h = await (await fetch('/api/health')).json();
    const mb = (b) => (b / 1048576).toFixed(1) + ' MB';
    const dur = (s) => { const d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), mm = Math.floor((s % 3600) / 60); return (d ? d + 'd ' : '') + (hh ? hh + 'h ' : '') + mm + 'm'; };
    const t = h.tracker || {};
    const feed = (t.lastPollError || t.lastPollOk === false) ? `⚠ ${esc(t.lastPollError || 'feed error')}` : '● connected';
    const mq = h.mqtt || {};
    const mqStr = !mq.enabled ? 'off' : (mq.connected ? '● connected' : (mq.error ? '⚠ ' + mq.error : '… connecting'));
    el.innerHTML = '<div class="health-grid">' +
      hItem('App', 'v' + esc(h.version || '?') + ' · Node ' + esc(h.node || '')) +
      hItem('Uptime', esc(dur(h.uptimeSec || 0))) +
      hItem('Memory (RSS)', esc(mb(h.memory?.rssBytes || 0))) +
      hItem('Database', esc(mb(h.db?.bytes || 0) + (h.db?.walBytes ? ` (+${mb(h.db.walBytes)} WAL)` : ''))) +
      (h.eventLoop ? hItem('Event-loop lag', esc(`${h.eventLoop.p99Ms} ms p99 · ${h.eventLoop.maxMs} ms max`) + (h.eventLoop.maxMs > 1000 ? ' ⚠' : '')) : '') +
      hItem('Feed', feed) +
      hItem('Aircraft now', esc(String(t.aircraftCount ?? '—'))) +
      hItem('MQTT', esc(mqStr)) +
      '</div>';
    const ab = h.autoBackup || {};
    if (abEl) {
      if (!ab.enabled) abEl.textContent = 'Scheduled backups are off.';
      else {
        const last = ab.lastTs ? fmt.dateTime(ab.lastTs) : 'none yet';
        abEl.innerHTML = `Enabled · every ${esc(String(ab.intervalHours))}h · keep ${esc(String(ab.keep))} · ${esc(String(ab.count))} in folder · last: ${esc(last)}` +
          (ab.lastError ? ` · <span style="color:var(--danger)">⚠ ${esc(ab.lastError)}</span>` : '') +
          (!ab.dir ? ' · <span style="color:var(--danger)">⚠ no folder set</span>' : '');
      }
    }
  } catch {
    el.textContent = 'Health unavailable.';
  }
}

async function loadSettings() {
  loadChangelog();
  const c = await (await fetch('/api/config')).json();
  state.config = c;
  applySafeModeUI();
  applyMotionMode();
  loadWebcamCustom();
  loadExtraSources();
  $('#s-src-mode').value = c.source?.mode || 'json';
  $('#s-src-name').value = c.source?.name || '';
  $('#s-sbs-host').value = c.source?.sbsHost || '';
  $('#s-sbs-port').value = c.source?.sbsPort || 30003;
  toggleSourceRows();
  $('#s-dump-url').value = c.dump1090Url;
  $('#s-poll').value = c.pollIntervalMs;
  $('#s-rlat').value = c.receiver.lat ?? '';
  $('#s-rlon').value = c.receiver.lon ?? '';
  $('#s-retention').value = c.retentionDays;
  $('#s-replay-retention').value = c.replayRetentionDays;
  const ab = c.autoBackup || {};
  $('#s-ab-enabled').checked = !!ab.enabled;
  $('#s-ab-interval').value = ab.intervalHours || 24;
  $('#s-ab-keep').value = ab.keep || 7;
  $('#s-ab-dir').value = ab.dir || '';
  $('#s-metrics-enabled').checked = c.metrics?.enabled || false;
  $('#s-metrics-token').value = '';
  $('#s-metrics-token').placeholder = c.metrics?.hasToken ? 'token configured ✓ (enter to replace)' : '(optional)';
  $('#s-ai-enabled').checked = c.ai?.enabled || false;
  $('#s-ai-model').value = c.ai?.model || '';
  if ($('#s-ai-baseurl')) $('#s-ai-baseurl').value = c.ai?.baseUrl || '';
  $('#s-logos-enabled').checked = c.airlineLogos?.enabled || false;
  $('#s-dl-enabled').checked = !!c.datalink?.enabled;
  $('#s-dl-udp').value = c.datalink?.udpPorts || '';
  $('#s-dl-tcp').value = c.datalink?.tcpTargets || '';
  $('#s-dl-retention').value = c.datalink?.retentionDays || 14;
  applyDatalinkUI();
  loadDatalinkStatus();
  if ($('#s-ticker-max')) $('#s-ticker-max').value = String(c.ticker?.maxItems || 5);
  if ($('#s-ticker-autohide')) $('#s-ticker-autohide').value = String(c.ticker?.autoHideSec ?? 0);
  if ($('#s-kiosk-period')) $('#s-kiosk-period').value = String(c.kiosk?.periodSec || 12);
  const kScenes = Array.isArray(c.kiosk?.scenes) ? c.kiosk.scenes : ['live', 'overhead', 'worldtime', 'today', 'catches', 'news'];
  $$('#s-kiosk-scenes input[data-scene]').forEach((el) => { el.checked = kScenes.includes(el.dataset.scene); });
  updateAiFab();
  loadHealth();
  $('#s-units').value = c.ui?.units || 'aviation';
  if ($('#s-hourcycle')) $('#s-hourcycle').value = c.ui?.hourCycle || 'auto';
  if ($('#s-smooth')) $('#s-smooth').checked = c.ui?.smoothMotion !== false;
  $('#s-po-enabled').checked = c.pushover.enabled;
  $('#s-po-token').value = c.pushover.token;
  $('#s-po-user').value = c.pushover.user;
  $('#s-dc-enabled').checked = c.discord.enabled;
  $('#s-dc-url').value = c.discord.webhookUrl;
  $('#s-tg-enabled').checked = c.telegram?.enabled || false;
  $('#s-tg-token').value = c.telegram?.botToken || '';
  $('#s-tg-chat').value = c.telegram?.chatId || '';
  $('#s-wh-enabled').checked = c.webhookOut?.enabled || false;
  $('#s-wh-url').value = c.webhookOut?.url || '';
  $('#s-mqtt-enabled').checked = c.mqtt?.enabled || false;
  $('#s-mqtt-url').value = c.mqtt?.url || '';
  $('#s-mqtt-topic').value = c.mqtt?.topic || 'vliegmasjienpro/alerts';
  $('#s-mqtt-retain').checked = c.mqtt?.retain || false;
  $('#s-mqtt-ha').checked = c.mqtt?.homeassistant || false;
  $('#s-mqtt-user').value = c.mqtt?.username || '';
  $('#s-mqtt-pass').value = c.mqtt?.password || '';
  $('#s-browser-enabled').checked = c.browserNotifications.enabled;
  $('#s-cooldown').value = c.notifyCooldownMin;
  $('#s-speak').checked = !!c.speakAlerts;
  $('#s-qh-enabled').checked = c.notifyQuietHours?.enabled || false;
  $('#s-qh-start').value = c.notifyQuietHours?.start || '23:00';
  $('#s-qh-end').value = c.notifyQuietHours?.end || '07:00';
  $('#s-notify-mil').checked = c.notifyMilitary;
  $('#s-notify-emerg').checked = c.notifyEmergency;
  $('#s-notify-passes').checked = c.notifySatellitePasses;
  $('#s-notify-weather').checked = c.notifyExtremeWeather;
  $('#s-sky-transits').checked = !!c.skyAlerts?.transits;
  $('#s-sky-overhead').checked = !!c.skyAlerts?.overhead;
  $('#s-sky-minel').value = c.skyAlerts?.overheadMinEl ?? 70;
  $('#s-sky-sep').value = c.skyAlerts?.maxSepDeg ?? 1;
  $('#s-sky-height').value = c.skyAlerts?.heightM ?? 0;
  import('./flight/push.js').then((m) => m.render($('#s-push'), { onChange: refreshPushOn })).catch(() => {});
  $('#s-feed-down').checked = c.notifyFeedDown !== false;
  $('#s-feed-min').value = c.feedDownMinutes || 3;
  const det = c.detections || {};
  $('#s-det-enabled').checked = det.enabled !== false;
  $('#s-det-squawk').checked = det.squawk !== false;
  $('#s-det-orbit').checked = det.orbit !== false;
  $('#s-det-descent').checked = det.emergencyDescent !== false;
  $('#s-det-integrity').checked = det.integrity !== false;
  $('#s-det-rarity').checked = det.rarity !== false;
  $('#s-det-survey').checked = det.survey !== false;
  $('#s-det-goaround').checked = det.goAround !== false;
  $('#s-det-military').checked = det.military !== false;
  $('#s-det-notify').checked = det.notify !== false;
  $('#s-det-confirm').value = det.confirmSeconds ?? 30;
  $('#s-milfeed-enabled').checked = c.militaryFeed?.enabled !== false;
  $('#s-bortle').value = String(c.skywatch?.bortle ?? 4);
  $('#s-owm').value = '';
  $('#s-owm').placeholder = c.weather.hasOwmKey ? 'key configured ✓ (enter to replace)' : '(optional)';
  $('#s-openaip').value = '';
  $('#s-openaip').placeholder = c.openAip?.hasKey ? 'key configured ✓ (enter to replace)' : '(optional)';
  $('#s-carto').value = '';
  $('#s-carto').placeholder = c.basemap?.hasKey ? 'key configured ✓ (enter to replace)' : '(optional)';
  $('#s-windy').value = '';
  $('#s-windy').placeholder = c.webcams?.hasWindyKey ? 'key configured ✓ (enter to replace)' : '(optional)';
  const meta = await (await fetch('/api/planedb/meta')).json();
  $('#s-padb-meta').textContent = meta.rows
    ? `${meta.rows.toLocaleString()} aircraft in DB, updated ${meta.updatedAt ? fmt.dateTime(meta.updatedAt) : '(bundled)'}`
    : 'Database not downloaded yet';
  const status = await (await fetch('/api/status')).json();
  $('#s-version').textContent = 'v' + (status.version || '?');
  $('#s-footer-version').textContent = 'v' + (status.version || '?');
  const acdb = status.aircraftDb || {};
  $('#s-acdb-meta').innerHTML = `${(acdb.count || 0).toLocaleString()} aircraft cached locally`
    + (acdb.error ? ` · <span style="color:var(--danger)">lookup problem: ${acdb.error}</span>` : ' · auto-filling as aircraft are seen');
  const fmeta = await (await fetch('/api/frequencies/meta')).json();
  $('#s-freq-meta').textContent = fmeta.count
    ? `${fmeta.count.toLocaleString()} airports with frequencies${fmeta.updatedAt ? ', updated ' + fmt.dateTime(fmeta.updatedAt) : ''}`
    : 'Not downloaded yet';
  const rng = await (await fetch('/api/range')).json();
  $('#s-range-meta').textContent = rng.meta?.sectors
    ? `${rng.meta.sectors}/360 sectors covered · max range ${rng.meta.maxKm} km`
    : 'No coverage recorded yet';
  loadStorage();
}

function fmtMb(bytes) {
  if (bytes == null) return '?';
  return (bytes / 1048576).toFixed(bytes < 10485760 ? 2 : 1) + ' MB';
}

function renderStorage(s) {
  const size = s.logBytes != null ? fmtMb(s.logBytes) : fmtMb(s.fileBytes);
  $('#s-storage-meta').innerHTML =
    `Log size: <b>${size}</b> · ${s.sightings.toLocaleString()} sightings, `
    + `${s.alerts.toLocaleString()} alerts, ${s.tracks.toLocaleString()} replay points`
    + ` · database file ${fmtMb(s.fileBytes)}`;
}

async function loadStorage() {
  try {
    renderStorage(await (await fetch('/api/storage')).json());
  } catch {
    $('#s-storage-meta').textContent = 'Could not read storage size.';
  }
}

$('#s-range-clear').addEventListener('click', async () => {
  if (!confirm('Reset the recorded range outline? It will rebuild as aircraft are seen.')) return;
  await fetch('/api/range/clear', { method: 'POST' });
  $('#s-range-meta').textContent = 'Reset — rebuilding as aircraft are seen';
  if (state.rangeOn) drawRange();
});

$('#s-storage-purge').addEventListener('click', async () => {
  if (!confirm('Purge ALL log data now? This deletes the entire sighting history (Spotted/Statistics), the alert log, and the replay trail, then reclaims disk space. Reference data (aircraft DB, photos, frequencies) and the Hangar collection are kept. This cannot be undone.')) return;
  $('#s-storage-meta').textContent = 'Purging…';
  try {
    const s = await (await fetch('/api/storage/purge', { method: 'POST' })).json();
    renderStorage(s);
  } catch {
    $('#s-storage-meta').textContent = 'Purge failed.';
  }
});

// Backup & restore
let restoreFile = null;
$('#s-restore-file').addEventListener('change', async (e) => {
  restoreFile = e.target.files[0] || null;
  $('#s-restore-opts').classList.add('hidden');
  $('#s-restore-info').textContent = '';
  $('#s-restore-msg').textContent = '';
  if (!restoreFile) return;
  try {
    const m = await (await fetch('/api/backup/inspect', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: restoreFile })).json();
    if (m.error) { $('#s-restore-info').textContent = m.error; return; }
    const when = m.createdAt ? fmt.dateTime(m.createdAt) : 'unknown date';
    $('#s-restore-info').textContent = `Backup from ${when}${m.version ? ` · v${m.version}` : ''}`;
    $('#s-restore-opts').classList.remove('hidden');
  } catch { $('#s-restore-info').textContent = 'Could not read the file.'; }
});
$('#s-restore-btn').addEventListener('click', async () => {
  if (!restoreFile) return;
  const sel = {
    settings: $('#s-rest-settings').checked, history: $('#s-rest-history').checked,
    tracks: $('#s-rest-tracks').checked, reference: $('#s-rest-reference').checked
  };
  if (!Object.values(sel).some(Boolean)) { $('#s-restore-msg').textContent = 'Select at least one category.'; return; }
  if (!confirm('Restore will OVERWRITE the selected data with the contents of the backup. This cannot be undone. Continue?')) return;
  $('#s-restore-msg').textContent = 'Restoring…';
  const qs = Object.entries(sel).map(([k, v]) => `${k}=${v ? 1 : 0}`).join('&');
  try {
    const res = await fetch(`/api/backup/restore?${qs}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: restoreFile });
    const d = await res.json();
    if (!res.ok || d.error) { $('#s-restore-msg').textContent = `Restore failed: ${d.error || res.status}`; return; }
    const parts = [...(d.files || []), ...(d.tables || [])];
    $('#s-restore-msg').textContent = `✓ Restored ${parts.length ? parts.join(', ') : 'nothing (no matching data in the backup)'}. Reload the page to see all changes.`;
  } catch { $('#s-restore-msg').textContent = 'Restore failed.'; }
});

$('#s-freq-refresh').addEventListener('click', async () => {
  $('#s-freq-meta').textContent = 'Downloading OurAirports data… (a few MB)';
  const res = await fetch('/api/frequencies/refresh', { method: 'POST' });
  const data = await res.json();
  $('#s-freq-meta').textContent = res.ok
    ? `✓ ${data.airports.toLocaleString()} airports with frequencies loaded`
    : `Failed: ${data.error}`;
});

async function importAircraftDb(body) {
  $('#s-acdb-meta').textContent = 'Importing… (large files can take a moment)';
  const res = await fetch('/api/aircraftdb/import', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) { $('#s-acdb-meta').innerHTML = `<span style="color:var(--danger)">Import failed: ${data.error}</span>`; return; }
  $('#s-acdb-meta').textContent = `✓ imported ${data.imported.toLocaleString()} — ${data.count.toLocaleString()} aircraft cached locally`;
}
$('#s-acdb-import-url').addEventListener('click', () => {
  const url = $('#s-acdb-url').value.trim();
  if (url) importAircraftDb({ url });
});
$('#s-acdb-import-file').addEventListener('click', () => $('#s-acdb-file').click());
$('#s-acdb-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (file) importAircraftDb({ csv: await file.text() });
});
function toggleSourceRows() {
  const sbs = $('#s-src-mode').value === 'sbs';
  $('#s-src-json').style.display = sbs ? 'none' : '';
  $('#s-src-sbs').style.display = sbs ? '' : 'none';
}
$('#s-src-mode').addEventListener('change', toggleSourceRows);

$('#s-save').addEventListener('click', async () => {
  const patch = {
    source: {
      mode: $('#s-src-mode').value,
      name: $('#s-src-name').value.trim() || 'Home',
      sbsHost: $('#s-sbs-host').value.trim(),
      sbsPort: parseInt($('#s-sbs-port').value, 10) || 30003
    },
    dump1090Url: $('#s-dump-url').value.trim(),
    pollIntervalMs: Math.max(500, parseInt($('#s-poll').value, 10) || 2000),
    receiver: {
      lat: parseFloat($('#s-rlat').value) || null,
      lon: parseFloat($('#s-rlon').value) || null
    },
    retentionDays: Math.max(1, parseInt($('#s-retention').value, 10) || 30),
    replayRetentionDays: Math.max(1, parseInt($('#s-replay-retention').value, 10) || 3),
    autoBackup: {
      enabled: $('#s-ab-enabled').checked,
      intervalHours: Math.max(1, parseInt($('#s-ab-interval').value, 10) || 24),
      keep: Math.max(1, parseInt($('#s-ab-keep').value, 10) || 7),
      dir: $('#s-ab-dir').value.trim()
    },
    metrics: { enabled: $('#s-metrics-enabled').checked },
    pushover: {
      enabled: $('#s-po-enabled').checked,
      token: $('#s-po-token').value.trim(),
      user: $('#s-po-user').value.trim()
    },
    discord: { enabled: $('#s-dc-enabled').checked, webhookUrl: $('#s-dc-url').value.trim() },
    telegram: { enabled: $('#s-tg-enabled').checked, botToken: $('#s-tg-token').value.trim(), chatId: $('#s-tg-chat').value.trim() },
    webhookOut: { enabled: $('#s-wh-enabled').checked, url: $('#s-wh-url').value.trim() },
    mqtt: {
      enabled: $('#s-mqtt-enabled').checked,
      url: $('#s-mqtt-url').value.trim(),
      topic: $('#s-mqtt-topic').value.trim() || 'vliegmasjienpro/alerts',
      retain: $('#s-mqtt-retain').checked,
      homeassistant: $('#s-mqtt-ha').checked,
      username: $('#s-mqtt-user').value.trim(),
      password: $('#s-mqtt-pass').value
    },
    browserNotifications: { enabled: $('#s-browser-enabled').checked },
    notifyCooldownMin: Math.max(1, parseInt($('#s-cooldown').value, 10) || 15),
    speakAlerts: $('#s-speak').checked,
    notifyQuietHours: { enabled: $('#s-qh-enabled').checked, start: $('#s-qh-start').value || '23:00', end: $('#s-qh-end').value || '07:00' },
    notifyMilitary: $('#s-notify-mil').checked,
    notifyEmergency: $('#s-notify-emerg').checked,
    notifySatellitePasses: $('#s-notify-passes').checked,
    notifyExtremeWeather: $('#s-notify-weather').checked,
    skyAlerts: {
      transits: $('#s-sky-transits').checked,
      overhead: $('#s-sky-overhead').checked,
      overheadMinEl: Math.min(89, Math.max(30, parseInt($('#s-sky-minel').value, 10) || 70)),
      maxSepDeg: Math.min(5, Math.max(0.3, parseFloat($('#s-sky-sep').value) || 1)),
      heightM: Math.min(5000, Math.max(-450, parseFloat($('#s-sky-height').value) || 0))
    },
    notifyFeedDown: $('#s-feed-down').checked,
    feedDownMinutes: Math.max(1, parseInt($('#s-feed-min').value, 10) || 3),
    detections: {
      enabled: $('#s-det-enabled').checked,
      squawk: $('#s-det-squawk').checked,
      orbit: $('#s-det-orbit').checked,
      emergencyDescent: $('#s-det-descent').checked,
      integrity: $('#s-det-integrity').checked,
      rarity: $('#s-det-rarity').checked,
      survey: $('#s-det-survey').checked,
      goAround: $('#s-det-goaround').checked,
      military: $('#s-det-military').checked,
      notify: $('#s-det-notify').checked,
      confirmSeconds: Math.max(0, Math.min(600, parseInt($('#s-det-confirm').value, 10) || 30))
    },
    militaryFeed: { enabled: $('#s-milfeed-enabled').checked },
    ai: { enabled: $('#s-ai-enabled').checked, provider: 'ollama', model: $('#s-ai-model').value.trim(), baseUrl: $('#s-ai-baseurl')?.value.trim() || 'http://localhost:11434' },
    airlineLogos: { enabled: $('#s-logos-enabled').checked },
    datalink: {
      enabled: $('#s-dl-enabled').checked,
      udpPorts: $('#s-dl-udp').value.trim(),
      tcpTargets: $('#s-dl-tcp').value.trim(),
      retentionDays: Math.max(1, Math.min(365, parseInt($('#s-dl-retention').value, 10) || 14))
    },
    ticker: { maxItems: parseInt($('#s-ticker-max')?.value, 10) || 5, autoHideSec: parseInt($('#s-ticker-autohide')?.value, 10) || 0 },
    kiosk: { periodSec: parseInt($('#s-kiosk-period')?.value, 10) || 12, scenes: $$('#s-kiosk-scenes input[data-scene]:checked').map((el) => el.dataset.scene) },
    ui: {
      units: $('#s-units').value,
      hourCycle: $('#s-hourcycle')?.value || 'auto',
      smoothMotion: $('#s-smooth') ? $('#s-smooth').checked : true
    }
  };
  patch.skywatch = { bortle: parseInt($('#s-bortle').value, 10) || 4 };
  if ($('#s-owm').value.trim()) patch.weather = { openWeatherMapKey: $('#s-owm').value.trim() };
  if ($('#s-openaip').value.trim()) patch.openAip = { apiKey: $('#s-openaip').value.trim() };
  if ($('#s-windy').value.trim()) patch.webcams = { windyKey: $('#s-windy').value.trim() };
  if ($('#s-carto').value.trim()) patch.basemap = { cartoKey: $('#s-carto').value.trim() };
  if ($('#s-metrics-token').value.trim()) patch.metrics.token = $('#s-metrics-token').value.trim();
  await fetch('/api/config', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch)
  });
  // Switch the basemap to the proxied (keyed) tiles right away when a key was set.
  if (patch.basemap?.cartoKey) {
    state.config = state.config || {};
    state.config.basemap = { hasKey: true };
    applyBasemapKey();
  }
  // Apply units immediately, no reload needed.
  state.units = patch.ui.units;
  applyUnits();
  $('#s-saved').textContent = '✓ saved';
  setTimeout(() => ($('#s-saved').textContent = ''), 3000);
  loadSettings();
});

// Re-render everything that shows units when the unit system changes.
function applyUnits() {
  renderAircraft();
  if (state.flightDetail) renderFlightDetail(null);
  else if (state.selected) updateDetailLive(state.aircraft.get(state.selected));
  if (typeof loadWeather === 'function') loadWeather(); // wind unit may change
  refreshTrackHud(); // altitude-legend labels are unit-dependent
}
$('#s-browser-perm').addEventListener('click', async () => {
  if (!('Notification' in window)) return;
  const perm = await Notification.requestPermission();
  toast({ kind: 'test', title: 'Browser notifications', message: `Permission: ${perm}` });
});
$('#s-test-notify').addEventListener('click', async () => {
  await fetch('/api/notify/test', { method: 'POST' });
});
$('#s-padb-refresh').addEventListener('click', async () => {
  $('#s-padb-meta').textContent = 'Downloading… (a few MB, can take a moment)';
  const res = await fetch('/api/planedb/refresh', { method: 'POST' });
  const data = await res.json();
  $('#s-padb-meta').textContent = res.ok ? `✓ ${data.rows.toLocaleString()} aircraft loaded` : `Failed: ${data.error}`;
});

// ----------------------------------------------------------------- boot
// ----------------------------------------------------------------- weather widget
// WMO weather code -> { icon (day/night), label }
function wxCondition(code, isDay) {
  const sun = isDay ? '☀️' : '🌙';
  const partly = isDay ? '⛅' : '☁️';
  const map = {
    0: [sun, 'Clear'], 1: [partly, 'Mainly clear'], 2: [partly, 'Partly cloudy'], 3: ['☁️', 'Overcast'],
    45: ['🌫️', 'Fog'], 48: ['🌫️', 'Rime fog'],
    51: ['🌦️', 'Light drizzle'], 53: ['🌦️', 'Drizzle'], 55: ['🌦️', 'Dense drizzle'],
    56: ['🌧️', 'Freezing drizzle'], 57: ['🌧️', 'Freezing drizzle'],
    61: ['🌧️', 'Light rain'], 63: ['🌧️', 'Rain'], 65: ['🌧️', 'Heavy rain'],
    66: ['🌧️', 'Freezing rain'], 67: ['🌧️', 'Freezing rain'],
    71: ['🌨️', 'Light snow'], 73: ['🌨️', 'Snow'], 75: ['🌨️', 'Heavy snow'], 77: ['🌨️', 'Snow grains'],
    80: ['🌦️', 'Light showers'], 81: ['🌦️', 'Showers'], 82: ['⛈️', 'Violent showers'],
    85: ['🌨️', 'Snow showers'], 86: ['🌨️', 'Snow showers'],
    95: ['⛈️', 'Thunderstorm'], 96: ['⛈️', 'Thunderstorm w/ hail'], 99: ['⛈️', 'Thunderstorm w/ hail']
  };
  return map[code] || ['🌡️', 'Weather'];
}
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = (deg) => (deg == null ? '' : COMPASS[Math.round(deg / 45) % 8]);

async function loadWeather() {
  const wx = $('#wx');
  if (!isAuthed()) { wx.classList.add('hidden'); return; } // receiver weather is private
  try {
    const res = await fetch('/api/weather/current');
    if (!res.ok) { wx.classList.add('hidden'); return; }
    const w = await res.json();
    const [icon, label] = wxCondition(w.code, w.isDay);
    $('#wx-cond').textContent = icon;
    $('#wx-temp').textContent = w.temp != null ? `${Math.round(w.temp)}°C` : '—';
    if (w.windKmh != null) {
      const aviation = state.units === 'aviation';
      const v = aviation ? Math.round(w.windKmh / 1.852) : Math.round(w.windKmh);
      $('#wx-wind').textContent = `${v} ${aviation ? 'kt' : 'km/h'}${w.windDir != null ? ' ' + compass(w.windDir) : ''}`;
    } else $('#wx-wind').textContent = '—';
    $('#wx-hum').textContent = w.humidity != null ? `${Math.round(w.humidity)}%` : '—';
    $('#wx-rain').textContent = w.precipMm != null ? `${w.precipMm.toFixed(1)} mm` : '—';
    wx.title = `${label} · feels ${w.feels != null ? Math.round(w.feels) + '°C' : '—'} · updated ${fmt.time(w.ts)}`;
    wx.classList.remove('hidden');
  } catch {
    wx.classList.add('hidden');
  }
}

// ----------------------------------------------------------------- weather tab
// Wind is shown in the user's chosen unit; temperature stays °C (the norm for
// weather, in both metric and aviation modes).
function wxWind(kmh, dir) {
  if (kmh == null) return '—';
  const aviation = state.units === 'aviation';
  const v = aviation ? Math.round(kmh / 1.852) : Math.round(kmh);
  return `${v} ${aviation ? 'kt' : 'km/h'}${dir != null ? ' ' + compass(dir) : ''}`;
}
const wxTemp = (c) => (c == null ? '—' : `${Math.round(c)}°`);
function wxHourLabel(iso) {
  const d = new Date(iso);
  return fmt.hm(d);
}
function wxDateHeading(iso) {
  return new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}
const WARN_ORDER = { severe: 0, warning: 1, advisory: 2 };

// Cache-busted, no-store fetch so the browser (or a proxy / Cloudflare Tunnel)
// can never hand back a stale weather/radar response.
const freshFetch = (url) => fetch(`${url}${url.includes('?') ? '&' : '?'}_=${Date.now()}`, { cache: 'no-store' });

async function loadWeatherTab() {
  if (!isAuthed()) return;
  const err = $('#wx-error');
  err.classList.add('hidden');
  try {
    const [fRes, mRes] = await Promise.all([
      freshFetch('/api/weather/forecast'),
      freshFetch('/api/weather/metar-nearest').catch(() => null)
    ]);
    if (!fRes.ok) {
      const j = await fRes.json().catch(() => ({}));
      err.textContent = j.error === 'no receiver location set'
        ? 'Set your receiver location in Settings to see local weather.'
        : `Weather unavailable: ${j.error || fRes.status}`;
      err.classList.remove('hidden');
      return;
    }
    const f = await fRes.json();
    renderWxWarnings(f.warnings || []);
    renderWxNow(f.current, f.daily?.[0]);
    renderWxHourly(f.hourly || []);
    renderWxActivities(f.activities || []);
    renderWxDaily(f.daily || []);
    renderWxMetar(mRes && mRes.ok ? await mRes.json() : { station: null });
    initWxRadar();
    $('#wx-updated').textContent = `updated ${fmt.time(Date.now())}`;
  } catch (e) {
    err.textContent = 'Weather unavailable — check your connection.';
    err.classList.remove('hidden');
  }
  startWxAutoRefresh();
}

// Keep the tab live: refresh every 5 min while it's the visible tab (Open-Meteo
// updates hourly, RainViewer ~every 10 min, METAR ~hourly). Paused when the tab
// isn't showing so it costs nothing in the background.
let wxAutoTimer = null;
function wxTabVisible() {
  return !document.hidden && $('#tab-weather').classList.contains('active');
}
function startWxAutoRefresh() {
  if (wxAutoTimer) return;
  wxAutoTimer = setInterval(() => { if (wxTabVisible()) loadWeatherTab(); }, 5 * 60000);
}
document.addEventListener('visibilitychange', () => { if (wxTabVisible()) loadWeatherTab(); });
$('#wx-refresh').addEventListener('click', () => loadWeatherTab());

function renderWxWarnings(warnings) {
  const box = $('#wx-warnings');
  box.innerHTML = '';
  if (!warnings.length) {
    box.innerHTML = '<div class="wx-warn wx-warn-none">✓ No extreme conditions in the forecast.</div>';
    return;
  }
  // dedupe identical kind+level+day already handled server-side; show all, sorted.
  for (const w of [...warnings].sort((a, b) => (WARN_ORDER[a.level] - WARN_ORDER[b.level]) || a.date.localeCompare(b.date))) {
    const el = document.createElement('div');
    el.className = `wx-warn wx-warn-${esc(w.level)}`;
    el.innerHTML =
      `<span class="wx-warn-ico">${esc(w.icon)}</span>` +
      `<span class="wx-warn-txt"><b>${esc(w.title)}</b> · ${esc(w.dayLabel)}` +
      `<span class="wx-warn-detail">${esc(w.detail)}</span></span>` +
      `<span class="wx-warn-lvl">${esc(w.level)}</span>`;
    box.appendChild(el);
  }
}

function renderWxNow(c, today) {
  const el = $('#wx-now');
  if (!c) { el.innerHTML = '<div class="wx-loading">No data.</div>'; return; }
  const [icon, label] = wxCondition(c.code, c.isDay);
  const hiLo = today
    ? `<span class="wx-hilo">H ${wxTemp(today.tmax)} · L ${wxTemp(today.tmin)}</span>` : '';
  el.innerHTML =
    `<div class="wx-now-main">` +
    `<span class="wx-now-ico">${esc(icon)}</span>` +
    `<div class="wx-now-t"><span class="wx-now-temp">${wxTemp(c.temp)}<span class="wx-unit">C</span></span>` +
    `<span class="wx-now-label">${esc(label)}</span>${hiLo}</div></div>` +
    `<div class="wx-now-grid">` +
    wxStat('Feels like', wxTemp(c.feels)) +
    wxStat('Wind', wxWind(c.windKmh, c.windDir)) +
    wxStat('Gusts', c.gustKmh != null ? wxWind(c.gustKmh) : '—') +
    wxStat('Humidity', c.humidity != null ? `${Math.round(c.humidity)}%` : '—') +
    wxStat('Precip', c.precipMm != null ? `${c.precipMm.toFixed(1)} mm` : '—') +
    wxStat('Cloud', c.cloud != null ? `${Math.round(c.cloud)}%` : '—') +
    wxStat('Pressure', c.pressure != null ? `${Math.round(c.pressure)} hPa` : '—') +
    `</div>`;
}
const wxStat = (k, v) => `<div class="wx-stat"><span class="wx-stat-k">${esc(k)}</span><span class="wx-stat-v">${esc(v)}</span></div>`;

function renderWxHourly(hourly) {
  const box = $('#wx-hourly');
  box.innerHTML = '';
  const now = Date.now();
  // next ~36 hours from now (covers rest of today + tomorrow)
  const upcoming = hourly.filter((h) => new Date(h.time).getTime() >= now - 3600000).slice(0, 36);
  if (!upcoming.length) { box.innerHTML = '<div class="wx-loading">No hourly data.</div>'; return; }
  let lastDay = '';
  for (const h of upcoming) {
    const dayKey = h.time.slice(0, 10);
    if (dayKey !== lastDay) {
      lastDay = dayKey;
      const sep = document.createElement('div');
      sep.className = 'wx-hour-day';
      sep.textContent = wxDateHeading(h.time);
      box.appendChild(sep);
    }
    const [icon] = wxCondition(h.code, h.isDay);
    const cell = document.createElement('div');
    cell.className = 'wx-hour';
    const pop = h.precipProb != null && h.precipProb > 0 ? `<span class="wx-hour-pop">${Math.round(h.precipProb)}%</span>` : '<span class="wx-hour-pop">&nbsp;</span>';
    cell.innerHTML =
      `<span class="wx-hour-time">${esc(wxHourLabel(h.time))}</span>` +
      `<span class="wx-hour-ico">${esc(icon)}</span>` +
      `<span class="wx-hour-temp">${wxTemp(h.temp)}</span>` +
      pop +
      `<span class="wx-hour-wind">${esc(wxWind(h.windKmh))}</span>`;
    box.appendChild(cell);
  }
}

// "Is today good for…" — activity comfort scores derived server-side from the
// forecast. Each card shows a 0–100 score, a rating, and the best time today
// (BBQ is fixed to the evening, so it shows the window instead of a time).
function renderWxActivities(acts) {
  const box = $('#wx-activities');
  if (!box) return;
  box.innerHTML = '';
  if (!acts.length) { box.innerHTML = '<div class="wx-loading">No activity data.</div>'; return; }
  for (const a of acts) {
    const cls = a.score == null ? 'none' : (a.rating || '').toLowerCase().replace(/\s+/g, '-');
    const scoreTxt = a.score == null ? '—' : String(a.score);
    const when = a.window
      ? a.window
      : (a.bestTime ? `Best around ${a.bestTime}` : (a.score == null ? '' : 'Window has passed'));
    const pct = a.score == null ? 0 : a.score;
    const card = document.createElement('div');
    card.className = `wx-act wx-act-${esc(cls || 'none')}`;
    card.innerHTML =
      `<div class="wx-act-top">` +
        `<span class="wx-act-ico">${esc(a.icon || '•')}</span>` +
        `<span class="wx-act-name">${esc(a.label)}</span>` +
        `<span class="wx-act-score">${esc(scoreTxt)}</span>` +
      `</div>` +
      `<div class="wx-act-bar"><span style="width:${pct}%"></span></div>` +
      `<div class="wx-act-meta">` +
        `<span class="wx-act-rating">${esc(a.rating || '')}</span>` +
        (when ? `<span class="wx-act-when">${esc(when)}</span>` : '') +
      `</div>` +
      `<div class="wx-act-reason">${esc(a.reason || '')}</div>`;
    box.appendChild(card);
  }
}

function renderWxDaily(daily) {
  const box = $('#wx-daily');
  box.innerHTML = '';
  if (!daily.length) { box.innerHTML = '<div class="wx-loading">No daily data.</div>'; return; }
  const lo = Math.min(...daily.map((d) => d.tmin).filter((v) => v != null));
  const hi = Math.max(...daily.map((d) => d.tmax).filter((v) => v != null));
  const span = Math.max(1, hi - lo);
  daily.forEach((d, i) => {
    const [icon, label] = wxCondition(d.code, 1);
    const row = document.createElement('div');
    row.className = 'wx-day';
    // temperature range bar positioned within the week's min/max
    const left = ((d.tmin - lo) / span) * 100;
    const width = ((d.tmax - d.tmin) / span) * 100;
    const pop = d.precipProb != null && d.precipProb > 0
      ? `<span class="wx-day-pop">💧${Math.round(d.precipProb)}%</span>` : '';
    row.innerHTML =
      `<span class="wx-day-name">${esc(i === 0 ? 'Today' : wxDateHeading(d.date))}</span>` +
      `<span class="wx-day-ico" title="${esc(label)}">${esc(icon)}</span>` +
      `<span class="wx-day-lo">${wxTemp(d.tmin)}</span>` +
      `<span class="wx-day-bar"><span class="wx-day-fill" style="margin-left:${left.toFixed(1)}%;width:${Math.max(6, width).toFixed(1)}%"></span></span>` +
      `<span class="wx-day-hi">${wxTemp(d.tmax)}</span>` +
      `<span class="wx-day-extra">${pop}<span class="wx-day-wind">💨${esc(wxWind(d.gustMax))}</span></span>`;
    box.appendChild(row);
  });
}

// METAR wind (aviationweather reports speed/gust in knots). Show in user units,
// appending the gust when present.
function metarWind(m) {
  if (m.wspd == null) return '—';
  const s = wxWind(m.wspd * 1.852, m.wdir);
  if (!m.wgst) return s;
  const aviation = state.units === 'aviation';
  const g = aviation ? Math.round(m.wgst) : Math.round(m.wgst * 1.852);
  return `${s} G${g}`;
}
function renderWxMetar(data) {
  const box = $('#wx-metar');
  const m = data && data.station;
  if (!m) { box.innerHTML = '<p class="muted">No nearby station reporting.</p>'; return; }
  const CAT = { VFR: '#22c55e', MVFR: '#3b82f6', IFR: '#ef4444', LIFR: '#a855f7' };
  const catColor = CAT[m.fltCat] || 'var(--muted)';
  const age = m.obsTime ? `${Math.max(0, Math.round((Date.now() / 1000 - m.obsTime) / 60))} min ago` : '';
  box.innerHTML =
    `<div class="wx-metar-head"><b>${esc(m.id || '—')}</b>` +
    (m.name ? ` <span class="muted">${esc(m.name)}</span>` : '') +
    (m.distKm != null ? ` <span class="muted">· ${esc(m.distKm)} km away</span>` : '') +
    (m.fltCat ? ` <span class="wx-fltcat" style="background:${catColor}">${esc(m.fltCat)}</span>` : '') +
    `</div>` +
    `<div class="wx-metar-grid">` +
    wxStat('Temp', m.temp != null ? `${Math.round(m.temp)}°C` : '—') +
    wxStat('Dewpoint', m.dewp != null ? `${Math.round(m.dewp)}°C` : '—') +
    wxStat('Wind', metarWind(m)) +
    wxStat('Visibility', m.visib != null ? `${m.visib} sm` : '—') +
    wxStat('Pressure', m.altim != null ? `${Math.round(m.altim)} hPa` : '—') +
    (age ? wxStat('Observed', age) : '') +
    `</div>` +
    (m.raw ? `<code class="wx-metar-raw">${esc(m.raw)}</code>` : '');
}

// ---- RainViewer animated radar mini-map (created once, reused) --------------
let wxRadar = null; // { map, frames, layers, idx, timer, playing, cloudLayer }
async function initWxRadar() {
  const rcv = state.config?.receiver;
  const center = (rcv && rcv.lat != null && rcv.lon != null) ? [rcv.lat, rcv.lon] : map.getCenter();
  if (!wxRadar) {
    const rmap = L.map('wx-radar', { center, zoom: 7, zoomControl: true, attributionControl: false });
    L.tileLayer(cartoUrl('dark_all'), { subdomains: 'abcd', maxZoom: 12 }).addTo(rmap);
    if (rcv && rcv.lat != null) {
      dotMarker(center, { radius: 5, color: '#38bdf8', weight: 2, fillColor: '#38bdf8', fillOpacity: 0.7 }).addTo(rmap);
    }
    wxRadar = { map: rmap, frames: [], layers: [], idx: 0, timer: null, playing: true, cloudLayer: null };
    $('#wx-radar-play').addEventListener('click', toggleWxRadar);
    $('#wx-owm-clouds').addEventListener('change', (e) => {
      if (!wxRadar) return;
      if (e.target.checked) {
        wxRadar.cloudLayer = L.tileLayer('/api/weather/owm/clouds_new/{z}/{x}/{y}', { opacity: 0.45 }).addTo(wxRadar.map);
      } else if (wxRadar.cloudLayer) {
        wxRadar.map.removeLayer(wxRadar.cloudLayer); wxRadar.cloudLayer = null;
      }
    });
  } else {
    wxRadar.map.setView(center, wxRadar.map.getZoom());
  }
  setTimeout(() => wxRadar.map.invalidateSize(), 60);
  if (state.config?.weather?.hasOwmKey) $('#wx-owm-toggle-wrap').style.display = '';
  await loadWxRadarFrames();
}

async function loadWxRadarFrames() {
  try {
    const rv = await (await freshFetch('/api/weather/rainviewer')).json();
    const past = rv.radar?.past || [];
    const nowcast = rv.radar?.nowcast || [];
    const frames = [...past, ...nowcast].slice(-16);
    if (!frames.length || !wxRadar) return;
    // clear old
    wxRadar.layers.forEach((l) => wxRadar.map.removeLayer(l));
    wxRadar.layers = frames.map((fr) =>
      L.tileLayer(`${rv.host}${fr.path}/256/{z}/{x}/{y}/4/1_1.png`, { opacity: 0, maxZoom: 12 }).addTo(wxRadar.map));
    wxRadar.frames = frames;
    wxRadar.idx = past.length ? past.length - 1 : 0;
    showWxRadarFrame(wxRadar.idx);
    startWxRadarAnim();
  } catch { /* ignore */ }
}

function showWxRadarFrame(i) {
  if (!wxRadar) return;
  wxRadar.layers.forEach((l, j) => l.setOpacity(j === i ? 0.72 : 0));
  const fr = wxRadar.frames[i];
  if (fr) {
    const t = new Date(fr.time * 1000);
    const future = fr.time * 1000 > Date.now();
    $('#wx-radar-time').textContent = `${future ? 'forecast ' : ''}${fmt.hm(t)}`;
  }
}
function startWxRadarAnim() {
  if (!wxRadar) return;
  clearInterval(wxRadar.timer);
  wxRadar.timer = setInterval(() => {
    if (!wxRadar || !wxRadar.playing || !wxRadar.frames.length) return;
    // Idle when the Weather tab isn't showing — no wasted layer redraws.
    if (!$('#tab-weather').classList.contains('active')) return;
    wxRadar.idx = (wxRadar.idx + 1) % wxRadar.frames.length;
    showWxRadarFrame(wxRadar.idx);
  }, 700);
}
function toggleWxRadar() {
  if (!wxRadar) return;
  wxRadar.playing = !wxRadar.playing;
  $('#wx-radar-play').textContent = wxRadar.playing ? '⏸ Pause' : '▶ Play';
}

// ----------------------------------------------------------------- sky watch tab
// All timestamps from the server are raw UTC ms; format them in the *receiver's*
// timezone (utcOffsetSeconds) so times are correct even for a remote viewer.
function skyTime(ms, offsetSec) {
  if (ms == null) return '—';
  const d = new Date(ms + (offsetSec || 0) * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
function skyDayLabel(ms, offsetSec, i) {
  if (i === 0) return 'Tonight';
  if (i === 1) return 'Tomorrow';
  return new Date(ms + (offsetSec || 0) * 1000)
    .toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
const MOON_EMOJI = {
  'New Moon': '🌑', 'Waxing crescent': '🌒', 'First quarter': '🌓', 'Waxing gibbous': '🌔',
  'Full Moon': '🌕', 'Waning gibbous': '🌖', 'Last quarter': '🌗', 'Waning crescent': '🌘'
};
const RATING_CLASS = { Excellent: 'exc', Good: 'good', Fair: 'fair', Poor: 'poor', Bad: 'bad' };
const TYPE_LABEL = {
  galaxy: 'Galaxy', open: 'Open cluster', globular: 'Globular cluster', nebula: 'Nebula',
  planetary: 'Planetary nebula', double: 'Double star', planet: 'Planet', moon: 'Moon'
};

// Deterministic tiny PRNG so illustrations are stable per object.
function seeded(id) {
  let s = 0;
  for (let i = 0; i < id.length; i++) s = (s * 31 + id.charCodeAt(i)) >>> 0;
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
}
// A clean inline-SVG illustration per object type (no external images → works
// offline, no CSP/privacy issues). Representative, clearly not a photograph.
function skyArt(o) {
  const rnd = seeded(o.id);
  const dots = (n, spread, cx = 32, cy = 32, r0 = 1) => {
    let s = '';
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, rr = Math.pow(rnd(), spread) * 26;
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r0 + rnd() * 0.8).toFixed(1)}" fill="#e8eefc" opacity="${(0.5 + rnd() * 0.5).toFixed(2)}"/>`;
    }
    return s;
  };
  let inner = '';
  switch (o.type) {
    case 'galaxy':
      inner = `<defs><radialGradient id="g-${o.id}"><stop offset="0%" stop-color="#fff7e6"/><stop offset="40%" stop-color="#cdd7ff"/><stop offset="100%" stop-color="#20294a" stop-opacity="0"/></radialGradient></defs>` +
        `<g transform="rotate(-25 32 32)"><ellipse cx="32" cy="32" rx="27" ry="11" fill="url(#g-${o.id})"/>` +
        `<ellipse cx="32" cy="32" rx="9" ry="9" fill="#fff3d6"/>` + dots(26, 2.2) + `</g>`;
      break;
    case 'globular':
      inner = dots(120, 3.4, 32, 32, 0.7);
      break;
    case 'open':
      inner = dots(22, 1.1, 32, 32, 1.3);
      break;
    case 'nebula':
      inner = `<defs><radialGradient id="n-${o.id}"><stop offset="0%" stop-color="#ff9ecb"/><stop offset="55%" stop-color="#8a6bff" stop-opacity="0.55"/><stop offset="100%" stop-color="#20294a" stop-opacity="0"/></radialGradient></defs>` +
        `<ellipse cx="30" cy="34" rx="26" ry="20" fill="url(#n-${o.id})"/>` + dots(16, 1.4);
      break;
    case 'planetary':
      inner = `<defs><radialGradient id="p-${o.id}"><stop offset="0%" stop-color="#20294a" stop-opacity="0"/><stop offset="55%" stop-color="#20294a" stop-opacity="0"/><stop offset="70%" stop-color="#57e6c3"/><stop offset="100%" stop-color="#2a7bff" stop-opacity="0.1"/></radialGradient></defs>` +
        `<circle cx="32" cy="32" r="20" fill="url(#p-${o.id})"/><circle cx="32" cy="32" r="2.4" fill="#eafcff"/>` + dots(10, 1.2);
      break;
    case 'double':
      inner = dots(12, 1.5) + `<circle cx="26" cy="34" r="4.5" fill="#ffd27f"/><circle cx="39" cy="29" r="3.6" fill="#9ec7ff"/>`;
      break;
    case 'planet': {
      const col = { mercury: '#b7b7ad', venus: '#f4e2a1', mars: '#e2734a', jupiter: '#d9b38c', saturn: '#e6cc8f', uranus: '#9fe8e0', neptune: '#5b7bff' }[o.id] || '#cbd5f5';
      inner = `<circle cx="32" cy="32" r="17" fill="${col}"/>` +
        (o.id === 'jupiter' ? `<path d="M15 28 h34 M15 34 h34" stroke="#b98a63" stroke-width="2" opacity="0.5"/>` : '') +
        (o.id === 'saturn' ? `<g transform="rotate(-18 32 32)"><ellipse cx="32" cy="32" rx="27" ry="8" fill="none" stroke="#e6cc8f" stroke-width="3"/><ellipse cx="32" cy="32" rx="27" ry="8" fill="none" stroke="#8a733f" stroke-width="1"/></g>` : '') +
        `<circle cx="26" cy="26" r="15" fill="#000" opacity="0.12"/>`;
      break;
    }
    case 'moon': {
      const illum = (o.moonIllum ?? 50) / 100;
      const waning = /Waning|Last/.test(o.moonPhase || '');
      const off = (waning ? -1 : 1) * (1 - illum) * 34;
      inner = `<defs><clipPath id="m-${o.id}"><circle cx="32" cy="32" r="20"/></clipPath></defs>` +
        `<circle cx="32" cy="32" r="20" fill="#3a4260"/>` +
        `<circle cx="${(32 + off).toFixed(1)}" cy="32" r="20" fill="#eef1f7" clip-path="url(#m-${o.id})"/>` +
        `<g clip-path="url(#m-${o.id})" fill="#c9cfdd" opacity="0.7"><circle cx="26" cy="26" r="3"/><circle cx="38" cy="34" r="4"/><circle cx="30" cy="40" r="2.4"/></g>`;
      break;
    }
    default:
      inner = dots(20, 1.5);
  }
  return `<svg viewBox="0 0 64 64" class="sky-art-svg" aria-hidden="true"><rect width="64" height="64" fill="#0a1024"/>${inner}</svg>`;
}

async function loadSkyWatch() {
  if (!isAuthed()) return;
  const err = $('#sky-error');
  err.classList.add('hidden');
  const renderSky = (d) => { renderSkyHero(d); renderSkyNights(d); renderSkyObjects(d); };
  const cached = swrRead('skywatch');
  if (cached) { try { renderSky(cached); } catch { /* stale best-effort */ } }
  else $('#sky-hero').innerHTML = '<div class="wx-loading">Assessing the sky…</div>';
  try {
    const res = await fetch('/api/skywatch');
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      err.textContent = j.error === 'no receiver location set'
        ? 'Set your receiver location in Settings to use Sky Watch.'
        : `Sky Watch unavailable: ${j.error || res.status}`;
      err.classList.remove('hidden');
      if (!cached) $('#sky-hero').innerHTML = '';
      return;
    }
    const d = await res.json();
    swrWrite('skywatch', d);
    renderSky(d);
  } catch {
    err.textContent = 'Sky Watch unavailable — check your connection.';
    err.classList.remove('hidden');
    if (!cached) $('#sky-hero').innerHTML = '';
  }
}

function renderSkyHero(d) {
  const t = d.nights[0];
  const off = d.utcOffsetSeconds;
  const cls = RATING_CLASS[t.rating] || 'fair';
  const window = t.hasDark
    ? `Dark sky (no twilight) from <b>${skyTime(t.darkStart, off)}</b> to <b>${skyTime(t.darkEnd, off)}</b>`
    : 'No astronomical darkness tonight (sky never fully dark)';
  const moonUp = t.moonUpFrac > 5 ? `up ${t.moonUpFrac}% of the dark hours` : 'below the horizon';
  const precipLabel = t.precipProb == null ? '—'
    : t.dry ? 'Staying dry'
    : `${t.precipProb}% chance${t.precipMm ? ` · ${t.precipMm} mm` : ''}`;
  const dewLabel = t.dewSpread == null ? '—'
    : t.dewSpread <= 1 ? `Likely · ${t.dewSpread}°C spread`
    : t.dewSpread <= 3 ? `Possible · ${t.dewSpread}°C spread`
    : `Unlikely · ${t.dewSpread}°C spread`;
  $('#sky-hero').innerHTML =
    `<div class="sky-score sky-${cls}">` +
    `<svg viewBox="0 0 120 120" class="sky-ring"><circle cx="60" cy="60" r="52" class="sky-ring-bg"/>` +
    `<circle cx="60" cy="60" r="52" class="sky-ring-fg" stroke-dasharray="${(t.score / 100 * 326.7).toFixed(1)} 326.7" transform="rotate(-90 60 60)"/></svg>` +
    `<div class="sky-score-num">${t.score}<span>/100</span></div></div>` +
    `<div class="sky-hero-body">` +
    `<div class="sky-verdict sky-${cls}-txt">${esc(t.rating)} conditions tonight</div>` +
    `<div class="sky-window">${window}</div>` +
    `<div class="sky-reasons">${(t.reasons || []).map((r) => `<span class="sky-chip">${esc(r)}</span>`).join('')}</div>` +
    `<div class="sky-cond">` +
    skyCond('☁️', 'Cloud cover', t.cloud != null ? `${t.cloud}%` : '—') +
    skyCond('🌧️', 'Precipitation', precipLabel) +
    skyCond(MOON_EMOJI[t.moonPhase] || '🌙', 'Moon', `${t.moonIllum}% · ${esc(t.moonPhase)}`) +
    skyCond('🌫️', 'Moon in dark sky', moonUp) +
    skyCond('💦', 'Dew on optics', dewLabel) +
    skyCond('💧', 'Humidity', t.humidity != null ? `${t.humidity}%` : '—') +
    skyCond('🏙️', 'Light pollution', `Bortle ${d.bortle} — ${esc(d.bortleLabel)}`) +
    skyCond('✨', 'Faintest star (est.)', `mag ${d.nelm}`) +
    `</div></div>`;
}
const skyCond = (icon, k, v) =>
  `<div class="sky-cond-item"><span class="sky-cond-ico">${icon}</span><div><span class="sky-cond-k">${esc(k)}</span><span class="sky-cond-v">${esc(v)}</span></div></div>`;

function renderSkyNights(d) {
  const box = $('#sky-nights');
  box.innerHTML = '';
  d.nights.forEach((n, i) => {
    const cls = RATING_CLASS[n.rating] || 'fair';
    const row = document.createElement('div');
    row.className = 'sky-night';
    row.innerHTML =
      `<span class="sky-night-day">${esc(skyDayLabel(n.dateMs, d.utcOffsetSeconds, i))}</span>` +
      `<span class="sky-night-moon" title="${esc(n.moonPhase)}">${MOON_EMOJI[n.moonPhase] || '🌙'} ${n.moonIllum}%</span>` +
      `<span class="sky-night-cloud" title="Cloud cover">☁️ ${n.cloud != null ? n.cloud + '%' : '—'}</span>` +
      `<span class="sky-night-bar"><span class="sky-night-fill sky-${cls}-bg" style="width:${n.score}%"></span></span>` +
      `<span class="sky-night-rating sky-${cls}-txt">${esc(n.rating)} ${n.score}</span>`;
    box.appendChild(row);
  });
}

function renderSkyObjects(d) {
  const box = $('#sky-objects');
  box.innerHTML = '';
  $('#sky-obj-note').textContent = d.objects.length ? '· sorted by how well-placed they are' : '';
  if (!d.objects.length) {
    box.innerHTML = '<p class="muted">Nothing well-placed during tonight’s dark window — try another night.</p>';
    return;
  }
  for (const o of d.objects) {
    const card = document.createElement('div');
    card.className = 'sky-obj';
    const moonExtra = o.type === 'moon' ? '' : ` · mag ${o.mag}`;
    card.innerHTML =
      `<div class="sky-obj-art">${skyArt(o)}</div>` +
      `<div class="sky-obj-body">` +
      `<div class="sky-obj-head"><span class="sky-obj-name">${esc(o.name)}</span>` +
      `<span class="sky-obj-type">${esc(TYPE_LABEL[o.type] || o.type)}</span></div>` +
      `<div class="sky-obj-meta">${esc(o.con)}${moonExtra} · <span class="sky-obj-inst">${esc(o.instrument)}</span></div>` +
      `<div class="sky-obj-where">🧭 Look <b>${esc(o.dir)}</b>, <b>${o.peakAlt}°</b> up · best around <b>${skyTime(o.bestTimeMs, d.utcOffsetSeconds)}</b></div>` +
      `<div class="sky-obj-info">${esc(o.info)}</div>` +
      `</div>`;
    box.appendChild(card);
  }
}

// ----------------------------------------------------------------- AI assistant (chat)
// The floating ✨ button + chat panel appear only when the assistant is enabled.
// Everything goes through POST /api/ai/ask on our own server (the key stays
// server-side). Answers are rendered as plain text — never HTML.
function updateAiFab() {
  const on = !!(state.config && state.config.ai && state.config.ai.enabled);
  const fab = document.getElementById('ai-fab');
  if (fab) fab.classList.toggle('hidden', !on);
  if (!on) document.getElementById('ai-panel')?.classList.add('hidden');
}
function aiAppend(role, text) {
  const log = document.getElementById('ai-log');
  const div = document.createElement('div');
  div.className = 'ai-msg ai-' + role;
  div.textContent = text; // plain text only — no HTML injection
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  return div;
}
let aiBusy = false;
async function aiAsk(q) {
  q = (q || '').trim();
  if (!q || aiBusy) return;
  aiBusy = true;
  aiAppend('you', q);
  const pending = aiAppend('bot', '…');
  const input = document.getElementById('ai-q'); if (input) input.value = '';
  try {
    const r = await fetch('/api/ai/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: q, lang: currentLang() }) });
    const j = await r.json().catch(() => ({}));
    pending.textContent = r.ok ? (j.answer || tr('ai.noAnswer', '(no answer)')) : ('⚠ ' + (j.error || ('error ' + r.status)));
  } catch { pending.textContent = tr('ai.connFail', '⚠ Connection failed.'); }
  aiBusy = false;
  const log = document.getElementById('ai-log'); if (log) log.scrollTop = log.scrollHeight;
}
(function wireAi() {
  const open = () => { document.getElementById('ai-panel')?.classList.remove('hidden'); setTimeout(() => document.getElementById('ai-q')?.focus(), 50); };
  document.getElementById('ai-fab')?.addEventListener('click', open);
  document.getElementById('ai-open')?.addEventListener('click', () => {
    if (state.config?.ai?.enabled) { open(); return; }
    const b = document.getElementById('ai-open'); if (!b) return;
    const o = b.textContent; b.textContent = 'Enable it + Save settings first'; setTimeout(() => { b.textContent = o; }, 2200);
  });
  document.getElementById('ai-close')?.addEventListener('click', () => document.getElementById('ai-panel')?.classList.add('hidden'));
  document.getElementById('ai-send')?.addEventListener('click', () => aiAsk(document.getElementById('ai-q').value));
  document.getElementById('ai-q')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') aiAsk(document.getElementById('ai-q').value); });
  document.querySelectorAll('#ai-suggest .ai-chip').forEach((btn) => btn.addEventListener('click', () => aiAsk(tr(btn.dataset.qk, btn.dataset.q))));
})();

// ----------------------------------------------------------------- kiosk / wall dashboard
// A full-screen, auto-rotating display built entirely from data the app already
// has (live SSE state + the cached stats/spotted endpoints). It reuses the one
// map instance behind a transparent overlay — no second map, no new network load.
const kiosk = (function () {
  let active = false, idx = 0, paused = false, timer = null, idleTimer = null, clockTimer = null, worldClockTimer = null;
  // Configurable in Settings → Display → Kiosk: cycle speed and which scenes to show.
  const periodMs = () => Math.max(3, Math.min(120, state.config?.kiosk?.periodSec || 12)) * 1000;
  const sceneList = () => {
    const en = state.config?.kiosk?.scenes;
    const list = (Array.isArray(en) && en.length) ? scenes.filter((s) => en.includes(s.id)) : scenes;
    return list.length ? list : scenes; // never end up with nothing
  };
  const stageEl = () => document.getElementById('kio-stage');
  const liveAircraft = () => [...state.aircraft.values()].filter((a) => !a.onGround && a.lat != null);
  const cs = (a) => esc(a.flight || a.registration || (a.hex || '').toUpperCase());

  const scenes = [
    { id: 'live', live: true, render: renderLive },
    { id: 'overhead', live: true, render: renderOverhead },
    { id: 'worldtime', live: false, render: renderWorldTime },
    { id: 'today', live: false, render: renderToday },
    { id: 'catches', live: false, render: renderCatches },
    { id: 'news', live: false, render: renderNews }
  ];
  // World cities: name, IANA timezone, flag (ISO code for flag-icons).
  const WORLD = [
    { id: 'lax', name: 'Los Angeles', tz: 'America/Los_Angeles', cc: 'us' },
    { id: 'nyc', name: 'New York',    tz: 'America/New_York',    cc: 'us' },
    { id: 'sao', name: 'São Paulo',   tz: 'America/Sao_Paulo',   cc: 'br' },
    { id: 'lon', name: 'London',      tz: 'Europe/London',       cc: 'gb' },
    { id: 'ams', name: 'Amsterdam',   tz: 'Europe/Amsterdam',    cc: 'nl' },
    { id: 'dxb', name: 'Dubai',       tz: 'Asia/Dubai',          cc: 'ae' },
    { id: 'sin', name: 'Singapore',   tz: 'Asia/Singapore',      cc: 'sg' },
    { id: 'tyo', name: 'Tokyo',       tz: 'Asia/Tokyo',          cc: 'jp' },
    { id: 'syd', name: 'Sydney',      tz: 'Australia/Sydney',    cc: 'au' }
  ];
  const wtTime = (tz) => { try { return new Date().toLocaleTimeString('en-GB', { timeZone: tz, hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch { return '--:--:--'; } };
  let wtWeather = { ts: 0, byId: {} };
  async function renderWorldTime() {
    // refresh the (slowly-changing) weather at most every 5 min
    if (Date.now() - wtWeather.ts > 5 * 60000) {
      try {
        const d = await (await fetch('/api/worldclock')).json();
        const byId = {}; for (const c of (d.cities || [])) byId[c.id] = c;
        wtWeather = { ts: Date.now(), byId };
      } catch { /* keep last; times still work without weather */ }
    }
    const names = { Tokyo: tr('kio.city.tokyo', 'Tokyo'), 'New York': tr('kio.city.newyork', 'New York'), 'Los Angeles': tr('kio.city.losangeles', 'Los Angeles') };
    const cards = WORLD.map((c) => {
      const w = wtWeather.byId[c.id];
      const wx = w && w.code != null ? `${wxCondition(w.code, w.isDay)[0]} ${w.temp != null ? Math.round(w.temp) + '°' : ''}` : '';
      return `<div class="wt-card">
        <div class="wt-top"><span class="fi fi-${esc(c.cc)} wt-flag"></span><span class="wt-city">${esc(names[c.name] || c.name)}</span></div>
        <div class="wt-time" data-tz="${esc(c.tz)}">${wtTime(c.tz)}</div>
        <div class="wt-wx">${wx}</div>
      </div>`;
    }).join('');
    return `<div class="kio-card kio-world"><h2 class="kio-h">🌍 ${tr('kio.worldtime', 'World time')}</h2><div class="wt-grid">${cards}</div></div>`;
  }
  function updateWorldClocks() {
    for (const el of document.querySelectorAll('#kio-stage .wt-time')) {
      const tz = el.getAttribute('data-tz'); if (tz) el.textContent = wtTime(tz);
    }
  }

  function renderLive() {
    const list = liveAircraft();
    const byDist = list.filter((a) => a.distKm != null).sort((x, y) => x.distKm - y.distKm);
    const byAlt = list.filter((a) => a.alt != null).sort((x, y) => y.alt - x.alt);
    const bySpd = list.filter((a) => a.gs != null).sort((x, y) => y.gs - x.gs);
    const tile = (label, a, val) => a
      ? `<div class="kio-tile"><div class="kio-tile-l">${label}</div><div class="kio-tile-v">${val}</div><div class="kio-tile-s">${cs(a)}${a.type ? ` · ${esc(a.type)}` : ''}</div></div>`
      : `<div class="kio-tile"><div class="kio-tile-l">${label}</div><div class="kio-tile-v">—</div></div>`;
    return `<div class="kio-card kio-live-card">
      <div class="kio-big"><span class="kio-big-n">${list.length}</span><span class="kio-big-l">${tr('kio.airborneNow', 'airborne now')}</span></div>
      <div class="kio-tiles">
        ${tile(tr('kio.closest', 'Closest'), byDist[0], byDist[0] ? fmt.dist(byDist[0].distKm) : '')}
        ${tile(tr('kio.highest', 'Highest'), byAlt[0], byAlt[0] ? fmt.alt(byAlt[0].alt) : '')}
        ${tile(tr('kio.fastest', 'Fastest'), bySpd[0], bySpd[0] ? fmt.spd(bySpd[0].gs) : '')}
      </div></div>`;
  }
  function renderOverhead() {
    const list = liveAircraft().filter((a) => a.distKm != null).sort((x, y) => x.distKm - y.distKm).slice(0, 12);
    const rows = list.map((a) => `<tr>
      <td class="kio-cs">${cs(a)}</td><td>${esc(a.type || '—')}</td>
      <td class="num">${a.alt != null ? fmt.alt(a.alt) : '—'}</td>
      <td class="num">${a.gs != null ? fmt.spd(a.gs) : '—'}</td>
      <td class="num">${fmt.dist(a.distKm)}</td>
      <td class="kio-op">${esc(a.operator || a.airline || '')}</td></tr>`).join('')
      || `<tr><td colspan="6" class="muted">${tr('kio.noAircraft', 'No aircraft in range.')}</td></tr>`;
    return `<div class="kio-card kio-wide"><h2 class="kio-h">🛫 ${tr('kio.overhead', 'Overhead now')}</h2>
      <table class="kio-table"><thead><tr><th>${tr('kio.flight', 'Flight')}</th><th>${tr('kio.type', 'Type')}</th><th>${tr('kio.alt', 'Altitude')}</th><th>${tr('kio.speed', 'Speed')}</th><th>${tr('kio.dist', 'Distance')}</th><th>${tr('kio.operator', 'Operator')}</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }
  const numLoc = () => (currentLang() === 'nl' ? 'nl-NL' : 'en-US');
  let todayCache = { ts: 0, lang: '', html: '' };
  async function renderToday() {
    if (Date.now() - todayCache.ts < 60000 && todayCache.html && todayCache.lang === currentLang()) return todayCache.html;
    let s = null; try { s = await (await fetch('/api/stats?days=1')).json(); } catch { /* */ }
    const title = tr('kio.last24', 'Last 24 hours');
    if (!s || !s.totals) return `<div class="kio-card kio-wide"><h2 class="kio-h">📊 ${title}</h2><p class="muted">${tr('kio.notAvailable', 'Not available.')}</p></div>`;
    const loc = numLoc();
    const tType = s.topTypes?.[0], tAir = s.topAirlines?.[0];
    const stat = (n, l) => `<div class="kio-stat"><span class="kio-stat-n">${n}</span><span class="kio-stat-l">${l}</span></div>`;
    const html = `<div class="kio-card kio-wide"><h2 class="kio-h">📊 ${title}</h2><div class="kio-stats">
      ${stat((s.totals.aircraft ?? 0).toLocaleString(loc), tr('kio.aircraft', 'aircraft'))}
      ${stat((s.totals.sightings ?? 0).toLocaleString(loc), tr('kio.sightings', 'sightings'))}
      ${stat(tType ? esc(tType.type) : '—', tr('kio.busiestType', 'busiest type') + (tType ? ` (${tType.count})` : ''))}
      ${stat(tAir ? esc(tAir.airline) : '—', tr('kio.busiestAirline', 'busiest airline'))}
      ${stat(s.firstSeen?.newTypes?.length ?? 0, tr('kio.newTypes', 'new types'))}
      ${stat(s.firstSeen?.newOperators?.length ?? 0, tr('kio.newOperators', 'new operators'))}
    </div></div>`;
    todayCache = { ts: Date.now(), lang: currentLang(), html };
    return html;
  }
  let catchCache = { ts: 0, lang: '', html: '' };
  async function renderCatches() {
    if (Date.now() - catchCache.ts < 60000 && catchCache.html && catchCache.lang === currentLang()) return catchCache.html;
    let d = null; try { d = await (await fetch(`/api/spotted?since=${Date.now() - 24 * 3600000}`)).json(); } catch { /* */ }
    const cards = (d?.spotted || []).slice(0, 6).map((s) => {
      const hex = esc(String(s.hex || '').replace(/[^0-9a-fA-F]/g, '').slice(0, 6));
      const name = esc(s.callsign || s.registration || hex.toUpperCase());
      return `<div class="kio-catch"><img class="kio-catch-img" src="/api/photo/${hex}" loading="lazy" alt="" onerror="this.style.visibility='hidden'">
        <div class="kio-catch-cs">${name}</div><div class="kio-catch-meta muted">${esc(s.registration || '')}${s.max_alt ? ` · ${fmt.alt(s.max_alt)}` : ''}</div></div>`;
    }).join('') || `<p class="muted">${tr('kio.noCatches', 'No catches in the last 24 h.')}</p>`;
    const html = `<div class="kio-card kio-wide"><h2 class="kio-h">📸 ${tr('kio.recentCatches', 'Recent catches')}</h2><div class="kio-catches">${cards}</div></div>`;
    catchCache = { ts: Date.now(), lang: currentLang(), html };
    return html;
  }

  // News ticker scene: the last 10 ticker events with a photo of the aircraft. Unlike
  // the on-map ticker, this keeps events even after the aircraft has left the map.
  function renderNews() {
    const items = tickerLog.slice(0, 10);
    if (!items.length) {
      return `<div class="kio-card kio-news-card"><h2 class="kio-h">📰 ${tr('kio.news', 'News ticker')}</h2>`
        + `<p class="muted">${tr('kio.noNews', 'No recent events yet.')}</p></div>`;
    }
    const rows = items.map((it) => {
      const t = new Date(it.ts);
      const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      const hex = String(it.hex || '').replace(/[^0-9a-fA-F]/g, '').slice(0, 6);
      const photo = hex
        ? `<img class="kio-news-img" src="/api/photo/${esc(hex)}" loading="lazy" alt="">`
        : '<div class="kio-news-noimg">📰</div>';
      return `<div class="kio-news-row">${photo}<span class="kio-news-time">${hhmm}</span><span class="kio-news-text">${esc(it.title)}</span></div>`;
    }).join('');
    return `<div class="kio-card kio-news-card"><h2 class="kio-h">📰 ${tr('kio.news', 'News ticker')}</h2><div class="kio-news">${rows}</div></div>`;
  }

  // `animate` plays the entrance animation. It's true on a real scene change and
  // false on a live refresh (new SSE data), so a live scene doesn't re-run the
  // entrance animation on every frame — which looked like flickering.
  async function show(i, animate = true) {
    const list = sceneList();
    idx = (i + list.length) % list.length;
    const sc = list[idx];
    let html = '';
    try { html = await sc.render(); } catch { html = ''; }
    if (!active) return;
    const st = stageEl();
    st.className = 'kio-stage kio-scene-' + sc.id + (animate ? ' kio-anim' : '');
    st.innerHTML = html;
    const dots = document.getElementById('kio-dots');
    if (dots) dots.innerHTML = list.map((s, j) => `<span class="kio-dot${j === idx ? ' on' : ''}"></span>`).join('');
  }
  function resetTimer() { clearInterval(timer); if (!paused && active) timer = setInterval(() => show(idx + 1), periodMs()); }
  function next() { show(idx + 1); resetTimer(); }
  function prev() { show(idx - 1); resetTimer(); }
  function togglePause() { paused = !paused; const b = document.getElementById('kio-pause'); if (b) b.textContent = paused ? '▶' : '⏸'; resetTimer(); }
  // Refresh a live scene on fresh SSE data — without the entrance animation and
  // throttled, so rapid frames don't cause flicker or churn.
  let lastLiveRefresh = 0;
  function onData() {
    if (!active || !sceneList()[idx]?.live) return;
    const now = Date.now();
    if (now - lastLiveRefresh < 2000) return;
    lastLiveRefresh = now;
    show(idx, false);
  }
  function tick() {
    const c = document.getElementById('kio-clock'); if (c) c.textContent = new Date().toLocaleTimeString(numLoc(), { hour12: false, hour: '2-digit', minute: '2-digit' });
    const l = document.getElementById('kio-live'); if (l) l.textContent = `${liveAircraft().length} ${tr('kio.airborne', 'airborne')}`;
  }
  function armIdle() { clearTimeout(idleTimer); document.body.classList.add('kiosk-ctrl'); document.body.classList.remove('kiosk-idle'); idleTimer = setTimeout(() => { document.body.classList.remove('kiosk-ctrl'); document.body.classList.add('kiosk-idle'); }, 3500); }

  function enter() {
    if (active) return;
    active = true;
    try { document.querySelector('#tabs button[data-tab="map"]')?.click(); } catch { /* */ }
    document.body.classList.add('kiosk');
    const k = document.getElementById('kiosk'); k.classList.remove('hidden'); k.setAttribute('aria-hidden', 'false');
    try { map.invalidateSize(); } catch { /* */ }
    show(0); resetTimer(); tick();
    clearInterval(clockTimer); clockTimer = setInterval(tick, 15000);
    clearInterval(worldClockTimer); worldClockTimer = setInterval(updateWorldClocks, 1000); // ticking seconds on the World time scene
    try { document.documentElement.requestFullscreen?.().catch(() => {}); } catch { /* */ }
    armIdle();
  }
  function exit() {
    if (!active) return;
    active = false; paused = false;
    clearInterval(timer); clearInterval(clockTimer); clearInterval(worldClockTimer); clearTimeout(idleTimer);
    document.body.classList.remove('kiosk', 'kiosk-idle', 'kiosk-ctrl');
    const k = document.getElementById('kiosk'); k.classList.add('hidden'); k.setAttribute('aria-hidden', 'true');
    try { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); } catch { /* */ }
    try { map.invalidateSize(); } catch { /* */ }
  }

  document.addEventListener('keydown', (e) => {
    if (!active) return;
    if (e.key === 'Escape') exit();
    else if (e.key === 'ArrowRight') next();
    else if (e.key === 'ArrowLeft') prev();
    else if (e.key === ' ') { e.preventDefault(); togglePause(); }
  });
  document.addEventListener('mousemove', () => { if (active) armIdle(); });
  document.getElementById('kio-next')?.addEventListener('click', next);
  document.getElementById('kio-prev')?.addEventListener('click', prev);
  document.getElementById('kio-pause')?.addEventListener('click', togglePause);
  document.getElementById('kio-exit')?.addEventListener('click', exit);
  document.getElementById('kiosk-start')?.addEventListener('click', enter);
  document.getElementById('kiosk-btn')?.addEventListener('click', enter); // top-bar launcher (auth-only)

  return { enter, exit, onData, active: () => active };
})();

// ----------------------------------------------------------------- safe mode
// When on (persisted in config), the server pauses all processing and blocks
// every API except login / settings / backup. The client just reflects it: show
// the banner, skip the live map/data, and offer backup + exit.
function applySafeModeUI() {
  const on = !!(state.config && state.config.safeMode);
  document.body.classList.toggle('safe-mode', on);
  document.getElementById('safe-banner')?.classList.toggle('hidden', !on);
  const st = document.getElementById('s-safe-state'); if (st) st.textContent = on ? '● active' : 'off';
  const tg = document.getElementById('s-safe-toggle'); if (tg) tg.textContent = on ? 'Exit safe mode' : 'Enter safe mode';
}
async function setSafeMode(on) {
  try { await fetch('/api/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ safeMode: !!on }) }); } catch { /* */ }
  location.reload(); // clean switch — reload re-reads the mode and stops/starts the live UI
}
document.getElementById('s-safe-toggle')?.addEventListener('click', () => setSafeMode(!(state.config && state.config.safeMode)));
document.getElementById('safe-exit')?.addEventListener('click', () => setSafeMode(false));

// ----------------------------------------------------------------- web push
// Subscribed on this device? Then the service worker shows the alerts, not the page.
async function refreshPushOn() {
  try { state.pushOn = await (await import('./flight/push.js')).isSubscribed(); } catch { state.pushOn = false; }
}
function openPushed({ hex, train }, tries = 20) {
  if (train) { window.vmpModes?.setMode('spoor'); return; }
  if (!hex || showOnMap(hex)) return;
  if (tries > 0) setTimeout(() => openPushed({ hex }, tries - 1), 500);
  else toast({ kind: 'test', title: hex.toUpperCase(), message: tr('push.gone', 'This aircraft is no longer in view.') });
}
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'vmp:push-open') openPushed(e.data); });

(async function boot() {
  await loadAuth();
  // Boarding screen: session resolved → "boarding pass" done; reveal auth-only rows.
  try { window.__boarding && (window.__boarding.authed(isAuthed()), window.__boarding.step('config', 'done')); } catch { /* */ }
  try {
    state.config = await (await fetch('/api/config')).json();
    state.units = state.config.ui?.units || 'aviation';
    applyBasemapKey();
    updateAiFab();
    applyDatalinkUI();
    applySafeModeUI();
      applyMotionMode();
  } catch { /* server starting */ }
  // Safe mode: do not start the live map, SSE or any periodic data fetches.
  if (state.config?.safeMode) return;
  if (isAuthed()) loadZones();
  if (isAuthed()) refreshWatchState(); // so the detail panel knows add vs remove
  restoreLayerPrefs();
  connectStream();
  onStreamVisibility(); // opened in a background tab: start the pause timer
  if (isAuthed()) {
    loadWeather();
    setInterval(loadWeather, 600000); // refresh every 10 min
  }
  if ('Notification' in window && Notification.permission === 'default' && !/iPhone|iPad/.test(navigator.userAgent)) {
    // unobtrusive: ask once after a short delay
    setTimeout(() => Notification.requestPermission(), 4000);
  }
  refreshPushOn();
  // Opened from a push message about an aircraft: select it once it is on the map.
  try {
    const hex = new URLSearchParams(location.search).get('ac');
    if (/^[0-9a-f]{6}$/i.test(hex || '')) openPushed({ hex: hex.toLowerCase() });
  } catch { /* */ }
  // Wall-display shortcut: open straight into kiosk mode with ?kiosk=1
  try { if (new URLSearchParams(location.search).get('kiosk') === '1') setTimeout(() => kiosk.enter(), 300); } catch { /* */ }
})();
