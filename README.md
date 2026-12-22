# ✈ VliegmasjienPRO

A fancy, self-hosted flight tracker for your **dump1090 / readsb** receiver — like tar1090, but with
zones, notifications, statistics, weather radar, replay, arrivals-by-airport and live **ISS / Hubble**
tracking. Designed to run in Docker on a **Raspberry Pi 5** (arm64) next to your existing dump1090
container.

## Features

- 🔐 **Public / private split**: a password-protected **authenticated** view with everything, and a
  **public** view (Map / Statistics / Spotted) that hides the receiver location and any
  location-revealing feature (receiver marker, distance rings, range outline, heatmap, distances,
  receiver weather). Set the password in *Settings* on first run; the public map shows a footer noting
  it's a self-hosted receiver map. The server strips receiver coordinates/distances from public API
  responses, not just the UI. Optional **TOTP 2FA** (Google Authenticator / Authy) and **brute-force
  login throttling** (escalating lockout). Hardened against the **OWASP Top 10** — strict CSP, HTML
  escaping, security headers, prototype-pollution & SSRF guards, scrypt password + HMAC sessions
  (see [SECURITY.md](SECURITY.md))

- 📡 **Multiple receivers** — merge extra `aircraft.json` feeds (a second or mobile Pi) into one map;
  aircraft are combined by ICAO address and tagged with which receivers saw them, each with live health.
  The range outline stays tied to your primary receiver
- 📨 **Datalink (ACARS / VDL2 / CPDLC)** — optional: feed it the JSON from **dumpvdl2**, **acarsdec**,
  **vdlm2dec**, **dumphfdl** or **acars_router** (the decoders docker-acarshub uses) and get a searchable
  **Datalink** tab plus the latest messages in the aircraft panel, linked to planes on the map by ICAO
  address (or registration for plain ACARS). Owner-only; hidden entirely until configured
- 💾 **Backup & restore** — download a ZIP with the whole database, settings and reference data, and
  restore selected parts of it (settings / history / replay / reference) later, live and without a restart.
  Optional **scheduled automatic backups** (off by default) write timestamped ZIPs to a folder you choose
  (point it at a USB stick / NAS), keeping the newest N. A read-only **System health** panel in Settings
  shows uptime, memory, database size, feed status and the last backup
- 🗺 **Live map** (Leaflet, dark & light) with rotating plane icons, labels, and **follow mode**,
  plus **🎯 Auto-follow** — automatically centres on and shows details of the newest aircraft, holding
  each for at least 10 s before switching to a newer arrival. Clicking an aircraft shows its **full
  trail** (kept until it leaves the map), with **signal gaps drawn as dashed connectors**
- 🧭 **Map tools**: a **📏 measure** tool (click to measure distance + bearing) and a **🌓 day/night**
  terminator overlay, both from the **Layers** menu
- 📱 **Installable (PWA)** — add it to your phone's home screen for a full-screen, app-like experience;
  a conservative (network-first) service worker keeps the shell available offline without ever serving
  stale data. Pairs with the **phone-friendly view** toggle (📱 next to the status LED)
- 📊 **Live data** per aircraft: altitude, ground speed, vertical rate, track, squawk, signal, distance…
  plus a compact **altitude-profile sparkline** (climb/cruise/descent, coloured by altitude) in the
  detail panel, and an optional **🎧 Listen on LiveATC** link in the frequencies popup. Alerts can also
  be **spoken aloud** (browser text-to-speech, opt-in, respects quiet hours).
- 🌦 **Weather overlay** you can toggle: rain radar via RainViewer (no API key needed) + optional
  OpenWeatherMap cloud layer
- ⛅ **Weather tab** (authenticated) combining every source for the receiver location into one view:
  **current conditions** and a **7-day + hourly forecast** from Open-Meteo (national weather-service
  models), the **nearest observed METAR** from aviationweather.gov as a ground-truth cross-check, a
  **live animated rain-radar** mini-map, **extreme-condition warnings** (heat, wind, heavy rain,
  storms, snow, UV) with an optional notification when severe weather is forecast for today/tomorrow,
  and an **Activities** card scoring how good today is for drone flying, biking, star gazing and BBQ
  (0–100 with the best time today)
- 🔭 **Sky Watch tab** (authenticated) — a stargazing forecast for your location: a 0–100 observing
  score for tonight and the next few nights (real astronomical-darkness window, cloud cover, Moon
  phase/brightness, your Bortle light-pollution class), plus the **best objects to see tonight** —
  Moon, planets and deep-sky objects that are above the horizon during darkness, each with where and
  when to look, magnitude, and a naked-eye/binoculars/telescope hint. Sun/Moon/planet positions are
  computed on-device (no external astronomy API)
- 👀 **Look up** — the aircraft panel tells where to look ("SW · 40° high"), and Sky Watch shows the sky above
  you with the aircraft in it now and predicts which one is about to cross the **Sun or the Moon** (up to
  2½ minutes ahead). Optional notifications for that and for aircraft passing overhead. All computed on-device
- 🏭 **Hangar** (authenticated) — your permanent collection per aircraft type and airline: photo, number of
  aircraft, visits, first/last seen and the rarest types. Not affected by the history retention
