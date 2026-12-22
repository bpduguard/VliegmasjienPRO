# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

VliegmasjienPRO: a self-hosted ADS-B flight tracker (Node + Express backend, vanilla-JS Leaflet frontend) that reads a dump1090/readsb receiver and runs in Docker, mainly on a Raspberry Pi 5 (arm64). `README.md` lists the features and `SECURITY.md` maps the OWASP Top 10 to code.

## Commands

```bash
npm install
DUMP1090_URL=http://<receiver>:8080/data/aircraft.json npm start   # → http://localhost:8390
npm test                                  # node --test (runs test/*.test.js)
node --test test/geo.test.js              # one test file
node --test --test-name-pattern="haversine" test/geo.test.js   # matching tests only
for f in server/*.js server/*/*.js public/js/*.js public/js/*/*.js test/*.js; do node --check "$f"; done   # CI syntax check
```

- Node ≥ 22.13 is required: the app uses the built-in `node:sqlite`, so there are no native modules. There is no build step, bundler, linter or TypeScript; ES modules (`"type": "module"`) throughout.
- `DATA_DIR` defaults to `./data` outside Docker (`/data` in the container). Use a temp dir (`DATA_DIR=$(mktemp -d)`) to start from a clean state.
- CI (`.github/workflows/ci.yml`) runs on every push: `npm ci --omit=dev`, `node --check` on all JS, `node --test`, then a boot smoke test that waits for `GET /api/status` on port 8390.
- Tests use only `node:test` + `node:assert/strict` and import pure functions straight from `server/*.js`. Keep new testable logic in pure, exported functions.

## Releasing a change

Every user-visible change is a version bump. Keep these in sync:
1. `server/version.js` `VERSION` (the single source of truth; shown in Settings and `/api/status`, and used as a cache-buster for airline logos)
2. `package.json` `version`
3. A new `## x.y.z` section at the top of `CHANGELOG.md`, written for end users (bold lead phrase, then what changed). The app serves this file in-app via `/api/changelog`, and the Dockerfile copies it into the image.

Commit subjects follow the pattern `x.y.z: short summary` (or `Summary (x.y.z)`).

## Architecture

```
dump1090 aircraft.json (or SBS TCP :30003) ─► tracker (poll ~2s) ─► SSE /api/stream ─► browser
                                              ├─► SQLite in DATA_DIR (sightings, tracks, stats, alerts)
                                              ├─► zones / watchlist / military / emergency / detectors ─► notify
                                              └─► enrichment (plane-alert-db, adsbdb/hexdb routes, photos)
```

**Backend (`server/`)**
- `index.js` holds the Express app, every HTTP route, the SSE hub (`broadcast`) and startup wiring; there is no router split. Modules never import from `index.js`; it injects callbacks into them instead (`setTrackerBroadcast`, `setBroadcast` in `notify.js`).
- `tracker.js` is the core loop: fetches the primary + `extraSources` feeds (or `sbs.js` for BaseStation), merges by ICAO hex, keeps in-memory aircraft state and trails, writes sightings/tracks via `db.js`, runs zone/watchlist/military/emergency checks and the `detect.js` anomaly detectors, and broadcasts `snapshotDelta()` only while some SSE client wants aircraft.
- `db.js` holds all SQLite access (schema in `initDb`, parameterized statements only). Retention pruning is in `pruneOldData`; `historyRows` sort columns come from the fixed `HISTORY_SORT_KEYS` allowlist.
- `config.js`: config lives in `DATA_DIR/config.json`, deep-merged over `DEFAULTS`. **Env vars only seed the first run**; once saved, the file wins. `saveConfig(patch)` deep-merges a patch (with a prototype-pollution guard). `publicConfig()` is what the browser receives: every secret must be masked there (`'••••'` / `hasKey` booleans). Add new secrets to that mask.
- Feature modules are self-contained and each owns its external API calls and caching: `weather.js`, `skywatch.js` (on-device astronomy), `space.js`/`passes.js` (CelesTrak TLE + SGP4), `lookup.js` (look angles, overhead passes and Sun/Moon transits; called by the tracker after each poll), `sondes.js` (weather balloons from SondeHub), `webpush.js` (web push on `node:crypto`; keys and devices in `DATA_DIR/push.json`, push-service hosts allowlisted), `enrich.js`, `freq.js`, `webcams.js`, `airlinelogos.js`, `ai.js` (Anthropic or local Ollama), `mqtt.js`, `notify.js` (Pushover/Discord/Telegram/webhook/MQTT with cooldown + quiet hours), `backup.js`/`autobackup.js`, `feedmonitor.js`, `resmon.js`, `httpmetrics.js` (`/metrics`).
- `safeMode` (config flag) stops feed polling, DB writes and notifications, and blocks most APIs. New background work should respect `getConfig().safeMode`.

**Public vs authenticated split (security-critical).** Anonymous visitors get a public view that must never reveal the receiver's location. This is enforced **server-side**:
- Private routes use the `requireAuth` middleware; mixed routes branch on `authed(req)` (`server/auth.js`).
- Aircraft data for anonymous clients goes through `publicSnapshot()` in `index.js` (strips distances/receiver-derived fields), for both `/api/aircraft` and the SSE stream. Non-aircraft SSE events (alerts, etc.) go only to authed clients.
- Auth: scrypt password hash + HMAC session cookie (`vmauth`), optional TOTP, brute-force lockout, or `AUTH_MODE=proxy` (SSO header via `AUTH_PROXY_HEADER`). `TRUST_PROXY=1` makes the client IP come from `CF-Connecting-IP`/`X-Forwarded-For`.
- A strict CSP is set in `index.js` (`script-src 'self'`): no inline scripts or event handlers, no CDN scripts. Front-end libraries are served from `node_modules` under `/vendor/*`. Escape any third-party string with `esc()` before it goes into the DOM. User-supplied outbound URLs must be http/https-only with redirects disabled and a timeout (SSRF).

