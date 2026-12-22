/* SpoormasjienPRO: the train map. Loaded on demand by modes.js the first time the
 * train mode opens, so flight-only users never download or run it.
 *
 * Self-contained on purpose (own map, list, detail panel, strings and helpers):
 * the only things it shares with the flight UI are Leaflet (global L), the page
 * CSS variables and the #tab-spoor container.
 */

import { placeLabels, arrowRadius } from './labels.js';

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
    next: 'next', at: 'at',
    colour: 'Colour', byType: 'type', byDelay: 'delay', onTime: 'on time', noDelayInfo: 'unknown',
    disruptions: 'Disruptions', works: 'Works (NL + BE)', spots: 'My passing points',
    progress: 'Progress', stopOf: 'stop {k} of {n}', nextStop: 'Next', inMin: 'in {m} min', now: 'now', atStation: 'At', between: 'Between {a} and {b}',
    notDeparted: 'Not departed yet', departsIn: 'departs in {m} min', arrived: 'Arrived at the terminus', passed: 'passed',
    history: 'Punctuality (last {n} days seen)', onTimeShare: '{p}% on time (< 6 min)', avg: 'avg', worst: 'worst', historyNote: 'Delay at the last stop, per day',
    worksWhen: 'Works', allDay: 'all day', impact: 'Impact',
    composition: 'Composition', cars: '{n} cars', first: '1st', second: '2nd', bikes: 'bikes', shortened: 'shortened',
    crowd: 'Expected crowding', LOW: 'quiet', MEDIUM: 'busy', HIGH: 'very busy',
    fac: { WIFI: 'Wi-Fi', TOILET: 'toilet', STILTE: 'quiet zone', FIETS: 'bicycles', STROOM: 'power sockets', TOEGANKELIJK: 'step-free', BISTRO: 'bistro', AIRCO: 'air conditioning' },
    grpIc: 'Intercity', grpLocal: 'Sprinter / stopping train', grpPeak: 'Peak-hour (P) and extra trains', grpIntl: 'International / high speed', grpLate: 'Delayed 5+ min',
    collapse: 'Hide search & map tools', layers: 'Layers', lyBase: 'Map', lyNow: 'Live', lyInfra: 'Infrastructure', lyTools: 'Tools', replay: 'Replay', rsDelays: 'Delays: where trains lose time',
    dmHours: 'Time of day', dmall: 'whole day', dmam: 'morning peak (6–9)', dmmid: 'daytime (9–16)', dmpm: 'evening peak (16–19)', dmeve: 'evening and night', dmShow: 'Show', dmavg: 'average delay', dmadded: 'delay added here (BE)', dmLate: '{p}% 6+ min late', dmAdd: '{s} s added on this stretch', dmN: '{n} trains', dmDays: 'Days collected: BE {be}, NL {nl}.', dmNote: 'Belgium: measured by Infrabel, one day at a time. The Netherlands: only trains with a known delay, with background tracking on.', dmEmpty: 'No delays collected yet.',
    listShow: 'Show the list', listHide: 'Hide the list', delays: 'Delays (halo around late trains)', worksDays: 'Period', today: 'today', days: '{n} days',
    ovfiets: 'OV-fiets (NL)', crossings: 'Level crossings', logos: 'Operator logos', labels: 'Train numbers',
    railColours: 'Track colours', rsStandard: 'Type of line (default)', rsMaxspeed: 'Maximum speed', rsElectrification: 'Electrification', rsSignals: 'Signals & train protection', rsTracks: 'Power & number of tracks (BE, Infrabel)', rsEtcs: 'ETCS safety system (BE, Infrabel)',
    lgMain: 'main line', lgBranch: 'branch line', lgHsl: 'high-speed line', speedNote: 'The speed in km/h is printed along the track once you zoom in (from about 11).', signalNote: 'Zoom in (from about 14) to see the signals.',
    operator: 'Operator', built: 'Built', inService: 'In service', vmax: 'Top speed', length: 'Length', seatsK: 'Seats', distance: 'Distance', ofKm: '{a} of {b} km', arrival: 'Arrival', delayK: 'Delay', carsK: 'Cars', position: 'Position', gpsShort: 'GPS', estShort: 'estimated', estRtShort: 'estimated + live delay', stockK: 'Rolling stock',
    recent: 'Recent trains of this unit', openDepot: 'Open in the Depot', watch: 'Add to watchlist', watched: 'On the watchlist', overview: 'Overview', stationsN: '{n} stops', duration: 'Journey time', loadErr: 'not known',
    kmposts: 'Kilometre posts',
    weather: 'Weather radar', measure: 'Measure distance', ticker: 'News ticker', zoomIn: 'zoom in to see them', layerErr: 'not available',
    xPrivate: 'private', xFull: 'full barriers', xHalf: 'half barriers', xLights: 'lights, no barriers', xPassive: 'no signals (St Andrew’s cross)',
    noElec: 'not electrified', tracksN: '{n} track(s)', line: 'line',
    bikesNow: '{n} bikes available', closed: 'closed', staffed: 'staffed', km: 'km', ticketNote: ''
  },
  nl: {
    trains: 'treinen', search: 'Treinnummer, type…', all: 'Alle', noKey: 'Nog geen NS API-key: vul er een in bij Settings → SpoormasjienPRO om de Nederlandse treinen te zien.',
    feedErr: 'Treinfeed niet beschikbaar', stale: 'laatst bekende posities', loading: 'Laden…', from: 'Van', to: 'Naar',
    stops: 'Haltes', showPassing: 'ook stations waar hij doorrijdt', delay: 'vertraging', track: 'spoor', cancelled: 'vervallen', speed: 'Snelheid',
    noDetail: 'Geen ritinformatie voor deze trein (extra treinen en materieelritten hebben geen dienstregeling).', follow: 'Volgen', close: 'Sluiten',
    stock: 'Materieel', seats: 'zitplaatsen', gps: 'GPS-positie', stations: 'Stations', railways: 'Spoorlijnen (OpenRailwayMap)', trainsLayer: 'Treinen',
    none: 'Geen treinen in beeld.', accuracy: 'nauwkeurigheid', estimated: 'Geschatte positie (dienstregeling)', estimatedRt: 'Geschatte positie (dienstregeling + live vertraging)',
    loadingBe: 'Belgische dienstregeling wordt geladen…', estNote: 'Hol = geschat uit de dienstregeling', photoBy: 'Foto', board: 'Vertrekken',
    next: 'volgende', at: 'in',
    colour: 'Kleur', byType: 'type', byDelay: 'vertraging', onTime: 'op tijd', noDelayInfo: 'onbekend',
    disruptions: 'Storingen', works: 'Werken (NL + BE)', spots: 'Mijn passeerpunten',
    progress: 'Voortgang', stopOf: 'halte {k} van {n}', nextStop: 'Volgende', inMin: 'over {m} min', now: 'nu', atStation: 'Staat in', between: 'Tussen {a} en {b}',
    notDeparted: 'Nog niet vertrokken', departsIn: 'vertrekt over {m} min', arrived: 'Aangekomen op de eindbestemming', passed: 'gehad',
    history: 'Stiptheid (laatste {n} bekende dagen)', onTimeShare: '{p}% op tijd (< 6 min)', avg: 'gem.', worst: 'ergste', historyNote: 'Vertraging bij de laatste halte, per dag',
    worksWhen: 'Werken', allDay: 'hele dag', impact: 'Impact',
    composition: 'Samenstelling', cars: '{n} bakken', first: '1e', second: '2e', bikes: 'fietsplekken', shortened: 'ingekort',
    crowd: 'Verwachte drukte', LOW: 'rustig', MEDIUM: 'druk', HIGH: 'erg druk',
    fac: { WIFI: 'wifi', TOILET: 'toilet', STILTE: 'stiltecoupé', FIETS: 'fietsen', STROOM: 'stopcontacten', TOEGANKELIJK: 'gelijkvloers instappen', BISTRO: 'bistro', AIRCO: 'airco' },
    grpIc: 'Intercity', grpLocal: 'Sprinter / stoptrein', grpPeak: 'Piekuurtreinen (P) en extra treinen', grpIntl: 'Internationaal / hogesnelheid', grpLate: 'Vertraagd 5+ min',
    collapse: 'Zoeken en kaartopties verbergen', layers: 'Lagen', lyBase: 'Kaart', lyNow: 'Actueel', lyInfra: 'Infrastructuur', lyTools: 'Hulpmiddelen', replay: 'Terugspelen', rsDelays: 'Vertraging: waar treinen tijd verliezen',
    dmHours: 'Tijdstip', dmall: 'hele dag', dmam: 'ochtendspits (6–9)', dmmid: 'overdag (9–16)', dmpm: 'avondspits (16–19)', dmeve: 'avond en nacht', dmShow: 'Toon', dmavg: 'gemiddelde vertraging', dmadded: 'hier opgelopen (BE)', dmLate: '{p}% 6+ min te laat', dmAdd: '{s} s erbij op dit stuk', dmN: '{n} treinen', dmDays: 'Dagen verzameld: BE {be}, NL {nl}.', dmNote: 'België: gemeten door Infrabel, dag per dag. Nederland: alleen treinen met een bekende vertraging, met achtergrond-tracking aan.', dmEmpty: 'Nog geen vertragingen verzameld.',
    listShow: 'Lijst tonen', listHide: 'Lijst inklappen', delays: 'Vertragingen (gloed rond late treinen)', worksDays: 'Periode', today: 'vandaag', days: '{n} dagen',
    ovfiets: 'OV-fiets (NL)', crossings: 'Overwegen', logos: 'Logo’s van vervoerders', labels: 'Treinnummers',
    railColours: 'Kleuren van het spoor', rsStandard: 'Soort lijn (standaard)', rsMaxspeed: 'Maximumsnelheid', rsElectrification: 'Elektrificatie', rsSignals: 'Seinen en treinbeveiliging', rsTracks: 'Spanning en aantal sporen (BE, Infrabel)', rsEtcs: 'Beveiliging ETCS (BE, Infrabel)',
    lgMain: 'hoofdlijn', lgBranch: 'zijlijn', lgHsl: 'hogesnelheidslijn', speedNote: 'De snelheid in km/u staat langs het spoor zodra je inzoomt (vanaf ongeveer 11).', signalNote: 'Zoom in (vanaf ongeveer 14) om de seinen te zien.',
    operator: 'Vervoerder', built: 'Gebouwd', inService: 'In dienst', vmax: 'Topsnelheid', length: 'Lengte', seatsK: 'Zitplaatsen', distance: 'Afstand', ofKm: '{a} van {b} km', arrival: 'Aankomst', delayK: 'Vertraging', carsK: 'Bakken', position: 'Positie', gpsShort: 'GPS', estShort: 'geschat', estRtShort: 'geschat + live vertraging', stockK: 'Materieel',
    recent: 'Recente ritten van dit stel', openDepot: 'Openen in Depot', watch: 'Aan watchlist toevoegen', watched: 'Op de watchlist', overview: 'Overzicht', stationsN: '{n} haltes', duration: 'Reistijd', loadErr: 'niet bekend',
    kmposts: 'Kilometerpalen',
    weather: 'Weerradar', measure: 'Afstand meten', ticker: 'Nieuwsticker', zoomIn: 'zoom in om ze te zien', layerErr: 'niet beschikbaar',
    xPrivate: 'particulier', xFull: 'volledige slagbomen', xHalf: 'halve slagbomen', xLights: 'lichten, geen slagbomen', xPassive: 'geen signalen (Andreaskruis)',
    noElec: 'niet geëlektrificeerd', tracksN: '{n} spoor/sporen', line: 'lijn',
    bikesNow: '{n} fietsen beschikbaar', closed: 'gesloten', staffed: 'bemand', km: 'km', ticketNote: ''
  }
};
const lang = () => { try { return localStorage.getItem('vmp-lang') === 'nl' ? 'nl' : 'en'; } catch { return 'en'; } };
const t = (k, vars) => {
  const s = STR[lang()][k] ?? STR.en[k] ?? k;
  return vars ? s.replace(/\{(\w+)\}/g, (_, v) => vars[v] ?? '') : s;
};

