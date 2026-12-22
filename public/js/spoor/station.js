/* The station panel on the train map: which trains stand there now, the next
 * departures, disruptions and OV-fiets, without leaving the map. spoor.js opens it on a
 * click on a station and hands over what it needs. Third-party text goes through esc().
 */
import { esc } from '../shared/maptools.js';

const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);
const hm = (iso) => new Date(iso).toLocaleTimeString(nl() ? 'nl-NL' : undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const metres = (a, b) => { const k = Math.PI / 180; return 6371000 * Math.hypot((b.lon - a.lon) * k * Math.cos(a.lat * k), (b.lat - a.lat) * k); };

// Trains standing at a station: the estimate says so for Belgian trains; a train with
// GPS counts when it (almost) stands still within 350 m.
export function trainsAt(station, trains) {
  return [...trains].filter((t) => (t.source === 'gps' ? (t.speed ?? 99) < 5 && metres(station, { lat: t.glideLat ?? t.lat, lon: t.glideLon ?? t.lon }) < 350 : t.atStop === station.name));
}

export function createStationPanel({ el, trains, badge, onTrain, onBoard, onClose }) {
  let station = null, data = null, busy = false;
  // Only a train that is on the map can be opened. Both countries use the same numbers:
  // one from the other country counts only when it is near (a cross-border train).
  const idOf = (r) => {
    const all = trains(), own = data.source === 'ns' ? 'nl' : 'be', a = `${own}:${r.nr}`, b = `${own === 'nl' ? 'be' : 'nl'}:${r.nr}`;
    return all.has(a) ? a : all.has(b) && metres(station, all.get(b)) < 60000 ? b : null;
  };

  function draw() {
    if (!station) return;
    const here = trainsAt(station, trains().values()).sort((a, b) => (parseInt(a.atTrack, 10) || 99) - (parseInt(b.atTrack, 10) || 99));
    const deps = (data?.departures || []).slice(0, 10), fiets = (data?.ovfiets || []).filter((f) => f.bikes != null);
    el.innerHTML = `
      <div class="detail-head"><div><div class="sp-title">🚉 ${esc(station.name)}</div>${station.code ? `<div class="muted">${esc(station.code)}</div>` : ''}</div>
        <div class="detail-actions"><button type="button" data-st="board" title="${esc(L('Open the departures board', 'Open het vertrekbord'))}">🕐 ${esc(L('Board', 'Vertrekbord'))}</button><button type="button" data-st="close" title="${esc(L('Close', 'Sluiten'))}">✕</button></div></div>
      <section class="d-section"><h4>${esc(L('At the station now', 'Nu in het station'))} <span class="muted">${here.length}</span></h4>
        ${here.length ? here.map((t) => `<button type="button" class="sp-st-row" data-train="${esc(t.id)}">${badge(t)} <span class="sp-st-to">${esc(t.destination || '')}</span>${t.delayMin > 0 ? `<span class="sp-late">+${esc(t.delayMin)}</span>` : ''}<span class="sp-track" title="${esc(L('Track', 'Spoor'))}">${esc(t.atTrack || '')}</span></button>`).join('') : `<div class="muted">${esc(L('No trains.', 'Geen treinen.'))}</div>`}</section>
      <section class="d-section"><h4>${esc(L('Next departures', 'Eerstvolgende vertrekken'))}</h4>
        ${data?.error ? `<div class="sp-banner-inline">${esc(data.error)}</div>` : !data ? `<div class="muted">${esc(L('Loading…', 'Laden…'))}</div>` : deps.length ? deps.map((r) => {
    const id = idOf(r);
    return `<button type="button" class="sp-st-row${r.cancelled ? ' cancelled' : ''}"${id ? ` data-train="${esc(id)}"` : ' disabled'} title="${esc(id ? L('Show on the map', 'Toon op de kaart') : L('Not on the map yet', 'Nog niet op de kaart'))}">
          <span class="sp-st-t">${esc(hm(r.time))}${r.delayMin > 0 ? ` <b class="sp-late">+${esc(r.delayMin)}</b>` : ''}</span>${badge(r)}
          <span class="sp-st-to">${esc(r.destination)}${r.cancelled ? ` <b class="sp-late">${esc(L('cancelled', 'vervallen'))}</b>` : ''}</span>
          <span class="sp-track${r.trackChanged ? ' changed' : ''}" title="${esc(L('Track', 'Spoor'))}">${esc(r.track || '')}</span></button>`;
  }).join('') : `<div class="muted">${esc(L('No departures.', 'Geen vertrekken.'))}</div>`}</section>
      ${(data?.disruptions || []).map((x) => `<div class="sp-st-note">${x.planned ? '🛠' : '⚠️'} ${esc(x.title)}</div>`).join('')}
      ${fiets.map((f) => `<div class="sp-st-note">🚲 ${esc(f.name)}: <b>${esc(f.bikes)}</b></div>`).join('')}
      ${data && !data.error ? `<div class="muted sp-st-src">${esc(L('Source', 'Bron'))}: ${data.source === 'ns' ? 'NS' : 'iRail / NMBS'}</div>` : ''}`;
  }
  async function load() {
    const s = station;
    if (!s || busy === s.uic) return;
    busy = s.uic;
    const d = await fetch(`/api/spoor/board/${encodeURIComponent(s.uic)}`, { cache: 'no-store' }).then((r) => r.json()).catch((e) => ({ error: e.message }));
    if (busy === s.uic) busy = false;
    if (station !== s) return;
    if (d.error && data && !data.error) return; // keep the last good board
    data = d;
    draw();
  }
  el.addEventListener('click', (e) => {
    if (!station) return;
    const a = e.target.closest('[data-st]')?.dataset.st, t = e.target.closest('[data-train]')?.dataset.train;
    if (a === 'board') onBoard(station.uic);
    else if (a === 'close') onClose();
    else if (t) onTrain(t);
  });
  return {
    open(s) { station = s; data = null; el.scrollTop = 0; draw(); return load(); },
    close() { station = null; data = null; },
    refresh: load, draw, get station() { return station; }
  };
}
