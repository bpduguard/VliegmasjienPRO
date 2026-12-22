/* SpoormasjienPRO pages next to the train map: departures board (with a
 * full-screen kiosk view), disruptions, watchlist and statistics. Loaded on
 * demand by spoor.js. Every third-party string goes through esc().
 */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => (v == null ? '' : String(v).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);
const hm = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(nl() ? 'nl-NL' : undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
};
const BOARD_KEY = 'vmp-spoor-board';
const euro = (cents) => new Intl.NumberFormat(nl() ? 'nl-NL' : 'en-GB', { style: 'currency', currency: 'EUR' }).format(cents / 100);

let current = null;
let timer = null;
let stations = null;

async function getStations() {
  if (stations) return stations;
  try { stations = (await (await fetch('/api/spoor/stations')).json()).stations || []; } catch { stations = []; }
  return stations;
}

export function show(tab) {
  current = tab;
  clearInterval(timer);
  if (tab === 'spoor-board') return board();
  if (tab === 'spoor-disruptions') return disruptions();
  if (tab === 'spoor-watch') return watchlist();
  if (tab === 'spoor-stats') return statistics();
  if (tab === 'spoor-commute') return commute();
  if (tab === 'spoor-depot') return depot();
}
export function hide() {
  current = null;
  clearInterval(timer);
  pickMap?.remove(); pickMap = null;
}
const every = (ms, fn) => { clearInterval(timer); timer = setInterval(() => { if (!document.hidden) fn(); }, ms); };

// ------------------------------------------------------------------ depot (its own module)
async function depot() {
  const m = await import('./depot.js');
  if (current !== 'spoor-depot') return;
  m.render($('#tab-spoor-depot'));
  every(60000, () => { if (current === 'spoor-depot') m.load(); });
}

// ------------------------------------------------------------------ departures board
async function board() {
  const root = $('#tab-spoor-board');
  const list = await getStations();
  let uic = '';
  try { uic = localStorage.getItem(BOARD_KEY) || ''; } catch { /* */ }
  if (!list.some((s) => s.uic === uic)) uic = list.find((s) => /^Utrecht Centraal|^Antwerpen-Centraal/.test(s.name))?.uic || list[0]?.uic || '';
  const nameOf = (u) => list.find((s) => s.uic === u)?.name || '';
  let arr = false; // arrivals instead of departures
  root.innerHTML = `
    <div class="page sp-page">
      <div class="sp-board-tools">
        <input id="spb-station" list="spb-stations" value="${esc(nameOf(uic))}" placeholder="${esc(L('Station…', 'Station…'))}" autocomplete="off" />
        <datalist id="spb-stations">${list.map((s) => `<option value="${esc(s.name)}">${esc(s.country)}</option>`).join('')}</datalist>
 <button type="button" id="spb-arr" hidden>${esc(L('Arrivals', 'Aankomsten'))}</button>
        <button type="button" id="spb-full" title="${esc(L('Full screen (kiosk)', 'Volledig scherm (kiosk)'))}">⛶ ${esc(L('Full screen', 'Volledig scherm'))}</button>
      </div>
      <div id="spb-board" class="sp-board"></div>
    </div>`;
  const pick = () => {
    const s = list.find((x) => x.name.toLowerCase() === $('#spb-station').value.trim().toLowerCase());
    if (!s) return;
    uic = s.uic;
    try { localStorage.setItem(BOARD_KEY, uic); } catch { /* */ }
    load();
  };
  $('#spb-station').addEventListener('change', pick);
  $('#spb-arr').addEventListener('click', () => { arr = !arr; load(); });
  $('#spb-full').addEventListener('click', () => {
    const el = $('#spb-board');
    if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen?.().catch(() => {});
  });
  async function load() {
    if (!uic || current !== 'spoor-board') return;
    const el = $('#spb-board');
    let d;
    try { d = await (await fetch(`/api/spoor/board/${encodeURIComponent(uic)}${arr ? '?arr=1' : ''}`, { cache: 'no-store' })).json(); } catch (e) { d = { error: e.message }; }
    if (current !== 'spoor-board') return;
    const rows = d.departures || [];
    const btn = $('#spb-arr');
    btn.hidden = !d.canArrivals;
    btn.textContent = d.arrivals ? L('Departures', 'Vertrekken') : L('Arrivals', 'Aankomsten');
    const fiets = (d.ovfiets || []).filter((f) => f.bikes != null);
    el.innerHTML = `
      <div class="spb-head"><span class="spb-title">🚉 ${esc(d.name || nameOf(uic))}</span><span class="spb-clock" id="spb-clock">${esc(hm(new Date().toISOString()))}</span></div>
      ${d.error ? `<div class="sp-banner-inline">${esc(d.error)}</div>` : ''}
      <table class="spb-table">
        <thead><tr><th>${esc(L('Time', 'Tijd'))}</th><th>${esc(d.arrivals ? L('From', 'Van') : L('Destination', 'Bestemming'))}</th><th>${esc(L('Train', 'Trein'))}</th><th>${esc(L('Track', 'Spoor'))}</th></tr></thead>
        <tbody>${rows.length ? rows.slice(0, 20).map((r) => `
          <tr class="${r.cancelled ? 'cancelled' : ''}">
            <td class="spb-time">${esc(hm(r.time))}${r.delayMin > 0 ? ` <span class="sp-late">+${esc(r.delayMin)}</span>` : ''}</td>
            <td><b>${esc(r.destination)}</b>${r.cancelled ? ` <span class="sp-late">${esc(L('cancelled', 'vervallen'))}</span>` : ''}${r.via ? `<div class="muted">via ${esc(r.via)}</div>` : ''}</td>
            <td><span class="sp-badge" style="--c:${/^(SPR|S\d*|L)$/.test(r.category) ? '#38bdf8' : '#ffc917'}">${esc(r.category || '?')}</span> ${esc(r.nr)}</td>
            <td class="spb-track${r.trackChanged ? ' changed' : ''}">${esc(r.track || '')}</td>
          </tr>`).join('') : `<tr><td colspan="4" class="muted">${esc(d.arrivals ? L('No arrivals.', 'Geen aankomsten.') : L('No departures.', 'Geen vertrekken.'))}</td></tr>`}</tbody>
      </table>
      ${(d.disruptions || []).length ? `<div class="spb-extra">${d.disruptions.map((x) => `
        <details class="sp-card spb-disr${x.planned ? ' planned' : ''}"><summary>${x.planned ? '🛠' : '⚠️'} <b>${esc(x.title)}</b></summary>${x.text ? `<div class="sp-card-t">${esc(x.text).replace(/\n/g, '<br>')}</div>` : ''}</details>`).join('')}</div>` : ''}
      ${fiets.length ? `<div class="spb-extra spb-fiets">🚲 <b>OV-fiets</b> ${fiets.map((f) => `<span class="spb-fiets-loc${f.open === false ? ' closed' : ''}">${esc(f.name)}: <b>${esc(f.bikes)}</b></span>`).join('')}</div>` : ''}
      ${platformsBlock(d.platforms)}
      <div class="muted spb-src">${esc(L('Source', 'Bron'))}: ${d.source === 'ns' ? 'NS' : 'iRail / NMBS'}${d.platforms ? ' · Infrabel' : ''}</div>`;
  }
  load();
  every(30000, load);
}