// Category colours, close to the operators' own: NS yellow for intercity-type
// trains, blue for local trains, red for international high speed.
const CAT_COLOR = { IC: '#ffc917', ICD: '#ffc917', ICE: '#ef4444', EC: '#ffc917', ECD: '#ffc917', EST: '#ef4444', EUR: '#ef4444', TGV: '#ef4444', THA: '#ef4444', NS: '#ffc917', SPR: '#38bdf8', L: '#38bdf8', ST: '#38bdf8', P: '#a78bfa' };
const GROUP_COLOR = { ic: '#ffc917', local: '#38bdf8', peak: '#a78bfa', intl: '#ef4444' };
const catColor = (c) => CAT_COLOR[c] || GROUP_COLOR[trainGroup(c)] || '#94a3b8';
// Filter groups. International first: ICE, Eurostar, TGV, Nightjet… are not intercity.
const INTL_RE = /^(ICE|EC|ECD|EN|ES|EST|EUR|TGV|THA|NJ|NZ|OTC|ICN|FLX|IZY|THALYS)/;
const IC_RE = /^(IC|ICD|ICL|IR|NS)$/;
// regional operators in the Netherlands (Arriva, Blauwnet, Qbuzz, R-net, Keolis…) run stopping trains
const LOCAL_RE = /^(SPR|S\d*|L|ST|R|RE|RB|SNA|SN|ARR|BLN|QBZ|RNT|RNET|KEO|VTN|EBS|SPA)$/;
const PEAK_RE = /^(P|EXT|EXTRA|E|TRN)$/;
export function trainGroup(cat) {
  const c = String(cat || '').toUpperCase();
  if (INTL_RE.test(c)) return 'intl';
  if (IC_RE.test(c)) return 'ic';
  if (LOCAL_RE.test(c)) return 'local';
  if (PEAK_RE.test(c)) return 'peak';
  return 'other';
}
// Delay colours (colour mode "delay"): grey = no live delay known
const delayColor = (tr) => {
  if (tr.source === 'estimated' ? !tr.realtime : tr.delayMin == null) return '#64748b';
  const d = tr.delayMin || 0;
  return d < 1 ? '#22c55e' : d < 5 ? '#eab308' : d < 15 ? '#f97316' : '#ef4444';
};
const COLOR_KEY = 'vmp-spoor-colour';
const STATION_MIN_ZOOM = 9;
const MAX_GLIDE_S = 60; // follow the positions ahead at most this long after the last fix
const MAX_STRAIGHT_S = 15; // without those (off the known track): straight on, only briefly

const st = {
  built: false, visible: false, map: null, status: null,
  trains: new Map(), markers: new Map(), selected: null, follow: false,
  filter: 'all', country: 'all', query: '', timer: null, glideTimer: null, lastFetch: 0,
  stationsLayer: null, trainsLayer: null, routeLayer: null, journey: null, showPassing: false,
  colour: (() => { try { return localStorage.getItem(COLOR_KEY) === 'delay' ? 'delay' : 'type'; } catch { return 'type'; } })(),
  disrLayer: null, worksLayer: null, spotsLayer: null, overlayTimer: null, lastOverlay: 0
};

// ------------------------------------------------------------------ layers
// What the Layers menu can switch, with its default. Saved per browser.
const LAYER_KEY = 'vmp-spoor-layers';
const LAYER_DEFAULTS = {
  rails: true, stations: true, trains: true, logos: true, labels: true,
  disruptions: true, delays: false, works: false, ovfiets: false,
  crossings: false, kmposts: false,
  weather: false, measure: false, spots: true, ticker: true
};
// What the colours of the track mean: one choice, so two meanings never mix. The
// OpenRailwayMap styles are drawn on the track itself, in both countries; the two
// Infrabel ones colour the lines themselves, over a greyed railway map.
const RAIL_STYLES = ['standard', 'maxspeed', 'electrification', 'signals', 'be-tracks', 'be-etcs', 'delays'];
const RAIL_KEY = 'vmp-spoor-rail-style', BASE_KEY = 'vmp-spoor-base', LIST_KEY = 'vmp-spoor-list';
const OWN_STYLES = { 'be-tracks': 'elec', 'be-etcs': 'etcs', delays: 'delaymap' }; // coloured by our own lines (layer), not by OpenRailwayMap
const stored = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
let railStyle = RAIL_STYLES.includes(stored(RAIL_KEY)) ? stored(RAIL_KEY) : 'standard';
if (railStyle === 'delays' && document.body.classList.contains('mode-public')) railStyle = 'standard'; // for the owner only
const delayView = { hours: 'all', show: 'avg', days: {} };
const layerOn = (() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LAYER_KEY) || '{}') || {}; } catch { /* */ }
  const on = { ...LAYER_DEFAULTS };
  for (const k of Object.keys(on)) if (typeof saved[k] === 'boolean') on[k] = saved[k];
  on.measure = false; // a tool, not a view: never back on after a reload
  return on;
})();
const saveLayers = () => { try { localStorage.setItem(LAYER_KEY, JSON.stringify(layerOn)); } catch { /* */ } };
const WORKS_KEY = 'vmp-spoor-works-days';
st.worksDays = (() => { try { const d = Number(localStorage.getItem(WORKS_KEY)); return [1, 7, 30, 90].includes(d) ? d : 7; } catch { return 7; } })();
const isPublic = () => document.body.classList.contains('mode-public');

// Colours for the infrastructure layers (also used in the menu legends)
const X_COLOR = { full: '#ef4444', half: '#f97316', lights: '#eab308', passive: '#94a3b8', other: '#94a3b8' };
const ELEC_COLOR = { '3kV': '#38bdf8', '25kV': '#f43f5e', '15kV': '#a78bfa', '1.5kV': '#22d3ee', other: '#a3e635', none: '#64748b' };
const ETCS_COLOR = (lvl) => (/L2|1\+2/.test(lvl) ? '#e879f9' : /TVM/.test(lvl) ? '#fb923c' : /LS/.test(lvl) ? '#5eead4' : '#14b8a6');
const legend = (pairs) => `<div class="sp-legend">${pairs.map(([c, l]) => `<span><i style="--c:${c}"></i>${esc(l)}</span>`).join('')}</div>`;

// Delay map: up to this value, colour, legend (minutes of delay; seconds added)
const DELAY_STEPS = {
  avg: [[1, '#22c55e', '< 1 min'], [2, '#a3e635', '1–2'], [3, '#eab308', '2–3'], [5, '#f97316', '3–5'], [Infinity, '#ef4444', '5+']],
  added: [[0, '#22c55e', '≤ 0 s'], [10, '#a3e635', '1–10'], [20, '#eab308', '11–20'], [40, '#f97316', '21–40'], [Infinity, '#ef4444', '40+']]
};

// What the colours of the chosen track style mean.
function railLegend() {
  const note = (x) => `<div class="muted">${esc(t(x))}</div>`;
  switch (railStyle) {
    case 'maxspeed': return `<div class="sp-speedbar"><i></i><span><b>40</b><b>80</b><b>130</b><b>160</b><b>200</b><b>300</b></span></div><div class="muted">km/h</div>${note('speedNote')}`;
    case 'electrification': return legend([['#0098cb', '1.5 kV DC (NL)'], ['#0000ff', '3 kV DC (BE)'], ['#ff0000', '25 kV AC'], ['#000000', t('noElec')]]);
    case 'signals': return note('signalNote');
    case 'be-tracks': return legend([[ELEC_COLOR['3kV'], '3 kV DC'], [ELEC_COLOR['25kV'], '25 kV AC'], [ELEC_COLOR['15kV'], '15 kV AC'], [ELEC_COLOR.none, t('noElec')]]);
    case 'be-etcs': return legend([['#14b8a6', 'L1 FS'], ['#5eead4', 'L1 LS'], ['#e879f9', 'L2'], ['#fb923c', 'TVM-430']]);
    case 'delays': {
      const pick = (id, label, keys, now) => `<label>${esc(t(label))} <select id="${id}">${keys.map((k) => `<option value="${k}"${now === k ? ' selected' : ''}>${esc(t(`dm${k}`))}</option>`).join('')}</select></label>`;
      const d = delayView.days;
      return `${pick('sp-dm-hours', 'dmHours', ['all', 'am', 'mid', 'pm', 'eve'], delayView.hours)}${pick('sp-dm-show', 'dmShow', ['avg', 'added'], delayView.show)}
        ${legend(DELAY_STEPS[delayView.show].map(([, c, l]) => [c, l]))}<div class="muted">${esc(t('dmDays', { be: d.BE?.days || 0, nl: d.NL?.days || 0 }))}</div>${note('dmNote')}`;
    }
    default: return legend([['#ff0c00', t('lgHsl')], ['#ff8100', t('lgMain')], ['#c4b600', t('lgBranch')]]);
  }
}

