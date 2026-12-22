// Configuration management. Config lives in DATA_DIR/config.json so it survives
// container rebuilds. Environment variables override file values for secrets.
import fs from 'node:fs';
import path from 'node:path';
import { VERSION } from './version.js';

export const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

const DEFAULTS = {
  // Data source: 'json' fetches aircraft.json over HTTP (dump1090-fa / readsb /
  // tar1090 web server) — richest data. 'sbs' connects to the BaseStation TCP
  // output (beasthost port 30003) for setups that only expose the net ports.
  source: {
    mode: process.env.SOURCE_MODE || 'json',
    sbsHost: process.env.SBS_HOST || 'dump1090',
    sbsPort: parseInt(process.env.SBS_PORT, 10) || 30003
  },
  // Where to fetch aircraft.json from. dump1090-fa / readsb / tar1090 all serve this.
  dump1090Url: process.env.DUMP1090_URL || 'http://dump1090:8080/data/aircraft.json',
  // Extra aircraft.json feeds merged into the map alongside the primary source
  // (e.g. a second/mobile receiver). Each: { id, name, url, enabled }. Aircraft are
  // merged by ICAO hex; the range outline stays tied to the primary receiver only.
  extraSources: [],
  pollIntervalMs: 2000,
  // Receiver location (used as map center and for distance calculations).
  // Auto-detected from dump1090 receiver.json when possible.
  receiver: { lat: null, lon: null },
  // History / statistics retention in days (sightings + daily stats).
  retentionDays: 30,
  // Replay track-point retention in days. The tracks table is high-volume, so
  // it gets its own (shorter) retention than the sightings/stats.
  replayRetentionDays: 3,
  // Scheduled automatic backups (OFF by default). When on, a timestamped backup
  // ZIP is written to `dir` every `intervalHours`, keeping the newest `keep`.
  // Point `dir` at external storage (USB/NAS) — not the SD card.
  autoBackup: { enabled: false, intervalHours: 24, dir: '', keep: 7 },
  // Trail length per aircraft (number of recorded positions kept in memory).
  trailLength: 120,
  // Notifications
  pushover: { enabled: false, token: '', user: '', priority: 0 },
  discord: { enabled: false, webhookUrl: '' },
  // Telegram bot: message a chat via the Bot API (free; create a bot with @BotFather).
  telegram: { enabled: false, botToken: '', chatId: '' },
  // Generic outbound webhook: POST a JSON payload on every notification — works
  // with Home Assistant webhook triggers, n8n, Node-RED, your own endpoint, etc.
  webhookOut: { enabled: false, url: '' },
  // MQTT: publish each alert's JSON to a broker topic — for Home Assistant (MQTT
  // sensor), Node-RED, etc. Connects only when enabled; password is a secret.
  // `homeassistant` publishes a retained HA MQTT-discovery config so HA creates
  // the sensor automatically (no YAML needed).
  mqtt: { enabled: false, url: '', username: '', password: '', topic: 'vliegmasjienpro/alerts', qos: 0, retain: false, homeassistant: false },
  browserNotifications: { enabled: true },
  // Quiet hours: within this local-time window, still log + show in-app, but don't
  // send "loud" notifications (Pushover/Discord/Telegram/webhook/OS popups).
  notifyQuietHours: { enabled: false, start: '23:00', end: '07:00' },
  // Speak alerts aloud via the browser's text-to-speech (client-side; respects quiet hours).
  speakAlerts: false,
  // Self-monitoring: notify when the ADS-B feed stops (and when it recovers).
  // Only fires once the feed has been seen working, so it never false-alarms on a
  // fresh install or an unconfigured source.
  notifyFeedDown: true,
  feedDownMinutes: 3,
  // Prometheus metrics endpoint (GET /metrics). Off by default; when a token is
  // set it must be supplied via ?token= or an Authorization: Bearer header.
  metrics: { enabled: false, token: '' },
  // Cooldown so a plane circling a zone boundary doesn't spam (minutes).
  notifyCooldownMin: 15,
  // Zones: { id, name, lat, lon, radiusKm, notify: true, color }
  zones: [],
  // Watchlist: plane-alert-db compatible entries.
  // { icao, registration, operator, type, icaoType, group, tags:[], link, notify: true }
  watchlist: [],
  // Notify on any military / emergency aircraft regardless of watchlist.
  notifyMilitary: false,
  notifyEmergency: true,
  // Notify ~1h ahead when the ISS or Hubble makes a visible pass (dark sky) over
  // the receiver location.
  notifySatellitePasses: false,
  // Notify when extreme weather (heat, wind, heavy rain, storms…) is forecast
  // for today or tomorrow at the receiver location.
  notifyExtremeWeather: false,
  // Look up (server/lookup.js): announce an aircraft about to cross the Sun or Moon
  // (closer than maxSepDeg), or about to pass overhead (at least overheadMinEl° high).
  // heightM: height of the observer above sea level, for the angles.
  skyAlerts: { transits: false, overhead: false, overheadMinEl: 70, maxSepDeg: 1, heightM: 0 },
  // plane-alert-db source (same resource planefence/plane-alert uses)
  planeAlertDbUrl: 'https://raw.githubusercontent.com/sdr-enthusiasts/plane-alert-db/main/plane-alert-db.csv',
  planeAlertDbAutoRefreshHours: 168,
  // Weather overlay
  weather: {
    // RainViewer radar needs no key. OpenWeatherMap layers need a free API key.
    openWeatherMapKey: process.env.OWM_API_KEY || ''
  },
  // OpenAIP (controlled-airspace tile overlay) — needs a free API key.
  openAip: { apiKey: process.env.OPENAIP_API_KEY || '' },
  // Basemap tiles. CARTO now requires a free API key for their basemaps
  // (carto.com/basemaps/apikey). When set, tiles are proxied server-side so the
  // key stays private; without a key the app uses CARTO's public tiles directly.
  basemap: { cartoKey: process.env.CARTO_API_KEY || '' },
  // Airport webcams layer. windyKey enables dynamic discovery via the Windy
  // Webcams API (free key from api.windy.com). `custom` is a user-editable list of
  // known airport feeds — { icao, name, lat, lon, feeds:[{ title, embed }] } — that
  // works with no key; `embed` is an iframe URL (e.g. a YouTube live embed).
  webcams: { windyKey: process.env.WINDY_WEBCAMS_KEY || '', custom: [] },
  // SpoormasjienPRO: the train mode (server/spoor/). Off by default. nsKey is the
  // subscription key of the NS API Portal ("Ns-App" product: Virtual Train API +
  // Reisinformatie API); Belgian data comes from iRail and needs no key.
  // Belgian trains: positions estimated from the NMBS timetable (GTFS, beGtfsUrl;
  // the default is the open mirror iRail itself uses), corrected with live delays
  // from the official NMBS GTFS-Realtime feed when the owner has access (beRtUrl +
  // beRtKey). track: keep collecting in the background for statistics and
  // watchlist notifications, every trackSec, keeping keepDays of history.
  spoor: {
    enabled: false, nsKey: process.env.NS_API_KEY || '', pollSec: 15,
    beEnabled: true, beGtfsUrl: 'https://gtfs.flatturtle.cloud/sncb-nmbs/_latest/sncb-nmbs-gtfs.zip',
    beRtUrl: '', beRtKey: '',
    track: false, trackSec: 60, keepDays: 90,
    replayDays: 3, // days of train positions kept for the replay (0 = off)
    stockNew: false, stockOdd: false // notify about units never seen before / stock on an unusual line
  },
  // Sky Watch: light-pollution level at the receiver on the Bortle scale (1 = pristine
  // dark sky … 9 = inner city). Used to estimate what's visible for stargazing.
  skywatch: { bortle: 4 },
  // Optional AI assistant (opt-in, off by default). Local LLM via Ollama only, no key.
  // baseUrl is the Ollama endpoint (e.g. http://localhost:11434 or a LAN host).
  ai: { enabled: false, provider: 'ollama', model: 'llama3.1', baseUrl: 'http://localhost:11434' },
  // Airline logos on the map labels + detail panel. Keyed by the callsign's ICAO
  // prefix, from an open logo set (no API key). sourceUrl optionally overrides the
  // base URL (…/<ICAO>.png) if the default set ever moves. Off by default.
  airlineLogos: { enabled: false, sourceUrl: '' },
  // Datalink (ACARS / VDL2 / CPDLC) feed from dumpvdl2, acarsdec, dumphfdl or
  // acars_router — the decoders docker-acarshub uses. Off by default; the
  // Datalink tab and detail-panel section only appear once it's enabled AND has
  // an input. udpPorts: ports we listen on (decoders push JSON to us, e.g.
  // "5550,5555"); tcpTargets: "host:port" list we connect to (acars_router
  // serve ports, e.g. "acars_router:15555").
  datalink: { enabled: false, udpPorts: '', tcpTargets: '', retentionDays: 14 },
  // News ticker display: how many items show at once, and whether items auto-hide
  // after N seconds (0 = off). On/off itself is a per-browser Layers-menu toggle.
  ticker: { maxItems: 5, autoHideSec: 0 },
  // Kiosk display: seconds per slide + which scenes to rotate through.
  kiosk: { periodSec: 12, scenes: ['live', 'overhead', 'worldtime', 'today', 'catches', 'news'] },
  // Resource self-monitor: warn via notifications when free disk or memory get
  // tight, so you hear about it before a freeze. Fires only on the healthy→bad edge.
  resourceAlerts: { enabled: true, diskMinMB: 500, memMaxMB: 700, lagMaxMs: 1500 },
  // Detection & anomaly layer — anomaly detectors that run on the live
  // state-vector stream (no extra data source). Each can be toggled off.
  detections: {
    enabled: true,
    squawk: true,            // 7500/7600/7700 + NL 7000/0033, on transition
    orbit: true,             // loiter/orbit (police, medevac, ISR, survey)
    emergencyDescent: true,  // > 4000 fpm down above FL200, averaged over ≥ 60 s
    integrity: true,         // ADS-B spoofing / data-integrity checks
    rarity: true,            // first-time type/operator in your coverage
    survey: true,            // parallel-leg "mowing the lawn" survey/patrol grids
    goAround: true,          // low approach then climb-away near an airport
    military: true,          // aircraft on the adsb.lol/adsb.fi military fleet list
    notify: true,            // send notifications for detections (always shown in the Detections tab)
    confirmSeconds: 30,      // how long a pattern must persist before it's flagged (noise control)
    rarityMinTypes: 40       // warm-up: only flag rarity once this many types are known
  },
  // Military/state fleet feed — cross-references your traffic against the
  // pre-classified military endpoint (adsb.lol / adsb.fi). External source.
  militaryFeed: { enabled: true, url: process.env.MIL_FEED_URL || 'https://api.adsb.lol/v2/mil', refreshMin: 10 },
  // UI defaults
  // hourCycle: 'auto' (browser locale) | 'h23' (24-hour) | 'h12' (AM/PM).
  // smoothMotion: dead-reckon aircraft between updates so they glide instead of jump.
  ui: { darkMode: true, units: 'metric', hourCycle: 'auto', smoothMotion: true },
  // Safe mode: when true the app stops all processing (no feed polling, no DB
  // writes, no notifications) and blocks every API except login / settings /
  // backup, so a struggling device can focus on a clean backup. Persisted, so it
  // survives a restart; toggle it from Settings.
  safeMode: false
};