// Belgian stations: platform heights (Infrabel). High platforms (76 cm) give
// step-free boarding on modern trains; low ones need a step up.
const HEIGHT = { high: ['#22c55e', 'High', 'Hoog'], middle: ['#eab308', 'Middle', 'Middel'], low: ['#ef4444', 'Low', 'Laag'] };
function platformsBlock(list) {
  if (!list?.length) return '';
  return `<div class="spb-extra spb-plat">🚉 <b>${esc(L('Platform heights', 'Perronhoogtes'))}</b>
    ${list.map((p) => { const h = HEIGHT[p.height]; return `<span class="spb-plat-p" title="${esc(h ? L(h[1], h[2]) : p.height)}${p.type ? ` · ${esc(p.type)}` : ''}"><i style="--c:${h ? h[0] : '#94a3b8'}"></i>${esc(p.nr)}</span>`; }).join('')}
    <span class="muted">${Object.values(HEIGHT).map(([c, en, n]) => `<i style="--c:${c}"></i>${esc(L(en, n))}`).join(' ')}</span></div>`;
}

// ------------------------------------------------------------------ disruptions
async function disruptions() {
  const root = $('#tab-spoor-disruptions');
  root.innerHTML = `<div class="page sp-page"><h2>⚠️ ${esc(L('Disruptions & works', 'Storingen & werkzaamheden'))}</h2><div id="spd-list" class="muted">${esc(L('Loading…', 'Laden…'))}</div></div>`;
  async function load() {
    if (current !== 'spoor-disruptions') return;
    let d;
    try { d = await (await fetch('/api/spoor/disruptions', { cache: 'no-store' })).json(); } catch (e) { d = { items: [], errors: { net: e.message } }; }
    const items = d.items || [];
    const section = (country, flag) => {
      const mine = items.filter((x) => x.country === country);
      const err = d.errors?.[country === 'NL' ? 'ns' : 'irail'];
      return `<h3><span class="fi fi-${flag}"></span> ${country === 'NL' ? L('Netherlands', 'Nederland') : L('Belgium', 'België')}</h3>
        ${err ? `<p class="muted">${esc(err === 'no NS API key' ? L('Needs the NS API key (Settings).', 'Vraagt de NS API-key (Settings).') : err)}</p>` : ''}
        ${mine.length ? mine.map((x) => `
          <div class="sp-card${x.planned ? ' planned' : ''}">
            <div class="sp-card-h">${x.planned ? '🛠' : '⚠️'} <b>${esc(x.title)}</b></div>
            ${x.text ? `<div class="sp-card-t">${esc(x.text).replace(/\n/g, '<br>')}</div>` : ''}
            ${x.since || x.until ? `<div class="muted">${x.since ? esc(new Date(x.since).toLocaleString()) : ''}${x.until ? ` → ${esc(new Date(x.until).toLocaleString())}` : ''}</div>` : ''}
          </div>`).join('') : err ? '' : `<p class="muted">${esc(L('Nothing reported.', 'Niets gemeld.'))}</p>`}`;
    };
    $('#spd-list').classList.remove('muted');
    const cal = (d.calamities || []).map((x) => `
      <details class="sp-card sp-calamity"><summary>📢 <b>${esc(x.title)}</b></summary>${x.text ? `<div class="sp-card-t">${esc(x.text)}</div>` : ''}</details>`).join('');
    $('#spd-list').innerHTML = cal + section('NL', 'nl') + section('BE', 'be');
  }
  load();
  every(5 * 60000, load);
}

