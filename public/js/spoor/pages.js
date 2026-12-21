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
}
export function hide() {
  current = null;
  clearInterval(timer);
}
const every = (ms, fn) => { clearInterval(timer); timer = setInterval(() => { if (!document.hidden) fn(); }, ms); };

// ------------------------------------------------------------------ departures board
async function board() {
  const root = $('#tab-spoor-board');
  const list = await getStations();
  let uic = '';
  try { uic = localStorage.getItem(BOARD_KEY) || ''; } catch { /* */ }
  if (!list.some((s) => s.uic === uic)) uic = list.find((s) => /^Utrecht Centraal|^Antwerpen-Centraal/.test(s.name))?.uic || list[0]?.uic || '';
  const nameOf = (u) => list.find((s) => s.uic === u)?.name || '';
  root.innerHTML = `
    <div class="page sp-page">
      <div class="sp-board-tools">
        <input id="spb-station" list="spb-stations" value="${esc(nameOf(uic))}" placeholder="${esc(L('Station…', 'Station…'))}" autocomplete="off" />
        <datalist id="spb-stations">${list.map((s) => `<option value="${esc(s.name)}">${esc(s.country)}</option>`).join('')}</datalist>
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
  $('#spb-full').addEventListener('click', () => {
    const el = $('#spb-board');
    if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen?.().catch(() => {});
  });
  async function load() {
    if (!uic || current !== 'spoor-board') return;
    const el = $('#spb-board');
    let d;
    try { d = await (await fetch(`/api/spoor/board/${encodeURIComponent(uic)}`, { cache: 'no-store' })).json(); } catch (e) { d = { error: e.message }; }
    if (current !== 'spoor-board') return;
    const rows = d.departures || [];
    el.innerHTML = `
      <div class="spb-head"><span class="spb-title">🚉 ${esc(d.name || nameOf(uic))}</span><span class="spb-clock" id="spb-clock">${esc(hm(new Date().toISOString()))}</span></div>
      ${d.error ? `<div class="sp-banner-inline">${esc(d.error)}</div>` : ''}
      <table class="spb-table">
        <thead><tr><th>${esc(L('Time', 'Tijd'))}</th><th>${esc(L('Destination', 'Bestemming'))}</th><th>${esc(L('Train', 'Trein'))}</th><th>${esc(L('Track', 'Spoor'))}</th></tr></thead>
        <tbody>${rows.length ? rows.slice(0, 20).map((r) => `
          <tr class="${r.cancelled ? 'cancelled' : ''}">
            <td class="spb-time">${esc(hm(r.time))}${r.delayMin > 0 ? ` <span class="sp-late">+${esc(r.delayMin)}</span>` : ''}</td>
            <td><b>${esc(r.destination)}</b>${r.cancelled ? ` <span class="sp-late">${esc(L('cancelled', 'vervallen'))}</span>` : ''}${r.via ? `<div class="muted">via ${esc(r.via)}</div>` : ''}</td>
            <td><span class="sp-badge" style="--c:${/^(SPR|S\d*|L)$/.test(r.category) ? '#38bdf8' : '#ffc917'}">${esc(r.category || '?')}</span> ${esc(r.nr)}</td>
            <td class="spb-track${r.trackChanged ? ' changed' : ''}">${esc(r.track || '')}</td>
          </tr>`).join('') : `<tr><td colspan="4" class="muted">${esc(L('No departures.', 'Geen vertrekken.'))}</td></tr>`}</tbody>
      </table>
      <div class="muted spb-src">${esc(L('Source', 'Bron'))}: ${d.source === 'ns' ? 'NS' : 'iRail / NMBS'}</div>`;
  }
  load();
  every(30000, load);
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
    $('#spd-list').innerHTML = section('NL', 'nl') + section('BE', 'be');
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
      </select>
      <input id="spw-value" required maxlength="60" placeholder="3456 / EUR / Amsterdam" />
      <input id="spw-label" maxlength="80" placeholder="${esc(L('Label (optional)', 'Label (optioneel)'))}" />
      <label>${esc(L('Late alert from', 'Vertragingsmelding vanaf'))} <input id="spw-delay" type="number" min="1" max="600" style="width:5em" /> min</label>
      <button type="submit">${esc(L('Add', 'Toevoegen'))}</button>
      <span id="spw-msg" class="muted"></span>
    </form>
    <div id="spw-list"></div></div>`;
  async function load() {
    let d;
    try { const r = await fetch('/api/spoor/watchlist'); d = r.ok ? await r.json() : { items: [], error: r.status }; } catch { d = { items: [] }; }
    $('#spw-warn').innerHTML = d.tracking ? '' : `<div class="sp-banner-inline">${esc(L(
      'Background tracking is off, so no notifications are sent. Switch it on in Settings → SpoormasjienPRO.',
      'Achtergrond-tracking staat uit, dus er gaan geen meldingen uit. Zet hem aan in Settings → SpoormasjienPRO.'))}</div>`;
    const kindName = { nr: L('Train', 'Trein'), category: L('Category', 'Categorie'), route: L('Route', 'Route') };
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
  $('#spw-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    await fetch(`/api/spoor/watchlist/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }).catch(() => null);
    load();
  });
  load();
}

