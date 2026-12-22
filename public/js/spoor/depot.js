/* The Depot page: every unit of rolling stock the app has seen, grouped by type
 * (photo, builder, years, top speed, seats), with the last train it ran. A unit that
 * is running now opens on the train map. For the logged-in owner only.
 * Loaded on demand by pages.js. Third-party text goes through esc().
 */
import { esc } from '../shared/maptools.js';

const $ = (sel, root = document) => root.querySelector(sel);
const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);
const dt = (ms) => new Date(ms).toLocaleString(nl() ? 'nl-NL' : undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = (ms) => new Date(ms).toLocaleDateString(nl() ? 'nl-NL' : undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const FAC = {
  WIFI: ['📶', 'Wi-Fi', 'wifi'], TOILET: ['🚻', 'toilet', 'toilet'], STILTE: ['🤫', 'quiet zone', 'stiltecoupé'], FIETS: ['🚲', 'bicycles', 'fietsen'],
  STROOM: ['🔌', 'power sockets', 'stopcontacten'], TOEGANKELIJK: ['♿', 'step-free', 'gelijkvloers instappen'], BISTRO: ['☕', 'bistro', 'bistro'], AIRCO: ['❄️', 'air conditioning', 'airco']
};
const PAGE = 100;
const st = { data: null, ops: {}, type: null, only: 'all', q: '', sort: 'last', dir: -1, max: PAGE, open: null };

const COLS = [
  ['unit', 'Unit', 'Stel / nummer', (x) => Number(x.unit) || 0],
  ['type', 'Type', 'Type', (x) => x.type],
  ['cars', 'Cars', 'Bakken', (x) => x.cars || 0],
  ['seats', 'Seats', 'Zitplaatsen', (x) => (x.seats1 || 0) + (x.seats2 || 0)],
  ['run', 'Latest run', 'Laatste rit', (x) => `${x.origin || ''} ${x.destination || ''}`],
  ['days', 'Days seen', 'Dagen gezien', (x) => x.days],
  ['first', 'First seen', 'Eerst gezien', (x) => x.firstTs],
  ['last', 'Last seen', 'Laatst gezien', (x) => x.lastTs]
];

export function filterUnits(items, { type, only, q, sort, dir }) {
  const query = q.trim().toLowerCase();
  const key = COLS.find((c) => c[0] === sort)?.[3] || ((x) => x.lastTs);
  return items.filter((x) => (!type || x.typeId === type) && (only !== 'running' || x.running) && (only !== 'new' || x.fresh)
    && (!query || `${x.unit} ${x.type} ${x.sub} ${x.op} ${x.nr} ${x.origin || ''} ${x.destination || ''}`.toLowerCase().includes(query)))
    .sort((a, b) => { const p = key(a), r = key(b); return (typeof p === 'string' ? p.localeCompare(r) : p - r) * dir || b.lastTs - a.lastTs; });
}

const seats = (x) => (x.seats1 == null && x.seats2 == null ? '—' : `${(x.seats1 || 0) + (x.seats2 || 0)}`);
// how much of the fleet is spotted: a bar, or nothing when the fleet is not known
const dex = (n, fleet) => (fleet ? `<span class="spd-dex" title="${esc(L(`${n} of the ${fleet} built or ordered`, `${n} van de ${fleet} gebouwd of besteld`))}"><i style="width:${Math.min(100, n / fleet * 100).toFixed(1)}%"></i></span>` : '');
// The collection per kind of vehicle: a trainset is a whole train, a coach only a part of one.
const KINDS = { set: ['Trainsets', 'Treinstellen'], coach: ['Coaches', 'Rijtuigen'], loco: ['Locomotives', 'Locomotieven'] };
export const kindOf = (family) => (/^HLE/.test(family) ? 'loco' : /^(M\d|I\d)/.test(family) ? 'coach' : 'set');
export function tally(types, missing = []) {
  return Object.keys(KINDS).map((kind) => {
    const of = (list) => (list || []).filter((t) => t.fleet && kindOf(t.family) === kind), known = of(types);
    return { kind, have: known.reduce((n, t) => n + Math.min(t.numbered, t.fleet), 0), fleet: [...known, ...of(missing)].reduce((n, t) => n + t.fleet, 0) };
  }).filter((k) => k.fleet);
}
const opName = (k) => st.ops[k]?.name || '';
const fresh = () => `<span class="spd-new">${esc(L('NEW', 'NIEUW'))}</span>`;
// a simple side view for stock without a drawing: a block per car
const plan = (n, type) => `<div class="sp-plan" aria-hidden="true"><span class="sp-plan-set">${Array.from({ length: Math.max(1, Math.min(n || 1, 12)) }, () => `<i class="${/^HL/.test(type) ? 'loc' : /^(M[5-7]|VIRM|DDZ)/i.test(type) ? 'dd' : ''}"></i>`).join('')}</span></div>`;

function typeCard(t) {
  const facts = [
    t.builder, t.built ? `${L('built', 'gebouwd')} ${t.built}` : t.inService ? `${L('in service', 'in dienst')} ${t.inService}` : '',
    t.note ? (nl() ? t.note.nl : t.note.en) : '', t.vmax ? `${t.vmax} km/h` : ''
  ].filter(Boolean);
  const img = t.photo?.image ? `<img class="spd-photo" src="${esc(t.photo.image)}" alt="${esc(t.name)}" loading="lazy" referrerpolicy="no-referrer" />`
    : t.image ? `<span class="spd-photo draw"><img src="${esc(t.image)}" alt="${esc(t.name)}" loading="lazy" referrerpolicy="no-referrer" /></span>` : `<span class="spd-photo draw">${plan(3, t.family)}</span>`;
  return `<button type="button" class="spd-type${st.type === t.id ? ' active' : ''}" data-type="${esc(t.id)}" data-fam="${esc(t.family)}" aria-pressed="${st.type === t.id}">
    ${img}
    <span class="spd-type-b"><b><span class="fi fi-${t.country === 'NL' ? 'nl' : 'be'}"></span> ${esc(t.name)}${t.fresh ? ` ${fresh()}` : ''}</b>
      <span class="muted">${esc([...t.ops.map(opName), ...facts].filter(Boolean).join(' · '))}</span>
      <span>${esc(t.fleet ? L(`${t.numbered} of ${t.fleet} spotted`, `${t.numbered} van ${t.fleet} gespot`) : L(`${t.units} spotted`, `${t.units} gespot`))}${t.running ? ` · <span class="sp-ok">${esc(L(`${t.running} running`, `${t.running} rijden nu`))}</span>` : ''}</span>${dex(t.numbered, t.fleet)}</span></button>`;
}
const missingCard = (m) => `<div class="spd-type missing">
    ${m.photo?.image ? `<img class="spd-photo" src="${esc(m.photo.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="spd-photo draw">${plan(3, m.family)}</span>`}
    <span class="spd-type-b"><b><span class="fi fi-${m.country === 'NL' ? 'nl' : 'be'}"></span> ${esc(m.name)}</b><span class="muted">${esc(L(`Not spotted yet · ${m.fleet} built or ordered`, `Nog niet gespot · ${m.fleet} gebouwd of besteld`))}</span>${dex(0, m.fleet)}</span></div>`;

// The last units never seen before, and stock on a line it does not normally run
function eventsBlock(events) {
  if (!events?.length) return '';
  const what = { type: ['🆕', L('new type', 'nieuw type')], unit: ['🆕', L('first time seen', 'voor het eerst gezien')], odd: ['🔀', L('unusual line', 'ongewone lijn')] };
  return `<details class="sp-card spd-events"${st.events ? ' open' : ''}><summary><b>✨ ${esc(L('Special sightings', 'Bijzondere waarnemingen'))}</b> <span class="muted">${events.length}</span></summary>
    <table class="sps-table"><tbody>${events.map((e) => `<tr><td class="sps-nowrap">${esc(dt(e.ts))}</td><td class="sps-nowrap">${what[e.kind]?.[0] || ''} ${esc(what[e.kind]?.[1] || e.kind)}</td>
      <td><button type="button" class="spd-go" data-find="${esc(e.unit || e.type)}">${esc(e.name)} ${esc(e.unit || '')}</button></td><td>${esc(e.category)} ${esc(e.nr)}${e.origin || e.destination ? ` · ${esc(e.origin || '?')} → ${esc(e.destination || '?')}` : ''}</td></tr>`).join('')}</tbody></table></details>`;
}

function row(x) {
  const open = st.open === x.key;
  const run = x.nr ? `<span class="muted">${esc(x.category)} ${esc(x.nr)}</span> ${x.origin || x.destination ? `${esc(x.origin || '?')} → ${esc(x.destination || '?')}` : ''}` : '—';
  return `<tr class="spd-row${x.running ? ' running' : ''}${open ? ' open' : ''}" data-key="${esc(x.key)}" tabindex="0">
    <td><b>${esc(x.unit || '—')}</b>${x.fresh ? ` ${fresh()}` : ''}</td>
    <td>${esc(x.type)}${x.sub ? ` <span class="muted">${esc(x.sub)}</span>` : ''}</td>
    <td>${esc(x.cars ?? '—')}</td><td>${esc(seats(x))}</td>
    <td>${run}</td><td>${esc(x.days)}</td><td class="sps-nowrap">${esc(day(x.firstTs))}</td>
    <td class="sps-nowrap">${x.running ? `<button type="button" class="spd-go" data-go="${esc(x.running)}">● ${esc(L('on the map', 'op de kaart'))}</button>` : esc(dt(x.lastTs))}</td></tr>
    ${open ? `<tr class="spd-more"><td colspan="${COLS.length}">${more(x)}</td></tr>` : ''}`;
}

function more(x) {
  const t = st.data.types.find((k) => k.id === x.typeId) || {};
  const facts = [
    [L('Operator', 'Vervoerder'), opName(x.op)], [L('Builder', 'Bouwer'), t.builder],
    [t.built ? L('Built', 'Gebouwd') : L('In service', 'In dienst'), t.built || t.inService], [L('Top speed', 'Topsnelheid'), t.vmax ? `${t.vmax} km/h` : ''],
    [L('Length', 'Lengte'), x.lengthM ? `${Math.round(x.lengthM)} m` : ''], [L('Seats 1st / 2nd', 'Zitplaatsen 1e / 2e'), x.seats1 != null || x.seats2 != null ? `${x.seats1 || 0} / ${x.seats2 || 0}` : ''],
    [L('Bicycles', 'Fietsplekken'), x.bikes || ''],
    [L('On board', 'Aan boord'), (x.facilities || []).map((f) => (FAC[f] ? `${FAC[f][0]} ${L(FAC[f][1], FAC[f][2])}` : '')).filter(Boolean).join(', ')]
  ].filter(([, v]) => v);
  return `<div class="spd-detail">
    <div>${x.image ? `<div class="sp-photos"><img src="${esc(x.image)}" alt="${esc(x.type)}" referrerpolicy="no-referrer" /></div>` : plan(x.cars, x.type)}
      ${t.photo?.image ? `<figure class="sp-wp"><img src="${esc(t.photo.image)}" alt="${esc(t.name)}" loading="lazy" referrerpolicy="no-referrer" /><figcaption class="muted">${esc(L('Photo', 'Foto'))}: ${t.photo.page ? `<a href="${esc(t.photo.page)}" target="_blank" rel="noopener">Wikipedia – ${esc(t.photo.title)}</a>` : 'Wikipedia'}</figcaption></figure>` : ''}</div>
    <div><div class="d-grid">${facts.map(([k, v]) => `<div class="d-cell"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join('')}</div></div>
    <div><h4>${esc(L('Latest runs', 'Laatste ritten'))}</h4><div id="spd-runs" class="muted">${esc(L('Loading…', 'Laden…'))}</div></div></div>`;
}

async function loadRuns(key) {
  const d = await fetch(`/api/spoor/depot/runs?key=${encodeURIComponent(key)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const el = $('#spd-runs');
  if (!el || st.open !== key) return;
  el.classList.toggle('muted', !d?.items?.length);
  const numbered = !!st.data.items.find((x) => x.key === key)?.unit; // without a number it is many units together
  // the first run of each day gets a button that shows that day on the map
  el.innerHTML = d?.items?.length ? `<table class="sps-table"><tbody>${d.items.map((r, i) => `${d.items[i - 1]?.day === r.day ? '' : `<tr class="spd-day"><td colspan="3"><b>${esc(new Date(+r.day.slice(0, 4), +r.day.slice(4, 6) - 1, +r.day.slice(6, 8)).toLocaleDateString(nl() ? 'nl-NL' : undefined, { weekday: 'short', day: 'numeric', month: 'short' }))}</b>${numbered ? ` <button type="button" class="spd-go" data-unitday="${esc(r.day)}" data-key="${esc(key)}">🗺 ${esc(L('day on the map', 'dag op de kaart'))}</button>` : ''}</td></tr>`}<tr><td class="sps-nowrap">${esc(dt(r.ts))}</td><td>${esc(r.category)} ${esc(r.nr)}</td><td>${esc(r.origin || '?')} → ${esc(r.destination || '?')}</td></tr>`).join('')}</tbody></table>` : '—';
}

function draw() {
  const d = st.data, body = $('#spd-body');
  if (!body || !d) return;
  if (!d.items.length) {
    body.innerHTML = `<p class="muted">${esc(L('Nothing in the Depot yet. It fills up while the train map is open, or all day long with background tracking on (Settings → SpoormasjienPRO).', 'Nog niets in het Depot. Het vult zich zolang de treinkaart open staat, of de hele dag door met achtergrond-tracking aan (Settings → SpoormasjienPRO).'))}</p>`;
    return;
  }
  const list = filterUnits(d.items, st);
  $('#spd-types').innerHTML = d.types.map(typeCard).join('') + (st.only === 'all' && !st.q ? (d.missing || []).map(missingCard).join('') : '');
  $('#spd-dex').innerHTML = `<div class="spd-kinds">${tally(d.types, d.missing).map((k) => `<div><b>${esc(L(...KINDS[k.kind]))}</b> <span>${esc(L(`${k.have} of ${k.fleet} spotted`, `${k.have} van ${k.fleet} gespot`))} (${(k.have / k.fleet * 100).toFixed(1)}%)</span>${dex(k.have, k.fleet)}</div>`).join('')}</div>
    <span class="muted">${esc(L(`${d.types.length} types found, ${(d.missing || []).length} to go. Counted per vehicle: a Belgian train of a locomotive and eight coaches is nine. The totals are what was built or ordered, not what is in service.`, `${d.types.length} types gevonden, nog ${(d.missing || []).length} te gaan. Geteld per voertuig: een Belgische trein van een locomotief en acht rijtuigen telt als negen. De totalen zijn gebouwd of besteld, niet wat nu in dienst is.`))}</span>`;
  $('#spd-events').innerHTML = eventsBlock(d.events);
  $('#spd-count').textContent = L(`${list.length} of ${d.items.length} units`, `${list.length} van ${d.items.length} stuks`);
  $('#spd-table').innerHTML = `<table class="sps-table spd-table"><thead><tr>${COLS.map(([k, en, n]) => `<th data-sort="${k}" aria-sort="${st.sort === k ? (st.dir > 0 ? 'ascending' : 'descending') : 'none'}">${esc(L(en, n))}${st.sort === k ? (st.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
    <tbody>${list.slice(0, st.max).map(row).join('')}</tbody></table>
    ${list.length > st.max ? `<button type="button" id="spd-showmore">${esc(L('Show more', 'Meer tonen'))}</button>` : ''}`;
  if (st.open) loadRuns(st.open);
}

export async function load() {
  const [d, s] = await Promise.all([
    fetch('/api/spoor/depot', { cache: 'no-store' }).then((r) => r.json()).catch((e) => ({ error: e.message })),
    Object.keys(st.ops).length ? null : fetch('/api/spoor/status').then((r) => r.json()).catch(() => null)
  ]);
  if (s?.operators) st.ops = s.operators;
  if (!$('#spd-body')) return;
  if (d.error || !d.items) { if (!st.data) $('#spd-body').textContent = d.error || '—'; return; }
  st.data = d;
  $('#spd-note').innerHTML = [
    d.tracking ? '' : esc(L('The Depot only grows while the train map is open. With background tracking (Settings → SpoormasjienPRO) it grows all day.', 'Het Depot groeit alleen zolang de treinkaart open staat. Met achtergrond-tracking (Settings → SpoormasjienPRO) groeit het de hele dag.')),
    d.learningUntil ? esc(L(`Everything is new in the first week, so the NEW mark starts on ${day(d.learningUntil)}.`, `In de eerste week is alles nieuw, dus het merkje NIEUW verschijnt vanaf ${day(d.learningUntil)}.`)) : ''
  ].filter(Boolean).join('<br>');
  $('#spd-note').classList.toggle('hidden', !$('#spd-note').innerHTML);
  if (!$('#spd-types')) {
    $('#spd-body').classList.remove('muted');
    $('#spd-body').innerHTML = d.items.length ? `<div id="spd-dex" class="spd-total"></div><div id="spd-types" class="spd-types"></div><div id="spd-events"></div>
      <div class="spd-tools"><input id="spd-q" type="search" placeholder="${esc(L('Number, type, station…', 'Nummer, type, station…'))}" value="${esc(st.q)}" />
        <select id="spd-only"><option value="all">${esc(L('All stock', 'Al het materieel'))}</option><option value="running">${esc(L('Running now', 'Rijdt nu'))}</option><option value="new">${esc(L('New', 'Nieuw'))}</option></select>
        <span id="spd-count" class="muted"></span></div>
      <div id="spd-table" class="spd-scroll"></div>` : '';
    if ($('#spd-only')) $('#spd-only').value = st.only;
  }
  draw();
}

export function render(root) {
  try { const q = localStorage.getItem('vmp-spoor-depot-q'); if (q) { Object.assign(st, { q, type: null, only: 'all' }); localStorage.removeItem('vmp-spoor-depot-q'); } } catch { /* */ }
  root.innerHTML = `<div class="page sp-page spd-page"><h2>🏭 Depot</h2>
    <p class="muted">${esc(L('Every trainset, coach and locomotive spotted so far, with its latest run. Click a row for details; a train that is running now opens on the map.', 'Alle treinstellen, rijtuigen en locomotieven die tot nu toe gespot zijn, met hun laatste rit. Klik op een rij voor details; een trein die nu rijdt, open je op de kaart.'))}</p>
    <div id="spd-note" class="sp-banner-inline hidden"></div><div id="spd-body" class="muted">${esc(L('Loading…', 'Laden…'))}</div></div>`;
  const page = root.firstElementChild;
  page.addEventListener('input', (e) => { if (e.target.id === 'spd-q') { st.q = e.target.value; st.max = PAGE; draw(); } });
  page.addEventListener('change', (e) => { if (e.target.id === 'spd-only') { st.only = e.target.value; st.max = PAGE; draw(); } });
  const act = (e) => {
    const go = e.target.closest('[data-go]');
    if (go) {
      document.querySelector('#tabs button[data-tab="spoor"]')?.click();
      document.dispatchEvent(new CustomEvent('vmp:spoor-select', { detail: { id: go.dataset.go } }));
      return;
    }
    const dayBtn = e.target.closest('[data-unitday]');
    if (dayBtn) {
      document.querySelector('#tabs button[data-tab="spoor"]')?.click();
      document.dispatchEvent(new CustomEvent('vmp:spoor-unit-day', { detail: { key: dayBtn.dataset.key, day: dayBtn.dataset.unitday } }));
      return;
    }
    const find = e.target.closest('[data-find]');
    if (find) { Object.assign(st, { q: find.dataset.find, type: null, only: 'all', max: PAGE }); $('#spd-q').value = st.q; return draw(); }
    const t = e.target.closest('[data-type]');
    if (t) { st.type = st.type === t.dataset.type ? null : t.dataset.type; st.max = PAGE; return draw(); }
    const s = e.target.closest('[data-sort]');
    if (s) { if (st.sort === s.dataset.sort) st.dir *= -1; else { st.sort = s.dataset.sort; st.dir = ['last', 'first', 'days', 'seats', 'cars'].includes(st.sort) ? -1 : 1; } return draw(); }
    if (e.target.id === 'spd-showmore') { st.max += PAGE; return draw(); }
    const r = e.target.closest('tr[data-key]');
    if (r) { st.open = st.open === r.dataset.key ? null : r.dataset.key; draw(); }
  };
  // a drawing or photo that does not load: show the plain drawing instead
  page.addEventListener('error', (e) => {
    if (e.target.tagName !== 'IMG') return;
    const card = e.target.closest('.spd-type'), box = e.target.closest('.spd-photo');
    if (card && box) box.outerHTML = `<span class="spd-photo draw">${plan(3, card.dataset.fam)}</span>`;
    else e.target.remove();
  }, true);
  page.addEventListener('click', act);
  page.addEventListener('toggle', (e) => { if (e.target.matches('.spd-events')) st.events = e.target.open; }, true);
  page.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-key]')) act(e); });
  return load();
}