// ------------------------------------------------------------------ watchlist
async function watchlist() {
  const root = $('#tab-spoor-watch');
  root.innerHTML = `<div class="page sp-page">
    <h2>⭐ ${esc(L('Train watchlist', 'Trein-watchlist'))}</h2>
    <p class="muted">${esc(L(
      'Get a notification (through your notification channels in Settings) when a train you watch is running, and optionally when it is late. Match a train number, a category (IC, EC, EUR, ICE…) or a text in its route (e.g. Amsterdam).',
      'Krijg een melding (via je notificatiekanalen in Settings) als een trein die je volgt rijdt, en eventueel als hij vertraging heeft. Kies een treinnummer, een categorie (IC, EC, EUR, ICE…) of een tekst in de route (bijv. Amsterdam).'))}</p>
    <div id="spw-warn"></div>
    <form id="spw-form" class="row wrap">
      <select id="spw-kind">
        <option value="nr">${esc(L('Train number', 'Treinnummer'))}</option>
        <option value="category">${esc(L('Category', 'Categorie'))}</option>
        <option value="route">${esc(L('Route contains', 'Route bevat'))}</option>
        <option value="stock">${esc(L('Rolling stock type (VIRM, ICNG, AM08…)', 'Materieeltype (VIRM, ICNG, AM08…)'))}</option>
      </select>
      <input id="spw-value" required maxlength="60" placeholder="3456 / EUR / Amsterdam" />
      <input id="spw-label" maxlength="80" placeholder="${esc(L('Label (optional)', 'Label (optioneel)'))}" />
      <label>${esc(L('Late alert from', 'Vertragingsmelding vanaf'))} <input id="spw-delay" type="number" min="1" max="600" style="width:5em" /> min</label>
      <button type="submit">${esc(L('Add', 'Toevoegen'))}</button>
      <span id="spw-msg" class="muted"></span>
    </form>
    <p class="row wrap"><button type="button" id="spw-special">✨ ${esc(L('Add special trains', 'Bijzondere treinen toevoegen'))}</button>
      <span class="muted">${esc(L(
        'Watches the categories EC (EuroCity), NJ (Nightjet), OTC and ICE/EUR. Rolling stock (e.g. AM08, HLE18, M7, VIRM, ICNG, SNG) is matched on the composition of Belgian trains (iRail) and Dutch trains (NS).',
        'Volgt de categorieën EC (EuroCity), NJ (Nightjet), OTC en ICE/EUR. Materieel (bv. AM08, HLE18, M7, VIRM, ICNG, SNG) wordt vergeleken met de samenstelling van Belgische treinen (iRail) en Nederlandse treinen (NS).'))}</span></p>
    <div id="spw-list"></div></div>`;
  async function load() {
    let d;
    try { const r = await fetch('/api/spoor/watchlist'); d = r.ok ? await r.json() : { items: [], error: r.status }; } catch { d = { items: [] }; }
    $('#spw-warn').innerHTML = d.tracking ? '' : `<div class="sp-banner-inline">${esc(L(
      'Background tracking is off, so no notifications are sent. Switch it on in Settings → SpoormasjienPRO.',
      'Achtergrond-tracking staat uit, dus er gaan geen meldingen uit. Zet hem aan in Settings → SpoormasjienPRO.'))}</div>`;
    const kindName = { nr: L('Train', 'Trein'), category: L('Category', 'Categorie'), route: L('Route', 'Route'), stock: L('Rolling stock', 'Materieel') };
    $('#spw-list').innerHTML = (d.items || []).length ? `<table class="spw-table"><tbody>${d.items.map((w) => `
      <tr><td>${esc(kindName[w.kind] || w.kind)}</td><td><b>${esc(w.value)}</b></td><td class="muted">${esc(w.label || '')}</td>
      <td class="muted">${w.min_delay ? `+${esc(w.min_delay)} min` : ''}</td>
      <td><button type="button" data-del="${esc(w.id)}" title="${esc(L('Remove', 'Verwijderen'))}">✕</button></td></tr>`).join('')}</tbody></table>`
      : `<p class="muted">${esc(L('Nothing on the watchlist yet.', 'Nog niets op de watchlist.'))}</p>`;
  }
  $('#spw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { kind: $('#spw-kind').value, value: $('#spw-value').value.trim(), label: $('#spw-label').value.trim(), minDelay: $('#spw-delay').value };
    const r = await fetch('/api/spoor/watchlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    $('#spw-msg').textContent = r?.ok ? '✓' : (d.error || L('Could not add.', 'Toevoegen mislukt.'));
    if (r?.ok) { $('#spw-value').value = ''; $('#spw-label').value = ''; $('#spw-delay').value = ''; load(); }
  });
  $('#spw-special').addEventListener('click', async () => {
    let have = [];
    try { have = (await (await fetch('/api/spoor/watchlist')).json()).items || []; } catch { /* */ }
    const want = [['EC', 'EuroCity'], ['NJ', 'Nightjet'], ['OTC', L('Special train (OTC)', 'Bijzondere trein (OTC)')], ['ICE', 'ICE'], ['EUR', 'Eurostar']];
    for (const [value, label] of want) {
      if (have.some((w) => w.kind === 'category' && w.value.toUpperCase() === value)) continue;
      await fetch('/api/spoor/watchlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'category', value, label }) }).catch(() => null);
    }
    $('#spw-msg').textContent = '✓';
    load();
  });
  $('#spw-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    await fetch(`/api/spoor/watchlist/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }).catch(() => null);
    load();
  });
  load();
}