function layersMenu() {
  const item = (k, icon, label, extra = '', cls = '') => `<label class="menu-item${cls}"><input type="checkbox" data-ly="${k}"${layerOn[k] ? ' checked' : ''}/> <span class="menu-ico" aria-hidden="true">${icon}</span><span>${esc(label)}</span></label>${extra}`;
  const sub = (k, html) => `<div class="menu-sub sp-sub${layerOn[k] ? '' : ' hidden'}" data-sub="${k}">${html}</div>`;
  const worksSel = `<label>${esc(t('worksDays'))} <select id="sp-works-days">${[1, 7, 30, 90].map((d) => `<option value="${d}"${st.worksDays === d ? ' selected' : ''}>${esc(d === 1 ? t('today') : t('days', { n: d }))}</option>`).join('')}</select></label>`;
  const styleName = { standard: 'rsStandard', maxspeed: 'rsMaxspeed', electrification: 'rsElectrification', signals: 'rsSignals', 'be-tracks': 'rsTracks', 'be-etcs': 'rsEtcs', delays: 'rsDelays' };
  const railSel = `<label>${esc(t('railColours'))} <select id="sp-rail-style">${RAIL_STYLES.filter((k) => k !== 'delays' || !isPublic()).map((k) => `<option value="${k}"${railStyle === k ? ' selected' : ''}>${esc(t(styleName[k]))}</option>`).join('')}</select></label><div id="sp-rail-legend">${railLegend()}</div>`;
  return `
    <div class="menu-head">${esc(t('trainsLayer'))}</div>
    ${item('trains', '🚆', t('trainsLayer'))}
    ${item('logos', '🏷', t('logos'))}
    ${item('labels', '🔢', t('labels'))}
    ${item('delays', '⏱', t('delays'), sub('delays', legend([['#eab308', '5–14 min'], ['#f97316', '15–29'], ['#ef4444', '30+']])))}
    <div class="menu-head">${esc(t('lyInfra'))}</div>
    ${item('rails', '🛤', t('railways'), sub('rails', railSel))}
    ${item('stations', '🚉', t('stations'))}
    ${item('crossings', '🚧', t('crossings'), sub('crossings', legend([[X_COLOR.full, t('xFull')], [X_COLOR.half, t('xHalf')], [X_COLOR.lights, t('xLights')], [X_COLOR.passive, t('xPassive')]])))}
    ${item('kmposts', '📏', t('kmposts'), sub('kmposts', `<div class="muted">${esc(t('zoomIn'))} (≥ 13)</div>`))}
    <div class="menu-head">${esc(t('lyNow'))}</div>
    ${item('disruptions', '⚠️', t('disruptions'))}
    ${item('works', '🛠', t('works'), sub('works', worksSel))}
    ${item('ovfiets', '🚲', t('ovfiets'))}
    ${item('weather', '🌦', t('weather'))}
    <div class="menu-head">${esc(t('lyTools'))}</div>
    ${item('measure', '📐', t('measure'))}
    ${item('spots', '📍', t('spots'), '', ' auth-only')}
    ${item('ticker', '📰', t('ticker'), '', ' auth-only')}`;
}

// ------------------------------------------------------------------ layout
function build() {
  const root = $('#tab-spoor');
  const grp = (f, icon, title) => `<button class="filt" data-f="${f}" title="${esc(title)}"><span class="ficon">${icon}</span></button>`;
  root.innerHTML = `
    <div id="sp-map"></div>
    <div class="sp-top">
    <div id="sp-filterbar">
      <div class="seg" id="sp-filter">
        <button class="filt active" data-f="all">${esc(t('all'))}</button>
        ${grp('ic', `<span class="sp-dot" style="background:${catColor('IC')}"></span>IC`, t('grpIc'))}
        ${grp('local', `<span class="sp-dot" style="background:${catColor('SPR')}"></span>SPR/L`, t('grpLocal'))}
        ${grp('peak', `<span class="sp-dot" style="background:${catColor('P')}"></span>P`, t('grpPeak'))}
        ${grp('intl', '🌍', t('grpIntl'))}
        ${grp('late', '⏱', t('grpLate'))}
      </div>
      <button id="sp-collapse" class="toolbtn icon-only" title="${esc(t('collapse'))}" aria-expanded="true" aria-controls="sp-filterbar">▴</button>
      <div class="searchwrap"><span class="si">🔍</span><input id="sp-search" type="text" placeholder="${esc(t('search'))}" autocomplete="off" /></div>
      <div class="seg" id="sp-country">
        <button class="filt active" data-c="all">NL + BE</button>
        <button class="filt" data-c="NL"><span class="fi fi-nl"></span> NL</button>
        <button class="filt" data-c="BE"><span class="fi fi-be"></span> BE</button>
      </div>
      <div class="seg" id="sp-colour" title="${esc(t('colour'))}">
        <button class="filt${st.colour === 'type' ? ' active' : ''}" data-k="type" title="${esc(t('colour'))}: ${esc(t('byType'))}">🎨</button>
        <button class="filt${st.colour === 'delay' ? ' active' : ''}" data-k="delay" title="${esc(t('colour'))}: ${esc(t('byDelay'))}">⏱</button>
      </div>
      <div class="bar-sep"></div>
      <button id="sp-replay-btn" class="toolbtn auth-only" aria-pressed="false" title="${esc(t('replay'))}">⏮ ${esc(t('replay'))}</button>
      <div class="menu">
        <button id="sp-layers-btn" class="toolbtn" aria-haspopup="true" aria-expanded="false">⧉ ${esc(t('layers'))} ▾</button>
        <div id="sp-layers-menu" class="menu-pop hidden">${layersMenu()}</div>
      </div>
    </div>
    <div class="sp-banners">
      <div id="sp-banner" class="sp-banner hidden" role="status"></div>
      <button type="button" id="sp-calamity" class="sp-banner sp-calamity hidden"></button>
      <div id="sp-ticker" class="sp-ticker hidden" aria-live="polite"></div>
    </div>
    </div>
    <div id="sp-list-panel" class="sp-panel">
      <div class="panel-head"><span id="sp-count">— ${t('trains')}</span><button type="button" id="sp-list-collapse" aria-controls="sp-list">―</button></div>
      <div id="sp-legend" class="sp-legend sp-legend-pad${st.colour === 'delay' ? '' : ' hidden'}">
        <span><i style="--c:#22c55e"></i>${esc(t('onTime'))}</span><span><i style="--c:#eab308"></i>1–4</span><span><i style="--c:#f97316"></i>5–14</span><span><i style="--c:#ef4444"></i>15+</span><span><i style="--c:#64748b"></i>${esc(t('noDelayInfo'))}</span>
      </div>
      <div id="sp-list" class="sp-list"></div>
      <div class="sp-foot muted"><span class="sp-pill sp-est" style="--c:#94a3b8">BE</span> ${esc(t('estNote'))}</div>
    </div>
    <div id="sp-replay" class="sp-replay hidden" role="group" aria-label="${esc(t('replay'))}"></div>
    <aside id="sp-detail" class="sp-detail hidden" aria-live="polite"></aside>`;

  const map = st.map = L.map('sp-map', { center: [51.6, 4.9], zoom: 8, zoomControl: false });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  const proxied = !!st.status?.basemapProxied;
  st.base = {
    dark: L.tileLayer(proxied ? '/api/basemap/dark_all/{z}/{x}/{y}{r}.png' : 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO', maxZoom: 19
    }),
    light: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap', maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin'
    })
  };
  // Dark or light, with the same control as the flight map
  st.base[stored(BASE_KEY) === 'light' ? 'light' : 'dark'].addTo(map);
  L.control.layers({ Dark: st.base.dark, Light: st.base.light }, {}, { position: 'bottomright' }).addTo(map);
  map.on('baselayerchange', (e) => store(BASE_KEY, e.layer === st.base.light ? 'light' : 'dark'));
  // Panes keep the order fixed whatever is switched on: infrastructure under the
  // disruptions, then the stations, and the trains on top. Only the lowest
  // pane draws on a canvas (thousands of crossings): a canvas catches every click on
  // the panes below it, which is why stations could not be clicked before.
  map.createPane('sp-infra').style.zIndex = 405;
  map.createPane('sp-alerts').style.zIndex = 420;
  map.createPane('sp-route').style.zIndex = 425;
  map.createPane('sp-stations').style.zIndex = 435;
  map.createPane('sp-points').style.zIndex = 440;
  map.createPane('sp-leads').style.zIndex = 590; // lines from moved labels, below every label
  map.createPane('sp-station-dots').style.zIndex = 610; // above the trains (600)
  st.infraCanvas = L.canvas({ pane: 'sp-infra', padding: 0.2 });
  st.rails = L.tileLayer('https://tiles.openrailwaymap.org/{style}/{z}/{x}/{y}.png', {
    style: ormStyle(), className: 'sp-rails',
    attribution: 'Style: CC-BY-SA 2.0 <a href="https://www.openrailwaymap.org/" target="_blank" rel="noopener">OpenRailwayMap</a>',
    maxZoom: 19, opacity: 0.85,
    // The app sends no Referer anywhere (Referrer-Policy: no-referrer), but the
    // OpenStreetMap-hosted tile servers refuse tile requests without one. Send just
    // this site's origin (no path) for these tiles only.
    referrerPolicy: 'strict-origin-when-cross-origin'
  });
  st.stationsLayer = L.layerGroup();
  st.trainsLayer = L.layerGroup();
  st.leadsLayer = L.layerGroup().addTo(st.trainsLayer);
  st.routeLayer = L.layerGroup().addTo(map);
  st.unitLayer = L.layerGroup().addTo(map);
  st.disrLayer = L.layerGroup();
  st.worksLayer = L.layerGroup();
  st.spotsLayer = L.layerGroup();
  st.delayLayer = L.layerGroup();
  st.infra = Object.fromEntries(['ovfiets', 'crossings', 'elec', 'etcs', 'delaymap', 'kmposts'].map((k) => [k, L.layerGroup([], k === 'crossings' || k === 'kmposts' ? { attribution: '&copy; <a href="https://maps.prorail.nl/" target="_blank" rel="noopener">ProRail</a> (CC BY 4.0), Infrabel' } : {})]));
  st.groups = {
    rails: st.rails, stations: st.stationsLayer, trains: st.trainsLayer, disruptions: st.disrLayer, works: st.worksLayer,
    spots: st.spotsLayer, delays: st.delayLayer, ...st.infra
  };
  for (const k of Object.keys(layerOn)) applyLayer(k);

  // zoomed out, hundreds of trains overlap: with logos on, the number waits until zoom 9
  const far = () => map.getContainer().classList.toggle('sp-far', map.getZoom() < 9);
  far();
  map.on('zoomend', () => { far(); for (const m of st.markers.values()) m.labelSize = m.labelAt = m.labelStyle = null; updateStationVisibility(); if (layerOn.kmposts) drawKmPosts(); });
  map.on('moveend', () => { renderList(); updateStationVisibility(); if (layerOn.kmposts) drawKmPosts(); });
  map.on('dragstart', () => { st.follow = false; renderFollow(); });

  $('#sp-search').addEventListener('input', (e) => { st.query = e.target.value.trim().toLowerCase(); renderAll(); });
  $('#sp-calamity').addEventListener('click', () => document.querySelector('#tabs button[data-tab="spoor-disruptions"]')?.click());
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
  $('#sp-colour').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    st.colour = b.dataset.k;
    try { localStorage.setItem(COLOR_KEY, st.colour); } catch { /* */ }
    for (const x of $('#sp-colour').querySelectorAll('[data-k]')) x.classList.toggle('active', x === b);
    $('#sp-legend').classList.toggle('hidden', st.colour !== 'delay');
    renderAll();
  });
  $('#sp-collapse').addEventListener('click', () => {
    const bar = $('#sp-filterbar');
    const col = bar.classList.toggle('collapsed');
    $('#sp-collapse').textContent = col ? '▾' : '▴';
    $('#sp-collapse').setAttribute('aria-expanded', String(!col));
  });
  const menu = $('#sp-layers-menu'), btn = $('#sp-layers-btn');
  btn.addEventListener('click', (e) => { e.stopPropagation(); const open = menu.classList.toggle('hidden') === false; btn.setAttribute('aria-expanded', String(open)); });
  document.addEventListener('click', (e) => { if (!menu.classList.contains('hidden') && !e.target.closest('#sp-layers-menu, #sp-layers-btn')) { menu.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); } });
  menu.addEventListener('change', (e) => {
    const k = e.target.dataset?.ly;
    if (k) {
      layerOn[k] = e.target.checked;
      saveLayers();
      menu.querySelector(`[data-sub="${k}"]`)?.classList.toggle('hidden', !layerOn[k]);
      applyLayer(k);
    }
    if (e.target.id === 'sp-rail-style' && RAIL_STYLES.includes(e.target.value)) {
      railStyle = e.target.value;
      store(RAIL_KEY, railStyle);
      $('#sp-rail-legend').innerHTML = railLegend();
      applyLayer('rails');
    }
    if (e.target.id === 'sp-dm-hours') { delayView.hours = e.target.value; infraData.delaymap = null; loadInfra('delaymap'); }
    if (e.target.id === 'sp-dm-show') { delayView.show = e.target.value; $('#sp-rail-legend').innerHTML = railLegend(); draw('delaymap'); }
    if (e.target.id === 'sp-works-days') {
      st.worksDays = Number(e.target.value) || 7;
      try { localStorage.setItem(WORKS_KEY, String(st.worksDays)); } catch { /* */ }
      loadWorks();
    }
  });
  $('#sp-replay-btn').addEventListener('click', toggleReplay);
  refreshLayersBtn();

  const setList = (hidden) => {
    $('#sp-list-panel').classList.toggle('collapsed', hidden);
    root.classList.toggle('list-hidden', hidden);
    const b = $('#sp-list-collapse');
    b.textContent = hidden ? '＋' : '―';
    b.title = t(hidden ? 'listShow' : 'listHide');
    b.setAttribute('aria-expanded', String(!hidden));
  };
  setList(stored(LIST_KEY) === 'hidden');
  $('#sp-list-collapse').addEventListener('click', () => {
    const hidden = !$('#sp-list-panel').classList.contains('collapsed');
    setList(hidden);
    store(LIST_KEY, hidden ? 'hidden' : 'open');
  });

  $('#sp-list').addEventListener('click', (e) => {
    const row = e.target.closest('[data-id]'); if (row) select(row.dataset.id, { pan: true });
  });
  $('#sp-detail').addEventListener('click', (e) => {
    if (e.target.closest('#sp-close')) return deselect();
    if (e.target.closest('#sp-follow')) { st.follow = !st.follow; renderFollow(); if (st.follow) panToSelected(); return; }
    if (e.target.closest('#sp-watch')) return addWatch();
    const unit = e.target.closest('[data-unit]');
    if (unit) openDepot(unit.dataset.unit);
  });
  // a photo or drawing that does not load leaves no broken picture behind
  $('#sp-detail').addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);
  $('#sp-detail').addEventListener('change', (e) => {
    if (e.target.id === 'sp-passing') { st.showPassing = e.target.checked; renderDetail(); }
  });
  startTicker();
  st.built = true;
  loadStations();
}

