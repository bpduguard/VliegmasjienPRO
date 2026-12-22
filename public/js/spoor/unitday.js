/* One unit of rolling stock on one day: every train it ran drawn on the map, in order,
 * with a list in the side panel. Opened from the Depot. */
import { esc } from '../shared/maptools.js';

const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);
const hm = (ms) => new Date(ms).toLocaleTimeString(nl() ? 'nl-NL' : undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const COLORS = ['#f59e0b', '#38bdf8', '#a78bfa', '#22c55e', '#f43f5e', '#e879f9', '#a3e635', '#fb923c'];
export const runColor = (i) => COLORS[i % COLORS.length];

export async function showUnitDay({ map, layer, el, key, day }) {
  const Lf = window.L;
  // keep the route clear of the train list and this panel (desktop)
  const wide = map.getSize().x > 760, fit = { paddingTopLeft: [wide ? 300 : 30, wide ? 170 : map.getSize().y * 0.38], paddingBottomRight: [wide ? 410 : 30, wide ? 40 : map.getSize().y * 0.42] };
  layer.clearLayers();
  const head = (title, sub) => `<div class="detail-head"><div><div class="sp-title">${title}</div><div class="muted">${sub}</div></div><div class="detail-actions"><button type="button" id="sp-close" title="${esc(L('Close', 'Sluiten'))}">✕</button></div></div>`;
  el.innerHTML = head('🏭', esc(L('Loading…', 'Laden…')));
  const d = await fetch(`/api/spoor/depot/day?key=${encodeURIComponent(key)}&day=${encodeURIComponent(day)}`, { cache: 'no-store' }).then((r) => r.json()).catch((e) => ({ error: e.message }));
  return () => { // drawn by the caller, once it knows the panel is still wanted
    const date = new Date(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8)).toLocaleDateString(nl() ? 'nl-NL' : undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    if (d.error || !d.items) { el.innerHTML = head('🏭', esc(d.error || '—')); return; }
    const lines = d.items.map((r, i) => {
      if (!r.shape) return null;
      const c = runColor(i), tip = `${esc(r.category)} ${esc(r.nr)}: ${esc(r.origin || '?')} → ${esc(r.destination || '?')}`;
      const line = Lf.polyline(r.shape, { pane: 'sp-route', color: c, weight: 5, opacity: 0.85, dashArray: r.exact ? null : '8 6' }).bindTooltip(tip, { sticky: true }).addTo(layer);
      const s = r.stops[0], n = d.items.slice(0, i).filter((q) => q.stops[0] && q.stops[0].name === s.name).length; // several runs from one station: numbers side by side
      Lf.marker([s.lat, s.lon], { pane: 'sp-points', interactive: false, icon: Lf.divIcon({ className: 'sp-km-icon', html: `<span class="sp-run-nr" style="--c:${c};--n:${n}">${i + 1}</span>`, iconSize: [0, 0] }) }).addTo(layer);
      return line;
    });
    const drawn = lines.filter(Boolean);
    if (drawn.length) map.fitBounds(Lf.featureGroup(drawn).getBounds(), { ...fit, maxZoom: 12 });
    el.innerHTML = `${head(`🏭 ${esc(d.name)} ${esc(d.unit || '')}`, `${esc(date)} · ${esc(L(`${d.items.length} trains`, `${d.items.length} ritten`))}`)}
      <ol class="sp-runs">${d.items.map((r, i) => `<li><button type="button" class="sp-st-row" data-run="${i}"><span class="sp-run-nr" style="--c:${runColor(i)}">${i + 1}</span>
        <span class="sp-st-t">${esc(r.dep ? hm(r.dep) : `~${hm(r.ts)}`)}</span><span class="sp-st-to"><b>${esc(r.category)} ${esc(r.nr)}</b><br>${esc(r.origin || '?')} → ${esc(r.destination || '?')}</span>${r.arr ? `<span class="muted">${esc(hm(r.arr))}</span>` : ''}</button></li>`).join('')}</ol>
      ${d.items.length ? '' : `<p class="muted">${esc(L('No trains recorded on this day.', 'Geen ritten bekend op deze dag.'))}</p>`}
      <p class="muted">${esc(L('Only trains the app looked up while it was watching. ~ is when the unit was seen on the train; the other times come from the timetable. A unit can run only part of the route shown.', 'Alleen ritten die de app heeft opgezocht terwijl hij meekeek. ~ is het moment waarop het stel op die trein gezien is; de andere tijden komen uit de dienstregeling. Een stel kan ook maar een deel van de getoonde route rijden.'))}
        ${d.items.some((r) => !r.exact) ? esc(L('Dashed: route by today’s timetable, or straight from start to end.', 'Gestreept: route volgens de dienstregeling van vandaag, of rechtstreeks van begin naar eind.')) : ''}</p>`;
    el.onclick = (e) => {
      const b = e.target.closest('[data-run]');
      const line = b && lines[Number(b.dataset.run)];
      if (!line) return;
      for (const x of drawn) x.setStyle({ opacity: x === line ? 1 : 0.25 });
      line.bringToFront();
      map.fitBounds(line.getBounds(), { ...fit, maxZoom: 13 });
    };
  };
}