// ------------------------------------------------------------------ statistics
// The Belgian network as Infrabel measures it: punctuality per hour today, who
// caused the delays last month, and the latest major incidents.
async function network() {
  let d = null;
  try { const r = await fetch('/api/spoor/network'); d = r.ok ? await r.json() : null; } catch { /* */ }
  const el = $('#sps-net');
  if (!el || !d) return;
  const pctC = (p) => (p >= 95 ? '#22c55e' : p >= 90 ? '#a3e635' : p >= 85 ? '#eab308' : p >= 75 ? '#f97316' : '#ef4444');
  const today = d.today?.hours?.length ? `
    <div class="sps-today">
      <div class="sps-today-big" style="--c:${pctC(d.today.pct)}"><b>${esc(d.today.pct)}%</b><span class="muted">${esc(L('on time today (< 6 min)', 'op tijd vandaag (< 6 min)'))} · ${esc(d.today.n)} ${esc(L('measurements', 'metingen'))}</span></div>
      <div class="sps-hours">${d.today.hours.map((h) => `<span style="height:${Math.max(4, Math.round((h.pct - 50) * 2))}%;--c:${pctC(h.pct)}" title="${esc(`${String(h.hour).padStart(2, '0')}h: ${h.pct}% (${h.n})`)}"><em>${esc(String(h.hour).padStart(2, '0'))}</em></span>`).join('')}</div>
    </div>` : '';
  const last = d.causes?.[0];
  const causes = last ? `<h4>${esc(L('Lost punctuality by cause', 'Verloren stiptheid per oorzaak'))} <span class="muted">${esc(last.month)}</span></h4>
    <table class="sps-table"><tbody>${last.causes.map((c) => `<tr><td>${esc(nl() ? c.nl : c.en)}</td><td class="sps-bars"><span class="sps-bar be" style="width:${Math.round(c.share || 0)}%"></span></td><td>${esc(c.share)}%</td></tr>`).join('')}</tbody></table>` : '';
  const inc = (d.incidents || []).slice(0, 8);
  const incidents = inc.length ? `<h4>${esc(L('Major incidents', 'Belangrijkste incidenten'))}</h4>
    <table class="sps-table"><tbody>${inc.map((x) => `<tr><td class="sps-nowrap">${esc(x.date.slice(8, 10))}-${esc(x.date.slice(5, 7))}</td><td>${esc(nl() ? x.whatNl : x.whatEn)}</td><td>${esc(x.place)}${x.line ? ` <span class="muted">(L${esc(x.line)})</span>` : ''}</td><td class="sp-late sps-nowrap">${x.delayMin != null ? `${esc(x.delayMin)} min` : ''}</td><td class="muted">${x.trains != null ? `${esc(x.trains)} ${esc(L('trains', 'treinen'))}` : ''}</td></tr>`).join('')}</tbody></table>
    <p class="muted">${esc(L('Total delay caused and trains affected.', 'Totaal veroorzaakte vertraging en getroffen treinen.'))}</p>` : '';
  if (!today && !causes && !incidents) return;
  el.innerHTML = `<h3>🇧🇪 ${esc(L('Belgian network (Infrabel)', 'Belgisch spoornet (Infrabel)'))}</h3>${today}<div class="sps-net-cols"><div>${causes}</div><div>${incidents}</div></div>`;
}

