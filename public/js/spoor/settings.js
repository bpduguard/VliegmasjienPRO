/* SpoormasjienPRO settings block on the shared Settings page. Rendered into
 * #spoor-settings by modes.js each time Settings opens. Saves through its own
 * endpoint (/api/spoor/settings), so the flight settings code doesn't need to
 * know about trains.
 */
const $ = (sel) => document.querySelector(sel);
const esc = (v) => (v == null ? '' : String(v).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
const L = (en, nlText) => (nl() ? nlText : en);

function sourceLine(name, s) {
  if (!s) return '';
  const ok = s.lastOk && !s.lastError;
  const when = s.lastOk ? new Date(s.lastOk).toLocaleTimeString() : '—';
  return `<li>${ok ? '✅' : s.lastError ? '⚠️' : '⏳'} <b>${esc(name)}</b> ${s.count ? `· ${esc(s.count)}` : ''}
    <span class="muted">${s.lastError ? esc(s.lastError) : `${L('last update', 'laatste update')} ${esc(when)}`}</span></li>`;
}

export async function render() {
  const box = $('#spoor-settings');
  if (!box) return;
  let s;
  try {
    const r = await fetch('/api/spoor/settings', { cache: 'no-store' });
    if (r.status === 401) { box.innerHTML = `<p class="muted">${L('Log in to change these settings.', 'Log in om deze instellingen te wijzigen.')}</p>`; return; }
    s = await r.json();
  } catch { box.innerHTML = '<p class="muted">—</p>'; return; }

  box.innerHTML = `
    <div class="settings-block">
      <h3>🚆 SpoormasjienPRO <span class="muted">(${L('train mode', 'treinmodus')})</span></h3>
      <p class="muted">${L(
        'A separate train mode next to the flight tracker: live trains in the Netherlands and Belgium on a railway map. Once on, switch modes with the logo at the top left.',
        'Een aparte treinmodus naast de vliegtuigtracker: live treinen in Nederland en België op een spoorkaart. Staat hij aan, dan wissel je van modus via het logo linksboven.')}</p>
      <div class="row wrap">
        <label><input type="checkbox" id="sp-s-enabled" ${s.enabled ? 'checked' : ''} /> ${L('Enable SpoormasjienPRO', 'SpoormasjienPRO inschakelen')}</label>
      </div>
      <p class="muted">${L('Dutch trains (live GPS) need a free key from the', 'Voor de Nederlandse treinen (live GPS) heb je een gratis key nodig van het')}
        <a href="https://apiportal.ns.nl/" target="_blank" rel="noopener">NS API Portal</a>
        (${L('subscribe to the product', 'abonneer je op het product')} <b>Ns-App</b>).
        ${L('Belgian stations come from', 'Belgische stations komen van')} <a href="https://docs.irail.be/" target="_blank" rel="noopener">iRail</a> ${L('and need no key.', 'en hebben geen key nodig.')}</p>
      <div class="row wrap">
        <label>NS API key <input id="sp-s-nskey" size="36" autocomplete="off"
          placeholder="${esc(s.hasNsKey ? L('key configured ✓ (enter to replace)', 'key ingesteld ✓ (typ om te vervangen)') : L('(needed for Dutch trains)', '(nodig voor Nederlandse treinen)'))}" /></label>
        ${s.hasNsKey ? `<button type="button" id="sp-s-clear">${L('Remove key', 'Key verwijderen')}</button>` : ''}
      </div>
      <div class="row wrap">
        <label>${L('Refresh trains every', 'Treinen verversen elke')} <input id="sp-s-poll" type="number" min="10" max="120" step="1" value="${esc(s.pollSec)}" style="width:5em" /> ${L('seconds', 'seconden')}</label>
      </div>
      <ul class="sp-sources">${sourceLine('NS', s.sources?.ns)}${sourceLine('iRail', s.sources?.irail)}</ul>
      <div class="row"><button type="button" id="sp-s-save">${L('Save', 'Opslaan')}</button> <span id="sp-s-saved" class="muted"></span></div>
    </div>`;

  const save = async (extra = {}) => {
    const body = {
      enabled: $('#sp-s-enabled').checked,
      pollSec: parseInt($('#sp-s-poll').value, 10) || 15,
      nsKey: $('#sp-s-nskey').value.trim(),
      ...extra
    };
    const r = await fetch('/api/spoor/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    $('#sp-s-saved').textContent = r?.ok ? `✓ ${L('saved', 'opgeslagen')}` : L('Could not save.', 'Opslaan mislukt.');
    await window.vmpModes?.refresh();
    if (r?.ok) setTimeout(render, 1200);
  };
  $('#sp-s-save').addEventListener('click', () => save());
  $('#sp-s-clear')?.addEventListener('click', () => save({ clearNsKey: true, nsKey: '' }));
}