// ------------------------------------------------------------------ statistics
async function statistics() {
  const root = $('#tab-spoor-stats');
  root.innerHTML = `<div class="page sp-page">
    <h2>📊 ${esc(L('Train statistics', 'Treinstatistieken'))}
      <select id="sps-days"><option value="7">7 ${esc(L('days', 'dagen'))}</option><option value="14" selected>14 ${esc(L('days', 'dagen'))}</option><option value="30">30 ${esc(L('days', 'dagen'))}</option><option value="90">90 ${esc(L('days', 'dagen'))}</option></select></h2>
    <div id="sps-body" class="muted">${esc(L('Loading…', 'Laden…'))}</div></div>`;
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
        <thead><tr><th>${esc(L('Day', 'Dag'))}</th><th>🇳🇱 NL</th><th>🇧🇪 BE</th><th></th><th title="${esc(L('Share of Belgian trains with a known delay that stayed under 5 minutes late', 'Aandeel Belgische treinen met bekende vertraging dat minder dan 5 minuten te laat bleef'))}">${esc(L('BE on time', 'BE op tijd'))}</th><th>${esc(L('BE avg delay', 'BE gem. vertraging'))}</th></tr></thead>
        <tbody>${days.map((day) => { const n = get(day, 'NL'), b = get(day, 'BE'); return `<tr>
          <td>${esc(fmtDay(day))}</td><td>${esc(n.trains || 0)}</td><td>${esc(b.trains || 0)}</td>
          <td class="sps-bars">${bar(n.trains, 'nl')}${bar(b.trains, 'be')}</td>
          <td>${esc(pct(b))}</td><td>${b.avgDelay != null ? `${esc(b.avgDelay)} min` : '—'}</td></tr>`; }).join('')}</tbody></table>`
        : `<p class="muted">${esc(L('No data yet.', 'Nog geen gegevens.'))}</p>`}
      <h3>${esc(L('By category', 'Per categorie'))}</h3>
      <table class="sps-table"><thead><tr><th></th><th>${esc(L('Category', 'Categorie'))}</th><th>${esc(L('Trains', 'Treinen'))}</th><th>${esc(L('Avg delay', 'Gem. vertraging'))}</th></tr></thead>
        <tbody>${d.perCategory.map((r) => `<tr><td>${esc(r.country)}</td><td>${esc(r.category || '?')}</td><td>${esc(r.trains)}</td><td>${r.avgDelay != null ? `${esc(r.avgDelay)} min` : '—'}</td></tr>`).join('')}</tbody></table>
      <h3>${esc(L('Most delayed today', 'Meeste vertraging vandaag'))}</h3>
      ${d.worst.length ? `<table class="sps-table"><tbody>${d.worst.map((r) => `<tr><td>${esc(r.category)} ${esc(r.nr)}</td><td>${esc(r.origin || '')} → ${esc(r.destination || '')}</td><td class="sp-late">+${esc(r.maxDelay)} min</td></tr>`).join('')}</tbody></table>`
        : `<p class="muted">${esc(L('No delays known today.', 'Geen vertragingen bekend vandaag.'))}</p>`}
      <p class="muted">${esc(L(
        'Dutch trains: counts only (the NS position feed has no delays). Belgian delays are known for trains covered by the NMBS realtime feed, or opened on the map.',
        'Nederlandse treinen: alleen aantallen (de NS-positiefeed geeft geen vertraging). Belgische vertragingen zijn bekend voor treinen uit de NMBS-realtimefeed, of die op de kaart zijn geopend.'))}</p>`;
  }
  $('#sps-days').addEventListener('change', load);
  load();
}