async function statistics() {
  const root = $('#tab-spoor-stats');
  root.innerHTML = `<div class="page sp-page">
    <h2>📊 ${esc(L('Train statistics', 'Treinstatistieken'))}
      <select id="sps-days"><option value="7">7 ${esc(L('days', 'dagen'))}</option><option value="14" selected>14 ${esc(L('days', 'dagen'))}</option><option value="30">30 ${esc(L('days', 'dagen'))}</option><option value="90">90 ${esc(L('days', 'dagen'))}</option></select></h2>
    <div id="sps-net"></div>
    <div id="sps-body" class="muted">${esc(L('Loading…', 'Laden…'))}</div></div>`;
  network();
  async function load() {
    let d;
    try { const r = await fetch(`/api/spoor/stats?days=${encodeURIComponent($('#sps-days').value)}`); d = await r.json(); } catch { d = null; }
    const body = $('#sps-body');
    if (!d || d.error) { body.textContent = d?.error || '—'; return; }
    body.classList.remove('muted');
    const days = [...new Set(d.perDay.map((r) => r.day))];
    const get = (day, c) => d.perDay.find((r) => r.day === day && r.country === c) || {};
    const max = Math.max(1, ...d.perDay.map((r) => r.trains));
    const fmtDay = (s) => `${s.slice(6, 8)}-${s.slice(4, 6)}`;
    const bar = (v, cls) => `<span class="sps-bar ${cls}" style="width:${Math.round((v || 0) / max * 100)}%"></span>`;
    const pct = (r) => (r.withDelay ? `${Math.round(r.onTime / r.withDelay * 100)}%` : '—');
    body.innerHTML = `
      ${d.tracking ? '' : `<div class="sp-banner-inline">${esc(L(
        'Background tracking is off: statistics only grow while it is on (Settings → SpoormasjienPRO).',
        'Achtergrond-tracking staat uit: statistieken groeien alleen als die aan staat (Settings → SpoormasjienPRO).'))}</div>`}
      <h3>${esc(L('Trains per day', 'Treinen per dag'))}</h3>
      ${days.length ? `<table class="sps-table">
        <thead><tr><th>${esc(L('Day', 'Dag'))}</th><th>🇳🇱 NL</th><th>🇧🇪 BE</th><th></th><th title="${esc(L('Share of the trains with a known delay that stayed under 5 minutes late', 'Aandeel van de treinen met bekende vertraging dat minder dan 5 minuten te laat bleef'))}">${esc(L('NL on time', 'NL op tijd'))}</th><th>${esc(L('NL avg delay', 'NL gem. vertraging'))}</th><th>${esc(L('BE on time', 'BE op tijd'))}</th><th>${esc(L('BE avg delay', 'BE gem. vertraging'))}</th></tr></thead>
        <tbody>${days.map((day) => { const n = get(day, 'NL'), b = get(day, 'BE'); return `<tr>
          <td>${esc(fmtDay(day))}</td><td>${esc(n.trains || 0)}</td><td>${esc(b.trains || 0)}</td>
          <td class="sps-bars">${bar(n.trains, 'nl')}${bar(b.trains, 'be')}</td>
          <td>${esc(pct(n))}</td><td>${n.avgDelay != null ? `${esc(n.avgDelay)} min` : '—'}</td><td>${esc(pct(b))}</td><td>${b.avgDelay != null ? `${esc(b.avgDelay)} min` : '—'}</td></tr>`; }).join('')}</tbody></table>`
        : `<p class="muted">${esc(L('No data yet.', 'Nog geen gegevens.'))}</p>`}
      <h3>${esc(L('By category', 'Per categorie'))}</h3>
      <table class="sps-table"><thead><tr><th></th><th>${esc(L('Category', 'Categorie'))}</th><th>${esc(L('Trains', 'Treinen'))}</th><th>${esc(L('Avg delay', 'Gem. vertraging'))}</th></tr></thead>
        <tbody>${d.perCategory.map((r) => `<tr><td>${esc(r.country)}</td><td>${esc(r.category || '?')}</td><td>${esc(r.trains)}</td><td>${r.avgDelay != null ? `${esc(r.avgDelay)} min` : '—'}</td></tr>`).join('')}</tbody></table>
      <h3>${esc(L('Most delayed today', 'Meeste vertraging vandaag'))}</h3>
      ${d.worst.length ? `<table class="sps-table"><tbody>${d.worst.map((r) => `<tr><td>${esc(r.category)} ${esc(r.nr)}</td><td>${esc(r.origin || '')} → ${esc(r.destination || '')}</td><td class="sp-late">+${esc(r.maxDelay)} min</td></tr>`).join('')}</tbody></table>`
        : `<p class="muted">${esc(L('No delays known today.', 'Geen vertragingen bekend vandaag.'))}</p>`}
      <p class="muted">${esc(L(
        'Delays are read in turn from the departure boards of the busiest stations (NS and iRail), so a train that calls at none of them has no known delay.',
        'Vertragingen worden om de beurt gelezen van de vertrekborden van de drukste stations (NS en iRail); van een trein die daar niet stopt, is de vertraging niet bekend.'))}</p>`;
  }
  $('#sps-days').addEventListener('change', load);
  load();
}