// how many optional layers are on, on the Layers button
function refreshLayersBtn() {
  const n = Object.keys(layerOn).filter((k) => layerOn[k] && layerOn[k] !== LAYER_DEFAULTS[k]).length;
  const b = $('#sp-layers-btn');
  if (b) b.innerHTML = `⧉ ${esc(t('layers'))}${n ? ` <span class="sp-count-badge">${n}</span>` : ''} ▾`;
}

// Switch one layer on or off on the map, loading its data the first time.
function applyLayer(k) {
  const map = st.map, on = layerOn[k];
  refreshLayersBtn();
  if (k === 'weather') return tools().then((m) => { st.weather ||= m.createWeather(map); st.weather.set(layerOn.weather); });
  if (k === 'measure') return tools().then((m) => { st.measure ||= m.createMeasure(map, { color: '#f59e0b' }); st.measure.set(layerOn.measure); });
  if (k === 'ticker') { st.tickerView?.render(); return; }
  if (k === 'logos' || k === 'labels') { renderMarkers(); return; }
  const g = st.groups[k];
  if (!g) return;
  if (k === 'rails') applyRailStyle();
  if (k === 'spots' && isPublic()) return;
  if (on) g.addTo(map); else map.removeLayer(g);
  if (!on) return;
  if (k === 'works') loadWorks();
  else if (k === 'delays') drawDelays();
  else if (st.infra[k]) loadInfra(k);
}
const ormStyle = () => (OWN_STYLES[railStyle] ? 'standard' : railStyle);
function applyRailStyle() {
  const own = !!OWN_STYLES[railStyle];
  if (st.rails.options.style !== ormStyle()) { st.rails.options.style = ormStyle(); st.rails.redraw(); }
  st.rails.setOpacity(own ? 0.35 : 0.85);
  $('#sp-map').classList.toggle('rails-grey', own);
  for (const [style, k] of Object.entries(OWN_STYLES)) {
    if (layerOn.rails && railStyle === style) { st.infra[k].addTo(st.map); loadInfra(k); } else st.map.removeLayer(st.infra[k]);
  }
}

// The map tools shared with the flight mode (weather radar, measuring, ticker).
let toolsP = null;
const tools = () => (toolsP ||= import('../shared/maptools.js'));

// ------------------------------------------------------------------ stations
// A dot per station, above the trains (their labels keep clear of it: layoutLabels),
// with an invisible, larger circle around it to click on, below the trains. Only the stations in view are on the map.
let stationList = [];
const stationLayers = new Map(); // uic → layer group
async function loadStations() {
  try {
    const r = await fetch('/api/spoor/stations');
    const d = await r.json();
    stationList = (d.stations || []).filter((s) => s.lat != null && s.lon != null);
    updateStationVisibility();
  } catch { /* stations are a nice-to-have: the map works without them */ }
}
function stationLayer(s) {
  const at = [s.lat, s.lon];
  return L.layerGroup([
    L.circleMarker(at, { pane: 'sp-station-dots', className: 'sp-station-dot', radius: 4, weight: 1.5, color: '#e2e8f0', fillColor: '#0b1220', fillOpacity: 1, bubblingMouseEvents: false }),
    L.circleMarker(at, { pane: 'sp-stations', className: 'sp-station-hit', radius: 12, stroke: false, fillColor: '#fff', fillOpacity: 0, bubblingMouseEvents: false })
  ].map((c) => c.bindTooltip(`${esc(s.name)}${s.code ? ` <span class="muted">${esc(s.code)}</span>` : ''}<br><span class="muted">🚉 ${esc(t('board'))}</span>`, { direction: 'top', offset: [0, -4] })
    .on('click', () => { if (!layerOn.measure) openStation(s); })));
}
function updateStationVisibility() {
  const show = st.map.getZoom() >= STATION_MIN_ZOOM;
  const b = show ? st.map.getBounds().pad(0.3) : null;
  const want = new Set();
  for (const s of show ? stationList : []) {
    if (!b.contains([s.lat, s.lon])) continue;
    want.add(s.uic);
    if (!stationLayers.has(s.uic)) { const l = stationLayer(s); stationLayers.set(s.uic, l); l.addTo(st.stationsLayer); }
  }
  for (const [uic, l] of stationLayers) if (!want.has(uic)) { st.stationsLayer.removeLayer(l); stationLayers.delete(uic); }
  layoutLabels();
}

// ------------------------------------------------------------------ trains
function matches(tr) {
  const c = tr.category || '';
  if (st.filter === 'late' ? !(tr.delayMin >= 5) : st.filter !== 'all' && trainGroup(c) !== st.filter) return false;
  if (st.country !== 'all' && tr.country !== st.country) return false;
  if (st.query && !`${c} ${tr.nr} ${tr.destination || ''} ${tr.origin || ''}`.toLowerCase().includes(st.query) && !`${c}${tr.nr}`.toLowerCase().includes(st.query.replace(/\s+/g, ''))) return false;
  return true;
}

// Operators (names, colours) come with the status; the logo files are looked up once
// each. Until a logo is there, and for operators without one, a small text badge in
// the operator's colours stands in.
const operator = (key) => st.status?.operators?.[key] || null;
const logoState = new Map(); // operator → 'ok' | 'busy' | 'none'
const logoRatio = new Map(); // operator → width / height, so a label has its full size before its image is drawn
function logoFor(key) {
  const o = operator(key);
  if (!o) return '';
  if (o.logo && !logoState.has(key)) {
    logoState.set(key, 'busy');
    const img = new Image();
    img.onload = () => { logoState.set(key, 'ok'); logoRatio.set(key, img.naturalWidth / img.naturalHeight || 2); clearTimeout(st.logoTimer); st.logoTimer = setTimeout(renderAll, 50); };
    img.onerror = () => { logoState.set(key, 'none'); };
    img.src = `/api/spoor/logo/${encodeURIComponent(key)}`;
  }
  return logoState.get(key) === 'ok'
    ? `<span class="sp-logo" title="${esc(o.name)}" style="--ar:${logoRatio.get(key).toFixed(3)}"><img src="/api/spoor/logo/${encodeURIComponent(key)}" alt="${esc(o.name)}" /></span>`
    : `<span class="sp-logo txt" style="--ob:${esc(o.bg)};--of:${esc(o.fg)}" title="${esc(o.name)}">${esc(o.short)}</span>`;
}

// With a logo the category text goes: the colour of the pill still says it, so the
// marker is no larger than it was.
function trainIcon(tr) {
  const sel = st.selected === tr.id;
  const arrow = tr.heading != null && (tr.speed ?? 0) > 3
    ? `<span class="sp-arrow" style="transform:rotate(${tr.heading}deg)"></span>` : '';
  const logo = layerOn.logos ? logoFor(tr.op) : '';
  const text = layerOn.labels || sel ? `${logo ? '' : `${esc(tr.category || '')} `}<span class="sp-num">${esc(tr.nr)}</span>` : logo ? '' : esc(tr.category || '🚆');
  return L.divIcon({
    className: 'sp-train-icon',
    html: `<div class="sp-train${sel ? ' sel' : ''}${st.colour === 'delay' ? ' by-delay' : ''}" style="--c:${st.colour === 'delay' ? delayColor(tr) : catColor(tr.category)}"><i class="sp-at"></i>${arrow}<span class="sp-pill${tr.source === 'estimated' ? ' sp-est' : ''}${logo ? ' has-logo' : ''}">${logo}${text}${tr.delayMin > 0 ? ` <b class="sp-plus">+${esc(tr.delayMin)}</b>` : ''}</span></div>`,
    iconSize: [0, 0]
  });
}