- 🎈 **Weather balloons** overlay — live radiosondes from [SondeHub](https://sondehub.org) (open data, no key)
  with altitude, flown track and, once falling, an estimate of the landing spot
- 📍 **Zones**: circles with a radius in km. Get notified when an aircraft *enters* a zone, and see an
  **estimated time of entry** for approaching aircraft
- 🔔 **Notifications**: **Pushover**, **Discord webhooks**, **Telegram**, a generic **outbound webhook**
  (JSON POST — works with Home Assistant, n8n, Node-RED…), **MQTT** (publishes each alert's JSON to a
  broker topic, with optional **Home Assistant auto-discovery** so HA creates the sensor for you; `mqtts://` for TLS), **browser notifications** and **web push** (straight to a phone or computer, also when the app is
  closed; needs https, and on an iPhone the app on the home screen) — with a
  configurable cooldown and optional **quiet hours** (alerts are still logged &amp; shown in-app, just not
  "loud") so you don't get spammed. Each alert is detailed: type/operator, registration,
  squawk, altitude (with climb/descent), speed, **heading + compass**, route when known, distance, the
  aircraft's **estimated location** (nearest village/town/city, e.g. *📍 near Aarschot, Belgium*,
  reverse-geocoded via OpenStreetMap Nominatim — free, no key), its **coordinates** and a **map link**.
  **Self-monitoring** can also alert you when the **receiver feed goes offline** (and when it recovers)
- 🛰 **Spotted** tab: a log of plane-alert-db aircraft your receiver has actually seen (operator, type,
  category, tags, route, how often/when, closest approach) — filterable by today / past week / past month,
  sortable, and paginated (choose page size + step through pages)