let config = null;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function deepMerge(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!extra || typeof extra !== 'object') return out;
  for (const [k, v] of Object.entries(extra)) {
    if (FORBIDDEN_KEYS.has(k)) continue; // guard against prototype pollution
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function loadConfig() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let fileCfg = {};
  try {
    fileCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    /* first run */
  }
  config = deepMerge(DEFAULTS, fileCfg);
  // Environment variables seed the *initial* defaults (see DEFAULTS above, which
  // read process.env). They must only apply on first run — once a value has been
  // saved through the UI it lives in config.json and the saved value wins. Applying
  // env on every load is what made the app "forget" a URL set in the UI after a
  // restart, because docker-compose always sets DUMP1090_URL (to its default).
  if (fileCfg.dump1090Url === undefined && process.env.DUMP1090_URL) config.dump1090Url = process.env.DUMP1090_URL;
  if (fileCfg.source?.mode === undefined && process.env.SOURCE_MODE) config.source.mode = process.env.SOURCE_MODE;
  if (fileCfg.source?.sbsHost === undefined && process.env.SBS_HOST) config.source.sbsHost = process.env.SBS_HOST;
  if (fileCfg.source?.sbsPort === undefined && process.env.SBS_PORT) config.source.sbsPort = parseInt(process.env.SBS_PORT, 10);
  if (fileCfg.weather?.openWeatherMapKey === undefined && process.env.OWM_API_KEY) {
    config.weather.openWeatherMapKey = process.env.OWM_API_KEY;
  }
  if (fileCfg.webcams?.windyKey === undefined && process.env.WINDY_WEBCAMS_KEY) {
    config.webcams.windyKey = process.env.WINDY_WEBCAMS_KEY;
  }
  if (fileCfg.spoor?.nsKey === undefined && process.env.NS_API_KEY) {
    config.spoor.nsKey = process.env.NS_API_KEY;
  }
  if (fileCfg.basemap?.cartoKey === undefined && process.env.CARTO_API_KEY) {
    config.basemap.cartoKey = process.env.CARTO_API_KEY;
  }
  // The assistant is Ollama-only now: drop a cloud provider / API key saved by an
  // older version (and persist that, so the old key does not linger on disk).
  if (migrateAiConfig(config.ai)) {
    try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2)); } catch { /* read-only: in-memory only */ }
  }
  return config;
}