**App modes (VliegmasjienPRO / SpoormasjienPRO).** The app has modes, switched with the logo at the top left (`public/js/modes.js`, a classic script loaded before `app.js`; it also ticks the shared top-bar clock `#top-clock`). Flights (`vlieg`) is the default; trains (`spoor`, SpoormasjienPRO) is optional (`config.spoor.enabled`). Elements tagged `data-mode="…"` only show in those modes; untagged ones (Settings, login) are shared. Each extra mode is kept separable so it can become its own app later: its server code lives in its own folder (`server/spoor/`, mounted once with `mountSpoor(app, deps)`, routes under `/api/spoor/*`, an exception to the single-`index.js` rule), its client code in `public/js/spoor/` (ES modules lazily imported by `modes.js`, with their own `esc()` and strings; `labels.js` keeps the train labels from overlapping, `station.js`/`unitday.js`/`replay.js` are the station panel, a unit's day from the Depot and the replay bar), its CSS in `public/css/spoor.css`, and its settings save through its own endpoint. It never imports from the flight code; map tools both modes use (weather radar, measuring, the news ticker that shows both modes' events) live in `public/js/shared/maptools.js`. Train data is pull-based: fetched and cached only while a browser has the train map open, unless the owner turns on `spoor.track` (statistics + watchlist notifications), which polls in the background. In `server/spoor/`: `ns.js`/`irail.js` (API clients + pure normalizers; `ns.js` covers the NS Reisinformatie, Virtual Train, Spoorkaart and Places APIs with one key), `gtfs.js` (NMBS timetable download; the day index is built in `gtfs-worker.js`, a memory-capped worker thread, read with the small `zip.js` reader), `gtfsrt.js` (hand-written GTFS-Realtime decoder), `estimate.js` (Belgian positions between stops with an acceleration/braking profile, plus `passageTime`), `railgeo.js` (track geometry + a station graph, so trains and lines follow the track: Infrabel for Belgium, the NS Spoorkaart for the Netherlands via `buildNsRailGraph`, `borders.json` for the lines just abroad; `joinNetworks` makes them one network, `snapToTrack`/`walkTrack` put a GPS train on it), `harvest.js` (live Belgian and Dutch delays read from departure boards in turn), `nltrains.js` (what a Dutch GPS fix lacks: operator, stock, delay, place on the track), `operators.js` (operators + cached logos), `stockinfo.js` (facts per type of rolling stock), `depot.js` (the Depot: units seen, kept in `spoor.db`), `infrabel.js` (Infrabel track works + D-1 punctuality), `infra.js` (map layers and network statistics from Infrabel and ProRail open data, the slow ones cached on disk as `spoor-layer-*.json`; a `<name>-nl` layer is merged into `<name>` by the route), `transitous.js` (Transitous/MOTIS planner for cross-border journeys), `commute.js` (My journeys: iRail/NS route planner + alert rules), `passing.js` (passing-point times), `platforms.js` (which platform track a train stands on; the positions are in `platforms.json`, built by hand with `scripts/spoor-platforms.mjs` from ProRail, Infrabel and the NMBS timetable), `replay.js` (positions once a minute in `DATA_DIR/spoor-replay.db`, not in backups), `delaymap.js` (delays per stretch of track and hour: Infrabel D-1 rows for Belgium, tracked trains for the Netherlands), `photos.js` (Wikipedia type photos), `db.js` (its own `DATA_DIR/spoor.db`; the flight `db.js` is not used). The timetable and other `spoor-*` caches are left out of backups. Belgium and the Netherlands use the same train numbers for different trains: key trains by id (`be:535`, `nl:535`), never by number alone. To add a mode, add it to `MODES` in `modes.js` and follow the same layout.

**Frontend (`public/`)**: there is no framework and no build. `index.html` holds all tab/page markup (flight tabs that belong together sit in a `.nav-group` drop-down inside `#tabs`; select tabs with `#tabs button[data-tab]`, never `#tabs button`, which also matches the group buttons); `js/app.js` (~5.5k lines) is the whole client: Leaflet map, SSE consumer, the list, tabs (Statistics, Spotted, History, Weather, Sky Watch, Settings, Kiosk…), and smooth-motion dead reckoning. Newer flight pages and layers are ES modules in `js/flight/`, imported by `app.js` on first use (`hangar.js`, `looklive.js`, `balloons.js`, `push.js`). `js/invaders.js` is a standalone easter-egg game. `sw.js` is a network-first service worker that never intercepts `/api/*`; if you add a shell asset, add it to `SHELL` there.

## Deployment files

`Dockerfile` (node:24-alpine, port 8390, volume `/data`), `docker-compose.yml` (memory/CPU caps for the Pi, optional `cloudflared` profile), and `deploy/vliegmasjien.container` (a Podman Quadlet). `.env.example` documents the optional env vars, and the README "Configuration" table lists all of them.