- ⭐ **Watchlist** based on the same resource **planefence / plane-alert** uses
  ([plane-alert-db](https://github.com/sdr-enthusiasts/plane-alert-db)): search the database, add
  aircraft by ICAO hex / registration / callsign, or import any plane-alert-db–format CSV
- 🛫 **Routes**: origin & destination airports + airline (via adsbdb.com), distance flown / to go and a
  computed **ETA at destination**; "tracked since" shows when you first picked up the flight
- 🧮 **Filters**: airlines / military / private / business / emergency, plus a free-text airline filter.
  **Military** is detected even without readsb `dbFlags` — from military ICAO address blocks, air-force
  callsign prefixes (GAF, BAF, RCH, CTM, NATO…) and military-only type designators
- 📈 **Statistics** with a configurable retention period: aircraft per day, top types, top airlines,
  categories, **records** (highest/fastest/closest/farthest) and **busiest weekday/hour** trends, and **top destination / departure airports** — and a per-aircraft **sighting history**
  ("seen before") when you click a plane. Click any date in that history to **replay the recorded
  flight path** for that session on the map (back as far as the replay-retention window). Trails —
  live and historical — are **coloured by altitude** with a legend, and a historical track has a
  **time scrubber** to read time / altitude / speed at any point along it. The Statistics tab also has
  **⬇ Export CSV** (sighting history for the selected period) and **⬇ Tracks (GeoJSON)** (the recorded
  flight paths as a GeoJSON FeatureCollection, one LineString per aircraft with altitude) — for
  Excel/Grafana/QGIS/etc.
  Settings shows the **on-disk size of the retained log** and a **Purge log now** button to clear it
  and reclaim the space
- 🌡 **Current-weather widget** in the top bar (temperature, wind, humidity, rain) for the receiver's
  location, via Open-Meteo — no API key
- 📓 **Personal logbook** — mark any aircraft as a **favourite** (⭐ shown in the live list) and keep a
  free-text **note** per aircraft, straight from its detail panel (saved automatically)
- 📷 **Aircraft photos** via planespotters.net
- 🎨 **Reception-source colours**: aircraft-list rows are tinted by how the position was received
  (ADS-B, ADS-R, TIS-B, MLAT, Mode-S, ADS-C) — see the on-map Legend
- ⏪ **Replay**: pick a day and replay the recorded traffic on the map at 1×–600× speed, with a
  scrubber and play/pause
- 📡 **Range outline** overlay — your receiver's *actual* coverage shape (farthest aircraft seen per
  bearing), accumulated over time and persisted; resettable in Settings
- 🛬 **Arrivals** overlay — groups tracked aircraft by their destination airport and shows, per airport,
  a table of inbound flights with arrival time, time-to-go, the flight, and its departure airport
- 📷 **Webcams** overlay — nearby live webcam feeds; click a marker to play the feed inside the app,
  with a switcher when a spot has several. Auto-discovered cams (optional **Windy Webcams API**, free
  key) are labelled by their own name with the nearest airport as context, and an **Airports only**
  toggle narrows to cams at/near a field; add your own airport feeds via `config.webcams.custom`
- 🛬 **Arrivals board** (own tab) — a live airport-style FIDS: every inbound flight sorted by ETA with
  from/to airports, arrival time + live countdown, distance flown vs. still to go, a progress bar, and a
  live status (En route / Descending / Approaching / Landing); filter by destination, click a row to
  find it on the map
- 🛰 **Anomaly detection** — detectors that run on the live ADS-B stream (no extra data
  source): **squawk watch** (7500/7600/7700 + NL 7000/0033, on transition), **loiter/orbit** detection,
  **emergency descent**, **ADS-B integrity/spoofing** checks (impossible kinematics, reserved ICAO
  blocks, NIC collapse, speed/position mismatch), **rarity scoring** (first-time type/operator in
  your coverage — permanent, all-time memory), **survey/patrol-grid** detection (parallel-leg "mowing the lawn"),
  **go-around / missed-approach** detection, and a **military fleet feed** (cross-references adsb.lol/
  adsb.fi's military list). Surfaced in a dedicated **Detections** tab and the normal alert pipeline
- 🛰 **Aerospace** overlay — live **ISS** and **Hubble** tracking with ground tracks, propagated with
  satellite.js (SGP4) from **CelesTrak** TLEs. Optional **visible-pass notifications** alert you ~1h
  before the ISS/Hubble makes a pass visible from your location (dark sky), with the time and
  rise/set direction
- 🔥 **Heatmap** overlay (tar1090-style) — a density map of where aircraft have flown over a selectable
  time window (1h–3 days), built from the recorded position log
- 🛫 **Airspace** overlay — controlled airspace (CTR/TMA/CTA/classes) from **OpenAIP** (free API key);
  and 🌬 **Aviation weather (METAR)** overlay — colour-coded station markers by flight category
  (VFR/MVFR/IFR/LIFR) with decoded wind/visibility/altimeter, from **aviationweather.gov** (no key)
- ⊚ **Distance rings** overlay (10/25/50/100/200/400 km around the receiver) and 🏳 **country flags**
  per aircraft in the list (from the ICAO address). The app **version** is shown in Settings
  (see [CHANGELOG.md](CHANGELOG.md))
- 📻 **Communication-frequencies layer**: a toggleable map overlay showing airport radio frequencies
  (tower, ground, approach, ATIS…) for airports near your view, from the public-domain
  [OurAirports](https://ourairports.com/data/) dataset — downloaded once, then served locally and offline
- 🚆 **SpoormasjienPRO train mode** (optional, off by default): a second, separate mode next to the flight
  tracker, switched with the logo at the top left. A railway map (OpenRailwayMap) with the stations of the
  Netherlands and Belgium; live Dutch trains from the NS API (GPS position, speed, heading); Belgian trains
  estimated from the NMBS timetable and drawn along the track, pulling away and braking at stations
  (Infrabel open data; corrected by live delays read from the departure boards, or by the NMBS realtime
  feed); a filter bar like the flight map's (intercity, sprinter/stopping, peak-hour, international,
  delayed; country; search) and a **Layers** menu: disruptions, a delay glow, Infrabel works up to 90 days
  ahead, OV-fiets bikes, level crossings and kilometre posts (NL + BE), one choice of track colours (type of
  line, maximum speed, electrification, signalling, number of tracks, ETCS), the weather radar, distance measuring and the
  news ticker, which shows the flight and the train events together; operator logos on the trains; a list coloured by train type or by
  delay;
  per train its origin, destination, stops, times, delays, platforms, rolling stock, a type photo, where it
  is on its journey (stops passed, next stop and when); for Dutch trains also the trainsets with their
  facilities, seats per class and the expected crowding per stop (NS Virtual Train), for Belgian trains
  their punctuality over the last days (Infrabel). Its route, disruptions and track works follow the track
  on the map (NS Spoorkaart, Infrabel), with a bar for NS calamities. The **Depot** lists every unit of
  rolling stock seen, with its composition, builder, year, seats, photo or drawing and latest runs, marks
  new ones, shows how much of each fleet you have spotted, lists special sightings (new units, a type on an
  unusual line; optional notifications) and draws a unit's day on the map. Clicking a station shows the
  trains standing there (each drawn on its own platform track) and the next departures; **Replay** plays back past days; a **delay map** colours the
  track by how late trains run, per time of day. Also a departures and arrivals board
  per station (with a full-screen kiosk view, for Dutch stations the disruptions there and the OV-fiets
  bikes available, for Belgian stations the platform heights), current disruptions, the Belgian network
  today (punctuality per hour, causes of delay, major incidents; Infrabel), and — when logged in — **My
  journeys** (your regular trips with the next connections, the NS fare, cross-border trips via
  Transitous, and notifications for cancellations, delays, platform changes and changes of trains at risk),
  **passing points** (which Belgian trains pass a spot and when, with an optional alarm), a train watchlist
  (numbers, categories, routes, rolling stock, or a one-click "special trains" preset) with notifications,
  and daily train statistics. Dutch trains need a free NS API key (Settings → SpoormasjienPRO); Belgium
  needs no key
- 🚨 Optional alerts for **any military** aircraft and **emergency squawks** (7500/7600/7700)

## Quick start (Raspberry Pi 5 / Docker)

```bash
git clone https://github.com/bpduguard/VliegmasjienPRO.git
cd VliegmasjienPRO

# point it at your dump1090 (adjust IP/port to your setup):
export DUMP1090_URL=http://192.168.1.50:8080/data/aircraft.json

docker compose up -d --build
```

Open **http://\<your-pi\>:8390** — done. The receiver location is auto-detected from dump1090's
`receiver.json` when available (you can set it manually in *Settings*).

> **Where is my aircraft.json?** dump1090-fa: `http://<host>:8080/data/aircraft.json` ·
> readsb/tar1090 setups often serve it at `http://<host>/tar1090/data/aircraft.json`.
> Any URL that returns the standard `aircraft.json` works.

### No web server? Use the beasthost ports (SBS)

If your dump1090/readsb container only exposes the network ports (the ones other trackers use as a
"beasthost"), VliegmasjienPRO can connect to the **SBS/BaseStation output on port 30003** directly:

```bash
export SOURCE_MODE=sbs SBS_HOST=192.168.1.50 SBS_PORT=30003
docker compose up -d --build
```

(or switch the data source in *Settings → Receiver*). Port reference for a typical receiver:

| Port | Protocol | Supported |
|---|---|---|
| 30003 | SBS / BaseStation text (decoded) | ✅ use this one |
| 30005 | Beast binary (raw Mode-S) | ❌ binary feed for feeders — use 30003 or aircraft.json |
| 30105 / 30205 | MLAT results | ❌ feeder plumbing |
| 30978 / 30987 | UAT / dump978 (978 MHz, US) | ❌ |

Note: the SBS feed carries positions, altitude, speed, callsign and squawk, but not the extra fields
the JSON source has (registration/type hints, military dbFlags, signal strength) — plane-alert-db
enrichment still fills in most of that. With SBS, set the receiver location manually in Settings
(there is no `receiver.json` to auto-detect from).

If dump1090 runs as a container on the same Docker network, uncomment the `networks` section in
`docker-compose.yml` and use the container name in `DUMP1090_URL`.

## First-run checklist

1. **Settings → plane-alert-db → Refresh database now** — downloads the same CSV planefence/plane-alert
   uses (~tens of thousands of interesting aircraft) for enrichment, categories and watchlist search.
2. **Settings → Notifications** — add your Pushover token/user key and/or Discord webhook URL, then hit
   *Send test notification*. Optionally tick **"Notify ~1h before a visible ISS / Hubble pass"** to get
   alerted before the station/telescope is overhead on a dark, clear evening.
3. **Zones** — add a zone (use *Use map center* for coordinates), pick a radius in km.
4. **Watchlist** — search the plane-alert-db ("police", "A400", a registration…) and click *+ watch*,
   or import a CSV in plane-alert-db format.
5. Allow **browser notifications** when the browser asks (or via Settings).

## Updating

```bash
cd VliegmasjienPRO
git pull
docker compose up -d --build
```

Your configuration, watchlist, zones and statistics live in the `vliegmasjien-data` Docker volume and
survive updates and rebuilds.

## Running on Podman

The image is a plain OCI image (`node:24-alpine`, no native modules — just a Node app and a `/data`
volume), so it runs on **Podman** too, rootless or rootful.

**Compose** — the existing `docker-compose.yml` works largely unchanged:

```bash
podman compose up -d --build      # Podman 4.1+ (uses a compose provider)
# or the standalone tool:
podman-compose up -d --build
```

**Or run it directly:**

```bash
podman build -t vliegmasjien-pro .
podman volume create vliegmasjien-data
podman run -d --name vliegmasjien-pro \
  -p 8390:8390 \
  -v vliegmasjien-data:/data \
  -e DUMP1090_URL=http://192.168.1.50:8080/data/aircraft.json \
  --memory 768m --memory-swap 768m --cpus 2 \
  --restart unless-stopped \
  vliegmasjien-pro
```

**Start on boot (the one real difference from Docker).** Podman has no always-running daemon, so
`--restart unless-stopped` alone does **not** bring the container back after a reboot. The clean way is a
systemd **Quadlet** unit — a ready-to-use one is in [`deploy/vliegmasjien.container`](deploy/vliegmasjien.container):

```bash
podman build -t vliegmasjien-pro .      # build the image once
# rootless, per-user:
mkdir -p ~/.config/containers/systemd
cp deploy/vliegmasjien.container ~/.config/containers/systemd/
loginctl enable-linger "$USER"          # let the service run without you logged in
systemctl --user daemon-reload
systemctl --user start vliegmasjien
systemctl --user status vliegmasjien
```

Edit the `DUMP1090_URL` (and other env) in the unit first. It runs the image you built above, keeps data in
a named volume, applies the same memory/CPU limits, uses the image's built-in healthcheck, and logs to
journald (`journalctl --user -u vliegmasjien -f`). After a `git pull`, rebuild and restart with
`podman build -t vliegmasjien-pro . && systemctl --user restart vliegmasjien`.

**Notes for a Raspberry Pi (rootless):**

- The `--memory` limit needs cgroups v2 with the memory controller delegated to your user, **plus** the
  same `cgroup_enable=memory cgroup_memory=1` in `/boot/firmware/cmdline.txt` that Docker needs (otherwise
  the limit is silently ignored). See **Stability & Raspberry Pi tips** below.
- Port 8390 is above 1024, so rootless port binding works without extra setup.
- Podman logs to journald by default (it rotates itself); the `json-file` rotation in the compose file maps
  onto Podman's log driver and is also fine.

## Configuration

Everything can be configured in the web UI (*Settings* tab). Environment variables only **seed the
first run** — once you save a value in Settings it lives in the data volume and is what's used on every
later start, so the app never "forgets" a URL you set in the UI:

| Variable | Purpose |
|---|---|
| `DUMP1090_URL` | Initial URL of `aircraft.json` (default source) |
| `SOURCE_MODE` | `json` (default) or `sbs` for BaseStation TCP |
| `SBS_HOST` / `SBS_PORT` | Beasthost address + SBS port (default 30003) when `SOURCE_MODE=sbs` |
| `OWM_API_KEY` | Optional OpenWeatherMap key for the cloud layer (rain radar needs no key) |
| `OPENAIP_API_KEY` | Optional OpenAIP key for the controlled-airspace layer |
| `NS_API_KEY` | Optional NS API Portal key (product *Ns-App*) for the Dutch trains in SpoormasjienPRO; subscribe it to the Spoorkaart, Places and Virtual Train APIs as well for the track, OV-fiets and composition/crowding |
| `CARTO_API_KEY` | Optional [CARTO Basemaps](https://carto.com/basemaps/apikey/) key for the dark map tiles (kept server-side; tiles are proxied) |
| `PORT` | HTTP port (default 8390) |
| `DATA_DIR` | Data directory (default `/data` in Docker) |
| `TRUST_PROXY` | Set to `1` behind a reverse proxy / Cloudflare Tunnel so rate-limiting and logging use the real client IP (`CF-Connecting-IP` / `X-Forwarded-For`) instead of the proxy's address |
| `AUTH_MODE` | `password` (default) or `proxy` — let an SSO reverse proxy (Authelia, Authentik, oauth2-proxy…) handle login instead of the built-in password. See [Single sign-on via a reverse proxy](#single-sign-on-via-a-reverse-proxy) |
| `AUTH_PROXY_HEADER` | With `AUTH_MODE=proxy`: header the proxy sets to the signed-in user (e.g. `Remote-User`). Requests without it get the public view. Unset = trust every request |

> **Changing a URL later:** because the saved value wins, editing the env var after the first run has no
> effect — change it in *Settings → Receiver* instead (or delete `config.json` from the data volume to
> re-seed from the environment).

### Exposing it with a Cloudflare Tunnel (recommended for remote access)

A Cloudflare Tunnel (`cloudflared`) is the recommended way to reach it from outside your LAN — you get
HTTPS at Cloudflare's edge while the app stays on loopback. Point the tunnel at the app's HTTP port:

```yaml
# ~/.cloudflared/config.yml
ingress:
  - hostname: adsb.example.com
    service: http://localhost:8390
  - service: http_status:404
```

- **Set `TRUST_PROXY=1`** so the app reads the real client IP (`CF-Connecting-IP`) for brute-force
  lockouts and logs; otherwise every request looks like it comes from the tunnel.
- The session cookie automatically becomes **Secure** and **HSTS** is sent (the app detects HTTPS from
  `X-Forwarded-Proto`), so logins/2FA are protected — while plain HTTP on the LAN keeps working.
- **Live updates use Server-Sent Events.** They work through the tunnel; the app sends a keep-alive
  ping every 25 s so the stream isn't dropped as idle. Don't put a "Cache Everything" rule on `/api/*`.
- In the Cloudflare dashboard for this hostname, **disable Rocket Loader, Auto Minify (JS) and Email
  Obfuscation** — they inject/rewrite inline scripts, which the strict `script-src 'self'` CSP blocks
  (it would break the page). Everything else (Bot Fight Mode, WAF, Cloudflare Access for an extra auth
  layer) is fine.

### Single sign-on via a reverse proxy

If the app sits behind an SSO proxy such as **Authelia**, you can skip the built-in password and trust the
proxy instead:

```bash
AUTH_MODE=proxy
AUTH_PROXY_HEADER=Remote-User   # recommended — the header your SSO proxy sets
TRUST_PROXY=1
```

- The built-in password, login/logout and 2FA endpoints are **disabled**; Settings shows *Signed in via SSO*.
- With `AUTH_PROXY_HEADER` set, only requests carrying a non-empty user header get full access; anything else
  gets the public view. With Caddy + Authelia, the standard `forward_auth` snippet already passes it:

  ```caddy
  forward_auth authelia:9091 {
      uri /api/authz/forward-auth
      copy_headers Remote-User Remote-Groups Remote-Email Remote-Name
  }
  ```

- ⚠ **Only enable this when the app's port is reachable exclusively through the proxy** (firewall it, or bind
  it to the proxy's network). Anyone who can reach the port directly can send that header themselves.

## External services used

| Service | Used for | Key needed |
|---|---|---|
| [CARTO](https://carto.com/basemaps/) | dark basemap tiles | free key |
| [plane-alert-db](https://github.com/sdr-enthusiasts/plane-alert-db) | watchlist data, categories, operator/type enrichment | no |
| [adsbdb.com](https://www.adsbdb.com) | callsign → route (origin/destination, airline) | no |
| [hexdb.io](https://hexdb.io) | second callsign → route source (cross-checked with adsbdb) | no |
| [planespotters.net](https://www.planespotters.net) | aircraft photos | no |
| [OurAirports](https://ourairports.com/data/) | airport communication frequencies (map layer) | no |
| [Open-Meteo](https://open-meteo.com) | current weather, forecast (Weather tab) & cloud cover (Sky Watch) | no |
| [RainViewer](https://www.rainviewer.com) | rain radar overlay | no |
| [OpenWeatherMap](https://openweathermap.org) | extra cloud layer (optional) | free key |
| [CelesTrak](https://celestrak.org) | orbital elements (TLEs) for the ISS/Hubble (Aerospace layer) | no |
| [Nominatim](https://nominatim.openstreetmap.org) | reverse geocode aircraft location in notifications | no |
| [OpenAIP](https://www.openaip.net) | controlled-airspace tile overlay (Airspace layer) | free key |
| [aviationweather.gov](https://aviationweather.gov) | METARs for the aviation-weather layer | no |
| [NS API Portal](https://apiportal.ns.nl) | Dutch trains: live positions, stations, journeys, boards, disruptions, fares, composition and crowding, track geometry, OV-fiets; departure boards read in turn for live delays (SpoormasjienPRO) | free key |
| [iRail](https://docs.irail.be) | Belgian stations, journeys, rolling stock, departure boards (also read in turn for live delays), route planner for My journeys, and disruptions (SpoormasjienPRO) | no |
| NMBS/SNCB GTFS (public data) | Belgian timetable for estimated train positions (SpoormasjienPRO); by default from the mirror iRail uses, `gtfs.flatturtle.cloud`; the address can be changed in Settings | no |
| [Infrabel open data](https://opendata.infrabel.be) | Belgian track geometry, so estimated trains follow the track; planned track works; yesterday's punctuality per train; today's punctuality, causes of delay and major incidents; level crossings, electrification, ETCS, kilometre posts and platform heights (SpoormasjienPRO); CC0 | no |
| [ProRail](https://maps.prorail.nl/arcgis/rest/services/ProRail_basiskaart/MapServer) | Dutch level crossings and kilometre posts (SpoormasjienPRO); CC BY 4.0 | no |
| [Transitous](https://transitous.org) (MOTIS) | route planner for cross-border journeys in My journeys (SpoormasjienPRO); community-run, non-commercial use. The track just across the borders (`server/spoor/borders.json`) was taken from its journeys: © OpenStreetMap contributors, ODbL | no |
| NMBS GTFS-Realtime | optional live delays for all Belgian trains (SpoormasjienPRO) | access on request |
| [Wikipedia](https://nl.wikipedia.org) | photos of train types and operator logos (SpoormasjienPRO) | no |
| [OpenRailwayMap](https://www.openrailwaymap.org) | railway map tiles: type of line, maximum speed, electrification, signalling (SpoormasjienPRO) | no |

Notes on route/ETA data: adsbdb provides the airports for a callsign, not the airline's schedule. The
**ETA at destination** is computed live from position, ground speed and remaining great-circle
distance; "tracked since" is when *your receiver* first saw the flight.

### Routes / photos show "unavailable"?

Route lookups (adsbdb), aircraft photos (planespotters) and the plane-alert-db download all need
**outbound internet** from the container. If the detail panel says *"Route unavailable — … check the
container's internet access"*, your Docker network or firewall is blocking egress to those hosts. The
live map, zones, statistics and "seen before" history all keep working offline — only the enrichment
that calls external APIs needs internet. (The "seen before" history is stored locally in SQLite and is
independent of any external service.)

**Photos loading only sometimes?** The app uses planespotters' public photo *API* (not the website,
which has a separate human-check), but that API rate-limits. VliegmasjienPRO sends a descriptive
User-Agent, throttles requests, honours `429 Retry-After`, **caches every result** (so each aircraft is
fetched once), and serves images through an on-disk proxy — so once an aircraft has been seen, its photo
loads instantly and reliably. The first sighting of many new aircraft at once may fill in gradually as
the throttle works through them. If the API rate-limits, the app backs off automatically and retries —
just give it a few minutes (`/api/status` reports a photo "rate limited" note while it's cooling down).

### How trustworthy is a route? (✓ confirmed / ⚠ flagged)

Routes come from callsign databases ([adsbdb](https://www.adsbdb.com) and [hexdb.io](https://hexdb.io),
both free, no key), which map a **callsign** to its *usual* origin/destination. Airlines reuse the same
callsign for different city pairs, so a single database can be stale or simply not the flight happening
right now. VliegmasjienPRO improves trust two ways:

- **Two sources** — it cross-checks adsbdb against hexdb. When both agree the route is marked
  **✓ confirmed**; when they disagree it's flagged ⚠ and the ETA is withheld. hexdb can also fill in
  routes adsbdb is missing.
- **Geometry** — it checks the route against the aircraft's **actual position and heading**. If the
  plane is well off the direct corridor between the two airports, or clearly not heading toward the
  listed destination, the route is flagged regardless of what the databases say.

There's no free, no-key API for the *true* live route (FR24/RadarBox APIs are paid), so cross-checking +
geometry is the most reliable way to keep routes honest without a subscription.

### Registration & aircraft type (empty Reg/Type columns)

Plain **dump1090-fa** (and the SBS feed) only broadcast position, callsign and altitude — they do **not**
include each aircraft's registration or ICAO type. Only **readsb/tar1090** add those (`r`/`t`) from a
bundled database. So on a plain dump1090 the Reg/Type columns and the type statistics start out empty.

VliegmasjienPRO fills this in automatically: every new aircraft is looked up once (by ICAO hex) and
**cached locally in SQLite**, so the list, type filters and statistics populate over time and the lookup
is then instant and offline. You can watch the cache grow in *Settings → Aircraft database*.

If your receiver/host has no outbound internet (Settings shows a "lookup problem"), or you want the whole
database loaded at once, use **Settings → Aircraft database → Import** with either:

- a CSV with a header naming the columns — `icao24,registration,typecode[,operator]` (the
  [OpenSky aircraft database](https://opensky-network.org/datasets/metadata/) format works directly), or
- a newline-delimited JSON file in [basic-ac-db](https://github.com/wiedehopf/basic-ac-db) form
  (`{"icao":"…","reg":"…","icaotype":"…"}` per line).

The cleanest fix of all, if you can, is to run **readsb/tar1090** as your decoder — then `r`/`t` arrive in
`aircraft.json` natively with no lookups needed.

> So to answer "1900 planes but only 2 types — is this an issue?": it's expected with a plain dump1090
> that doesn't send types, and only the handful matched by plane-alert-db showed up. With the per-hex
> lookup (or an import) the type breakdown becomes representative.

### Communication frequencies layer

The **📻 Freqs** toggle on the map shows airport radio frequencies near your current view. The first
time, download the data in *Settings → Communication frequencies → Download frequencies now* (a few MB
from OurAirports); after that it's stored locally and works offline. Pan/zoom and the airports in view
update automatically; click a 📻 pin to see that airport's tower/ground/approach/ATIS/etc. frequencies.

### Datalink: ACARS & CPDLC messages

With a second RTL-SDR on the airband antenna you can receive the text messages aircraft exchange with
the ground: airline **ACARS** messages and, in Europe mostly over **VDL Mode 2**, controller–pilot
datalink (**CPDLC**), **ADS-C** reports and CPDLC logons. VliegmasjienPRO doesn't decode radio itself — it
takes the JSON output of the same decoders [docker-acarshub](https://github.com/sdr-enthusiasts/docker-acarshub)
uses. Enable it in *Settings → Receiver & sources → Datalink* and enter one or both of:

| Setting | What | Example |
|---|---|---|
| UDP listen ports | the decoders push JSON to this app | `5550,5555` |
| TCP sources | this app connects out to acars_router's serve ports | `acars_router:15550, acars_router:15555` |

Decoder examples (replace `<this-host>` with the IP of the machine running VliegmasjienPRO):

```bash
dumpvdl2 --rtlsdr 0 --gain 40 --output decoded:json:udp:address=<this-host>,port=5555 136725000 136775000 136875000 136975000
```

```bash
acarsdec -j <this-host>:5550 -r 0 131.525 131.725
```

(acarsdec's JSON flag differs between forks; check `acarsdec --help`.) One RTL-SDR covers all European
VDL2 channels at once (136.725–136.975 MHz), but not VDL2 and VHF ACARS (131.525/131.725 MHz) together —
that needs a second dongle. In Docker, publish the UDP ports (see the commented lines in
`docker-compose.yml`).

What you get:
- a **Datalink** tab: search, filter by type / direction / label / period, sort on every column, click a
  row for the full text and decoded CPDLC/ADS-C content, **map** to show the aircraft (or its recorded
  track when it's no longer live);
- a **Datalink** section in the aircraft panel with the latest messages and **All messages ›**;
- input health in Settings. Most VDL2 frames are link-layer housekeeping; those are counted but not
  stored, and empty acknowledgements are hidden by default.

Messages are kept for *Keep messages (days)* (default 14), count as log data for *Purge logs*, and are
included in backups. VDL2 and HFDL carry the aircraft's ICAO address; plain ACARS only has a tail number,
so those messages are linked via the registration (live map or the local aircraft database). Datalink is
owner-only: it never appears on the public map, and nothing about it shows until it is enabled with at
least one input. Check your local rules before sharing received messages with others.

### Reception-source colours & filter (incl. MLAT)

Each aircraft-list row (and a badge in the detail panel) is coloured by **how its position was received**:
ADS-B, ADS-R, TIS-B, MLAT, Mode-S or ADS-C — derived from the `type`/`mlat` fields dump1090/readsb
report. The on-map **Legend** explains the colours, and the **📡 Source ▾** menu lets you show/hide each
source (e.g. show only MLAT). MLAT traffic appears automatically when your feed provides it (readsb,
tar1090 or PiAware merge MLAT results into `aircraft.json`); the app can't compute MLAT itself, since
multilateration needs several time-synced receivers feeding an MLAT server.

### Replay

Click **⏮ Replay** on the map to scrub through a past day. The app continuously records a position
point per aircraft (every ~8s) into the data volume; pick a **day**, hit play, and choose a **speed**
(1×–600×). A scrubber lets you jump to any time, and **✕ Live** returns to the live map. Replay history
is kept for `replayRetentionDays` (default **3 days**, configurable) since it's far higher-volume than
the statistics log — bump it up if you have the disk for it.

### Units & icons

*Settings → Display* also has a **Language** switch (English / Nederlands). English is the default; the
Dutch translation covers the navigation, map controls and section headers, with the rest falling back to
English — switching is instant and remembered per browser.

*Settings → Receiver → Units* switches the whole UI between **metric** (altitude in m, speed in km/h,
vertical rate in m/s; distance is always km) and **aviation** (ft / kt / fpm). The map pictograms are
shaped by aircraft type — airliner, heavy/widebody, light single-engine, helicopter, military/fast jet,
glider, drone and on-ground — with colour showing the role; the **Legend** button on the map explains
them.

## Stability & Raspberry Pi tips

If the **whole Pi hangs** (needs a power-cycle) or **spontaneously reboots**, that's almost never a
userland app crashing — a crashed container just restarts. A full-system freeze/reboot points at
**hardware**, in rough order of likelihood:

1. **Power.** The Pi 5 needs the **official 5 V / 5 A (27 W) USB-C supply**. A weaker phone charger or
   a long/thin cable causes brown-outs under load — the classic "random reboot / hang" symptom,
   especially when an SDR dongle draws from the same USB. Check `vcgencmd get_throttled` (a non-zero
   value, or the on-screen lightning bolt, means under-voltage).
2. **SD card.** Cheap or worn SD cards corrupt under sustained writes and cause I/O hangs. Use a
   good A1/A2 card (or better, boot from SSD/USB). `dmesg | grep -i mmc` will show I/O errors.
3. **Cooling.** Without the active cooler the Pi 5 throttles and can lock up under load — check
   `vcgencmd measure_temp` (keep it under ~80 °C).

**What the app does to help** (as of 1.21.1): SQLite is tuned to write gently to the SD card
(`synchronous = NORMAL` under WAL, a whole poll's sightings batched into one commit, cached prepared
statements), so it wears the card far less and stalls the event loop far less. The app also guards
against stray crashes, and `docker-compose.yml` sets a **memory limit** (with swap disabled, so it
can't thrash the SD card) and a **healthcheck** (`docker ps` shows `unhealthy` if it hangs).

> **Enabling the memory limit on Raspberry Pi OS.** The Pi kernel ships with the memory cgroup
> **disabled**, so Docker prints `Your kernel does not support memory limit capabilities … Limitation
> discarded` and the `mem_limit` has no effect (the container still runs fine; the `cpus` limit and
> healthcheck are unaffected). To activate it, append `cgroup_enable=memory cgroup_memory=1` to the
> **single line** in `/boot/firmware/cmdline.txt` (older OS: `/boot/cmdline.txt`) and reboot. Verify
> with `docker run --rm --memory=64m alpine true` (no warning) and `docker stats vliegmasjien-pro`
> (a 768 MiB limit shows). If you'd rather not, just delete the `mem_limit`/`memswap_limit` lines to
> silence the warning — you'll keep the CPU limit and healthcheck.

You can lower CPU/write volume further by raising the **poll interval** and trimming **log/replay
retention**, both in *Settings*. To confirm the app isn't the cause, watch
`docker stats vliegmasjien-pro` (memory should stay well under the limit) and `docker logs` around a
freeze — if the host dies while the container is healthy and light, it's hardware.

## Development

```bash
npm install
DUMP1090_URL=http://192.168.1.50:8080/data/aircraft.json npm start
# → http://localhost:8390
```

Requires Node ≥ 22.13 (uses the built-in `node:sqlite`, so there are no native modules — which is also
why the Docker build is fast and painless on arm64).

### Tests

A unit-test suite covers the pure logic (geometry, CSV parsing, weather warnings & activity scoring,
the survey detector, config masking). It uses Node's built-in test runner — no extra dependencies:

```bash
npm test          # runs node --test over test/*.js
```

Every push and pull request also runs these tests, a syntax check of all JavaScript, and a server
boot smoke-test via GitHub Actions (`.github/workflows/ci.yml`).

## Architecture

```
dump1090 ──aircraft.json──► tracker (poll 2s) ──► SSE ──► browser (Leaflet map)
                                │
                                ├─► SQLite (/data) — sightings, history, stats, alert log, replay tracks
                                ├─► zones + watchlist + military/emergency ─┐
                                ├─► CelesTrak TLEs → SGP4 pass predictor ───┼─► Pushover / Discord / browser
                                │   (visible ISS/Hubble passes)             │   (+ Nominatim place name)
                                └─► enrichment: plane-alert-db, adsbdb/hexdb routes, planespotters photos
```

The browser computes ISS/Hubble positions and ground tracks locally with **satellite.js** from the
server-cached CelesTrak TLEs, and runs the live map, list, arrivals and trail rendering.