// ------------------------------------------------------------------ my journeys + passing points
// Both are the owner's own (auth-only routes). A passing point can be a home, so
// it is never shown to anyone else.
let pickMap = null;
const DAYS = () => (nl() ? ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
const daysText = (bits) => (bits === 127 ? L('every day', 'elke dag') : bits === 31 ? L('weekdays', 'werkdagen') : bits === 96 ? L('weekend', 'weekend')
  : DAYS().filter((_, i) => bits & (1 << i)).join(' '));
const late = (m) => (m > 0 ? ` <span class="sp-late">+${esc(m)}</span>` : '');

function connRow(c) {
  const dep = c.dep || {}, arr = c.arr || {};
  const trains = (c.trains || []).map((x) => `<span class="sp-badge" style="--c:${/^(SPR|S\d*|L)$/.test(x.category) ? '#38bdf8' : '#ffc917'}">${esc(x.category || '?')}</span> ${esc(x.nr)}`).join(' → ');
  const tr = (c.transfers || []).length;
  return `<tr class="${c.cancelled || dep.cancelled ? 'cancelled' : ''}">
    <td class="spb-time">${esc(hm(dep.time))}${late(dep.delayMin)}</td>
    <td class="spb-track${dep.trackChanged ? ' changed' : ''}" title="${esc(L('Track', 'Spoor'))}">${esc(dep.track || '')}</td>
    <td>→ ${esc(hm(arr.time))}${late(arr.delayMin)}</td>
    <td class="muted">${esc(c.durationMin)} min${tr ? ` · ${esc(tr)}× ${esc(L('change', 'overstap'))}` : ''}</td>
    <td>${trains}${c.cancelled || dep.cancelled ? ` <span class="sp-late">${esc(L('cancelled', 'vervallen'))}</span>` : ''}${dep.trackChanged ? ` <span class="sp-late">${esc(L('track changed', 'spoorwijziging'))}</span>` : ''}</td>
  </tr>${tr ? `<tr class="spc-change"><td colspan="5">${c.transfers.map(changeText).join('<br>')}</td></tr>` : ''}`;
}
// One change of trains: how long it takes now, and whether a delay puts it at risk
function changeText(x) {
  const e = (p) => hm(new Date(Date.parse(p.time) + (p.delayMin || 0) * 60000).toISOString());
  if (!x.state) return `🔁 ${esc(x.station)}`;
  const label = x.state === 'missed' ? ` <b class="sp-late">${esc(L('connection missed', 'aansluiting gemist'))}</b>` : x.state === 'tight' ? ` <b class="spc-tight">${esc(L(`tight (planned ${x.planned} min)`, `krap (gepland ${x.planned} min)`))}</b>` : '';
  return `🔁 ${esc(x.station)}: ${esc(e(x.arr))}${x.arrTrack ? ` <span class="muted">${esc(L('track', 'spoor'))} ${esc(x.arrTrack)}</span>` : ''} → ${esc(e(x.dep))}${x.depTrack ? ` <span class="muted">${esc(L('track', 'spoor'))} ${esc(x.depTrack)}</span>` : ''} · ${esc(x.slack)} min${label}`;
}

async function commute() {
  pickMap?.remove(); pickMap = null;
  const root = $('#tab-spoor-commute');
  const list = await getStations();
  const byName = (v) => list.find((x) => x.name.toLowerCase() === String(v).trim().toLowerCase());
  root.innerHTML = `<div class="page sp-page">
    <h2>🧭 ${esc(L('My journeys', 'Mijn traject'))}</h2>
    <p class="muted">${esc(L(
      'Your regular journeys with the next connections. Within the days and hours you set, you get a notification (through your channels in Settings) when your train is cancelled, late or changes track, or when a delay puts a change of trains at risk, also once you are on your way.',
      'Je vaste ritten met de eerstvolgende verbindingen. Binnen de dagen en uren die je kiest, krijg je een melding (via je kanalen in Settings) als je trein vervalt, vertraging heeft of van spoor wisselt, of als je door een vertraging een overstap dreigt te missen, ook als je al onderweg bent.'))}</p>
    <div id="spc-list"></div>
    <details class="sp-card"><summary><b>＋ ${esc(L('Add a journey', 'Traject toevoegen'))}</b></summary>
      <form id="spc-form" class="sp-form">
        <datalist id="spc-stations">${list.map((s) => `<option value="${esc(s.name)}">${esc(s.country)}</option>`).join('')}</datalist>
        <label>${esc(L('From', 'Van'))} <input id="spc-from" list="spc-stations" required autocomplete="off" /></label>
        <label>${esc(L('To', 'Naar'))} <input id="spc-to" list="spc-stations" required autocomplete="off" /></label>
        <label>${esc(L('Label', 'Label'))} <input id="spc-label" maxlength="60" placeholder="${esc(L('e.g. Work', 'bv. Werk'))}" /></label>
        <div class="spc-days">${DAYS().map((d, i) => `<label><input type="checkbox" data-day="${i}" ${i < 5 ? 'checked' : ''}/> ${esc(d)}</label>`).join('')}</div>
        <label>${esc(L('Between', 'Tussen'))} <input id="spc-start" type="time" value="06:30" required /> ${esc(L('and', 'en'))} <input id="spc-end" type="time" value="09:30" required /></label>
        <label>${esc(L('Late alert from', 'Vertragingsmelding vanaf'))} <input id="spc-delay" type="number" min="1" max="120" value="5" style="width:4.5em" /> min</label>
        <label>${esc(L('Warn when a change gets shorter than', 'Waarschuw als een overstap korter wordt dan'))} <input id="spc-transfer" type="number" min="1" max="30" value="4" style="width:4em" /> min</label>
        <label><input id="spc-notify" type="checkbox" checked /> ${esc(L('Notifications', 'Meldingen'))}</label>
        <button type="submit">${esc(L('Add', 'Toevoegen'))}</button> <span id="spc-msg" class="muted"></span>
      </form></details>

    <h2>📍 ${esc(L('Passing points', 'Passeerpunten'))}</h2>
    <p class="muted">${esc(L(
      'A spot along a Belgian railway (a level crossing, your garden, a photo spot): see which trains pass and when, and optionally get a notification a few minutes before. The times are estimated from the timetable and live delays, so treat them as approximate.',
      'Een plek langs een Belgisch spoor (een overweg, je tuin, een fotoplek): zie welke treinen er wanneer passeren en krijg eventueel een paar minuten vooraf een melding. De tijden zijn geschat uit de dienstregeling en live vertragingen, dus bij benadering.'))}</p>
    <div id="spp-list"></div>
    <details class="sp-card" id="spp-add"><summary><b>＋ ${esc(L('Add a passing point', 'Passeerpunt toevoegen'))}</b></summary>
      <p class="muted">${esc(L('Click on the map, right on the track.', 'Klik op de kaart, precies op het spoor.'))}</p>
      <div id="spp-map" class="spp-map"></div>
      <form id="spp-form" class="sp-form">
        <label>${esc(L('Label', 'Label'))} <input id="spp-label" maxlength="60" placeholder="${esc(L('e.g. Level crossing', 'bv. Overweg'))}" /></label>
        <label>${esc(L('Notify', 'Melding'))} <input id="spp-lead" type="number" min="1" max="60" value="5" style="width:4em" /> ${esc(L('min before', 'min vooraf'))}</label>
        <label><input id="spp-notify" type="checkbox" /> ${esc(L('Notifications', 'Meldingen'))}</label>
        <span id="spp-pos" class="muted">—</span>
        <button type="submit">${esc(L('Add', 'Toevoegen'))}</button> <span id="spp-msg" class="muted"></span>
      </form></details></div>`;

  // ---- journeys
  async function loadJourneys() {
    if (current !== 'spoor-commute') return;
    let d;
    try { const r = await fetch('/api/spoor/commutes', { cache: 'no-store' }); d = r.ok ? await r.json() : { items: [] }; } catch { d = { items: [] }; }
    const items = d.items || [];
    const el = $('#spc-list');
    if (!items.length) { el.innerHTML = `<p class="muted">${esc(L('No journeys yet.', 'Nog geen trajecten.'))}</p>`; return; }
    const next = await Promise.all(items.map((c) => fetch(`/api/spoor/commutes/${encodeURIComponent(c.id)}/next`, { cache: 'no-store' })
      .then((r) => r.json()).catch((e) => ({ error: e.message }))));
    if (current !== 'spoor-commute') return;
    el.innerHTML = items.map((c, i) => {
      const n = next[i] || {};
      const conns = (n.connections || []).slice(0, 5);
      return `<div class="sp-card spc-card">
        <div class="sp-card-h"><b>${esc(c.label || `${c.from_name} → ${c.to_name}`)}</b>
          <span class="muted">${c.label ? `${esc(c.from_name)} → ${esc(c.to_name)} · ` : ''}${esc(daysText(c.days))} ${esc(c.start_time)}–${esc(c.end_time)}${c.notify ? ` · 🔔 +${esc(c.min_delay)} min, 🔁 < ${esc(c.min_transfer)} min` : ''}</span>
          <button type="button" data-delc="${esc(c.id)}" title="${esc(L('Remove', 'Verwijderen'))}">✕</button></div>
        ${n.error ? `<div class="sp-banner-inline">${esc(n.error)}</div>` : ''}
        ${conns.length ? `<table class="spb-table spc-table"><tbody>${conns.map(connRow).join('')}</tbody></table>` : n.error ? '' : `<p class="muted">${esc(L('No connections found.', 'Geen verbindingen gevonden.'))}</p>`}
        <div class="muted spb-src">${n.price ? `💶 ${esc(L('Single fare', 'Enkele reis'))}: ${esc(euro(n.price.cents2))} (${esc(L('2nd', '2e'))})${n.price.cents1 ? ` · ${esc(euro(n.price.cents1))} (${esc(L('1st', '1e'))})` : ''} · ` : ''}${esc(L('Source', 'Bron'))}: ${n.source === 'ns' ? 'NS' : n.source === 'transitous' ? '<a href="https://transitous.org" target="_blank" rel="noopener">Transitous</a> (MOTIS)' : 'iRail / NMBS'}</div></div>`;
    }).join('');
  }
  $('#spc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const from = byName($('#spc-from').value), to = byName($('#spc-to').value);
    if (!from || !to) { $('#spc-msg').textContent = L('Pick both stations from the list.', 'Kies beide stations uit de lijst.'); return; }
    let days = 0;
    for (const x of root.querySelectorAll('[data-day]')) if (x.checked) days |= 1 << Number(x.dataset.day);
    const body = { fromUic: from.uic, toUic: to.uic, label: $('#spc-label').value.trim(), days: days || 127,
      startTime: $('#spc-start').value, endTime: $('#spc-end').value, minDelay: $('#spc-delay').value, minTransfer: $('#spc-transfer').value, notify: $('#spc-notify').checked };
    const r = await fetch('/api/spoor/commutes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    $('#spc-msg').textContent = r?.ok ? '✓' : (d.error || L('Could not add.', 'Toevoegen mislukt.'));
    if (r?.ok) { $('#spc-from').value = ''; $('#spc-to').value = ''; $('#spc-label').value = ''; loadJourneys(); }
  });
  $('#spc-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-delc]'); if (!b) return;
    await fetch(`/api/spoor/commutes/${encodeURIComponent(b.dataset.delc)}`, { method: 'DELETE' }).catch(() => null);
    loadJourneys();
  });

  // ---- passing points
  let pick = null;
  async function loadSpots() {
    if (current !== 'spoor-commute') return;
    let d;
    try { const r = await fetch('/api/spoor/spots', { cache: 'no-store' }); d = r.ok ? await r.json() : { items: [], error: (await r.json().catch(() => ({}))).error }; } catch { d = { items: [] }; }
    if (current !== 'spoor-commute') return;
    const el = $('#spp-list');
    if (d.error) { el.innerHTML = `<div class="sp-banner-inline">${esc(d.error)}</div>`; return; }
    if (!d.items?.length) { el.innerHTML = `<p class="muted">${esc(L('No passing points yet.', 'Nog geen passeerpunten.'))}</p>`; return; }
    el.innerHTML = (d.loading ? `<p class="muted">${esc(L('Loading the Belgian timetable…', 'Belgische dienstregeling wordt geladen…'))}</p>` : '') + d.items.map((sp) => `
      <div class="sp-card spc-card">
        <div class="sp-card-h"><b>📍 ${esc(sp.label || L('Passing point', 'Passeerpunt'))}</b>
          <span class="muted">${esc(Number(sp.lat).toFixed(4))}, ${esc(Number(sp.lon).toFixed(4))}${sp.notify ? ` · 🔔 ${esc(sp.lead_min)} min ${esc(L('before', 'vooraf'))}` : ''}</span>
          <button type="button" data-dels="${esc(sp.id)}" title="${esc(L('Remove', 'Verwijderen'))}">✕</button></div>
        ${sp.onTrack === false ? `<div class="sp-banner-inline">${esc(L('This point is not within 250 m of a Belgian railway, so no trains are found. Remove it and click right on the track.', 'Dit punt ligt niet binnen 250 m van een Belgisch spoor, dus er worden geen treinen gevonden. Verwijder het en klik precies op het spoor.'))}</div>` : ''}
        ${(sp.passages || []).length ? `<table class="spb-table"><tbody>${sp.passages.map((p) => `<tr>
          <td class="spb-time">~${esc(hm(new Date(p.at * 1000).toISOString()))}${late(p.delayMin)}</td>
          <td><span class="sp-badge" style="--c:${/^(SPR|S\d*|L)$/.test(p.category) ? '#38bdf8' : '#ffc917'}">${esc(p.category || '?')}</span> ${esc(p.nr)}${p.stockType ? ` <span class="muted">${esc(p.stockType)}</span>` : ''}</td>
          <td>${esc(p.origin)} → <b>${esc(p.destination)}</b></td>
          <td class="muted">${esc(L('towards', 'richting'))} ${esc(p.towards)}${p.realtime ? ' · live' : ''}</td></tr>`).join('')}</tbody></table>`
          : sp.onTrack === false ? '' : `<p class="muted">${esc(L('No trains in the next hour.', 'Geen treinen in het komende uur.'))}</p>`}
      </div>`).join('');
  }
  $('#spp-add').addEventListener('toggle', () => {
    if (!$('#spp-add').open || pickMap) { pickMap?.invalidateSize(); return; }
    const Lf = window.L;
    pickMap = Lf.map('spp-map', { center: [50.85, 4.35], zoom: 8 });
    Lf.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap', maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(pickMap);
    Lf.tileLayer('https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png', { attribution: 'OpenRailwayMap', maxZoom: 19, opacity: 0.85, referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(pickMap);
    let marker = null;
    pickMap.on('click', (e) => {
      pick = { lat: Math.round(e.latlng.lat * 1e5) / 1e5, lon: Math.round(e.latlng.lng * 1e5) / 1e5 };
      if (marker) marker.setLatLng(e.latlng); else marker = Lf.marker(e.latlng).addTo(pickMap);
      $('#spp-pos').textContent = `${pick.lat}, ${pick.lon}`;
    });
  });
  $('#spp-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pick) { $('#spp-msg').textContent = L('Click a point on the map first.', 'Klik eerst een punt op de kaart.'); return; }
    const body = { ...pick, label: $('#spp-label').value.trim(), leadMin: $('#spp-lead').value, notify: $('#spp-notify').checked };
    const r = await fetch('/api/spoor/spots', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    $('#spp-msg').textContent = r?.ok ? '✓' : (d.error || L('Could not add.', 'Toevoegen mislukt.'));
    if (r?.ok) { $('#spp-label').value = ''; loadSpots(); }
  });
  $('#spp-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-dels]'); if (!b) return;
    await fetch(`/api/spoor/spots/${encodeURIComponent(b.dataset.dels)}`, { method: 'DELETE' }).catch(() => null);
    loadSpots();
  });
  loadJourneys();
  loadSpots();
  every(60000, () => { loadJourneys(); loadSpots(); });
}
