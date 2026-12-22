/* App modes: VliegmasjienPRO (flights, the default) and SpoormasjienPRO (trains).
 *
 * A mode is a separate, focused interface inside the same app: its own tabs and
 * page(s), sharing login, Settings and notifications. To add a mode (an
 * AutomasjienPRO one day), add an entry to MODES, tag its tab buttons and pages
 * with data-mode="<id>", and give it a module with show(tab)/hide().
 *
 * Elements tagged data-mode="a b" are only shown while one of those modes is
 * active; untagged elements (Settings, login…) are shared by every mode.
 * This file is a classic script so it runs before app.js wires the tabs.
 */
'use strict';
(() => {
  const MODES = [
    { id: 'vlieg', icon: '✈', name: 'Vliegmasjien', home: 'map', title: 'VliegmasjienPRO ✈ Flight Tracker' },
    {
      id: 'spoor', icon: '🚆', name: 'Spoormasjien', home: 'spoor', title: 'SpoormasjienPRO 🚆 Train Map',
      tabs: ['spoor', 'spoor-board', 'spoor-disruptions', 'spoor-depot', 'spoor-commute', 'spoor-watch', 'spoor-stats'],
      module: '/js/spoor/spoor.js', settings: '/js/spoor/settings.js', statusUrl: '/api/spoor/status'
    }
  ];
  const DEFAULT = 'vlieg';
  const STORE_KEY = 'vmp-mode';
  const byId = (id) => MODES.find((m) => m.id === id);
  const available = new Set([DEFAULT]);
  const loaded = new Map(); // mode id -> imported module
  let current = DEFAULT;

  const nl = () => { try { return localStorage.getItem('vmp-lang') === 'nl'; } catch { return false; } };
  const brandHtml = (m) => `<span class="mode-ico" aria-hidden="true">${m.icon}</span> <strong>${m.name}</strong>PRO`;

  function loadModule(m) {
    if (!m.module) return Promise.resolve(null);
    if (!loaded.has(m.id)) loaded.set(m.id, import(m.module).catch((e) => { console.error('[modes] load failed', m.id, e); loaded.delete(m.id); return null; }));
    return loaded.get(m.id);
  }

  function applyVisibility() {
    for (const el of document.querySelectorAll('[data-mode]')) {
      el.classList.toggle('mode-off', !el.dataset.mode.split(/\s+/).includes(current));
    }
  }

  function renderBrand() {
    const brand = document.getElementById('brand');
    if (!brand) return;
    const m = byId(current);
    if (available.size < 2) { brand.innerHTML = brandHtml(m); return; }
    brand.innerHTML = `<button type="button" id="mode-switch" class="mode-switch" aria-haspopup="menu" aria-expanded="false"
      title="${nl() ? 'Wissel van modus' : 'Switch mode'}">${brandHtml(m)} <span class="mode-caret" aria-hidden="true">▾</span></button>
      <div id="mode-menu" class="mode-menu hidden" role="menu">${MODES.filter((x) => available.has(x.id)).map((x) =>
        `<button type="button" role="menuitemradio" aria-checked="${x.id === current}" data-mode-pick="${x.id}" class="${x.id === current ? 'active' : ''}">${brandHtml(x)}</button>`).join('')}</div>`;
  }

  // Mode switch: show the mode's tabs, open its home tab, tell the rest of the app.
  async function setMode(id, { openHome = true } = {}) {
    if (!available.has(id)) id = DEFAULT;
    const prev = current;
    current = id;
    try { localStorage.setItem(STORE_KEY, id); } catch { /* private mode */ }
    document.body.dataset.mode = id;
    document.title = byId(id).title;
    applyVisibility();
    renderBrand();
    if (prev !== id) {
      const old = byId(prev);
      if (old.module) (await loadModule(old))?.hide?.();
      document.dispatchEvent(new CustomEvent('vmp:modechange', { detail: { mode: id, prev } }));
    }
    if (openHome) document.querySelector(`#tabs button[data-tab="${byId(id).home}"]`)?.click();
  }

  // Keep the active mode in step with the tab that opens: app code that jumps to
  // the flight map (a toast, a ticker item…) switches back to flight mode.
  document.addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-mode-pick]');
    if (pick) { document.getElementById('mode-menu')?.classList.add('hidden'); return setMode(pick.dataset.modePick); }
    if (e.target.closest('#mode-switch')) {
      const menu = document.getElementById('mode-menu');
      menu?.classList.toggle('hidden');
      e.target.closest('#mode-switch').setAttribute('aria-expanded', String(!menu?.classList.contains('hidden')));
      return;
    }
    if (!e.target.closest('#mode-menu')) document.getElementById('mode-menu')?.classList.add('hidden');
  });
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('#tabs button[data-tab]');
    if (!btn) return;
    const modes = (btn.dataset.mode || '').split(/\s+/).filter(Boolean);
    if (modes.length && !modes.includes(current)) await setMode(modes[0], { openHome: false });
    // tell mode modules whether their page is now on screen
    for (const m of MODES) {
      if (!m.module) continue;
      if ((m.tabs || [m.home]).includes(btn.dataset.tab)) (await loadModule(m))?.show?.(btn.dataset.tab);
      else if (loaded.has(m.id)) (await loadModule(m))?.hide?.();
    }
    // every mode's settings block renders on the shared Settings page, also while
    // the mode is still off (that is where it gets switched on)
    if (btn.dataset.tab === 'settings') {
      for (const m of MODES) if (m.settings) import(m.settings).then((s) => s.render?.()).catch(() => {});
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.getElementById('mode-menu')?.classList.add('hidden'); });

  // Which modes are switched on (server side). Re-checked after Settings saves.
  async function refreshAvailable() {
    for (const m of MODES) {
      if (!m.statusUrl) continue;
      try {
        const r = await fetch(m.statusUrl, { cache: 'no-store' });
        const s = r.ok ? await r.json() : null;
        if (s?.enabled) available.add(m.id); else available.delete(m.id);
      } catch { /* offline: keep what we had */ }
    }
  }

  window.vmpModes = {
    get current() { return current; },
    isFlight: () => current === DEFAULT,
    setMode,
    async refresh() {
      await refreshAvailable();
      if (!available.has(current)) await setMode(DEFAULT);
      else { applyVisibility(); renderBrand(); }
    }
  };

  // Clock in the top bar, shared by every mode: to compare with arrival,
  // departure and passing times. Browser time, like every time in the app.
  function tickClock() {
    const el = document.getElementById('top-clock');
    if (!el || document.hidden) return;
    const now = new Date();
    const two = (n) => String(n).padStart(2, '0');
    // seconds in their own span, so a narrow screen can leave them out (CSS)
    const html = `${two(now.getHours())}:${two(now.getMinutes())}<span class="tc-s">:${two(now.getSeconds())}</span>`;
    if (el.innerHTML !== html) { el.innerHTML = html; el.dateTime = now.toISOString(); }
  }
  tickClock();
  // start on a whole second so the seconds change in step with the real clock
  setTimeout(() => { tickClock(); setInterval(tickClock, 1000); }, 1000 - (Date.now() % 1000));
  document.addEventListener('visibilitychange', tickClock);

  // Start in flight mode (no flash of the train UI), then restore the saved or
  // linked (#spoor) mode once we know it is switched on.
  document.body.dataset.mode = DEFAULT;
  applyVisibility();
  const wanted = (location.hash.replace('#', '') && byId(location.hash.replace('#', '')) ? location.hash.replace('#', '') : null)
    || (() => { try { return localStorage.getItem(STORE_KEY); } catch { return null; } })();
  refreshAvailable().then(() => {
    renderBrand();
    if (wanted && wanted !== DEFAULT && available.has(wanted)) {
      // wait for app.js to wire up the tabs before opening the mode's page
      const go = () => setMode(wanted);
      if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
    }
  });
})();