async function poll() {
  clearTimeout(st.timer);
  if (!st.visible || st.replay) return;
  if (document.hidden) { st.timer = setTimeout(poll, 3000); return; }
  let pollSec = st.status?.pollSec || 15;
  try {
    const r = await fetch('/api/spoor/trains', { cache: 'no-store' });
    const d = await r.json();
    if (st.replay) return; // switched while it was loading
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

// Between two fixes, move each moving train so the map doesn't jump every poll.
// The server sends the positions 5, 10, 15… s ahead, along the track: follow those.
// A train without them (off the known track) carries on along its heading, briefly.
// Reset by every new fix.
const AHEAD_STEP_S = 5;
function glide() {
  if (!st.visible || document.hidden || st.replay) return;
  const now = Date.now();
  for (const tr of st.trains.values()) {
    const dt = Math.min((now - tr.fixAt) / 1000, MAX_GLIDE_S);
    if (Array.isArray(tr.ahead) && tr.ahead.length) {
      const pts = [[tr.lat, tr.lon], ...tr.ahead];
      const k = Math.floor(dt / AHEAD_STEP_S), f = (dt % AHEAD_STEP_S) / AHEAD_STEP_S;
      const a = pts[Math.min(k, pts.length - 1)], b = pts[Math.min(k + 1, pts.length - 1)];
      // null = the train has finished its run by then: stay where it was
      if (a && b) { tr.glideLat = a[0] + (b[0] - a[0]) * f; tr.glideLon = a[1] + (b[1] - a[1]) * f; }
      else if (a) { tr.glideLat = a[0]; tr.glideLon = a[1]; }
      st.markers.get(tr.id)?.setLatLng([tr.glideLat, tr.glideLon]);
      continue;
    }
    if (!tr.speed || tr.heading == null || tr.speed < 3) { tr.glideLat = tr.lat; tr.glideLon = tr.lon; continue; }
    const d = (tr.speed / 3.6) * Math.min(dt, MAX_STRAIGHT_S); // metres
    const h = tr.heading * Math.PI / 180;
    tr.glideLat = tr.lat + (d * Math.cos(h)) / 111320;
    tr.glideLon = tr.lon + (d * Math.sin(h)) / (111320 * Math.cos(tr.lat * Math.PI / 180));
    st.markers.get(tr.id)?.setLatLng([tr.glideLat, tr.glideLon]);
  }
  if (st.follow) panToSelected();
  layoutLabels();
}

function renderMarkers() {
  for (const [id, m] of st.markers) {
    const tr = st.trains.get(id);
    if (!tr || !matches(tr)) { drawLead(m, null); st.trainsLayer.removeLayer(m); st.markers.delete(id); }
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
      m.labelSize = m.labelStyle = null;
    }
  }
  layoutLabels();
}

// Labels never lie on top of each other (labels.js): a label that is in the way moves
// aside, tied to its train by a line, or shrinks to a dot while there is no room.
const LABEL_REACH = 110, LABEL_REACH_FAR = 24; // px; zoomed out a label stays near its train
function drawLead(m, ends, color) {
  if (!ends) { if (m.lead) { st.leadsLayer.removeLayer(m.lead); m.lead = null; } return; }
  if (m.lead) m.lead.setLatLngs(ends).setStyle({ color });
  else m.lead = L.polyline(ends, { pane: 'sp-leads', weight: 2, color, interactive: false }).addTo(st.leadsLayer);
}
function layoutLabels() {
  const map = st.map;
  if (!map || !st.visible || !layerOn.trains || map._animatingZoom) return;
  const size = map.getSize(), items = [];
  for (const [id, m] of st.markers) {
    const el = m.getElement()?.firstElementChild, tr = st.trains.get(id);
    if (!el || !tr) continue;
    const p = map.latLngToContainerPoint(m.getLatLng());
    if (p.x < -150 || p.y < -150 || p.x > size.x + 150 || p.y > size.y + 150) { drawLead(m, null); continue; }
    if (!m.labelSize) { // measured once per icon
      const pill = el.lastElementChild;
      const w = pill.offsetWidth, h = pill.offsetHeight;
      if (!w) continue; // the map is not on screen
      m.labelSize = [w, h];
    }
    items.push({ id, m, el, x: p.x, y: p.y, w: m.labelSize[0], h: m.labelSize[1], heading: el.querySelector('.sp-arrow') ? tr.heading : null, first: id === st.selected, prev: m.labelAt });
  }
  // close in, the whole clickable circle of a station stays free; further out its dot
  const r = map.getZoom() >= 11 ? 11 : 6, keepClear = [];
  if (map.hasLayer(st.stationsLayer) && stationLayers.size) {
    for (const s of stationList) if (stationLayers.has(s.uic)) keepClear.push({ ...map.latLngToContainerPoint([s.lat, s.lon]), r });
  }
  const placed = placeLabels(items, { keepClear, max: map.getZoom() < 9 ? LABEL_REACH_FAR : LABEL_REACH });
  for (const { id, m, el, x, y, w, h, heading } of items) {
    const at = placed.get(id);
    m.labelAt = at;
    const moved = !at.dot && !!(at.dx || at.dy);
    drawLead(m, moved ? [m.getLatLng(), map.containerPointToLatLng([x + at.dx, y + at.dy])] : null, el.style.getPropertyValue('--c'));
    const key = JSON.stringify(at);
    if (m.labelStyle === key) continue;
    m.labelStyle = key;
    m.setZIndexOffset(at.dot ? -2000 : 0); // a dot never covers a label
    el.classList.toggle('dot', !!at.dot);
    el.classList.toggle('moved', moved);
    el.classList.toggle('under', moved && at.under);
    el.style.setProperty('--dx', `${at.dx || 0}px`);
    el.style.setProperty('--dy', `${at.dy || 0}px`);
    if (heading != null) el.style.setProperty('--r', `${at.dot ? 16 : arrowRadius(w, h, heading)}px`);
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
      ${layerOn.logos ? logoFor(tr.op) : ''}
      <span class="sp-nr">${esc(tr.nr)}${tr.destination ? ` <span class="muted">→ ${esc(tr.destination)}</span>` : ''}</span>
      ${tr.delayMin > 0 ? `<span class="sp-late">+${esc(tr.delayMin)}</span>` : `<span class="sp-spd muted">${tr.speed != null && tr.source === 'gps' ? `${tr.speed} km/h` : ''}</span>`}
    </div>`).join('') : `<div class="sp-empty muted">${esc(t('none'))}</div>`;
}

function renderAll() { renderMarkers(); renderList(); drawDelays(); if (st.selected) renderDetailLive(); else stationPanel?.draw(); }

// ------------------------------------------------------------------ detail
async function select(id, { pan = false, zoom = 0 } = {}) {
  const tr = st.trains.get(id);
  if (!tr) return;
  closePanels();
  st.selected = id;
  st.journey = st.replay ? { replay: true } : { loading: true };
  renderAll();
  if (pan && zoom > st.map.getZoom()) st.map.setView([tr.glideLat, tr.glideLon], zoom);
  else if (pan) st.map.panTo([tr.glideLat, tr.glideLon]);
  renderDetail();
  if (st.replay) return; // the journey service only knows today's trains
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
  closePanels();
  st.routeLayer.clearLayers();
  $('#sp-detail').classList.add('hidden');
  $('#tab-spoor').classList.remove('has-detail');
  renderAll();
}
// The other uses of the side panel: a station, or a day of one unit (from the Depot)
let stationPanel = null, panelSeq = 0;
function closePanels() { panelSeq++; $('#sp-map').classList.remove('unit-day'); stationPanel?.close(); st.unitLayer.clearLayers(); st.routeLayer.clearLayers(); }
function openPanel() {
  if (st.selected) deselect(); else closePanels();
  $('#sp-detail').classList.remove('hidden');
  $('#tab-spoor').classList.add('has-detail');
  return panelSeq;
}
async function openStation(s) {
  const m = await import('./station.js');
  stationPanel ||= m.createStationPanel({
    el: $('#sp-detail'), trains: () => st.trains,
    badge: (tr) => `<span class="sp-badge" style="--c:${catColor(tr.category)}">${esc(tr.category || '?')}</span> <span class="sp-st-nr">${esc(tr.nr)}</span>`,
    onTrain: (id) => select(id, { pan: true, zoom: 11 }), onBoard: openBoard, onClose: deselect
  });
  openPanel();
  L.circleMarker([s.lat, s.lon], { pane: 'sp-route', radius: 13, weight: 3, color: '#38bdf8', fill: false, interactive: false }).addTo(st.routeLayer);
  stationPanel.open(s);
}
document.addEventListener('vmp:spoor-unit-day', async (e) => {
  for (let i = 0; i < 40 && !(st.built && st.visible); i++) await new Promise((r) => setTimeout(r, 100)); // the map tab is opening
  if (!st.visible || !e.detail?.key) return;
  st.replayer?.stop();
  const m = await import('./unitday.js');
  const seq = openPanel();
  const drawDay = await m.showUnitDay({ map: st.map, layer: st.unitLayer, el: $('#sp-detail'), key: e.detail.key, day: e.detail.day });
  if (seq !== panelSeq) return;
  $('#sp-map').classList.add('unit-day'); // the other trains step back
  st.map.invalidateSize();
  drawDay();
});

// Replay (replay.js) takes the place of the live trains until it is closed.
async function toggleReplay() {
  if (st.replay) { st.replayer?.stop(); return; }
  st.replay = true;
  clearTimeout(st.timer);
  deselect();
  $('#sp-replay-btn').classList.add('active'); $('#sp-replay-btn').setAttribute('aria-pressed', 'true');
  $('#tab-spoor').classList.add('replaying');
  st.trains.clear(); renderAll();
  const m = await import('./replay.js');
  st.replayer = await m.startReplay({
    bar: $('#sp-replay'),
    show(list, full) {
      if (!st.visible) return;
      st.trains = new Map(list.map((tr) => [tr.id, tr]));
      if (full) renderAll();
      else { for (const [id, k] of st.markers) { const tr = st.trains.get(id); if (tr) k.setLatLng([tr.glideLat, tr.glideLon]); } layoutLabels(); }
      if (st.follow) panToSelected();
    },
    exit() {
      st.replay = false; st.replayer = null;
      $('#sp-replay-btn').classList.remove('active'); $('#sp-replay-btn').setAttribute('aria-pressed', 'false');
      $('#tab-spoor').classList.remove('replaying');
      deselect(); st.trains.clear(); renderAll(); poll();
    }
  });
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
const parseT = (iso) => {
  if (!iso) return NaN;
  return new Date(String(iso).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')).getTime();
};
// expected time of an arrival/departure: the measured time if there is one, else
// the plan plus the current delay
const eff = (p) => {
  if (!p || p.cancelled) return NaN;
  const a = parseT(p.actual);
  return Number.isFinite(a) ? a : parseT(p.planned) + (p.delayMin || 0) * 60000;
};

// Where is the train on its journey? Works for both countries: iRail's `left`
// flag where it exists, otherwise the (delay-corrected) times. Returns the index
// of the last stop it has left (-1: not departed), the stop it is standing at
// (or -1) and the next stop it will call at (or -1: terminus reached).
export function journeyProgress(stops, now = Date.now()) {
  let last = -1;
  stops.forEach((s, i) => {
    if (s.passing && s.left == null) return;
    const dep = eff(s.dep), arr = eff(s.arr);
    const gone = s.left === true || (Number.isFinite(dep) && dep <= now) || (!s.dep && i === stops.length - 1 && Number.isFinite(arr) && arr <= now);
    if (gone) last = i;
  });
  // the terminus is never "left": arriving there ends the journey
  const lastIdx = stops.length - 1;
  if (last === lastIdx) return { left: last, at: -1, next: -1, done: true };
  let at = -1, next = -1;
  for (let i = last + 1; i < stops.length; i++) {
    const s = stops[i];
    if (s.passing) continue;
    const arr = eff(s.arr), dep = eff(s.dep);
    if (Number.isFinite(arr) ? arr <= now : (i === 0 && Number.isFinite(dep) && dep - now < 60000 && dep > now)) { at = i; continue; }
    next = i; break;
  }
  if (at === -1 && next === -1) return { left: last, at: -1, next: -1, done: true };
  return { left: last, at, next, done: false };
}

function renderProgress() {
  const box = $('#sp-progress');
  const j = st.journey;
  if (!box || !j?.stops?.length) return;
  const now = Date.now();
  const pr = journeyProgress(j.stops, now);
  const calls = j.stops.map((s, i) => (s.passing ? -1 : i)).filter((i) => i >= 0);
  const done = calls.filter((i) => i <= pr.left).length;
  const mins = (ms) => Math.max(0, Math.round((ms - now) / 60000));
  let line;
  const nx = pr.next >= 0 ? j.stops[pr.next] : null;
  const nxT = nx ? eff(nx.arr || nx.dep) : NaN;
  const nxTxt = nx ? `${esc(t('nextStop'))}: <b>${esc(nx.name)}</b>${Number.isFinite(nxT) ? ` · ${esc(hm(new Date(nxT).toISOString()))} (${esc(t('inMin', { m: mins(nxT) }))})` : ''}` : '';
  if (pr.done) line = `🏁 ${esc(t('arrived'))}`;
  else if (pr.left < 0 && pr.at < 0) {
    const first = j.stops[calls[0]];
    line = `⏳ ${esc(t('notDeparted'))}${first ? ` · ${esc(first.name)}, ${esc(t('departsIn', { m: mins(eff(first.dep)) }))}` : ''}`;
  } else if (pr.at >= 0) line = `🚉 ${esc(t('atStation'))} <b>${esc(j.stops[pr.at].name)}</b>${nx ? `<br>${nxTxt}` : ''}`;
  else {
    const prev = [...calls].reverse().find((i) => i <= pr.left);
    line = `🚆 ${esc(t('between', { a: j.stops[prev]?.name || '?', b: nx?.name || '?' }))}${nx ? `<br>${nxTxt}` : ''}`;
  }
  const pct = calls.length > 1 ? Math.round(Math.min(done, calls.length) / calls.length * 100) : 0;
  box.innerHTML = `<div class="sp-prog-line">${line}</div>
    <div class="sp-prog-bar" title="${esc(t('stopOf', { k: Math.max(1, done), n: calls.length }))}"><span style="width:${pct}%"></span></div>
    <div class="muted sp-prog-count">${esc(t('stopOf', { k: Math.min(calls.length, done + (pr.at >= 0 ? 1 : 0)) || 0, n: calls.length }))}</div>`;
  for (const li of document.querySelectorAll('#sp-detail .sp-stops li[data-i]')) {
    const i = Number(li.dataset.i);
    li.classList.toggle('done', i <= pr.left || pr.done);
    li.classList.toggle('here', i === pr.at);
    li.classList.toggle('next', i === pr.next && pr.at === -1);
  }
}

function historyBlock(h) {
  if (!h?.days) return '';
  const max = Math.max(5, ...h.perDay.map((d) => d.min || 0));
  return `<div class="sp-hist">
    <h4>${esc(t('history', { n: h.days }))}</h4>
    <div><b>${esc(t('onTimeShare', { p: Math.round(h.onTime / h.days * 100) }))}</b> · ${esc(t('avg'))} ${esc(h.avgMin)} min · ${esc(t('worst'))} +${esc(h.worstMin)} min</div>
    <div class="sp-hist-bars" title="${esc(t('historyNote'))}">${h.perDay.map((d) => {
      const m = Math.max(0, d.min || 0);
      const c = m < 1 ? '#22c55e' : m < 6 ? '#eab308' : m < 15 ? '#f97316' : '#ef4444';
      return `<span style="height:${Math.max(6, Math.round(m / max * 100))}%;--c:${c}" title="${esc(`${d.day.slice(6, 8)}-${d.day.slice(4, 6)}: +${m} min`)}"></span>`;
    }).join('')}</div>
    <div class="muted">${esc(t('historyNote'))}</div></div>`;
}

// NS Virtual Train: the trainsets with their facilities, seats per class and bikes.
const FAC_ICON = { WIFI: '📶', TOILET: '🚻', STILTE: '🤫', FIETS: '🚲', STROOM: '🔌', TOEGANKELIJK: '♿', BISTRO: '☕', AIRCO: '❄️' };
function compositionBlock(c) {
  if (!c?.parts?.length) return '';
  const fac = (k) => STR[lang()].fac?.[k] || STR.en.fac[k] || k;
  const seats = c.seats1 != null || c.seats2 != null
    ? `${esc(t('first'))} ${esc(c.seats1 ?? 0)} / ${esc(t('second'))} ${esc(c.seats2 ?? 0)} ${esc(t('seats'))}${c.bikes ? ` · ${esc(c.bikes)} ${esc(t('bikes'))}` : ''}` : '';
  // no drawing (Belgium): a simple one, a block per car
  const plan = c.parts.some((p) => p.image) ? '' : `<div class="sp-plan" aria-hidden="true">${c.parts.map((p) => `<span class="sp-plan-set">${Array.from({ length: Math.min(p.cars || 1, 16) }, () => `<i class="${/^HL/.test(p.type) ? 'loc' : /^(M[5-7]|VIRM|DDZ)/i.test(p.type) ? 'dd' : ''}"></i>`).join('')}</span>`).join('')}</div>`;
  return `<div class="sp-comp">
    ${plan}
    <div>${seats}${c.shortened ? ` · <span class="sp-late">${esc(t('shortened'))}</span>` : ''}</div>
    <ul>${c.parts.map((p) => { return `<li><b>${esc(p.type || '?')}</b>${p.sub ? ` <span class="muted">${esc(p.sub)}</span>` : ''}${p.id ? (isPublic() ? ` <span class="muted">${esc(p.id)}</span>` : ` <button type="button" class="sp-unit" data-unit="${esc(p.id)}" title="${esc(t('openDepot'))}">${esc(p.id)}</button>`) : ''}
      ${(p.facilities || []).map((f) => `<span class="sp-fac" title="${esc(fac(f))}">${FAC_ICON[f] || ''}</span>`).join('')}</li>`; }).join('')}</ul></div>`;
}
const CROWD_C = { LOW: '#22c55e', MEDIUM: '#eab308', HIGH: '#ef4444' };
const crowdDot = (c) => (CROWD_C[c] ? `<span class="sp-crowd" style="--c:${CROWD_C[c]}" title="${esc(`${t('crowd')}: ${t(c)}`)}"></span>` : '');

function timeCell(p) {
  if (!p) return '';
  const late = p.delayMin > 0 ? ` <span class="sp-late">+${p.delayMin}</span>` : '';
  return p.cancelled ? `<s>${esc(hm(p.planned))}</s>` : `${esc(hm(p.planned))}${late}`;
}

// How far along the route the train is, in km (from the drawn route and its position).
const km = (a, b) => { const k = Math.PI / 180, x = (b[1] - a[1]) * k * Math.cos((a[0] + b[0]) / 2 * k), y = (b[0] - a[0]) * k; return 6371 * Math.hypot(x, y); };
function distanceDone(shape, pos) {
  if (!Array.isArray(shape) || shape.length < 2) return null;
  let total = 0, best = Infinity, done = 0;
  for (let i = 1; i < shape.length; i++) {
    const seg = km(shape[i - 1], shape[i]);
    const d = km(shape[i], pos);
    if (d < best) { best = d; done = total + seg; }
    total += seg;
  }
  return { total, done: best < 3 ? done : null };
}

// The facts grid, like the aircraft panel: refreshed with every position.
function detailCells(tr, j) {
  const cells = [];
  const add = (k, v) => { if (v != null && v !== '') cells.push([t(k), v]); };
  const c = j.composition || j.stock, info = j.info;
  const calls = (j.stops || []).filter((s) => !s.passing);
  const pr = calls.length ? journeyProgress(j.stops) : null;
  add('speed', tr.speed != null ? `${esc(tr.speed)} km/h` : '—');
  const late = tr.delayMin ?? calls.map((s) => (s.dep || s.arr)?.delayMin).filter((x) => x != null).pop();
  add('delayK', late == null ? '' : late > 0 ? `<span class="sp-late">+${esc(late)} min</span>` : `<span class="sp-ok">${esc(t('onTime'))}</span>`);
  const nx = pr && pr.next >= 0 ? j.stops[pr.next] : null;
  if (nx) { const at = eff(nx.arr || nx.dep); add('nextStop', `${esc(nx.name)}${Number.isFinite(at) ? ` <small>${esc(hm(new Date(at).toISOString()))}</small>` : ''}`); }
  const last = calls[calls.length - 1], first = calls[0];
  const end = last ? eff(last.arr || last.dep) : NaN, begin = first ? eff(first.dep || first.arr) : NaN;
  if (Number.isFinite(end)) add('arrival', `${esc(hm(new Date(end).toISOString()))} <small>${esc(last.name)}</small>`);
  const dist = distanceDone(j.shape, [tr.glideLat, tr.glideLon]);
  if (dist) add('distance', dist.done != null && pr && !pr.done ? esc(t('ofKm', { a: Math.round(dist.done), b: Math.round(dist.total) })) : `${Math.round(dist.total)} km`);
  if (Number.isFinite(end - begin) && end > begin) { const m = Math.round((end - begin) / 60000); add('duration', `${m >= 60 ? `${Math.floor(m / 60)} h ` : ''}${m % 60} min <small>${esc(t('stationsN', { n: calls.length }))}</small>`); }
  add('operator', esc(operator(tr.op)?.name || j.product?.operator || ''));
  add('stockK', esc(info?.name || j.stock?.type || tr.stock || ''));
  if (c?.cars) add('carsK', `${esc(c.cars)}${c.lengthM ? ` <small>${esc(Math.round(c.lengthM))} m</small>` : ''}`);
  const seats = (c?.seats1 || 0) + (c?.seats2 || 0) || j.stock?.seats;
  if (seats) add('seatsK', esc(seats));
  if (info?.built || info?.inService) add(info.built ? 'built' : 'inService', esc(info.built || info.inService));
  if (info?.vmax) add('vmax', `${esc(info.vmax)} km/h`);
  add('position', tr.source === 'gps' ? `${esc(t('gpsShort'))}${tr.accuracyM != null ? ` <small>±${esc(tr.accuracyM)} m</small>` : ''}` : esc(t(tr.realtime ? 'estRtShort' : 'estShort')));
  return cells.map(([k, v]) => `<div class="d-cell"><div class="k">${esc(k)}</div><div class="v">${v}</div></div>`).join('');
}

function renderDetailLive() {
  const tr = st.trains.get(st.selected);
  const el = $('#sp-grid');
  if (!tr) return;
  if (el) el.innerHTML = detailCells(tr, st.journey || {});
  renderProgress();
}

async function addWatch() {
  const tr = st.trains.get(st.selected), b = $('#sp-watch');
  if (!tr || !b) return;
  const r = await fetch('/api/spoor/watchlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'nr', value: tr.nr, label: tr.destination ? `${tr.category} → ${tr.destination}` : tr.category }) }).catch(() => null);
  if (r?.ok) { b.textContent = `⭐ ${t('watched')}`; b.disabled = true; }
}
function openDepot(q) {
  store('vmp-spoor-depot-q', q);
  document.querySelector('#tabs button[data-tab="spoor-depot"]')?.click();
}

function renderDetail() {
  const el = $('#sp-detail');
  const tr = st.trains.get(st.selected);
  if (!tr) { el.classList.add('hidden'); return; }
  const j = st.journey || {};
  const cat = j.product?.category || tr.category || '';
  const from = j.origin || tr.origin, to = j.destination || tr.destination;
  let body;
  if (j.replay) body = '';
  else if (j.loading) body = `<div class="muted">${esc(t('loading'))}</div>`;
  else if (j.error || !j.stops?.length) body = `<div class="muted">${esc(t('noDetail'))}</div>`;
  else {
    const stops = j.stops.filter((s) => st.showPassing || !s.passing);
    const comp = j.composition || (j.stock?.parts?.length ? j.stock : null);
    const photos = (j.stock?.parts?.some((p) => p.image) ? j.stock.parts : comp?.parts || []).filter((p) => p.image);
    body = `
      ${photos.length ? `<div class="sp-photos">${photos.map((p) => `<img src="${esc(p.image)}" alt="${esc(j.stock?.type || p.type || '')} ${esc(p.id)}" loading="lazy" referrerpolicy="no-referrer" />`).join('')}</div>` : ''}
      ${comp ? `<section class="d-section"><h4>${esc(t('composition'))}</h4>${compositionBlock(comp)}</section>` : ''}
      ${j.history ? `<section class="d-section">${historyBlock(j.history)}</section>` : ''}
      <section class="d-section">
      <h4>${esc(t('stops'))}${j.stops.some((s) => s.crowding) ? ` <span class="muted sp-crowd-legend">${['LOW', 'MEDIUM', 'HIGH'].map((c) => `${crowdDot(c)} ${esc(t(c))}`).join(' ')}</span>` : ''} <label class="sp-passing"><input type="checkbox" id="sp-passing" ${st.showPassing ? 'checked' : ''}/> ${esc(t('showPassing'))}</label></h4>
      <ol class="sp-stops">${stops.map((s) => {
        const i = j.stops.indexOf(s);
        const p = s.dep || s.arr;
        const cancelled = (s.arr?.cancelled || !s.arr) && (s.dep?.cancelled || !s.dep) && (s.arr || s.dep);
        return `<li data-i="${i}" class="${s.passing ? 'passing' : ''}${cancelled ? ' cancelled' : ''}">
          <span class="sp-time">${s.passing ? '' : timeCell(s.arr && s.dep ? s.arr : p)}${s.arr && s.dep && !s.passing ? `<br><span class="muted">${timeCell(s.dep)}</span>` : ''}</span>
          <span class="sp-stop">${s.passing ? '' : crowdDot(s.crowding)}${esc(s.name)}${cancelled ? ` <span class="sp-late">${esc(t('cancelled'))}</span>` : ''}</span>
          <span class="sp-track${p?.trackChanged ? ' changed' : ''}">${p?.track && !s.passing ? `${esc(t('track'))} ${esc(p.track)}` : ''}</span>
        </li>`;
      }).join('')}</ol></section>`;
  }
  const wp = j.photo?.image ? `<figure class="sp-wp"><img src="${esc(j.photo.image)}" alt="${esc(j.info?.name || j.stock?.type || '')}" loading="lazy" referrerpolicy="no-referrer" />
    <figcaption class="muted">${esc(t('photoBy'))}: ${j.photo.page ? `<a href="${esc(j.photo.page)}" target="_blank" rel="noopener">Wikipedia – ${esc(j.photo.title)}</a>` : 'Wikipedia'}</figcaption></figure>` : '';
  el.innerHTML = `
    <div class="detail-head">
      <div>
        <div class="sp-title"><span class="sp-badge" style="--c:${catColor(cat)}">${esc(cat || '?')}</span> ${logoFor(tr.op)} ${esc(tr.nr)}</div>
        ${from && to ? `<div class="sp-odline">${esc(from)} → <b>${esc(to)}</b></div>` : ''}
      </div>
      <div class="detail-actions">
        <button id="sp-follow" class="${st.follow ? 'active' : ''}" title="${esc(t('follow'))}">📍 ${esc(t('follow'))}</button>
        <button id="sp-close" title="${esc(t('close'))}">✕</button>
      </div>
    </div>
    ${wp}
    <div id="sp-progress" class="sp-progress"></div>
    <div class="d-grid" id="sp-grid"></div>
    ${body}
    ${isPublic() ? '' : `<section class="d-section"><button type="button" id="sp-watch">⭐ ${esc(t('watch'))}</button></section>`}`;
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
  L.polyline(pts, { pane: 'sp-route', color: '#f59e0b', weight: 3, opacity: 0.8, dashArray: '6 6', interactive: false }).addTo(st.routeLayer);
  for (const s of j.stops) {
    if (s.lat == null || s.passing) continue;
    L.circleMarker([s.lat, s.lon], { pane: 'sp-route', radius: 6, weight: 2, color: '#f59e0b', fillColor: '#0b1220', fillOpacity: 1, interactive: false }).addTo(st.routeLayer);
  }
}

// ------------------------------------------------------------------ overlays
// Disruptions (always fetched: they also feed the calamity bar), the owner's
// passing points, and the layers that are switched on. Refreshed every 5 minutes
// while the map is open (OV-fiets every 2).
const OVERLAY_EVERY_MS = 5 * 60000;
const getJson = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
async function loadOverlays(force = false) {
  if (!st.visible) return;
  stationPanel?.refresh();
  if (layerOn.ovfiets && Date.now() - (st.lastFiets || 0) > 2 * 60000) loadInfra('ovfiets');
  if (!force && Date.now() - st.lastOverlay < OVERLAY_EVERY_MS - 1000) return;
  st.lastOverlay = Date.now();
  if (layerOn.works) loadWorks();
  const [disr, spots] = await Promise.all([
    getJson('/api/spoor/disruptions'),
    isPublic() ? null : getJson('/api/spoor/spots')
  ]);
  if (disr) {
    // NS calamities (strikes, nationwide outages): a bar on the map, details on the disruptions page
    const cal = $('#sp-calamity');
    const list = disr.calamities || [];
    cal.innerHTML = list.length ? `📢 ${list.map((x) => esc(x.title)).join(' · ')}` : '';
    cal.classList.toggle('hidden', !list.length);
    st.disrLayer.clearLayers();
    for (const x of disr.items || []) {
      if (x.resolved || !x.lines?.length) continue;
      const pop = `<b>${x.planned ? '🛠' : '⚠️'} ${esc(x.title)}</b>${x.text ? `<div class="sp-pop-t">${esc(x.text).replace(/\n/g, '<br>')}</div>` : ''}`;
      for (const line of x.lines) {
        // magenta/purple: stands out against OpenRailwayMap's orange and red lines
        L.polyline(line, { pane: 'sp-alerts', color: '#0b1220', weight: 9, opacity: 0.6, interactive: false }).addTo(st.disrLayer);
        L.polyline(line, { pane: 'sp-alerts', color: x.planned ? '#c084fc' : '#ff2bd6', weight: 5, opacity: 0.95 }).bindPopup(pop, { maxWidth: 320 }).addTo(st.disrLayer);
      }
    }
  }
  if (spots) {
    st.spotsLayer.clearLayers();
    for (const sp of spots.items || []) {
      const next = (sp.passages || []).slice(0, 4).map((p) => `${esc(hm(new Date(p.at * 1000).toISOString()))} ${esc(p.category)} ${esc(p.nr)} → ${esc(p.destination)}${p.delayMin > 0 ? ` <span class="sp-late">+${esc(p.delayMin)}</span>` : ''}`).join('<br>');
      L.marker([sp.lat, sp.lon], { icon: L.divIcon({ className: 'sp-spot-icon', html: '<div class="sp-spot">📍</div>', iconSize: [0, 0] }) })
        .bindPopup(`<b>📍 ${esc(sp.label || t('spots'))}</b><div class="sp-pop-t">${next || '—'}</div>`, { maxWidth: 300 })
        .addTo(st.spotsLayer);
    }
  }
}

// Engineering works (Infrabel and NS) from today up to the chosen number of days ahead.
async function loadWorks() {
  const days = st.worksDays;
  const works = await getJson(`/api/spoor/works?days=${days}`);
  if (!works || days !== st.worksDays) return;
  st.worksLayer.clearLayers();
  for (const w of works.items || []) {
    const when = `${esc(w.dateBegin)} → ${esc(w.dateEnd)}, ${w.timeBegin && w.timeEnd ? `${esc(w.timeBegin)}–${esc(w.timeEnd)}` : esc(t('allDay'))}`;
    const day = (iso) => (iso ? new Date(iso).toLocaleString(lang() === 'nl' ? 'nl-NL' : undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '');
    const pop = w.country === 'NL' ? `<b>🛠 ${esc(w.title)}</b><div>${esc(day(w.since))} → ${esc(day(w.until))}</div>${w.text ? `<div class="sp-pop-t">${esc(w.text).replace(/\n/g, '<br>')}</div>` : ''}<div class="muted">NS</div>` : `<b>🛠 ${esc(w.from)}${w.to && w.to !== w.from ? ` – ${esc(w.to)}` : ''}</b>
      <div class="muted">L${esc(w.line)}${w.tracks ? ` · ${esc(t('track'))} ${esc(w.tracks)}` : ''}</div>
      <div>${when}${w.continuity ? ` · ${esc(lang() === 'nl' ? w.continuityNl || w.continuity : w.continuity)}` : ''}</div>
      ${w.impact ? `<div>${esc(t('impact'))}: ${esc(w.impact)}</div>` : ''}`;
    // many works cover a few hundred metres inside a station: a dot keeps them findable
    const mid = w.shape?.[0]?.[Math.floor((w.shape[0].length - 1) / 2)];
    if (mid) L.circleMarker(mid, { pane: 'sp-alerts', radius: 6, weight: 2, color: '#22d3ee', fillColor: '#0b1220', fillOpacity: 0.9 }).bindPopup(pop, { maxWidth: 320 }).addTo(st.worksLayer);
    for (const line of w.shape || []) {
      if (line.length < 2) continue;
      L.polyline(line, { pane: 'sp-alerts', color: '#22d3ee', weight: w.major ? 6 : 4, opacity: 0.9, dashArray: '4 6' }).bindPopup(pop, { maxWidth: 320 }).addTo(st.worksLayer);
    }
  }
}

// The infrastructure layers: fetched once per visit (the server keeps them for
// days), OV-fiets again every 2 minutes.
const infraData = {};
async function loadInfra(k) {
  if (k === 'ovfiets') st.lastFiets = Date.now();
  else if (infraData[k]) return draw(k);
  const hours = delayView.hours;
  const d = await getJson(k === 'delaymap' ? `/api/spoor/delaymap?hours=${hours}` : `/api/spoor/layer/${k === 'elec' ? 'sections' : k}`);
  if (k === 'delaymap') {
    if (hours !== delayView.hours) return; // another choice in the meantime
    delayView.days = d?.days || {};
    if (railStyle === 'delays') $('#sp-rail-legend').innerHTML = railLegend() + (d && d.items.length ? '' : `<div class="muted">${esc(t(d ? 'dmEmpty' : 'layerErr'))}</div>`);
  }
  if (!d?.items) { notAvailable(k); return; }
  if (k !== 'delaymap' || d.items.length) infraData[k] = d.items;
  draw(k);
}
function notAvailable(k) {
  const el = $(`#sp-layers-menu [data-ly="${k}"]`)?.parentElement?.querySelector('span');
  if (el && !el.querySelector('.sp-na')) el.insertAdjacentHTML('beforeend', ` <span class="muted sp-na">(${esc(t('layerErr'))})</span>`);
}
function draw(k) {
  const g = st.infra[k], items = infraData[k] || [];
  g.clearLayers();
  const lineOpts = { pane: 'sp-infra', renderer: st.infraCanvas, opacity: 0.9 };
  if (k === 'crossings') {
    const label = { full: t('xFull'), half: t('xHalf'), lights: t('xLights'), passive: t('xPassive'), other: '' };
    for (const x of items) {
      L.circleMarker([x.lat, x.lon], { pane: 'sp-infra', renderer: st.infraCanvas, radius: 4, weight: 1.5, color: '#0b1220', fillColor: X_COLOR[x.kind] || X_COLOR.other, fillOpacity: 1 })
        .bindPopup(`<b>🚧 ${esc(x.id)}</b><div>${esc([label[x.kind], x.type, x.private && t('xPrivate')].filter(Boolean).join(' · '))}</div><div class="muted">${esc(x.place)}</div>`, { maxWidth: 260 }).addTo(g);
    }
  } else if (k === 'elec') {
    for (const x of items) {
      const pop = `<b>⚡ ${x.line ? `${esc(t('line'))} ${esc(x.line)}: ` : ''}${esc(x.from)} – ${esc(x.to)}</b><div>${esc(x.elec === 'none' ? t('noElec') : x.elec)}${x.tracks ? ` · ${esc(t('tracksN', { n: x.tracks }))}` : ''}</div>`;
      const w = x.tracks >= 3 ? 6 : x.tracks === 2 ? 4 : 2.5;
      for (const line of x.lines) L.polyline(line, { ...lineOpts, color: ELEC_COLOR[x.elec] || ELEC_COLOR.other, weight: w, dashArray: x.elec === 'none' ? '4 5' : null }).bindPopup(pop).addTo(g);
    }
  } else if (k === 'etcs') {
    for (const x of items) {
      const pop = `<b>📡 ${esc(x.level)}</b><div>${esc(t('line'))} ${esc(x.line)}${x.track ? ` · ${esc(t('track'))} ${esc(x.track)}` : ''}</div>`;
      for (const line of x.lines) L.polyline(line, { ...lineOpts, color: ETCS_COLOR(x.level), weight: 3 }).bindPopup(pop).addTo(g);
    }
  } else if (k === 'delaymap') {
    const show = delayView.show;
    // the worst stretches last, so they are drawn on top
    for (const x of [...items].sort((a, b) => (a[show] ?? -1e9) - (b[show] ?? -1e9))) {
      if (x[show] == null) continue;
      const c = DELAY_STEPS[show].find(([max]) => (show === 'avg' ? x.avg < max : x.added <= max))?.[1] || '#ef4444';
      L.polyline(x.pts, { ...lineOpts, color: c, weight: 5 }).bindPopup(`<b>⏱ ${esc(t('dmavg'))}: ${esc(x.avg)} min</b><div>${esc(t('dmLate', { p: x.late }))} · ${esc(t('dmN', { n: x.n }))}</div>${x.added != null ? `<div>${esc(t('dmAdd', { s: x.added > 0 ? `+${x.added}` : x.added }))}</div>` : ''}`).addTo(g);
    }
  } else if (k === 'ovfiets') {
    for (const x of items) {
      if (x.lat == null || x.lon == null) continue;
      const c = x.open === false ? '#64748b' : x.bikes == null ? '#94a3b8' : x.bikes === 0 ? '#ef4444' : x.bikes < 10 ? '#eab308' : '#22c55e';
      L.marker([x.lat, x.lon], {
        pane: 'sp-points',
        icon: L.divIcon({ className: 'sp-fiets-icon', html: `<div class="sp-fiets" style="--c:${c}">🚲<b>${x.bikes ?? '?'}</b></div>`, iconSize: [0, 0] })
      }).bindPopup(`<b>🚲 ${esc(x.name)}</b><div>${x.open === false ? esc(t('closed')) : esc(t('bikesNow', { n: x.bikes ?? '?' }))}${x.staffed ? ` · ${esc(t('staffed'))}` : ''}</div>`).addTo(g);
    }
  } else if (k === 'kmposts') drawKmPosts();
}
// ~10000 posts: only in view and from zoom 13
function drawKmPosts() {
  const g = st.infra.kmposts, items = infraData.kmposts;
  g.clearLayers();
  if (!items || st.map.getZoom() < 13) return;
  const b = st.map.getBounds().pad(0.1);
  for (const [lat, lon, km] of items) {
    if (!b.contains([lat, lon])) continue;
    L.marker([lat, lon], { pane: 'sp-points', interactive: false, icon: L.divIcon({ className: 'sp-km-icon', html: `<div class="sp-km">${esc(km)}</div>`, iconSize: [0, 0] }) }).addTo(g);
  }
}
// A glow around every train running 5+ minutes late
function drawDelays() {
  const g = st.delayLayer;
  if (!g || !layerOn.delays) return;
  g.clearLayers();
  for (const tr of st.trains.values()) {
    if (!(tr.delayMin >= 5) || !matches(tr)) continue;
    const c = tr.delayMin >= 30 ? '#ef4444' : tr.delayMin >= 15 ? '#f97316' : '#eab308';
    L.circleMarker([tr.glideLat, tr.glideLon], { pane: 'sp-alerts', radius: Math.min(26, 9 + tr.delayMin / 2), stroke: false, fillColor: c, fillOpacity: 0.32, interactive: false }).addTo(g);
  }
}

// ------------------------------------------------------------------ news ticker
// The same feed as in the flight mode (js/shared/maptools.js): flights and trains,
// for the logged-in owner. Clicking a flight goes back to the flight map.
function startTicker() {
  tools().then((m) => {
    st.tickerView = m.createTickerView($('#sp-ticker'), {
      enabled: () => layerOn.ticker && !isPublic() && st.visible,
      max: () => 4,
      clickable: (it) => (it.mode === 'vlieg' && !!it.hex) || (it.mode === 'spoor' && !!it.train),
      onClick: (it) => {
        if (it?.mode === 'vlieg' && it.hex) {
          window.vmpModes?.setMode('vlieg');
          setTimeout(() => document.dispatchEvent(new CustomEvent('vmp:select-aircraft', { detail: { hex: it.hex } })), 1500);
        } else if (it?.train) selectWhenThere(it.train);
      }
    });
  });
}
// select a train as soon as it is on the map (e.g. after a mode switch)
function selectWhenThere(id, tries = 10) {
  if (st.visible && st.trains.has(id)) return select(id, { pan: true, zoom: 11 });
  if (tries > 0) setTimeout(() => selectWhenThere(id, tries - 1), st.trains.has(id) ? 200 : 1000);
}
document.addEventListener('vmp:spoor-select', (e) => { if (e.detail?.id) selectWhenThere(String(e.detail.id)); });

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
  loadOverlays(true);
  clearInterval(st.overlayTimer);
  st.overlayTimer = setInterval(() => { if (!document.hidden) loadOverlays(); }, 30000);
}

function hideMap() {
  st.visible = false;
  clearTimeout(st.timer);
  clearInterval(st.glideTimer);
  clearInterval(st.overlayTimer);
}
// leaving the train map (another train page, or another mode): stop all timers
export function hide() {
  hideMap();
  pages?.then((p) => p.hide());
}

// ------------------------------------------------------------------ clock
// The clock on the departures board ticks with seconds (the top-bar clock is the
// shared one in modes.js). Browser time, like every time shown in the train mode.
function tickClock() {
  const board = document.getElementById('spb-clock');
  if (!board || document.hidden) return;
  board.textContent = new Date().toLocaleTimeString(lang() === 'nl' ? 'nl-NL' : undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
}
tickClock();
// start on a whole second so the seconds change in step with the real clock
setTimeout(() => { tickClock(); setInterval(tickClock, 1000); }, 1000 - (Date.now() % 1000));

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) tickClock();
  // back in view after a while: fetch fresh positions straight away
  if (!document.hidden && st.visible && Date.now() - st.lastFetch > 10000) poll();
});