// Force the AI config to the Ollama-only shape. Returns true when it changed anything.
export function migrateAiConfig(ai) {
  if (!ai || typeof ai !== 'object') return false;
  let changed = false;
  if ('apiKey' in ai) { delete ai.apiKey; changed = true; }
  if (ai.provider !== 'ollama') { ai.provider = 'ollama'; changed = true; }
  if (!ai.model || /^claude/i.test(ai.model)) { ai.model = 'llama3.1'; changed = true; }
  return changed;
}

export function getConfig() {
  if (!config) loadConfig();
  return config;
}

export function saveConfig(patch) {
  config = deepMerge(getConfig(), patch);
  migrateAiConfig(config.ai);
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
  return config;
}

// Config sent to the browser — secrets are masked, only presence is exposed.
export function publicConfig() {
  const c = getConfig();
  const { auth, ...rest } = c; // never expose the password hash / session secret
  return {
    ...rest,
    pushover: { ...c.pushover, token: c.pushover.token ? '••••' : '', user: c.pushover.user ? '••••' : '' },
    discord: { ...c.discord, webhookUrl: c.discord.webhookUrl ? '••••' : '' },
    telegram: { ...c.telegram, botToken: c.telegram?.botToken ? '••••' : '' },
    webhookOut: { ...c.webhookOut, url: c.webhookOut?.url ? '••••' : '' },
    mqtt: { ...c.mqtt, password: c.mqtt?.password ? '••••' : '' },
    weather: { hasOwmKey: !!c.weather.openWeatherMapKey },
    openAip: { hasKey: !!c.openAip?.apiKey },
    basemap: { hasKey: !!c.basemap?.cartoKey },
    webcams: { hasWindyKey: !!c.webcams?.windyKey },
    spoor: { enabled: !!c.spoor?.enabled, hasNsKey: !!c.spoor?.nsKey },
    metrics: { enabled: !!c.metrics?.enabled, hasToken: !!c.metrics?.token },
    ai: { enabled: !!c.ai?.enabled, provider: 'ollama', model: c.ai?.model || '', baseUrl: c.ai?.baseUrl || 'http://localhost:11434' },
    // v = app version, used by the client as a logo-URL cache-buster so a deploy
    // forces a refetch (a previously cached 404 for an airline never sticks).
    airlineLogos: { enabled: !!c.airlineLogos?.enabled, v: VERSION },
    datalink: {
      enabled: !!c.datalink?.enabled, udpPorts: String(c.datalink?.udpPorts ?? ''), tcpTargets: String(c.datalink?.tcpTargets ?? ''),
      retentionDays: Math.max(1, Math.min(365, parseInt(c.datalink?.retentionDays, 10) || 14)),
      // active = enabled AND at least one input: the client shows the feature only then
      active: !!c.datalink?.enabled && (/\d/.test(String(c.datalink?.udpPorts ?? '')) || /:\d/.test(String(c.datalink?.tcpTargets ?? '')))
    },
    ticker: { maxItems: Math.max(1, Math.min(10, c.ticker?.maxItems || 5)), autoHideSec: Math.max(0, c.ticker?.autoHideSec || 0) },
    kiosk: { periodSec: Math.max(3, Math.min(120, c.kiosk?.periodSec || 12)), scenes: Array.isArray(c.kiosk?.scenes) ? c.kiosk.scenes : ['live', 'overhead', 'worldtime', 'today', 'catches', 'news'] }
  };
}
