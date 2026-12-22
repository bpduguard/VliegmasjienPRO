/* The Hangar: the collection of everything the receiver has ever seen, per type and
 * per airline, with a photo, the first and last time and the rarest catches. The
 * counterpart of the Depot in the train mode. For the logged-in owner only.
 * Loaded on demand by app.js. Third-party text goes through esc().
 */
import { esc } from '../shared/maptools.js';

const $ = (sel, root = document) => root.querySelector(sel);
const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);
const loc = () => (nl() ? 'nl-NL' : undefined);
const n = (v) => Number(v || 0).toLocaleString(loc());
const day = (ms) => new Date(ms).toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' });
const PAGE = 48, WEEK = 7 * 86400000;
const st = { data: null, view: 'types', cat: '', q: '', sort: 'last', max: PAGE, open: null, rows: null, seq: 0 };
let deps = {};

const SORTS = {
  last: ['Seen last', 'Laatst gezien', (a, b) => b.last - a.last],
  first: ['Newest in the collection', 'Nieuwst in de collectie', (a, b) => b.first - a.first],
  rare: ['Rarest first', 'Zeldzaamste eerst', (a, b) => a.visits - b.visits || b.last - a.last],
  visits: ['Most visits', 'Meeste bezoeken', (a, b) => b.visits - a.visits],
  airframes: ['Most aircraft', 'Meeste toestellen', (a, b) => b.airframes - a.airframes],
  name: ['Name', 'Naam', (a, b) => (a.name || a.key).localeCompare(b.name || b.key)]
};
const CATS = [['', 'All', 'Alle'], ['airline', '✈ Airlines', '✈ Lijnvluchten'], ['military', '🪖 Military', '🪖 Militair'], ['business', '💼 Business', '💼 Zakelijk'], ['private', '🛩 Private', '🛩 Privé']];

export function pick(items, { q = '', sort = 'last' } = {}) {
  const query = q.trim().toLowerCase();
  return items.filter((x) => !query || `${x.key} ${x.name || ''}`.toLowerCase().includes(query)).sort((SORTS[sort] || SORTS.last)[2]);
}
// The rarest catches: the types that came by least often. Only says something once
// there is a collection to compare with.
export const rarest = (types, count = 6) => (types.filter((t) => t.airframes).length < 15 ? [] : pick(types.filter((t) => t.airframes), { sort: 'rare' }).slice(0, count));

// "New" only makes sense when the collection itself is older than that.
const isNew = (x) => Date.now() - x.first < WEEK && st.data.totals.since && Date.now() - st.data.totals.since > 2 * WEEK;
const times = (v) => (v === 1 ? L('1 visit', '1 bezoek') : `${n(v)} ${L('visits', 'bezoeken')}`);
const planes = (v) => (v === 1 ? L('1 aircraft', '1 toestel') : `${n(v)} ${L('aircraft', 'toestellen')}`);
// A photo the server already has loads right away; the others have to be looked up at
// planespotters.net first, so those go one or two at a time and only when in view.
const photo = (x) => `<span class="hg-photo">${!x.photo ? '' : x.cached ? `<img src="/api/photo/${esc(x.photo)}" loading="lazy" alt="">` : `<img data-look="${esc(x.photo)}" alt="">`}</span>`;
const none = new Set(); // looked up, no photo
let queue = [], busy = 0, seen = null;
function lookNext() {
  while (busy < 2 && queue.length) {
    const img = queue.shift();
    if (!img.isConnected || none.has(img.dataset.look)) continue;
    busy++;
    const done = () => { busy--; lookNext(); };
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', () => { none.add(img.dataset.look); done(); }, { once: true });
    img.src = `/api/photo/${img.dataset.look}`;
  }
}
function watchPhotos(root) {
  seen?.disconnect();
  queue = [];
  seen = new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { seen.unobserve(e.target); queue.push(e.target); }
    lookNext();
  }, { rootMargin: '150px' });
  for (const img of root.querySelectorAll('img[data-look]')) seen.observe(img);
}

