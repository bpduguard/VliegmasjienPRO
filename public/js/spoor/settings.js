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
      <h4>🇳🇱 ${L('Netherlands', 'Nederland')}</h4>
      <p class="muted">${L('Dutch trains (live GPS) need a free key from the', 'Voor de Nederlandse treinen (live GPS) heb je een gratis key nodig van het')}
        <a href="https://apiportal.ns.nl/" target="_blank" rel="noopener">NS API Portal</a>
        (${L('subscribe to the product', 'abonneer je op het product')} <b>Ns-App</b>).
      </p>
      <div class="row wrap">
        <label>NS API key <input id="sp-s-nskey" size="36" autocomplete="off"
          placeholder="${esc(s.hasNsKey ? L('key configured ✓ (enter to replace)', 'key ingesteld ✓ (typ om te vervangen)') : L('(needed for Dutch trains)', '(nodig voor Nederlandse treinen)'))}" /></label>
        ${s.hasNsKey ? `<button type="button" id="sp-s-clear">${L('Remove key', 'Key verwijderen')}</button>` : ''}
      </div>
      <div class="row wrap">
        <label>${L('Refresh trains every', 'Treinen verversen elke')} <input id="sp-s-poll" type="number" min="10" max="120" step="1" value="${esc(s.pollSec)}" style="width:5em" /> ${L('seconds', 'seconden')}</label>
      </div>
      <h4>🇧🇪 ${L('Belgium', 'België')}</h4>
      <p class="muted">${L(
        'Belgian trains have no public GPS feed. Their position is estimated from the NMBS timetable (downloaded once a day, about 8 MB), and corrected with live delays when you add the official NMBS realtime feed (request access via the',
        'Belgische treinen hebben geen openbare GPS-feed. Hun positie wordt geschat uit de NMBS-dienstregeling (één keer per dag gedownload, ongeveer 8 MB), en gecorrigeerd met live vertragingen als je de officiële NMBS-realtimefeed toevoegt (toegang aanvragen via de')}
        <a href="https://www.belgiantrain.be/en/3rd-party-services/mobility-service-providers/public-data" target="_blank" rel="noopener">NMBS public data</a>).
        ${L('Journeys, rolling stock, departures and disruptions come from', 'Ritten, materieel, vertrekken en storingen komen van')} <a href="https://docs.irail.be/" target="_blank" rel="noopener">iRail</a>.
        ${L('The trains follow the track thanks to the track geometry from', 'De treinen volgen het spoor dankzij de spoorgeometrie van')} <a href="https://opendata.infrabel.be/" target="_blank" rel="noopener">Infrabel open data</a> (CC0).</p>
      <div class="row wrap"><label><input type="checkbox" id="sp-s-be" ${s.beEnabled ? 'checked' : ''} /> ${L('Show Belgian trains', 'Belgische treinen tonen')}</label></div>
      <div class="row wrap"><label>${L('Timetable (GTFS zip)', 'Dienstregeling (GTFS-zip)')} <input id="sp-s-begtfs" size="60" value="${esc(s.beGtfsUrl)}" /></label></div>
      <div class="row wrap"><label>${L('Realtime feed URL (GTFS-RT)', 'Realtime-feed-URL (GTFS-RT)')} <input id="sp-s-bert" size="60" value="${esc(s.beRtUrl)}" placeholder="${esc(L('(optional, from NMBS)', '(optioneel, van NMBS)'))}" /></label></div>
      <div class="row wrap"><label>${L('Realtime key', 'Realtime-key')} <input id="sp-s-bertkey" size="36" autocomplete="off" placeholder="${esc(s.hasBeRtKey ? L('key configured ✓ (enter to replace)', 'key ingesteld ✓ (typ om te vervangen)') : L('(if the feed needs one)', '(als de feed er een vraagt)'))}" /></label>
        ${s.hasBeRtKey ? `<button type="button" id="sp-s-clearrt">${L('Remove key', 'Key verwijderen')}</button>` : ''}</div>
      ${s.timetable ? `<p class="muted">${L('Timetable', 'Dienstregeling')}: ${s.timetable.ready ? `${esc(s.timetable.runs)} ${L('runs', 'ritten')} (${esc((s.timetable.dates || []).join(' + '))})` : s.timetable.building ? L('loading…', 'laden…') : '—'}${s.timetable.lastError ? ` · ⚠️ ${esc(s.timetable.lastError)}` : ''}</p>` : ''}
      <h4>📊 ${L('Statistics & notifications', 'Statistieken & meldingen')}</h4>
      <div class="row wrap"><label><input type="checkbox" id="sp-s-track" ${s.track ? 'checked' : ''} /> ${L('Keep track in the background (needed for statistics and watchlist notifications)', 'Op de achtergrond bijhouden (nodig voor statistieken en watchlist-meldingen)')}</label></div>
      <div class="row wrap">
        <label>${L('every', 'elke')} <input id="sp-s-tracksec" type="number" min="30" max="600" value="${esc(s.trackSec)}" style="width:5em" /> ${L('seconds', 'seconden')}</label>
        <label>${L('keep', 'bewaar')} <input id="sp-s-keep" type="number" min="1" max="730" value="${esc(s.keepDays)}" style="width:5em" /> ${L('days', 'dagen')}</label>
      </div>
      <div class="row wrap"><label>⏮ ${L('Keep train positions for the replay', 'Treinposities bewaren om terug te spelen')} <input id="sp-s-replay" type="number" min="0" max="31" value="${esc(s.replayDays)}" style="width:5em" /> ${L('days (0 = off; up to about 5 MB per day, not in backups)', 'dagen (0 = uit; tot ongeveer 5 MB per dag, niet in back-ups)')}</label></div>
      <div class="row wrap">
        <label><input type="checkbox" id="sp-s-stocknew" ${s.stockNew ? 'checked' : ''} /> ${L('Notify me about rolling stock never seen before', 'Melding bij materieel dat nog nooit gezien is')}</label>
        <label><input type="checkbox" id="sp-s-stockodd" ${s.stockOdd ? 'checked' : ''} /> ${L('Notify me about a type on an unusual line', 'Melding bij een type op een ongewone lijn')}</label>
      </div>
      <p class="muted">${L('In the first week everything is new, so nothing is reported then. A line needs at least 20 trains on 5 earlier days before a type can be unusual on it.', 'In de eerste week is alles nieuw, dus dan komen er geen meldingen. Van een lijn moeten eerst minstens 20 treinen op 5 eerdere dagen bekend zijn voordat een type er ongewoon kan zijn.')}</p>
      <p class="muted">${L('With background tracking on, the NS API is called every interval, also when nobody looks at the map. It also keeps filling the Depot (all rolling stock seen, with composition and latest runs).', 'Met achtergrond-tracking aan wordt de NS API elke interval aangeroepen, ook als niemand naar de kaart kijkt. Zo vult ook het Depot zich de hele dag door (al het geziene materieel, met samenstelling en laatste ritten).')}</p>
      <ul class="sp-sources">${sourceLine('NS', s.sources?.ns)}${sourceLine('iRail', s.sources?.irail)}${sourceLine(L('BE timetable', 'BE dienstregeling'), s.sources?.be)}${s.hasBeRt ? sourceLine('NMBS realtime', s.sources?.beRt) : ''}${s.track ? sourceLine(L('Infrabel tracks', 'Infrabel-sporen'), { lastOk: s.track.fetchedAt, lastError: s.track.lastError, count: s.track.sections ? `${s.track.sections} ${L('sections', 'secties')}, ${s.track.linked} ${L('stations linked', 'stations gekoppeld')}` : 0 }) : ''}${s.trackNl ? sourceLine(L('NS track map', 'NS-spoorkaart'), { lastOk: s.trackNl.fetchedAt, lastError: s.trackNl.lastError, count: s.trackNl.sections ? `${s.trackNl.sections} ${L('sections', 'secties')}, ${s.trackNl.linked} ${L('stations linked', 'stations gekoppeld')}` : 0 }) : ''}${s.sources?.harvest?.lastOk ? sourceLine(L('Delays from departure boards', 'Vertragingen uit vertrekborden'), { ...s.sources.harvest, count: `${s.sources.harvest.count} ${L('trains', 'treinen')}` }) : ''}${s.sources?.punctuality?.lastOk || s.sources?.punctuality?.lastError ? sourceLine(L('Infrabel punctuality (yesterday)', 'Infrabel-stiptheid (gisteren)'), { ...s.sources.punctuality, count: `${s.sources.punctuality.count} ${L('trains', 'treinen')}` }) : ''}</ul>
      <p class="muted">${L(
        'Without the official NMBS realtime feed, Belgian delays are read from the departure boards of the 30 busiest stations, one board every 30 seconds, only while the map is open or a background feature needs them. Dutch delays and destinations come the same way from the 40 busiest NS stations, one board every 20 seconds.',
        'Zonder de officiële NMBS-realtimefeed worden Belgische vertragingen gelezen uit de vertrekborden van de 30 drukste stations, één bord per 30 seconden, alleen terwijl de kaart open is of een achtergrondfunctie ze nodig heeft. Nederlandse vertragingen en bestemmingen komen op dezelfde manier van de 40 drukste NS-stations, één bord per 20 seconden.')}</p>
      <div class="row"><button type="button" id="sp-s-save">${L('Save', 'Opslaan')}</button> <span id="sp-s-saved" class="muted"></span></div>
    </div>`;

  const save = async (extra = {}) => {
    const body = {
      enabled: $('#sp-s-enabled').checked,
      pollSec: parseInt($('#sp-s-poll').value, 10) || 15,
      nsKey: $('#sp-s-nskey').value.trim(),
      beEnabled: $('#sp-s-be').checked,
      beGtfsUrl: $('#sp-s-begtfs').value.trim(),
      beRtUrl: $('#sp-s-bert').value.trim(),
      beRtKey: $('#sp-s-bertkey').value.trim(),
      track: $('#sp-s-track').checked,
      trackSec: parseInt($('#sp-s-tracksec').value, 10) || 60,
      keepDays: parseInt($('#sp-s-keep').value, 10) || 90,
      replayDays: Math.max(0, parseInt($('#sp-s-replay').value, 10) || 0),
      stockNew: $('#sp-s-stocknew').checked,
      stockOdd: $('#sp-s-stockodd').checked,
      ...extra
    };
    const r = await fetch('/api/spoor/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    $('#sp-s-saved').textContent = r?.ok ? `✓ ${L('saved', 'opgeslagen')}` : L('Could not save.', 'Opslaan mislukt.');
    await window.vmpModes?.refresh();
    if (r?.ok) setTimeout(render, 1200);
  };
  $('#sp-s-save').addEventListener('click', () => save());
  $('#sp-s-clear')?.addEventListener('click', () => save({ clearNsKey: true, nsKey: '' }));
  $('#sp-s-clearrt')?.addEventListener('click', () => save({ clearBeRtKey: true, beRtKey: '' }));
}