function card(x) {
  const type = st.view === 'types';
  const title = type ? `${esc(x.key)}${x.name ? ` <small>${esc(x.name)}</small>` : ''}` : esc(x.name || x.key);
  const other = !x.airframes ? L('seen before the Hangar existed', 'gezien voor de Hangar bestond')
    : type ? `${planes(x.airframes)}${x.others ? ` · ${n(x.others)} ${x.others === 1 ? L('operator', 'maatschappij') : L('operators', 'maatschappijen')}` : ''}`
      : `${planes(x.airframes)} · ${n(x.others)} ${x.others === 1 ? 'type' : 'types'}`;
  return `<button type="button" class="hg-card${st.open === x.key ? ' active' : ''}" data-key="${esc(x.key)}"${x.airframes ? '' : ' disabled'}>
    ${photo(x)}<span class="hg-b"><b>${title}</b>${isNew(x) ? ` <span class="hg-new">${L('NEW', 'NIEUW')}</span>` : ''}
    <span>${other}</span><span>${times(x.visits)}</span>
    <span class="muted">${x.last - x.first < 86400000 && day(x.first) === day(x.last) ? day(x.first) : `${day(x.first)} – ${day(x.last)}`}</span></span></button>`;
}

function detail() {
  const x = st.data[st.view].find((i) => i.key === st.open);
  if (!x) return '';
  const type = st.view === 'types';
  const rows = st.rows ? st.rows.map((a) => `<tr data-hex="${esc(a.hex)}" data-q="${esc(a.registration || a.hex)}" tabindex="0">
      <td>${deps.flag?.(a.country) || ''}<b>${esc(a.registration || a.hex.toUpperCase())}</b>${deps.isLive?.(a.hex) ? ` <span class="hg-new">${L('NOW ON THE MAP', 'NU OP DE KAART')}</span>` : ''}</td>
      <td>${esc((type ? a.operator : a.type) || '—')}</td><td>${esc(a.callsign || '—')}</td><td>${n(a.visits)}</td><td>${day(a.first)}</td><td>${day(a.last)}</td></tr>`).join('')
    : `<tr><td colspan="6" class="muted">${L('Loading…', 'Laden…')}</td></tr>`;
  return `<div class="hg-detail"><div class="hg-detail-h"><h3>${esc(type ? [x.key, x.name].filter(Boolean).join(' · ') : x.name || x.key)}</h3>
      <button type="button" id="hg-close" aria-label="${L('Close', 'Sluiten')}">✕</button></div>
    <p class="muted">${L('Click an aircraft to see it on the map, or its history when it is not in view.', 'Klik op een toestel om het op de kaart te zien, of de historie als het niet in beeld is.')}${st.rows?.length === 500 ? ` ${L('The 500 seen last.', 'De 500 laatst geziene.')}` : ''}</p>
    <div class="hg-scroll"><table class="table"><thead><tr><th>${L('Aircraft', 'Toestel')}</th><th>${type ? L('Operator', 'Maatschappij') : 'Type'}</th><th>${L('Last callsign', 'Laatste callsign')}</th><th>${L('Visits', 'Bezoeken')}</th><th>${L('First seen', 'Eerst gezien')}</th><th>${L('Last seen', 'Laatst gezien')}</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function grid() {
  const items = pick(st.data[st.view], st);
  const more = items.length - st.max;
  return `${detail()}<p class="muted">${n(items.length)} ${st.view === 'types' ? 'types' : L('airlines and operators', 'maatschappijen en eigenaren')}</p>
    <div class="hg-grid">${items.slice(0, st.max).map(card).join('') || `<p class="muted">${L('Nothing found.', 'Niets gevonden.')}</p>`}</div>
    ${more > 0 ? `<button type="button" id="hg-more">${L(`Show ${n(Math.min(more, PAGE))} more`, `Toon er nog ${n(Math.min(more, PAGE))}`)}</button>` : ''}`;
}
const drawGrid = () => { const g = $('#hg-list'); if (g) { g.innerHTML = grid(); watchPhotos(g.closest('.page')); } };

function draw(root) {
  const t = st.data.totals, rare = rarest(st.data.types);
  const stat = (v, l) => `<div class="hg-stat"><b>${n(v)}</b><span>${l}</span></div>`;
  root.innerHTML = `<div class="page"><h2>Hangar <span class="muted">${L('(everything your receiver has ever seen)', '(alles wat je ontvanger ooit zag)')}</span></h2>
    <div class="hg-stats">${stat(t.airframes, L('aircraft', 'toestellen'))}${stat(t.types, 'types')}${stat(t.operators, L('airlines and operators', 'maatschappijen en eigenaren'))}${stat(t.visits, L('visits', 'bezoeken'))}</div>
    ${t.since ? `<p class="muted">${L(`Collected since ${day(t.since)}. The collection is kept when the history is cleaned up.`, `Verzameld sinds ${day(t.since)}. De collectie blijft bewaard als de historie wordt opgeschoond.`)}</p>` : ''}
    ${rare.length ? `<h3>${L('Your rarest types', 'Je zeldzaamste types')}</h3><div class="hg-rare">${rare.map((x) => `<button type="button" data-rare="${esc(x.key)}">${photo(x)}<b>${esc(x.key)}</b><span class="muted">${times(x.visits)} · ${day(x.last)}</span></button>`).join('')}</div>` : ''}
    <div class="hg-tools"><div class="seg">${[['types', 'Types', 'Types'], ['operators', 'Airlines', 'Maatschappijen']].map(([k, en, d]) => `<button type="button" data-view="${k}" class="filt${st.view === k ? ' active' : ''}">${L(en, d)}</button>`).join('')}</div>
      <select id="hg-cat" aria-label="${L('Kind', 'Soort')}">${CATS.map(([k, en, d]) => `<option value="${k}"${st.cat === k ? ' selected' : ''}>${L(en, d)}</option>`).join('')}</select>
      <select id="hg-sort" aria-label="${L('Sort', 'Sorteren')}">${Object.entries(SORTS).map(([k, [en, d]]) => `<option value="${k}"${st.sort === k ? ' selected' : ''}>${L(en, d)}</option>`).join('')}</select>
      <input id="hg-q" type="search" value="${esc(st.q)}" placeholder="${L('Search…', 'Zoeken…')}"></div>
    <div id="hg-list">${grid()}</div></div>`;
  watchPhotos(root);
}

async function open(key) {
  st.open = st.open === key ? null : key;
  st.rows = null;
  drawGrid();
  if (!st.open) return;
  $('.hg-detail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const q = new URLSearchParams({ [st.view === 'types' ? 'type' : 'operator']: key });
  let rows = [];
  try { rows = (await (await fetch(`/api/hangar/airframes?${q}`)).json()).airframes || []; } catch { /* shown as empty */ }
  if (st.open === key) { st.rows = rows; drawGrid(); $('.hg-detail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
}

async function load(root) {
  const seq = ++st.seq;
  if (!st.data) root.innerHTML = `<div class="page"><h2>Hangar</h2><p class="muted">${L('Loading…', 'Laden…')}</p></div>`;
  try {
    const r = await fetch(`/api/hangar?category=${encodeURIComponent(st.cat)}`);
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (seq !== st.seq) return;
    st.data = d;
    draw(root);
  } catch {
    if (!st.data) root.innerHTML = `<div class="page"><h2>Hangar</h2><p class="muted">${L('Could not load the Hangar.', 'De Hangar kon niet worden geladen.')}</p></div>`;
  }
}

export function show(root, d) {
  deps = d;
  if (!root.dataset.wired) {
    root.dataset.wired = '1';
    const go = (tr) => { if (deps.isLive?.(tr.dataset.hex)) deps.onMap(tr.dataset.hex); else deps.onHistory(tr.dataset.q); };
    root.addEventListener('click', (e) => {
      const v = e.target.closest('[data-view]');
      if (v) { st.view = v.dataset.view; st.open = null; st.max = PAGE; draw(root); return; }
      const rare = e.target.closest('[data-rare]');
      if (rare) { st.view = 'types'; st.open = null; draw(root); open(rare.dataset.rare); return; }
      const c = e.target.closest('.hg-card');
      if (c) { open(c.dataset.key); return; }
      if (e.target.closest('#hg-close')) { st.open = null; drawGrid(); return; }
      if (e.target.closest('#hg-more')) { st.max += PAGE; drawGrid(); return; }
      const tr = e.target.closest('tr[data-hex]');
      if (tr) go(tr);
    });
    root.addEventListener('keydown', (e) => { const tr = e.key === 'Enter' && e.target.closest('tr[data-hex]'); if (tr) go(tr); });
    root.addEventListener('input', (e) => { if (e.target.id === 'hg-q') { st.q = e.target.value; st.max = PAGE; drawGrid(); } });
    root.addEventListener('change', (e) => {
      if (e.target.id === 'hg-sort') { st.sort = e.target.value; st.max = PAGE; drawGrid(); }
      if (e.target.id === 'hg-cat') { st.cat = e.target.value; st.open = null; st.max = PAGE; load(root); }
    });
    // no photo of this aircraft: leave the drawn placeholder
    root.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);
  }
  load(root);
}
