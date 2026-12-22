# Changelog

The app version is shown in **Settings** and reported by `GET /api/status`.

## 1.107.0
- **A tidier menu for flights.** Tabs that belong together now share a drop-down, so 13 buttons became 6.
  **Logbook** has Spotted, Hangar, History, Statistics and Datalink: what your receiver has seen.
  **Monitoring** has Alerts and Detections, and below them what you set yourself: Watchlist and Zones.
  **Weather & sky** has Weather and Sky Watch. Map, Arrivals and Settings stay where they were.
- **On a phone** the whole menu fits on the screen without scrolling, and a group opens as a list at the
  bottom. The train menu is unchanged.

## 1.106.0
- **New tab: Hangar.** Your collection of everything the receiver has ever seen, per type and per airline:
  photo, number of aircraft, visits, first and last time, and your rarest types. Click a type to see its
  aircraft. It starts with what your history still holds and is kept when the history is cleaned up.
- **Look up.** The aircraft panel shows where to look, such as "SW · 40° high", and Sky Watch has a chart of
  the sky above you with the aircraft in it now. Optional notification when one is about to pass overhead.
- **Aircraft in front of the Sun or Moon.** Sky Watch predicts up to two and a half minutes ahead which
  aircraft will cross the Sun or Moon as seen from your place, with the time and direction. Optional
  notification (Settings → Notifications). Never look or aim a camera at the Sun without a solar filter.
- **Notifications straight to your phone.** Settings → Notifications → This phone or computer: alerts arrive
  also when the app is closed, without Pushover or Telegram. Needs https; on an iPhone, first add the app to
  the home screen.
- **Weather balloons on the map.** Layers → Weather balloons shows live radiosondes from SondeHub with their
  altitude (reports every ten minutes, moving on in between); click one for its track and, once it is falling, where it should land.
- **Fixed:** Sky Watch could say that the Moon was up for 101% of the night.

## 1.105.1
- **The Depot counts trainsets, coaches and locomotives separately.** One total over all of them looked like
  a number of trains, while a Belgian train of a locomotive and eight coaches counts as nine vehicles.

## 1.105.0
- **Trains stand on their own track.** In a station in the Netherlands or Belgium a train now stands on the
  track it really uses, instead of on one line through the middle; zoom in to see it. It moves over to that
  track on its way in and back on its way out, also after a change of track when that is known. Where the
  track is unknown the train stays on the middle line, as before.
- The station panel shows the track of each train that stands there.

## 1.104.0
SpoormasjienPRO, seven additions:
- **Stations open on the map.** Click a station to see which trains stand there now and the next
  departures, without leaving the map. Click a train in the list to follow it; the full board is one click away.
- **Replay.** Play back the train traffic of the past days at 1× to 300× speed (⏮ Replay above the map).
  Positions are kept once a minute while the map is open, or all day with background tracking on: 3 days
  by default, up to about 5 MB per day, not in backups (Settings → SpoormasjienPRO).
- **A unit's day on the map.** In the Depot, open a trainset, coach or locomotive and choose a day to see
  every train it ran, in order.
- **Special rolling stock.** The Depot lists units seen for the first time and types on a line where they do
  not normally run. Notifications are optional (Settings) and start after the first week.
- **Delay map.** Layers → Track colours → Delays shows where trains run late, by time of day. In Belgium
  (measured by Infrabel) also where the delay is picked up; in the Netherlands it grows with background
  tracking on.
- **Changes of trains at risk.** My journeys shows the time left for each change and warns when a delay
  makes it too short, with the next possibility from there. It keeps watching once you are on your way.
- **The Depot as a collection.** Each type shows how many of those built (or ordered) you have spotted, and
  the types still to find.
- **Fixed: missing Belgian trains.** Belgian and Dutch trains can have the same number (IC 535). The Belgian
  one then disappeared from the map; now both show.

## 1.103.2
- **Station dots stay visible and clickable.** A train standing at a station no longer covers its dot: the
  train's label moves beside it, with a line to the station.

## 1.103.1
- **Train labels no longer lie on top of each other.** Where trains stand close together, such as at a
  station, the labels move aside with a line to the spot where the train is. When there is no room at all
  (zoomed far out) a train shows as a coloured dot; zoom in, or click it, to see its label.
- The arrow for the direction of travel now sits outside the label instead of over the number.

## 1.103.0
- **New tab: Depot** (train mode). Every trainset, coach and locomotive seen so far: type, builder, year,
  top speed, number of cars, seats, facilities, its latest runs, and a photo or drawing. Click one that is
  running to see it on the map. Rolling stock never seen before is marked **NEW** for a week (from a week
  after the first use, because at first everything is new). The Depot grows while the train map is open, or
  all day with background tracking on (Settings → SpoormasjienPRO).
- **Operator logos on the trains** (NS, NMBS/SNCB, Arriva, Keolis, Qbuzz, Eurostar, DB…), on the map, in the
  list and in the details. The logo replaces the category text, so the label stays small; zoomed out only
  the logo shows. Logos and train numbers can each be turned off under **Layers**.
- **Trains stay on the track.** Dutch GPS positions (sometimes more than 100 m off) are put on the nearest
  track and follow it between updates, and Belgian trains stay on it across the border too: to Luxembourg,
  Lille, Paris, Aachen and Cologne.
- **Maximum speed is now a colour scheme for the track itself**, instead of extra lines beside it. Under
  Layers → track colours choose type of line, maximum speed, electrification or signalling (OpenRailwayMap,
  both countries), or Infrabel's number of tracks and ETCS. One at a time, each with its own legend.
- **More about the journey**: distance covered, travel time, speed, delay, operator, rolling stock with its
  year, top speed and seats, and earlier punctuality. The list on the left folds away, like on the flight map.
- **The Netherlands and Belgium are more alike**: level crossings and kilometre posts now also in the
  Netherlands (ProRail), planned works too; Dutch trains now have delays, a destination and rolling stock on
  the map; Belgian trains have expected crowding, facilities per trainset, and an arrivals board.
- **Dark and light map** are chosen at the bottom right, like on the flight map.
- **The Layers menu of the flight map is grouped** the same way as the one of the train map.
- **Fixed:** stations on the train map could not be clicked once a layer had been drawn over them.

## 1.102.0
- **Filter bar and Layers menu on the train map**, like on the flight map: filter on intercity,
  sprinter/stopping trains (incl. Arriva and other regional operators), peak-hour, international or delayed
  trains, by country and by search; the colour switch (type / delay) moved there too. The **Layers** menu
  remembers your choice per browser.
- **New train map layers**: a glow around delayed trains, **OV-fiets** with the bikes available at every
  Dutch rental point, Belgian **level crossings** (full/half barriers, lights only, passive), **electrification
  and number of tracks**, **ETCS**, **kilometre posts** (zoom in) and the **maximum permitted speed** per
  section in the Netherlands and Belgium (from the EU railway register ERA RINF; in the Netherlands drawn
  along the track where possible). Infrabel works can now be shown for today, 7, 30 or 90 days ahead.
- **Weather radar, distance measuring and the news ticker** now also work on the train map. The **news
  ticker is shared**: flight events show on the train map and train events (new disruptions, NS
  calamities, watchlist and journey alerts) on the flight map; click one to jump to the other mode.
- **Belgian network today** on the train statistics page (Infrabel): punctuality per hour, who caused the
  delays last month and the latest major incidents. Belgian departure boards show the **platform heights**.
- **Cross-border journeys**: My journeys between the Netherlands and Belgium now use **Transitous**
  (Europe-wide open route planner), also as a fallback when iRail finds nothing.
- **Settings are grouped** into General, VliegmasjienPRO and SpoormasjienPRO; the flight-only display
  options (airline logos, Sky Watch, kiosk) have their own section.

## 1.101.0
- **More from your NS API key.** If your key is also subscribed to the Spoorkaart, Places and Virtual Train
  APIs (NS API Portal), SpoormasjienPRO now uses them:
  - **Dutch disruptions and works follow the track** on the map (NS draws them on the Spoorkaart), and the
    route of a Dutch train runs along the track too. The Dutch network is downloaded once a month; its state
    is under **Settings → sources** ("NS track map").
  - **Composition and crowding of Dutch trains**: tap a train to see its trainsets (e.g. 2× ICNG 5), the
    number of cars and length, seats in 1st and 2nd class, bicycle spaces, facilities (Wi-Fi, toilet, quiet
    zone, power sockets, step-free) and, per stop, the crowding NS expects (quiet / busy / very busy).
  - **Arrivals board** for Dutch stations (button next to the station), plus the disruptions at that station
    and the number of **OV-fiets** bikes available at each rental point.
  - **NS calamities** (strikes, nationwide changes) appear as a red bar on the map; tap it for the details on
    the Disruptions page.
  - **My journeys** between two Dutch stations show the single fare (2nd and 1st class).
  - The **rolling-stock watch** now also matches Dutch trains (VIRM, ICNG, SNG, SLT, Flirt…).
- **Fixed:** Belgian stations that NS also lists (Antwerpen-Centraal, Brussel-Zuid and about 50 more) were
  missing from the station list and the board picker.
- **Fixed:** Dutch boards and train details showed "NS INTER" / "NS SPRIN" instead of IC / SPR.

## 1.100.3
- **Disruption lines follow the railway.** A Belgian stretch with a reported disruption or delay is no longer
  drawn as a straight line when the Infrabel track geometry is not (yet) available or has no route between
  the two stations: it then runs through the intermediate stations of a train that serves the stretch, each
  hop along the track where it is known. A straight line is only left when no train in the timetable runs it.

## 1.100.2
- **The clock is now in VliegmasjienPRO too.** The top-bar clock from the train mode now also shows in the
  flight mode (in its blue; NS yellow in the train mode), so you can compare it with arrival times and ETAs.
  On a phone it has no frame, and in the flight mode it shows hours and minutes, so everything still fits on
  one line.
- On phones the 📺 kiosk button no longer sits in the top bar (kiosk mode is meant for a wall screen); you
  can still start it from **Settings → Kiosk mode**.

## 1.100.1
- **SpoormasjienPRO: a clock in the top bar.** In the train mode a clock with seconds now sits at the top
  right, so you can compare it straight away with departure, arrival and passing times. The clock on the
  departures board (also full screen) now ticks along with seconds as well.

## 1.100.0
- **SpoormasjienPRO: where is my train on its journey?** The train panel now shows where the train is: the
  stops it has passed are ticked off, the station it is at or the stretch it is on is named, with the next
  stop and in how many minutes it gets there, plus a progress bar. It updates while the panel is open.
- **Live delays for Belgian trains without an API key.** The departure boards of the 30 busiest Belgian
  stations are read in turn (one every 30 seconds, only while the train map is open or a background feature
  needs them), so most running Belgian trains now show their delay and sit where they really are.
- **More realistic movement.** Estimated Belgian trains now pull away and brake at stations instead of
  running at one speed, and glide smoothly along the track between updates.
- **Colour by delay.** A new switch in the train list colours the trains green (on time), yellow, orange or
  red by delay; grey when no delay is known.
- **Disruptions and works on the map.** Belgian disruptions are drawn on the affected stretch (magenta;
  purple when planned), and a new map layer shows Infrabel's planned track works (cyan), with dates, hours
  and impact.
- **Punctuality history.** For Belgian trains the panel shows how punctual the train was over the last days
  (Infrabel's open punctuality data, collected daily from today on).
- **My journeys** (new page, when logged in): save your regular trips (e.g. Antwerpen-Centraal → Brussel-Zuid
  on weekday mornings) and see the next connections with delays, platforms and changes. Within the days and
  hours you choose, you get a notification when your train is cancelled, runs late or changes platform.
- **Passing points:** pick a spot along a Belgian railway on the map and see which trains will pass and
  when, with an optional notification a few minutes before. Estimated from the timetable and live delays.
- **Special trains:** the watchlist can now watch rolling stock types (e.g. AM08, HLE18) and has a one-click
  preset for EuroCity, Nightjet, ICE/Eurostar and special (OTC) trains.

## 1.99.2
- **SpoormasjienPRO: Belgian trains follow the track.** Estimated Belgian trains used to move in a
  straight line from stop to stop, cutting across the map. They now run along the real track, using the
  track geometry from Infrabel open data (downloaded once a month, about 0.5 MB on disk). Their heading
  and speed follow the track as well, and the route of a train you open is drawn along the track. A few
  stretches the Infrabel data doesn't cover (some border sections and stations abroad) still use the
  straight line.

## 1.99.1
- **History tracks: clear start and end.** A recorded flight now starts at its numbered badge with a green
  ring and a green **▶ Start** time label, and ends at a red square with a red **■ End** time label. Small
  arrows along the line show which way the aircraft flew.
- With up to three flights on the map the start and end times are always shown; with more, they appear for
  the flight you pick (and on hover for the others). Arrows and markers of the other flights now dim along
  with their lines.

## 1.99.0
- **SpoormasjienPRO: Belgian trains on the map.** Belgium has no public GPS feed for trains, so their
  position is estimated from the official NMBS timetable (downloaded once a day, about 8 MB) and drawn
  as a hollow label. When you open a Belgian train, its live delays from iRail are used to correct its
  position for the next ten minutes. If you have access to the NMBS realtime feed, add its address and
  key in Settings: every Belgian train is then corrected by its live delay. Dutch trains (NS GPS)
  always win over an estimate of the same train, so trains that cross the border keep one label.
- **Belgian train details.** Click a Belgian train for its stops, times, delays and platforms (iRail), and
  its rolling stock with the number of seats. Trains of both countries can show a Wikipedia photo of
  their train type.
- **List filters.** Filter the train list on 🇳🇱 / 🇧🇪, and search also matches the origin and destination.
- **Departures board.** A new 🚉 Departures tab shows the departure board of any Dutch or Belgian station,
  with delays and platform changes, refreshed every 30 seconds. Click a station on the map to open its
  board, or use full screen for a station-style kiosk display.
- **Disruptions.** A new ⚠️ Disruptions tab lists current disruptions and engineering works in the
  Netherlands (NS key needed) and Belgium.
- **Watchlist and notifications (logged in).** Watch a train number, a category (such as EC or ICE) or a
  text in the route (such as Amsterdam), and get a notification through your normal notification
  channels when such a train runs, and optionally when it is more than a set number of minutes late.
  This needs **Settings → SpoormasjienPRO → Keep train statistics** switched on: the app then fetches
  the trains in the background every minute, also when nobody has the train map open.
- **Statistics (logged in).** With the same setting on, a new 📊 Statistics tab shows trains per day and
  country, punctuality, the categories seen, and today's largest delays. Kept for 90 days by default.

## 1.98.0
- **New: SpoormasjienPRO, a train mode (first version).** Next to the flight tracker the app now has a
  separate train mode. Switch it on in **Settings → SpoormasjienPRO**; from then on the logo at the top
  left is a switch between ✈ VliegmasjienPRO and 🚆 SpoormasjienPRO. The train mode has its own focused
  screen: a railway map (OpenRailwayMap), stations in the Netherlands and Belgium, and a list on the
  left with every train in view. Click a train for where it comes from and goes to, every stop with
  times, delays, platform changes and cancellations, the rolling stock, and its route on the map.
- **Dutch trains need a free NS key.** The live positions come from the NS API Portal (product
  *Ns-App*). Paste the key in Settings. Belgian stations come from iRail and need no key; live Belgian
  trains follow in a later version.
- **Flight tracking keeps running.** While you look at trains, the receiver keeps recording and alerts
  keep coming. The train data is only fetched while someone has the train map open, so the mode costs
  nothing when you don't use it.

## 1.97.2
- **Map: new planes just appear.** A plane that comes into view is now placed straight at its position,
  instead of flying in across the map at high speed. The same goes for planes after you return to the Map
  tab or the browser tab, after the live connection reconnects, and after a large position correction:
  they jump to where they are and then move smoothly again.

## 1.97.1
- **Aircraft details: one watchlist button.** The panel now shows only **Add to watchlist** when the
  aircraft isn't on your watchlist, and only **Remove from watchlist** when it is, instead of both.
- The watchlist button is no longer shown in the public view, where it couldn't work, and you now get a
  message if adding or removing fails instead of a false "Added to watchlist".

## 1.97.0
- **History: airline / operator column.** The History table now shows who flies each aircraft: the airline
  from its callsign, or else the registered operator (from plane-alert-db or the aircraft database). When the
  two differ, for example a wet-leased aircraft, the operator is shown under the airline. Click the column
  header (or pick **Airline / operator** in Sort) to sort on it.
- **History search finds operators.** Searching now also matches the operator, so "NetJets", "Air Force" or
  "Police" finds aircraft that fly without an airline callsign.

## 1.96.1
- **History flight details: easier to click.** A recorded flight now reacts to a click or tap up to
  about 8 px from its line, instead of only exactly on the thin line, so its details pane opens
  reliably with a mouse and on a phone.
- The map now zooms to the chosen flight in the part of the map the details pane leaves free (beside
  the panel on desktop, above the sheet on a phone).

## 1.96.0
- **History: flight details.** After opening an aircraft's track from History, click a flight on the map
  (or in the flight list) to open its details pane: start and end time, duration, distance tracked, highest
  and lowest altitude, top and average speed, closest approach, altitude profile and the route recorded for
  it, plus the photo, logbook and watchlist buttons. The other flights are dimmed. Close the pane (✕ or a
  click on the empty map) and the tracks stay, so you can pick the next flight; **← Back to History** still
  returns to the list.
- **AI assistant: Ollama only.** The assistant now runs only on a local model via Ollama, with no cloud
  provider and no API key. A previously saved Anthropic key is deleted from the config on upgrade; set your
  Ollama URL and model in **Settings → AI assistant**. The URL must be http:// or https://, and redirects
  are not followed.
- **Removed: seasonal greetings.** The Christmas, New Year and May the 4th decorations around the logo
  and their setting are gone.

## 1.95.0
- **New: Datalink (ACARS / VDL2 / CPDLC).** Feed VliegmasjienPRO the JSON from **dumpvdl2**, **acarsdec**,
  **vdlm2dec**, **dumphfdl** or **acars_router** — the decoders docker-acarshub uses — over UDP (decoders push
  to it) or TCP (it connects to acars_router). Configure it in **Settings → Receiver & sources → Datalink**,
  where you also see each input's health.
- **Datalink tab.** Every message received, searchable (text, registration, flight, hex, label) and
  filterable by type (ACARS, CPDLC, ADS-C, CPDLC logon), direction, label and period, sortable on every
  column, paginated like History. Click a row for the full text and the decoded CPDLC/ADS-C content;
  **map** shows the aircraft or its recorded track. Empty acknowledgements are hidden by default.
- **Datalink in the aircraft panel.** The latest messages from the selected aircraft, updated live, with
  **All messages ›** to open them in the Datalink tab.
- Owner-only and hidden entirely until enabled with at least one input, so nobody sees empty pages.
  Messages have their own retention (default 14 days) and are part of Purge logs and backups.

## 1.94.0
- **History: sort on every column.** Click any column header (registration, hex, type, flight, route,
  altitudes, speed, closest approach, first/last seen, visits, zones, flags) to sort; click again to reverse.
  The Sort menu and the new ↑/↓ button stay in sync, empty values always go last, and your choice is remembered.
- **History: back from a track.** After clicking **track**, the flight legend on the map has a
  **← Back to History** button that returns you to the same page, search, sort and scroll position, with
  the aircraft you just viewed highlighted — so you can quickly look at the next one.
- **History: browse photos.** In the enlarged photo, use **‹ ›** or the **← →** arrow keys to step to the
  previous/next aircraft in the list (it turns the page automatically at either end). Aircraft without a
  photo show a "No photo available" card instead of a broken image.

## 1.93.0
- **Smoother aircraft on the map.** Planes no longer freeze during short reception gaps and then "sprint"
  to catch up. Between position reports the map now predicts the path (dead reckoning on ground speed and
  track, capped at 30 s) and gently blends corrections in over a few seconds instead of jumping. Can be
  switched off in **Settings → Units & display → Smooth aircraft motion**.
- **Labels stay glued to their plane.** Aircraft labels now move with exactly the same timing as the icon,
  so they no longer lag behind or jitter.
- **Calmer aircraft list.** The list on the left of the map is now updated row by row instead of being
  rebuilt every refresh, so the scrollbar no longer flickers and scroll position/hover stay put.
- **Times follow your browser.** All times and dates use your browser's locale, format and time zone.
  A new **Time format** setting (Automatic / 24-hour / 12-hour) lets you force 24-hour if your browser
  language would otherwise show AM/PM.
- **Seasonal greetings can be turned off.** New toggle in Settings for the Christmas / New Year touches.
- **Wider pages.** Spotted, Statistics, Weather and the other pages now use the same wider layout as History.
- **History flags tooltip fixed.** Hovering the note flag showed "[object Object]"; it now shows the logbook
  note text, and favourites get their own ♥ flag.

## 1.92.0
- **History "track" splits into separate flights.** Clicking **track** used to draw every recorded point
  between first- and last-seen as one tangled line, mixing multiple passes together. It now splits the
  path into distinct **flights** — a gap over 30 minutes starts a new flight (a scheduled flight seen a few
  times a day = several flights), while a short gap is signal loss kept within the same flight (drawn
  dashed), so back-and-forth or circling sessions stay as one. Each flight gets its own colour and a
  numbered start/end marker, and a **legend** lists them (number, colour, time) — click a flight to isolate
  it on the map.

## 1.91.0
- **New History page.** A searchable, paginated table of **every aircraft the receiver has logged**, with
  the detail you'd expect from the aircraft panel: registration, hex, type, flight, origin → destination,
  max & min altitude, max speed, closest approach, first/last seen, visit count, the zones it flew through,
  a small photo (click to enlarge), flags for watchlist (with a one-click remove), Spotted (plane-alert-db)
  and a logbook note, and a **track** link that draws its recorded path on the map. Search by registration/
  hex/type/callsign/airline, sort (last/first seen, altitude, closest, visits), and choose 25–200 rows per
  page. Auth-only. *Note: minimum altitude and zones are recorded from this version on, so aircraft seen
  before the update show "—" there until they're seen again.*

## 1.90.0
- **Loading ("boarding") screen removed.** It came back too often and felt slow, so the map now shows
  immediately on load. Caches are still filled: the server **warms its stats and weather caches on startup**
  (so the first Statistics/Weather open is instant regardless of the client), and the client gives those a
  single silent, non-blocking nudge — no overlay, no waiting.

## 1.89.0
- **AI assistant now works with a local LLM via Ollama.** Settings → AI assistant has a **Provider** choice:
  *Anthropic* (cloud, bring-your-own key, as before) or **Ollama** (a local model — no API key, nothing
  leaves your network). For Ollama you set the endpoint URL (e.g. `http://localhost:11434`, or a LAN
  machine) and a pulled model (e.g. `llama3.1`, `qwen2.5`); the server talks to Ollama's `/api/chat` with
  a longer timeout since local models are slower. The same privacy rules apply — only derived data is sent,
  never your location or secrets.

## 1.88.0
- **Kiosk options in Settings.** Settings → Display → Kiosk mode now lets you set the **seconds per slide**
  (6–60) and tick **which slides** to rotate through (live map, overhead now, world time, last 24 h, recent
  catches, news ticker). Stored in config and applied live.

## 1.87.0
- **Ticker: flights entering the "Landing" arrivals status.** On top of the on-approach detection, the
  news ticker now also announces a flight the moment it reaches the **Landing** status on the Arrivals
  board (a known destination, within ~10 km / ~3 min) — e.g. "🛬 KLM1234 landing at AMS".
- **Kiosk launch button in the top bar.** Now that the phone-friendly view switches on automatically, the
  old 📱 manual toggle is gone; in its place is a 📺 **Start kiosk mode** button (shown only when you're
  logged in), so you can go full-screen straight from the map.

## 1.86.0
- **Watchlist: clearer entries + remove from the detail panel.**
  - Adding an aircraft now stores its **registration, type and operator** (not just the hex), filled in
    server-side from the local databases (and backfilled from adsbdb in the background), so a watchlist
    notification reads e.g. "⭐ Watchlist: PH-BVA · KLM spotted" instead of a bare hex.
  - The aircraft detail panel now shows **Remove from watchlist** when the aircraft is already on it (next
    to Add) — you no longer have to go to the Watchlist tab to take it off.
  - New **✨ Fill in details** button on the Watchlist tab backfills registration/type/operator for older
    entries that only have a hex, and the list auto-enriches from local data whenever it's opened.

## 1.85.1
- **Kiosk news scene: centred and sized to its content.** The slide was left-aligned and used a fixed
  wide box; it is now centred (its scene was missing from the kiosk centring rule) and the card grows or
  shrinks with how many items it holds instead of always being full width.

## 1.85.0
- **News ticker — auto-prune, configurable, + a Kiosk scene.**
  - An item now disappears automatically once its aircraft leaves the map, so the ticker stays current
    (events without an aircraft, like weather, aren't affected).
  - New **Settings → Display → News ticker**: how many items show at once (3/5/7/10) and whether items
    auto-hide after a set time (off / 5s / 10s / 30s / 1m / 2m / 5m).
  - New **Kiosk "News ticker" scene**: the last 10 events with a photo of the aircraft. The map-removal
    rule does not apply here — it's a short history, so landed/departed aircraft stay listed.

## 1.84.0
- **News ticker (optional).** A new rolling feed just below the toolbar shows recent events, newest on top,
  max 5 (first in, first out): new catches (a plane-alert-db aircraft first seen), watchlist hits, weather
  warnings, alerts & detections (squawks, orbits, emergency descents, go-arounds…), and aircraft starting
  their approach to land — each with a timestamp. Click an item to select that aircraft on the map. Toggle
  it in the Layers menu (📰 News ticker, remembered); auth-only. Most events reuse the existing alert
  stream; two new quiet, ticker-only signals were added server-side — a "new catch" when a notable
  aircraft first appears, and an "on approach" when a flight enters its approach near an airport (these
  don't push/toast). ("On approach" rides on the go-around/approach detection, so it needs that detection
  enabled.)

## 1.83.1
- **Airline logos: fix logos that stayed hidden after the switch.** During the Airhex phase the logo
  endpoint returned 404s that browsers cached for a day, so airlines that were on screen then (e.g. KLM,
  Ryanair) kept showing no logo even after the working source went live. The logo URL now carries the app
  version as a cache-buster (`?v=<version>`), so a deploy always forces a fresh fetch — no cache-clearing
  needed — and a missing-logo 404 is now cached for 5 minutes instead of a day.

## 1.83.0
- **Airline logos: switched to a free, no-key source.** Airhex's free/demo key only returns watermarked
  logos (HTTP 401 — clean logos need a paid licence), so the airline-logo feature now uses an open set of
  ~900 logos keyed directly by ICAO code (the prefix our callsigns already carry) — no API key, no
  watermark, no ICAO→IATA mapping. Each logo is fetched once by the server and cached to disk
  (`DATA_DIR/airline-logos`), so the source is hit only a few hundred times total and your browser only
  ever requests logos from this app. Settings is now just an on/off toggle (the key field is gone); the
  `/api/airline-logo-debug/<ICAO>` diagnostic reports the new source. Verified end-to-end. (Supersedes the
  Airhex integration from 1.82.x.)

## 1.82.1
- **Airline logos: fix flicker, scope to map + detail.** The aircraft list and the live detail header were
  rebuilt on every feed update, so the logo `<img>` reloaded each frame and the rows/name appeared to
  "shake". Removed the logo from the list (it was only meant for the map and detail panel), and the detail
  header now only re-renders when the callsign actually changes. Map labels were already stable.

## 1.82.0
- **Airline logos on the labels (opt-in).** The airline's logo can now show in front of the callsign on the
  map labels, the aircraft list and the detail panel — like the big trackers. Logos come from
  [Airhex](https://airhex.com/) with your own API key (free for personal, non-commercial use), entered in
  **Settings → Display → Airline logos** (square / rectangular / tail style). The key is stored server-side,
  masked, and never sent to the browser: the page only requests `/api/airline-logo/<ICAO>` from this app,
  which fetches and caches each airline once (so Airhex sees very few requests and no external CDN ever sees
  your browsing). The airline is matched from the callsign's ICAO prefix via a bundled ICAO→IATA table
  (OpenFlights, ~1180 airlines); unknown logos are hidden cleanly. Off by default. Airline logos are
  trademarks of their airlines, shown only to identify flights.

## 1.81.0
- **Everything stays in step while zooming (#5).** On touch devices a pinch-zoom used to make plane
  markers lag and dots/lines swell and snap back, because Leaflet scales the vector layer mid-gesture.
  Fixed-size markers are now drawn as HTML (a shared `dotMarker` for the METAR stations, measure points,
  track start/end, the scrubber and the receiver dot), the vector renderer and the heatmap are redrawn at
  the live zoom during a pinch, and plane-marker glide is suspended for the duration of a zoom. Reviewed
  community PR, original authorship preserved in the merge commit.

## 1.80.0
Three reviewed community pull requests, applied together (original authorship preserved in the merge commits):
- **Remembered map layers + more (#7).** Your Layers-menu choices (and sub-options like heatmap window and
  opacity) are now remembered between visits. Adds a **"Trails for all aircraft"** layer (every plane's
  recent trail on one shared canvas, coloured by altitude), a **heatmap opacity** slider, tidier menu with
  the symbols aligned in their own column, and the menu now scrolls instead of overflowing on short screens.
- **Phone-friendly view, automatic (#3).** The compact touch layout now switches on by itself on phone-sized
  screens (and follows rotation/resize); the 📱 button stays as a manual override. Compact single-line
  header, a collapsible map toolbar, the legend as an upward popover that closes on an outside tap, the
  altitude bar lifting above the detail sheet, tap-empty-map-to-close, and the selected plane kept out from
  under the detail panel.
- **SSO via a reverse proxy (#1).** Optional `AUTH_MODE=proxy` hands authentication to an SSO proxy
  (Authelia, Authentik, oauth2-proxy, …): the built-in password/2FA are disabled and `AUTH_PROXY_HEADER`
  names the header that carries the signed-in user. Off by default (password mode unchanged). +5 tests.

## 1.79.0
- **Public ADS-B overlay removed.** The crowdsourced adsb.lol / adsb.fi display layer kept producing
  visual artifacts (parked-fleet clusters at distant hubs, and a vertical column of phantom markers at
  larger radius that couldn't be reproduced without live provider data), so it has been taken out
  entirely: the Layers-menu "Public ADS-B" section, the `/api/publicfeed` endpoint, `server/publicfeed.js`,
  the client overlay code and its styles, and the `publicFeed` config default. This was a display-only
  layer that never touched the database or statistics, so nothing about your own antenna, sightings,
  tracks or stats changes. The military fleet feed (which also cross-references adsb.lol/adsb.fi for the
  Detections tab) is a separate feature and is untouched.

## 1.78.0
- **Public ADS-B overlay — hard distance bound (kills the "trail" artifact).** The overlay is a
  "within R NM of the receiver" view, so it must never plot anything outside that radius. A sanity bound
  now drops any aircraft farther than the requested radius from your receiver, whatever a provider returns
  (an out-of-area record, a bad position, a decode glitch). This removes the vertical column of markers
  ("infinite trail downward") seen at larger radius, which spanned an impossible latitude range well
  outside any 75–250 NM radius. The overlay now draws no trail or line of any kind — only current
  positions of airborne aircraft inside your chosen radius.

## 1.77.0
- **Public ADS-B overlay — ground-contact filter made watertight.** The parked/taxiing clusters that
  still showed at larger radius included aircraft that report a position but **no groundspeed** (`gs`
  null); those slipped past the previous check. Now treated as on the ground as well (no gs + no real
  altitude = a surface contact), while genuine flights — which always report a groundspeed, or a real
  cruise altitude — are kept. Added a client-side guard too, so the overlay never plots a ground contact
  even if an older server sent one. **Note: this is a server-side filter — pull and restart the
  container for it to take effect; a browser refresh alone won't change what the server sends.**

## 1.76.0
- **Public ADS-B overlay — the "trails" at larger radius are gone.** The stacked grey streaks that came
  back when you widened the range were parked/taxiing aircraft at distant hubs (Schiphol, Heathrow, CDG…)
  that the feed reports with a low *numeric* altitude instead of the `"ground"` flag, so they slipped past
  the airborne-only filter. The overlay now also treats anything effectively stationary — groundspeed
  under ~30 kt — as on the ground (independent of field elevation), while aircraft rolling for take-off or
  on approach are kept. No trail/polyline is ever drawn for public aircraft.
- **Engine pods on jet icons (#6).** Jet silhouettes now show their engines: two pods for airliners and
  widebody twins, four for 747/A380/A340-class heavies (and the BAe 146 / Avro RJ). A new "Four-engine
  heavy" legend entry. (Reviewed community PR, original authorship preserved.)

## 1.75.0
Three reviewed community pull requests, applied together (original authorship preserved in the commits):
- **Fewer false alerts (#4).** "Impossible kinematics" and "emergency descent" detections now use the time
  a position/altitude was actually *heard* (`seen_pos` / `seen`) instead of the poll time, so a stale fix
  arriving after a reception gap no longer looks like a teleport, and a normal descent squeezed into a gap
  no longer reads as an emergency. Emergency descent is averaged over ≥ 60 s. Comes with tests (now 59).
- **Lighter live stream + background pause (#9).** After the first snapshot the server sends only each
  aircraft's *new* trail points (`trailAdd`) instead of the whole trail every tick — a big cut in the SSE
  payload, which eases the load on a Raspberry Pi. A backgrounded tab drops to an alerts-only stream (or
  disconnects, for public visitors) after a short grace period and reconnects with a full snapshot when
  it's visible again.
- **Dark map controls (#8).** Leaflet's stock zoom / layer / attribution controls now match the app's dark
  theme instead of shipping white.

## 1.74.0
- **Public ADS-B overlay — labels back on.** Public aircraft show a permanent callsign label again (dimmed
  and italic to tell them apart from your own antenna), instead of only on hover. Now that the overlay is
  airborne-only the count stays sane, so the labels no longer bury the map.

## 1.73.0
- **Public ADS-B overlay — airborne only.** The real cause of the "everything stacked under each other"
  mess: a 150 NM radius covers dozens of airports, and their parked / taxiing aircraft pile into overlapping
  grey circles at every field (the vertical "line" was the departure queue at Brussels). The public overlay
  now shows **airborne aircraft only**, so it reads as live traffic in the sky instead of blobs over each
  airport. Your own antenna is unaffected and still shows ground traffic near you. The airborne filter is
  applied before the marker cap, so busy air corridors get priority.

## 1.72.0
- **Public ADS-B overlay — tidy-up.** Fixed the messy first cut: the public aircraft no longer carry
  permanent labels (which, with hundreds of aircraft in view, buried the map and looked like "labels without
  aircraft" / stacked rows) — they now show a label on hover only. The Layers menu entries are cleaned up
  into a proper "Public ADS-B" section (adsb.lol / adsb.fi toggles + a Radius row), and a safety cap limits
  how many markers a very busy area can draw. Positions were correct already; the clutter was the labels.


## 1.71.0
- **Public ADS-B overlay (adsb.lol / adsb.fi).** A new **🌐 Public ADS-B** layer (Layers menu, auth-only) adds
  crowdsourced aircraft around your receiver — pick adsb.lol and/or adsb.fi and a radius (up to 250 NM). It's
  a **display-only** overlay: these aircraft are **never written to the database and never affect your
  statistics**, which stay exclusively your own antenna. They're deduped against your own feed (your antenna
  always wins) and across the two sources, shown dimmed with a 🌐 badge so you can tell them apart. Clicking
  one shows aircraft info, photo and route, but no history or recorded track (those are only kept for your
  own antenna). Fetched server-side (new `GET /api/publicfeed`), cached and refreshed gently (~15s) to stay
  within the providers' free limits. Handy to keep watching the sky even when your own receiver is down.


## 1.70.0
- **METAR layer is resilient to aviationweather.gov's intermittent blocks.** aviationweather.gov (behind
  Akamai) sometimes challenges/blocks a server request even when a manual request succeeds — which, in older
  versions, blanked the layer silently. The `/api/avwx/metar` proxy now retries once and, if the refresh
  still fails, serves the last good data for that view instead of showing nothing. (The server + client were
  verified to work correctly with live data; this hardens the one weak spot — transient upstream blocks.)


## 1.69.0
- **METAR layer now reports why it's empty instead of silently doing nothing.** The aviation-weather (METAR)
  layer draws its data from aviationweather.gov; when that's unreachable or blocks the request, or when no
  station is reporting in the current view, the layer used to just show nothing. Toggling it on now surfaces
  a short notice (“METAR unavailable — …” with the real reason, or “no stations in this view”), so you can
  tell a connectivity problem from an empty area. The endpoint/format were verified against the current
  aviationweather.gov Data API; the layer itself works when the service is reachable.

## 1.68.0
- **Safe mode (Settings → System & monitoring).** A switch that pauses *all* processing — no feed polling,
  no map, no database writes, no background tasks — so a struggling device (e.g. a failing SD card) can do
  nothing but let you grab a clean backup. While it's on, every API returns 503 except login, settings,
  status/health and the **backup download**, and a banner at the top offers **Download backup** and **Exit
  safe mode**. It's persisted, so it survives a restart (the app boots idle); turn it off to resume. The
  live map, SSE and all timers stay stopped until you leave safe mode.

## 1.67.0
- **World time block is now centered and content-sized.** The scene was missing from the centering rule, so
  the panel sat top-left and stretched to the full height with empty space. It now centers both ways and
  shrinks to hug the grid, so it adapts to however many cities are shown.

## 1.66.0
- **World time scene expanded to 9 cities (3×3).** Added **São Paulo**, **Dubai** and **Singapore** to the
  World time board and laid the nine out west-to-east: Los Angeles · New York · São Paulo / London ·
  Amsterdam · Dubai / Singapore · Tokyo · Sydney.

## 1.65.0
- **Kiosk mode: new “World time” scene.** A board of big, bold 24-hour clocks ticking with seconds for
  Amsterdam, London, New York, Los Angeles, Tokyo and Sydney — each with its country flag and the current
  local temperature + a weather icon (☀️/⛅/☁️/🌧…). Times are computed client-side per time zone; the
  weather comes from one cached Open-Meteo call (`GET /api/worldclock`). The kiosk header clock is now 24-hour
  too.

## 1.64.0
- **Event-loop lag monitor (diagnoses the “map freezes / everything slow” problem).** Because the database
  is synchronous, a slow query (big database or a slow/failing SD card) blocks the whole app — the live map
  stops updating and route/history lookups hang. The app now measures how long the event loop is blocked
  and shows it under **Settings → System & monitoring → System health** (“Event-loop lag”), and warns via a
  notification when it crosses a threshold (`resourceAlerts.lagMaxMs`, default 1500 ms). `/api/health` now
  includes `eventLoop` (mean/p99/max ms).
- **AI assistant easier to find.** The Settings section now explains that, once you tick **Enable assistant**,
  add your key and **Save**, a **✨** button appears at the bottom-left of the map — plus an **Open assistant**
  button right there in Settings.

## 1.63.0
- **Settings page tidied up.** Authentication and the Changelog sit side by side at the top again; the
  Kiosk-mode launcher moved into **Display** as a normal card; the **AI assistant** is now in a proper
  card like everything else; and **System health** moved back to the very bottom, grouped with Prometheus
  metrics under a new **System & monitoring** section (with nav links for both).
- **Kiosk mode, the loading screen and the AI panel now follow the language setting.** They were hard-coded
  Dutch even when the UI was set to English. All their text now goes through the same i18n system (English
  default, Dutch overlay), so they match your chosen language. The AI assistant also replies in the UI
  language.

## 1.62.0
- **Kiosk mode no longer flickers.** The live scenes (**Live**, **Nu overhead**) re-render whenever fresh
  ADS-B data arrives; they were replaying the card's entrance animation on every frame, which looked like
  flickering. The entrance animation now plays only on a real scene change, live refreshes update in place
  (and are throttled), so the live scenes are smooth.
- **Stability hardening (to make a host freeze less likely and easier to catch).**
  - **Container log rotation** in `docker-compose.yml` (`max-size: 10m`, `max-file: 3`) so Docker's logs
    can never slowly fill the card.
  - The per-request `[slow]` log line is now **opt-in** (`LOG_SLOW_REQUESTS=1`); the timing histogram is
    still always recorded and available on `/metrics`.
  - **Low-resource self-alert**: a new monitor warns (log + notification, like the feed-offline alert) when
    free disk on the data volume or process memory gets tight — a heads-up *before* trouble, firing only on
    the healthy→bad edge. Configurable via `resourceAlerts` (on by default).
  - Reminder: on Raspberry Pi OS the container `mem_limit` only takes effect once the memory cgroup is
    enabled (`cgroup_enable=memory cgroup_memory=1` in `cmdline.txt`); otherwise the limit is silently
    ignored. See the note in `docker-compose.yml`.

## 1.61.0
- **Removed the road-traffic (NDW) layer.** The NL car-traffic overlay added in 1.59.0 is taken back out
  again, including its server endpoint, the DATEX II parser and the `fast-xml-parser` dependency. Everything
  else is unchanged.

## 1.60.0
- **AI assistant (opt-in, bring-your-own-key).** A new ✨ assistant lets you ask about your own flight data
  in plain language ("what's overhead now?", "any military today?") and get a daily recap. It's **off by
  default**; enable it in **Settings → AI assistant** and paste your own Anthropic (Claude) API key. The
  key is stored on the server, masked in `/api/config` and **never sent to the browser**; every request
  goes through our own `POST /api/ai/ask`, so the strict CSP is unchanged. Privacy: only a compact, derived
  summary of your own data (live aircraft, the last 24 h, recent catches & anomalies) is sent to your
  provider — **never the receiver location, your account details, or any secret** (verified by test). A
  small throttle guards against runaway key usage, and answers render as plain text. Requires the device to
  reach the provider's API.

## 1.59.0
- **Road-traffic layer for the Netherlands (NDW open data).** A new optional **🚗 Road traffic (NL)** map
  layer (Layers menu) shows current **incidents**, **roadworks** and **bridge openings** from NDW's open
  data (opendata.ndw.nu, CC0 — no key needed), as markers with a popup (what, and the time window). The
  server fetches the gzipped DATEX II feeds, parses them and caches the result (refresh ~3 min, with a
  stale fallback if NDW is briefly down), so the browser only ever talks to `/api/traffic` and the strict
  CSP is unchanged. Markers are filtered to a radius around the receiver (`traffic.radiusKm`, default
  120 km) to keep the count sane, and all NDW-sourced text is escaped. The heavy live speed/flow feed is
  intentionally left out to stay light on a Pi. Requires the device to reach opendata.ndw.nu. Belgium
  (its national access point) can follow as a later addition.

## 1.58.0
- **Kiosk / wall-dashboard mode.** A full-screen, auto-rotating display for a wall-mounted screen,
  started from **Settings → Kiosk mode** or by opening the app with `?kiosk=1`. It cycles through four
  scenes every ~12 s: **Live** (how many are up now + closest/highest/fastest over the live map),
  **Nu overhead** (a departures-style board of what's in range, by distance), **Laatste 24 uur** (the
  day's totals, busiest type/airline, new types & operators) and **Laatste vangsten** (recent catches with
  photos). It's built entirely from data the app already has — the live SSE stream plus the cached
  `/api/stats` and `/api/spotted` endpoints — and reuses the single map instance behind a transparent
  overlay, so it adds no new network load or second map. Controls: ← / → to switch, space to pause, Esc or
  ✕ to leave; the control bar and cursor fade out when idle. Leaving restores the normal app untouched.

## 1.57.0
- **Boarding / loading screen after a (re)start.** Opening the app now shows a night-airport scene —
  runway with chasing edge lights, control tower, moon and a departing jet — with a split-flap “check-in”
  board that ticks off the **real** warm-up steps: Boarding pass (session), Check-in (map ready), Douane
  (live radar feed), Vluchtplan (statistics cache) and Bijtanken (weather prefetch). Progress is honest —
  it reads a new lightweight `GET /api/warmup` plus live client events, so the percentage reflects what
  the server is actually doing, not a fake timer. It flies away by itself the moment the essentials are
  ready (revealing the map), and can never trap you: a “Direct naar de kaart →” skip button, a feed grace
  period (enters with a warning if there’s no live radar yet), a hard cap, and a pure-CSS failsafe if the
  scripts never load. Honours `prefers-reduced-motion` (static scene, no animation).

## 1.56.0
- **Stargazing outlook now agrees between the Weather tab and Sky Watch.** The “Star gazing” activity on
  the Weather tab used its own simplified scorer (best single hour, ignoring the Moon and dew), which made
  it far more optimistic than the dedicated Sky Watch tab. Both now go through the **same** engine, so the
  Weather card shows exactly tonight’s Sky Watch rating (clouds averaged over the real dark-sky window,
  Moon wash-out and dew all included) — a realistic expectation instead of a flattering one. Sky Watch is
  unchanged and still shows *when* to observe (the dark-sky window and each object’s best time). If the
  assessment can’t be computed the card falls back to the old forecast-only estimate, so it never breaks.

## 1.55.0
- **Request timing to catch speed regressions (`/metrics`).** The app now records how long each request
  takes in an in-memory histogram per route and logs a `[slow] …` line when one crosses a threshold
  (default 1500 ms, override with the `SLOW_REQUEST_MS` env var). The new series
  `vmp_http_request_duration_seconds` (histogram) and `vmp_http_slow_requests_total` are exposed through
  the existing `GET /metrics` endpoint — still off by default and token-gated — so you can watch for a
  page getting slower over time. Route labels have their dynamic ids collapsed and are capped in number,
  the long-lived `/api/stream` connection is excluded, and the slow log records only the path (never the
  query string), so tokens and other query secrets never reach the log.

## 1.54.0
- **Instant tab switches (client-side stale-while-revalidate).** Statistics, Spotted and Sky Watch now
  paint immediately from the last result they showed (kept in `sessionStorage`) while a fresh copy is
  fetched in the background and swapped in — so re-opening a tab no longer shows a blank/loading gap. The
  client cache is keyed per auth state and wiped on logout, so location-gated data (distances, Sky Watch)
  can never be read back in the public view; a public page computes a different cache key and sees nothing.
  First-ever load still fetches normally. No API or data changes.

## 1.53.0
- **Weather forecast survives a restart (disk cache + stale-while-revalidate).** The forecast is now
  persisted to `wx-forecast.json` in the data directory, so after a restart the first open of **Weather**
  and **Sky Watch** renders instantly from the last saved forecast while a fresh one is fetched in the
  background. If Open-Meteo is unreachable (network down, restart with no connectivity) the app serves the
  last forecast up to 6 h old instead of erroring. Best-effort: a failed write or an older-than-6 h cache
  simply falls back to the previous behaviour.

## 1.52.0
- **Cache warming on startup (fast first load after a restart).** A few seconds after boot the app now
  warms its caches in the background: it runs the default Statistics queries (warming the SQLite page
  cache and priming the response cache) and prefetches the weather forecast for the receiver. So the
  first open of **Statistics**, **Weather** and **Sky Watch** right after a restart is already fast
  instead of paying the cold database + first network fetch. Non-blocking and best-effort — if the feed
  or network isn’t ready it simply skips and the pages still work as before.

## 1.51.0
- **Faster Statistics / Spotted (response caching).** The aggregate endpoints (`/api/stats`,
  `/api/stats/records`, `/api/spotted`) now cache their result for a short time (20–30s), so opening those
  tabs repeatedly is instant and the (synchronous) database is queried at most once per window instead of
  on every tab open — which also stops a cold query from blocking other requests. Time-based invalidation
  only; the Spotted cache is keyed per auth state so the receiver distance stays hidden in the public view.

## 1.50.0
- **Statistics page tidied up.** After the recent additions the page had grown into a long, flat wall of
  blocks, so the charts are now grouped under clear section headers — **Traffic** (per-day, busiest
  weekday/hour, top destinations & departure airports), **Fleet** (top types, airlines, categories),
  **Records**, and **New to your coverage** — making it much easier to scan. Layout-only: every chart and
  all data are unchanged.

## 1.49.0
- **Map measure tool + day/night terminator.** Two new entries in the map’s **Layers** menu: **📏 Measure
  distance** (click to drop points; shows cumulative distance and the last leg’s bearing — right-click to
  start over) and a **🌓 Day / night** terminator overlay that shades the night side (updates every couple of
  minutes). Both are pure client-side overlays; aircraft selection and the other layers are unaffected.

## 1.48.0
- **Personal logbook (favourites & notes).** Mark any aircraft as a **favourite** (a ⭐ then shows next to
  it in the live list) and keep a free-text **note** per aircraft, right from its detail panel — saved
  automatically. New table `aircraft_notes` (additive, `CREATE TABLE IF NOT EXISTS`) and auth-only
  endpoints `GET/PUT /api/aircraft/:hex/note` and `GET /api/notes`; clearing both the star and the note
  removes the row. Covered by a DB test.

## 1.47.0
- **Records & activity trends in Statistics.** The Statistics tab now shows your **records** for the
  selected period — highest altitude, fastest ground speed, closest approach and farthest reception — each
  with the aircraft that set it, plus **busiest weekday** and **busiest hour** bar charts. New auth-only
  `GET /api/stats/records?days=N` (auth-gated because the distance records are location data); the
  existing stats response is unchanged. Covered by a new DB test.

## 1.46.0
- **Prometheus metrics endpoint.** An optional `GET /metrics` (Settings → Storage & backup) exposes
  operational metrics for Prometheus/Grafana: aircraft currently tracked, feed up/down, total messages,
  database + WAL size, process memory and uptime, MQTT connection, and build info. **Off by default**; set
  an optional token that must be passed as `?token=…` or an `Authorization: Bearer` header. No session auth
  (scrapers can’t log in) and **no location data** is exposed; the token is masked in `/api/config`.

## 1.45.0
- **GeoJSON export of recorded tracks.** Alongside the CSV sighting export, the Statistics tab now has a
  **⬇ Tracks (GeoJSON)** button that downloads the recorded flight paths for the selected window as a
  GeoJSON `FeatureCollection` — one `LineString` per aircraft, coordinates as `[lon, lat, altitude-m]`,
  with hex/callsign/points/start/end properties. Opens directly in QGIS, geojson.io, Leaflet, etc. New
  auth-only `GET /api/tracks/export.geojson?days=N` (auth-gated because positions are location data),
  streamed and capped so a large window can't exhaust memory.

## 1.44.0
- **CSV export of your sighting history.** An **⬇ Export CSV** button in the Statistics tab downloads the
  sightings for the selected period (hex, callsign, registration, type, category, airline, origin,
  destination, first/last seen, max altitude/speed, closest distance) as a plain CSV for Excel, Grafana,
  QGIS, etc. New auth-only `GET /api/sightings/export.csv?days=N` (auth-gated because distance is
  location-revealing); streamed and capped so a large history can't exhaust memory.

## 1.43.0
- **Installable as a PWA.** Added a web app manifest, app icons and a service worker, so you can install
  VliegmasjienPRO to your phone's home screen (or desktop) for a full-screen, app-like experience that
  keeps working offline. The service worker is deliberately **network-first** — it always tries the
  network and only falls back to the cache when you're offline, so it never serves stale assets — and it
  **never intercepts `/api/*`** (including the live SSE stream) or cross-origin map tiles. Pairs nicely
  with the existing phone-friendly view.

## 1.42.0
- **Home Assistant MQTT auto-discovery.** When MQTT is on, a new *Home Assistant auto-discovery* toggle
  (Settings → Notifications → MQTT) publishes a **retained HA discovery config** on connect, so Home
  Assistant creates a *VliegmasjienPRO alert* sensor automatically — no YAML. The sensor's state is the
  latest alert title and the full payload is exposed as attributes. Toggling it off publishes an empty
  retained message to remove the entity again. Best-effort and guarded, so it can't disrupt publishing.

## 1.41.0
- **"Receiver offline" self-monitoring.** The app now notices when the ADS-B feed stops delivering data
  and sends an alert (through all your configured channels, respecting quiet hours), plus a follow-up when
  it recovers. On by default with a configurable grace period (Settings → Notifications, default 3 min).
  It's deliberately decoupled from the poll loop (it only *reads* the feed status on a timer, so it can't
  affect polling) and never false-alarms: it only alerts on a transition away from a state it has already
  seen working, so a fresh install or an unconfigured source stays silent. The transition logic is pure
  and unit-tested.

## 1.40.0
- **MQTT notification channel.** Publishes each alert's JSON to a broker topic (Settings → Notifications),
  so Home Assistant (MQTT sensor), Node-RED, etc. can consume it — the pub/sub counterpart to the generic
  webhook. Configurable broker URL (`mqtt://` or `mqtts://` for TLS), username/password, topic and the
  retain flag. It connects **only when enabled**, auto-reconnects, publishes **non-blocking** (and never
  queues when the broker is down, so a broker problem can't affect the app), respects **quiet hours**, and
  its live connection state is shown in the Settings → System health panel. The broker password is masked
  in `/api/config`. Adds the `mqtt` dependency (audited: 0 vulnerabilities).

## 1.39.0
- **Spotting experience.** Three additions to make spotting nicer:
  - **Altitude-profile sparkline** in the aircraft detail panel — a compact climb/cruise/descent chart
    drawn from the aircraft's recent track, coloured by altitude like the map tracks, with the lowest
    point, the peak and the time span labelled. Purely local, updates live.
  - **Spoken alerts (text-to-speech).** An opt-in *🔊 Speak alerts aloud* toggle (Settings → Notifications)
    reads each alert's title aloud via the browser's speech synthesis — fully client-side, no external
    service, and it respects **quiet hours**.
  - **🎧 Listen on LiveATC** link in the frequencies-layer popup, opening LiveATC for that airport's ICAO
    in a new tab (a plain external link — nothing embedded).

## 1.38.1
- **Dependency security fixes** — `npm audit` now reports **0 vulnerabilities** (was 1 critical, 2 high,
  1 moderate). Bumped `adm-zip` 0.6.0 → 0.6.1 (ZIP symlink/SUID extraction, zip-bomb and async-crash DoS
  fixes — relevant to restoring uploaded backups), and the Express transitive deps `proxy-addr` → 2.0.8
  (critical IPv4-mapped-IPv6 trust-subnet IP-spoofing, relevant behind a reverse proxy with
  `TRUST_PROXY`), `body-parser` → 1.20.9 and `qs` → 6.16.2 (request-parsing DoS). All within the same
  major versions (Express stays 4.x) via an `overrides` pin for `qs`; no API changes. Verified: tests
  pass, the server boots, and a full backup → restore cycle still works on the new `adm-zip`.

## 1.38.0
A reliability + integrations round (each change checked to add no functional, performance or security risk).
- **Tests + CI.** A unit-test suite (Node's built-in runner, no new deps) covers the pure logic — geo
  helpers, CSV parsing, weather warnings & activity scoring, the survey detector, quiet-hours logic and
  config secret-masking — runnable with `npm test`. A GitHub Actions workflow runs the tests, a syntax
  check of all JS, and a server boot smoke-test on every push/PR.
- **More notification channels + quiet hours.** Added **Telegram** (Bot API) and a **generic outbound
  webhook** (JSON POST — works with Home Assistant / n8n / Node-RED) alongside Pushover/Discord/browser,
  plus **quiet hours**: a local-time window (overnight-aware) in which alerts are still logged and shown
  in-app but no "loud" notifications are sent. Telegram token and webhook URL are masked in `/api/config`
  and never overwritten by the masked value on save.
- **Scheduled auto-backups + System health.** Optional **automatic backups** (off by default) write a
  timestamped backup ZIP to a folder you choose — point it at a USB stick / NAS, not the SD card — every
  N hours, keeping the newest few. It's restart-safe (never backs up just because the app restarted) and
  reuses the consistent snapshot path, so it can't corrupt the live DB. A read-only **System health**
  card in Settings → Storage & backup shows version/Node, uptime, memory, database + WAL size, feed
  status and the last backup (new auth-only `GET /api/health`).
- **Dutch language option.** *Settings → Display → Language* (English / Nederlands). English is the
  default; the Dutch translation covers the navigation, map controls, layer menu and section headers,
  with anything untranslated falling back to English. Switching is instant and remembered per browser.
- **Time zones map layer.** A new **🕑 Time zones (UTC)** overlay in the map's **Layers** menu draws the
  theoretical UTC time-zone bands — a boundary line every 15° of longitude (= 1 hour) — with a label per
  band showing the UTC offset and the **current clock time** there (the labels stay pinned near the top
  and refresh every 30 s). These are the idealised 15° bands, not political borders or DST, so it's a
  quick visual guide rather than an authoritative zone map; the International Date Line is highlighted.

## 1.36.0
- **In-app changelog in Settings.** The empty space next to the password/2FA card is now filled with a
  **scrollable Changelog** panel (rendered from `CHANGELOG.md` via the new public `GET /api/changelog`),
  so you can read the release history without leaving the app. The password/2FA card and the changelog
  sit side by side and stack on narrow screens.
- **Phone-friendly view toggle.** A 📱 button next to the connection LED (top-right) switches the app
  into a compact, touch-optimised layout on any device — hides the aircraft side-list, turns the detail
  panel into a full-width bottom sheet, enlarges tap targets, lets the tab bar scroll, and uses 16px
  inputs (so iOS doesn't zoom on focus). The choice is remembered per browser.

## 1.35.0
- **Activities in the Weather tab.** A new **Activities** card rates how good today is for
  **🚁 drone flying**, **🚴 biking**, **🔭 star gazing** and **🍖 BBQ**. Each shows a 0–100 comfort
  **score**, a rating (Poor → Fair → Good → Great), and the **best time today** — drones/biking pick the
  best remaining daylight hour, star gazing the best dark hour tonight, and BBQ is fixed to *this evening*
  (so it shows the window, not a time). Scores are derived server-side from the Open-Meteo hourly forecast
  using per-activity rules (drone: wind & gusts, rain, fog; biking: rain, gusts, feels-like, storms; star
  gazing: cloud cover, rain, fog; BBQ: evening rain, wind, feels-like), and each card names the limiting
  factor (e.g. "Gusty", "Rain likely", "Cloudy"). Exposed as `activities` on `GET /api/weather/forecast`.
- **CARTO Basemaps API key (Settings → Map layers → Basemap).** CARTO now requires a free API key for
  their basemaps, so the dark map tiles can show an "API key required" watermark without one. Request a
  key at [carto.com/basemaps/apikey](https://carto.com/basemaps/apikey/) and paste it into the new
  **Basemap** setting. The key is kept **server-side** — basemap tiles are proxied through the app
  (`GET /api/basemap/:style/:z/:x/:tile`), so it's never exposed to visitors — matching how the
  OpenWeatherMap and OpenAIP keys are handled. Without a key the app keeps using CARTO's public tiles
  directly (unchanged behaviour). Also settable via the `CARTO_API_KEY` environment variable on first
  run. The main map and the Weather-tab radar mini-map both use the keyed tiles when configured.
- **Settings page redesigned — organised by feature category.** The controls are the same, but they're
  now grouped under seven clear categories instead of one long list: **📡 Receiver & sources**
  (data source, extra/mobile sources, receiver location), **🖥️ Display** (units, Sky Watch),
  **🔔 Notifications**, **🛰️ Detections**, **🗺️ Map layers** (frequencies, range outline, weather,
  aeronautical, webcams), **✈️ Aircraft data** (aircraft database, plane-alert-db) and
  **💾 Storage & backup** (data retention, backup & restore). A sticky **jump-nav** of category chips
  sits at the top for quick navigation, and the **Save settings** button is now a sticky bar that stays
  in reach while scrolling. The overloaded old *Receiver* section (which mixed data source, retention,
  storage purge, backup and units) is split into focused blocks. Layout-only change — every setting and
  its behaviour are unchanged.

## 1.32.0
- **Backup & restore (Settings → Receiver).** Download a single **ZIP** containing a consistent snapshot
  of the whole database (history, statistics, replay tracks, aircraft/photo/frequency reference data),
  your **settings**, and the reference/cache files. To restore, pick the ZIP and choose exactly which
  categories to bring back — **Settings**, **History & statistics**, **Replay tracks**, **Reference
  data** — each overwrites only that part. The database snapshot is made with `VACUUM INTO` (WAL folded
  in, one clean file) and restored live via `ATTACH` + column-matched table copy, so no restart is
  needed; the in-memory caches (rarity ledgers, coverage outline, airport index) are re-seeded
  afterwards. *The backup ZIP contains your password hash and any API keys — keep it private.* New
  endpoints: `GET /api/backup`, `POST /api/backup/inspect`, `POST /api/backup/restore` (all auth-only).
  Adds the `adm-zip` dependency.

## 1.31.0
Code review + optimisation pass (functionality preserved; verified with tests).

**SD-card wear reduced** (the main goal — fewer writes = longer card life):
- **One commit per poll** instead of two: the replay track points now flush inside the same
  transaction as the sightings, halving WAL commits in the hot loop.
- **Sighting rows are rewritten at most every ~10 s per aircraft** (was every poll, ~2 s). Peak
  altitude/speed and closest approach are kept in memory and a final flush on expiry captures the exact
  last-seen, so **no statistic is lost** — verified. Quiet polls now produce no write at all.
- **SQLite tuned for flash**: check-point 4× less often, WAL size capped, temp/scratch kept in RAM (no
  temp files on the card), larger page cache to cut read I/O.
- CPU/power: the per-aircraft SSE snapshot is no longer built when **no browser is connected**.

**Bugs fixed (from a full review):**
- **Security:** two stored-XSS holes where an aircraft's (over-the-air, attacker-controlled) callsign
  was inserted into the Alerts table and the Spotted route cell without escaping — now escaped.
- **Leaks:** SSE reconnect could spawn multiple parallel streams during an outage (now one); the
  detection cooldown map could grow unbounded when notifications were off (now capped).
- **CSV imports** (watchlist + aircraft-DB) now use a quote-aware parser, so operator/model fields
  containing commas no longer shift every following column.
- Minor: `onGround` no longer flips to airborne on a message that omits altitude; the RainViewer radar
  animation idles when the Weather tab isn't showing; removed a duplicate startup call.

## 1.30.0
- **Finer aircraft categories** — the classifier now splits **helicopter**, **glider** and **drone/UAV**
  out of the old "other"/"private" catch-alls, using the ADS-B emitter category (A7/B1/B6/B7) and type
  designators. Physical class is decided before role (a helicopter is a helicopter whatever callsign it
  flies), and light-aircraft *type codes* (not just the emitter category) now count as **private/GA** —
  so "other" shrinks to genuinely unclassifiable known types. The new categories flow everywhere: marker
  **colours**, the map **filter chips** (🚁 helicopters, 🪂 gliders, 🛸 drones), and the Statistics
  **Categories** chart. *("other" = a known type in no specific bucket; "unknown" = no type at all.
  Existing sightings keep the label they were logged with, so the split fills in for traffic seen from
  now on.)*

## 1.29.0
- **Multiple data sources** — feed the map from more than one receiver (e.g. a second or mobile Pi).
  In *Settings → Receiver → Extra sources*, add any number of `aircraft.json` URLs; each shows **live
  health** (reachable / aircraft count / error) and an enable toggle. Aircraft are **merged by ICAO
  address** — positions come from the aircraft itself so two receivers never conflict; the freshest fix
  wins and gaps are filled from the other feed. Each aircraft is **tagged with the receivers that saw
  it** ("Received by: Home, Mobile" in the detail panel). The **range outline stays tied to your primary
  receiver** so a mobile source can't inflate your home coverage map. You can also **name** the primary
  source. Fully backward compatible — single-source setups are unaffected.

## 1.28.3
- **The webcams layer is now honest about what it shows.** The Windy Webcams API returns *all* nearby
  cams (beaches, city centres, highways…), not just airports, so:
  - Renamed the layer **📷 Airport webcams → 📷 Webcams**.
  - Auto-discovered cams are now labelled by **their own name** (no longer stamped with a nearby
    airport's name); the nearest airport is shown only as **context** ("· near EHAM (2 km)"). Feeds you
    add yourself keep their airport name.
  - New **Airports only** toggle (Layers menu) narrows the auto-discovered cams to those actually at/near
    a field — flagged when within ~3 km of a known airport or tagged as an aviation cam by Windy. Airport
    cams get a violet marker; other cams are muted.

## 1.28.2
- **Webcam feeds now play inline instead of opening a new tab** — for feeds whose source allows
  embedding. Pasted YouTube links (`watch?v=`, `youtu.be/…`, `/live/…`) are auto-converted to proper
  `/embed/` URLs with muted-autoplay, so they start playing inside the app. Adding a feed from a host
  the browser can't embed (anything outside YouTube / Windy) now saves with a clear warning instead of
  silently linking out. Removed the two placeholder built-in feeds (invalid IDs) that caused the
  "clicking play opens a new tab" confusion — populate the layer via Settings → Airport webcams and/or a
  Windy key. (A feed that opens a new tab means its owner disabled embedding — no app can override that.)

## 1.28.1
- **Manage custom webcam feeds from Settings** (no more editing `config.json`). *Settings → Airport
  webcams* now has an add/remove editor: enter an ICAO and hit **Look up ✈** to autofill the airport
  name and coordinates from the frequency database (or type them in), give the feed a title and an
  embed URL, and add it. Feeds are listed with a delete button, and the map layer refreshes live.
  Backed by `GET/POST/DELETE /api/webcams/custom` and `GET /api/airports/lookup` (all auth-only).

## 1.28.0
- **New Airport webcams map layer.** Toggle **📷 Airport webcams** in the Layers menu to see airports
  with live webcam feeds; clicking a marker plays the feed **inside the app**, with a **◀ ▶ switcher**
  when an airport has several. Two sources, merged and clustered per airport:
  - a small **built-in / user-curated list** that works with no key (`config.webcams.custom` — each entry
    is `{ icao, name, lat, lon, feeds:[{ title, embed }] }`, where `embed` is any iframe URL such as a
    YouTube live embed), and
  - the **Windy Webcams API** (optional free key from api.windy.com, added in *Settings → Airport
    webcams*) for automatic discovery of webcams at airports across the map.
  The key stays server-side (a proxy fetches Windy); results are cached. The Content-Security-Policy now
  allows embedding YouTube and Windy webcam players. *(The two shipped built-in feeds are examples —
  replace/extend them with feeds you know work via `config.webcams.custom`.)*

## 1.27.0
- **Rarity memory is now permanent + surfaced in Statistics.** The rarity detector's "have I seen this
  operator/type before?" memory used to be re-derived from the sightings table, so it only reached back
  as far as the history-retention window (default 30 days) and forgot older operators on restart. It now
  lives in dedicated `known_operators` / `known_types` ledgers (with first-seen, last-seen and a sighting
  count) that are **never pruned or purged** — so "first time in your coverage" means genuinely all-time.
  On upgrade the ledgers are backfilled from your existing sightings, so you won't get a flood of
  first-time flags for aircraft you've already seen.
- The **Statistics tab** uses this data: two new all-time cards (**distinct operators** and **types**
  ever seen) and a **"New to your coverage"** section listing the operators and types whose first-ever
  sighting falls in the selected period, with the date.

## 1.26.4
- **Detections wait for anomalies to persist before flagging them — much less noise.** A new
  **Confirmation time** (Settings → Detections, default 30 s) sets how long a pattern must hold before
  it's reported:
  - **Squawk** — an emergency code must persist a few seconds (capped at 8 s), so a single garbled
    Mode-S sweep showing a one-frame 7500/7700 no longer raises a false alarm.
  - **Emergency descent** — the descent rate is now averaged over the confirmation window itself, so
    only a descent *sustained* that long counts; a brief step-down is diluted and ignored.
  - **Loiter/orbit** and **survey/patrol** — must hold the pattern for the confirmation time across
    analysis passes before flagging.
  - **Impossible kinematics** — now needs three consecutive impossible fixes (was two).
  Raise the confirmation time if you still see noise (fewer false positives, slightly slower to alert);
  lower it to catch things faster.

## 1.26.3
- **Emergency-descent detector: far fewer false positives.** It no longer trusts the raw reported
  vertical rate (a single spiky `baro_rate` sample would fire on an aircraft in level cruise). Instead it
  measures the *observed* altitude loss over a ~15–30 s window — which also smooths sparse-coverage
  jitter — and only alerts on a sustained > 4000 fpm loss above FL200, corroborated by the reported rate.
  A stuck/spiky vertical rate with no real altitude change no longer triggers it.
- **Squawk detections now explain the code.** Each squawk alert spells out what the code means, e.g.
  *"7700 is the general emergency code — the crew is declaring an emergency (mayday / pan-pan)"*, and
  likewise for 7500 (hijack), 7600 (radio failure), 0033 (NL parachute ops) and 7000 (VFR conspicuity).

## 1.26.2
- **Far fewer false positives from the integrity detector.** The ADS-B integrity/spoofing checks are
  only as trustworthy as the coverage they run on, so they now run only on fixes worth trusting:
  - **Trusted sources only** — direct ADS-B (1090/UAT) and ADS-R. MLAT, TIS-B, ADS-C and Mode-S are
    skipped, since their jitter/latency was the main cause of phantom "teleports" and speed mismatches.
  - **Position-quality gate** — fixes with low NIC/NACp are skipped rather than judged.
  - **Distinct fixes with the real elapsed time** — a stale position repeated across polls (common in
    thin coverage) no longer looks like a jump the instant a fresh fix arrives; the baseline keeps the
    timestamp of when the position actually last changed. This was the single biggest false-positive source.
  - **Confirmation before alerting** — impossible kinematics now needs two consecutive impossible fixes
    (a one-off decode glitch that snaps back is ignored); the speed/position mismatch needs a short
    interval and three sustained fixes; and a NIC collapse needs two consecutive low fixes.

## 1.26.1
- **Detections notifications can be turned off.** A new *Send notifications for detections* toggle in
  Settings → Detections. When off, detections still appear in the Detections tab but fire no
  notifications (no toast/browser/Pushover/Discord) and aren't written to the alert log; de-duplication
  still applies. On by default.
- **Naming consistency (layer vs tab).** A map overlay is a "layer"; a separate page is a "tab". The
  anomaly-detection feature lives on a page, so it's no longer called the "Detection & anomaly layer" —
  the tab page and its Settings section are now titled **Detections** (master switch: *Enable anomaly
  detection*). Genuine map overlays (arrivals, aerospace, frequencies, range, weather, METAR, airspace)
  keep the "layer" wording.

## 1.26.0
- **Detection & anomaly layer — phase 2.** Three more detectors join the layer:
  - **Survey / patrol grid** — repeated parallel legs on one axis with ~180° reversals and roughly
    constant spacing (pipeline patrol, aerial photogrammetry, calibration flights). Uses circular
    statistics on the doubled leg heading so it needs a genuine "mowing the lawn" pattern — straight
    cruises, zig-zags and orbits don't trip it.
  - **Go-around / missed approach** — descended low near a towered airport while *not* climbing (the
    approach), then climbed away > 500 fpm without touching down. The "not climbing while low" gate is
    what separates it from an ordinary departure. Uses a nearby-airport index built from the frequency
    database (AGL ≈ MSL for near-sea-level fields; runway alignment is approximated by proximity).
  - **Military / state fleet feed** — cross-references your traffic against the pre-classified military
    endpoint published by **adsb.lol / adsb.fi**, hardening the military classification and flagging
    listed airframes as they enter coverage. External source; on by default, fails soft, toggle in Settings.
  The Detections tab gains Survey / Go-around / Military filters and Settings toggles for each. Refreshing
  the frequency database now also rebuilds the go-around airport index.

## 1.25.0
- **New Detection & anomaly layer (phase 1).** A set of anomaly detectors that run entirely on the live
  ADS-B stream you already ingest — no extra data source — surfaced in a new **Detections** tab and
  through the normal alert/notification pipeline. ADS-B is unauthenticated, so the stream is treated as
  untrusted input. Detectors are edge-triggered (fire on a transition/episode, not steady state):
  - **Squawk watch** — 7500/7600/7700 + NL 7000 (VFR) / 0033 (para) — alerts on the *transition*.
  - **Loiter / orbit** — > 720° of cumulative turn within a ~3 NM radius (police/medevac/ISR/survey).
  - **Emergency descent** — sustained < −4000 fpm above FL200 (depressurisation signature).
  - **ADS-B integrity / spoofing** — impossible kinematics (position jump > Mach 2), reserved/unallocated
    ICAO address blocks, NIC position-quality collapse, and ground-speed vs. position-delta mismatch.
  - **Rarity scoring** — first-time aircraft **type** or **operator** in your coverage; self-tunes from
    your own history (seeded from the sightings DB) and warms up so a fresh install doesn't flag everything.
  Each detector can be toggled in Settings. The Detections tab filters by category, colour-codes by
  severity, shows the driving metrics, and links back to the aircraft on the map. New auth-only endpoint
  `GET /api/detections`. *(Phase 2 — survey-grid, go-around/missed-approach, and the external military
  feed — is not included yet.)*

## 1.24.1
- 🐛 Easter-egg fix: the arcade game only launched on the exact phrase "space invaders", so typing just
  "invaders" did nothing. The search-box trigger now also accepts "invaders" (case-insensitive and
  whitespace-tolerant), while normal searches are unaffected.

## 1.24.0
- **New Arrivals tab — a live airport-style arrivals board (FIDS).** A flat, always-sorted-by-ETA list
  of every tracked flight with a known, plausible destination route: **flight** (callsign + aircraft +
  operator), **from** / **to** airport, **ETA** (arrival clock time + a live countdown), **distance
  flown** and **still to go**, a **progress bar** with a moving plane, and a live **status**
  (En route / Descending / Approaching / Landing). A destination dropdown filters the board to a single
  airport, the header clock and countdowns tick every second, and the data refreshes every ~12s.
  Clicking a row jumps to the map and selects that aircraft. Complements the existing map arrivals
  layer; backed by a new `GET /api/arrivals/board` endpoint.

## 1.23.0
- **Altitude-coloured tracks + a time scrubber.** Both the live selected trail and the historical
  tracks are now coloured by **altitude** (aviation convention: low = warm, high = cool), drawn as a
  smooth gradient (one polyline per altitude band, so it stays light) with signal gaps still shown as
  dashed connectors. A small **altitude legend** appears at the bottom of the map whenever a trail is
  shown. For a historical track there's also a **time scrubber**: drag it to move a marker along the
  recorded path and read the exact **time · altitude · speed** at that point. All values respect your
  metric/aviation unit choice.

## 1.22.1
- Added a **Replay / track retention (days)** setting to *Settings → Receiver* (was only configurable
  in `config.json` before). It controls how far back the map **Replay** and the new per-session
  **historical tracks** go — higher keeps more, at the cost of more SD-card use. Sits next to the
  existing History retention field, which is now labelled to clarify it governs Spotted / Statistics /
  the alert log.

## 1.22.0
- **Historical tracks from the "seen before" list.** Click an aircraft, then click any date in its
  seen-before history and the **recorded flight path for that session** is drawn on the map — a violet
  track with a green start / red end marker and dashed connectors across signal gaps, auto-framed to
  fit. Click the same date again to hide it. Recorded tracks go back as far as the **replay retention
  window** (`replayRetentionDays`, default 3 days); older sessions show a note that no track was kept.
  New endpoint `GET /api/aircraft/:hex/track?from&to` (auth-only — many stored tracks together would
  outline the receiver's coverage), so the clickable dates appear only when logged in.

## 1.21.3
- **Sky Watch now factors in whether it stays dry and the dew point.** The observing score for each
  night now penalises **precipitation** during the dark window (rain/snow ends a session — a strong
  penalty on the worst hourly chance and any accumulation) and **dew/fog on your optics**, derived from
  the smallest **temperature − dew-point spread** over the window (≤1 °C → "Dew/fog likely", ≤3 °C →
  "Dew possible"). The tonight panel gains two tiles — **Precipitation** ("Staying dry" or the chance +
  mm) and **Dew on optics** (likelihood + the °C spread) — and the reasons/verdict reflect both. Pulls a
  new hourly **dew point** field from the Open-Meteo forecast.

## 1.21.2
- **Weather tab: fixed stale rain radar + made the whole tab live.** The RainViewer frame list (which
  only spans ~2 hours) could be served from a browser/proxy cache — including through a Cloudflare
  Tunnel — leaving the radar animating **old, even day-old, frames**. The radar (and forecast + METAR)
  responses are now sent `Cache-Control: no-store` and fetched cache-busted, so they're always current.
- The Weather tab now **auto-refreshes every 5 minutes** while it's the visible tab (and immediately when
  you switch back to it), with a manual **↻ Refresh** button and an **"updated HH:MM"** timestamp. It
  costs nothing while the tab isn't showing.

## 1.21.1
- **Stability / Raspberry Pi hardening** (no feature or behaviour changes). Aimed at the write
  pressure and failure modes that can stall or wear out a Pi over long uptimes:
  - **SQLite now writes far more gently to the SD card.** Enabled `synchronous = NORMAL` under WAL
    (the SQLite-recommended setting — it stops fsync'ing on every commit, only at checkpoints, with
    no risk of corruption), added a `busy_timeout`, and **batch a whole poll's sightings into one
    transaction** instead of one disk commit per aircraft. Together these cut SD-card writes — and
    the synchronous stalls that block the event loop — dramatically on busy feeds.
  - **Prepared statements are cached** instead of recompiled for every aircraft on every poll — less
    CPU (and therefore less power draw, which matters on a marginal supply).
  - **Process-level crash guards**: a stray unhandled promise rejection or exception (a background
    lookup, a client vanishing mid-write) is now logged and survived instead of taking the whole app
    down. SSE writes are guarded and abrupt client disconnects are handled cleanly.
  - **docker-compose guardrails**: a container **memory limit** (with swap disabled, so nothing
    thrashes the SD card under pressure) so a worst case can't freeze the whole Pi, plus a
    **healthcheck** so a hung app shows up as `unhealthy` in `docker ps`. Note: on Raspberry Pi OS
    the memory cgroup is off by default, so the limit only applies after adding
    `cgroup_enable=memory cgroup_memory=1` to `/boot/firmware/cmdline.txt` and rebooting (documented
    in the README) — until then Docker warns and discards it, harmlessly.
  - See the new **Stability & Raspberry Pi tips** section in the README — a full-system hang or
    spontaneous reboot is almost always **power (use the official 5 V/5 A supply), SD-card health, or
    cooling**, which these app changes reduce load on but cannot fully substitute for.

## 1.21.0
- **New Sky Watch tab** (authenticated) — a stargazing forecast that answers "is tonight (or one of
  the next nights) good for looking at the stars from *here*?" It fuses the weather with real
  astronomy, all computed on-device (no external astronomy API):
  - A **tonight verdict** with a 0–100 observing score and a rating (Excellent → Bad), the real
    **astronomical-dark-sky window** (Sun 18° below the horizon — not just sunset), and the main
    limiting factors. Correctly reports "no astronomical darkness" on high-latitude summer nights.
  - A **conditions panel**: cloud cover (from the Open-Meteo forecast over the dark hours), the
    **Moon** (phase, % illuminated, and how much of the dark window it's above the horizon),
    humidity, your **Bortle** light-pollution class, and the estimated faintest visible star.
  - A **5-night outlook** so you can pick the best upcoming night at a glance.
  - **Best objects tonight**: the Moon, planets (Mercury–Neptune) and a curated deep-sky catalogue
    (galaxies, nebulae, star clusters, double stars), filtered to what's actually above the horizon
    during darkness and ranked by how well-placed they are. Each shows **where to look** (compass
    direction + height above the horizon), **when** it's highest, its magnitude, a naked-eye /
    binoculars / telescope hint, a short description, and a clean illustration.
  - Positions of the Sun, Moon and planets come from standard low-precision models (NOAA/Meeus for
    Sun & Moon; the JPL approximate Keplerian elements for the planets) — accuracy well under a
    degree, validated against solstice/equinox declinations, Moon-phase geometry and transit
    altitudes across both hemispheres.
- New **Bortle light-pollution** setting (Settings → Sky Watch) so the estimate matches your site.
- New endpoint: `GET /api/skywatch` (auth-only). Object illustrations are drawn locally as SVG, so
  the tab works offline and hot-links nothing.

## 1.20.0
- **New Weather tab** (authenticated only — it reveals the receiver location) that combines every
  weather source into one trustworthy view for the location set in Settings:
  - **Current conditions** (temperature, feels-like, wind, gusts, humidity, precipitation, cloud,
    pressure) from **Open-Meteo**, which blends national weather-service models (DWD ICON, ECMWF, GFS,
    Météo-France…).
  - **Nearest observed METAR** from **aviationweather.gov (NOAA)** — a ground-truth cross-check of the
    forecast, with flight category, distance and the raw report. The search box widens automatically
    until it finds a reporting station.
  - **Today & tomorrow** hourly strip and a **7-day forecast** with proportional temperature-range bars,
    rain probability and gust info.
  - A **live RainViewer rain-radar** mini-map centred on the receiver, animated past→nowcast, with an
    optional OpenWeatherMap cloud overlay when a key is configured.
  - **Extreme-condition warnings** (heat, cold, damaging winds, heavy rain, snow, thunderstorms, extreme
    UV) derived from the trusted forecast with conservative thresholds and escalating severity
    (advisory / warning / severe). Clearly labelled as **derived guidance, not official government
    alerts**.
- New **"Notify about extreme weather"** setting: sends a notification (browser / Pushover / Discord)
  when a warning- or severe-level condition is forecast for **today or tomorrow** at your location,
  de-duplicated per day/condition. Backed by a server-side scheduler (checks every 30 min), mirroring
  the satellite-pass notifier.
- New endpoints: `GET /api/weather/forecast` and `GET /api/weather/metar-nearest` (both auth-only).

## 1.19.0
- **Statistics page redesign + bar-length bug fix.** The horizontal bars were all rendering nearly
  full regardless of value (a stray `flex:1` from the per-day chart leaked into them), so magnitudes
  were unreadable. Rebuilt the bars on a CSS grid so their length is now **truly proportional** to the
  count, over a recessive track, with tabular-aligned values and hover highlighting. The "aircraft per
  day" chart no longer overlaps its labels (values on hover, sparse date ticks). Category bars are now
  coloured by their map colour (airline/military/emergency…).
- New **Top destinations** and **Top departure airports** stats — the busiest arrival/departure airports
  among the flights you've tracked. Origin/destination are recorded per sighting from the cross-checked
  route lookups (new `origin`/`destination` columns, migrated in automatically); the charts fill in as
  routes resolve.

## 1.18.2
- Add a ready-to-use **`cloudflared` service** to `docker-compose.yml` (token-based Cloudflare Tunnel)
  behind an opt-in **compose profile** — `docker compose --profile cloudflared up -d` — so it has no
  effect on a normal `docker compose up -d`. Added `.env.example` (tunnel token + `TRUST_PROXY`) and
  `.env` to `.gitignore`.

## 1.18.1
- **Reverse-proxy / Cloudflare Tunnel friendliness.** The session cookie now gets the **Secure** flag
  (and HSTS is sent) automatically when the request arrives over HTTPS via `X-Forwarded-Proto` — so it's
  protected behind a tunnel while still working over plain HTTP on the LAN. Set `TRUST_PROXY=1` to make
  brute-force lockouts and auth logging use the **real client IP** (`CF-Connecting-IP` / first
  `X-Forwarded-For` hop) instead of the tunnel's loopback address. See the README's *Cloudflare Tunnel*
  notes (disable Rocket Loader / JS minify so the strict CSP isn't broken; SSE works via the keep-alive
  ping).

## 1.18.0
- **Security hardening against the OWASP Top 10.** Strict **Content-Security-Policy** (`script-src 'self'`,
  no inline scripts, `frame-ancestors 'none'`) plus `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy`, COOP/CORP and conditional HSTS; `X-Powered-By` removed. All
  third-party data rendered in the UI (callsigns, operators, route/airport names, METAR, photo credits,
  watchlist/plane-alert-db fields…) is **HTML-escaped**, and the one inline `onerror` handler was
  removed so the CSP can stay strict. Server adds a **prototype-pollution guard** in the config merge,
  an **SSRF guard** on the aircraft-DB import URL (http/https only, no redirects), a generic error
  handler (no stack traces), and an API 404 fallback. Auth: minimum password length raised to 8, the
  **session secret rotates on password change** (logging out other sessions), and failed logins /
  lockouts are logged. (`npm audit`: 0 known vulnerabilities.) See **SECURITY.md** for the full mapping.

## 1.17.0
- **Optional two-factor authentication (2FA)** for the authenticated login. Enable it in Settings —
  scan the QR with Google Authenticator / Authy (or paste the key) and confirm a code; afterwards login
  requires the password **and** a 6-digit TOTP code. Disable needs the password + a current code.
  Standard RFC 6238 TOTP, implemented on `node:crypto` (no third-party auth library).
- **Brute-force protection on login.** Failed attempts are throttled with a small delay and an
  escalating per-client lockout (locked after 5 failures, doubling from 30 s up to 15 min), plus a
  global flood guard — applied to both the password and the 2FA code. Lockouts return HTTP 429 with a
  `Retry-After`.

## 1.16.0
- **Public / authenticated split** (single password, no RBAC). Anonymous visitors get a **public view**
  — Map, Statistics and Spotted only — that **never reveals the receiver's location**: the receiver
  marker, distance rings, range outline and heatmap layers, the per-aircraft/closest distances, the
  receiver-weather widget, and Zones/Watchlist/Alerts/Settings are all hidden, and the **server strips**
  the receiver coordinates + distances from the public API (and SSE) so they can't be read directly or
  trilaterated. The public map shows a footer noting it's a self-hosted ADS-B receiver map (aircraft in
  range only) with a link to the repo. Log in with the password to unlock everything. If no password is
  set yet, the **Settings tab prompts you to create one** (after which you're logged in). The password
  is stored only as a scrypt hash; sessions are signed HMAC cookies.

## 1.15.0
- 🥚 **Easter egg.** Type a certain two-word arcade classic into the map search box and press Enter…
  the map turns into a game where the aircraft currently on your screen (and new ones as they appear)
  become the invaders to shoot down. Arrow keys / A–D to move, Space to fire, Esc to quit. Persistent
  highscores (`/api/invaders/highscores`). (No spoilers here — go find it.)

## 1.14.2
- METAR popups now include a **decoded breakdown** of the raw report — each token explained in plain
  English in a table (e.g. `31006KT` → "Wind from 310° at 6 kt", `9999` → "Visibility 10 km or more",
  `FEW040` → "Few clouds at 4,000 ft", `Q1026` → "Altimeter (QNH) 1026 hPa", `NOSIG` → "No significant
  change expected…"). Handles wind/gusts/variable, visibility (m & SM), clouds, weather phenomena
  (rain/fog/thunderstorm…), temp/dew (incl. negatives), QNH/inHg, trends and remarks.

## 1.14.1
- **Richer notifications.** Alerts now include more about the aircraft and its location: registration
  and squawk, altitude with a climb/descent arrow, speed, **heading with a compass direction**, the
  route (origin → destination) when known, distance from the receiver, the nearest place name, the
  **exact coordinates**, and a **tappable map link**. Altitude/speed respect your metric/aviation unit
  setting. Pushover links straight to the map location; the Discord embed gets dedicated fields
  (Reg / Altitude / Speed / Heading / Squawk / Location / Coordinates) with a clickable map link.

## 1.14.0
- New **🛫 Airspace (OpenAIP)** map layer — controlled-airspace overlay (CTR / TMA / CTA / classes)
  from [OpenAIP](https://www.openaip.net). Needs a free OpenAIP API key (Settings ▸ Aeronautical
  layers); the key is kept server-side and the tiles are proxied + cached.
- New **🌬 Aviation weather (METAR)** map layer — current METARs from NOAA's
  [aviationweather.gov](https://aviationweather.gov) (free, no key) as colour-coded station markers by
  flight category (VFR / MVFR / IFR / LIFR). Click a station for decoded wind, visibility, temperature,
  altimeter and the raw METAR. Stations refresh as you pan/zoom.

## 1.13.1
- Fix **bogus same-airport routes** (e.g. "LHR → LHR") shown as ✓ confirmed. adsbdb sometimes returns a
  degenerate route whose origin equals its destination; the app trusted it and even marked it confirmed
  because the cross-check only tested whether each airport *appeared anywhere* in hexdb's route (so
  "LHR" matched the "LHR–BRU" list twice). Now a same-airport route from adsbdb is treated as no route,
  so the real route from hexdb (LHR → BRU) is used; and confirmation requires the **origin and
  destination to match in order**, which also stops reversed routes being falsely confirmed.

## 1.13.0
- New **🔥 Heatmap** map layer (Layers menu), like tar1090's: a density heatmap of where aircraft
  have actually flown, built from the recorded position log. Pick a time window (last 1 / 6 / 24 hours
  or 3 days) and the busiest areas glow hottest. Positions are binned and counted server-side (so the
  payload stays small) and drawn with `leaflet.heat`; intensity is log-compressed so busy airways near
  the receiver don't wash out the fainter edges. Coverage spans up to your replay retention window.

## 1.12.1
- Settings page now has a footer with the app version and a link to the GitHub repository
  (github.com/bpduguard/VliegmasjienPRO). Brought the README up to date (removed the long-gone
  "Claude lookup" mention; documented Aerospace, Arrivals, auto-follow, full trails and pass alerts).

## 1.12.0
- New **visible-pass notifications** for the **ISS** and **Hubble** (Settings ▸ Notifications). When
  enabled, you get an alert **~1 hour before** the satellite makes a pass that is actually *visible*
  from your receiver location — i.e. it rises high enough (≥10°), the **sky is dark** (sun past civil
  dusk) and the satellite is sunlit. The message gives the **start time**, the **direction it rises
  and sets** (e.g. "rising in the SW, setting in the NE"), the peak elevation and how long it's
  visible. Predicted server-side with SGP4 (satellite.js) from the CelesTrak TLEs, a low-precision
  solar-position model for darkness/illumination, checked every 5 minutes, and de-duplicated so each
  pass alerts once. Delivered over the same Pushover / Discord / browser channels.

## 1.11.1
- Remove the **James Webb (JWST)** notice from the Aerospace layer. JWST orbits Sun–Earth L2
  (~1.5 million km away) and has no ground track over Earth, so it isn't trackable on a map — the layer
  now only includes the genuinely trackable ISS and Hubble.

## 1.11.0
- New **🛰 Aerospace** map layer (Layers menu): live tracking of the **ISS** and the **Hubble Space
  Telescope** with their **ground tracks** (~95 min of orbit, past + ahead). Positions are propagated
  in the browser with **satellite.js (SGP4)** from **CelesTrak** Two-Line Element sets — the standard,
  free, trustworthy public source — which the server proxies and caches (refreshed ~every 6 h, kept on
  disk across restarts). Click a satellite for its latitude/longitude, altitude and speed.

## 1.10.1
- **Performance / resource optimizations** (no behaviour or feature changes):
  - The browser no longer rebuilds the map markers and aircraft list (every ~2 s) while the **map isn't
    on screen** — when another tab is open or the browser tab is backgrounded. Live data keeps flowing;
    the view catches up instantly on return. Big CPU/battery saving, especially on phones.
  - The detail-panel endpoint no longer rebuilds the *entire* aircraft snapshot (and re-slices every
    aircraft's trail) just to read one aircraft — it builds only that one now.
  - The map pictogram (`iconKind`) is memoized per aircraft, so its regexes don't re-run for every
    aircraft on every snapshot — only when the type/category changes.

## 1.10.0
- **Full selected-aircraft trail with visible gaps.** The trail of the clicked aircraft is no longer
  capped to a sliding window — it now shows the **complete path since the aircraft appeared** and keeps
  growing until the aircraft leaves the map (or you deselect it). **Gaps** (signal loss between two
  points) are drawn as a **dashed amber connector with end dots** instead of a misleading straight line.
  The full path is assembled client-side from the live feed plus the detail endpoint's full trail, so
  the SSE snapshot payload stays small (it still carries only the recent tail per aircraft).

## 1.9.0
- New **🛬 Arrivals** map layer (Layers menu). Groups the aircraft currently on the map by their
  **destination airport** and drops a marker at each airport; clicking it shows a table of inbound
  flights with **arrival time**, **time until arrival**, the flight (callsign, operator, type) and
  **where it departed from**. ETAs use ground speed toward the destination; routes come from the
  cross-checked adsbdb/hexdb cache, and implausible routes (off-corridor / flying away / source
  conflict) are filtered out so the list stays trustworthy. Refreshes every 15 s (without closing a
  popup you're reading); clicking a row selects that aircraft on the map.

## 1.8.0
- New **Auto-follow** mode (🎯 button on the map toolbar): automatically follows the **newest**
  aircraft — keeps it centred on the map and opens its detail panel. It holds each aircraft for at
  least **10 seconds**, then switches to a newer arrival when one appears. Clicking any aircraft, or
  closing the detail panel, hands control back to you and turns auto-follow off; opening Replay also
  disables it. Respects the current filters (only follows visible aircraft).

## 1.7.1
- **Better military recognition.** Military aircraft that fly with airline-style callsigns (e.g.
  **GAF** German Air Force, **BAF** Belgian Air Force, **RCH** US "Reach", **CTM** French Cotam, **NATO**)
  were being tagged **airline** on the map. Recognition no longer depends on the readsb/tar1090
  `dbFlags` bit (plain dump1090-fa never sends it) or plane-alert-db membership — a new check uses
  three always-available signals, applied *before* the airline rule: **military ICAO address blocks**
  (per-nation military hex allocations, incl. the US `ADF7C8–AFFFFF` range), **military callsign
  prefixes**, and **military-only type designators** (fast jets, A400M, C-130, C-17, P-8…). Civil
  traffic is unaffected (KLM/Ryanair/Cessna stay as they were; civil An-124 operators aren't swept up).

## 1.7.0
- Notifications now include the aircraft's **estimated location** — e.g. `📍 near Aarschot, Belgium`
  — reverse-geocoded from its position to the nearest village/town/city via OpenStreetMap Nominatim
  (free, no key). Appears in Pushover, Discord (as a *Location* field), and browser/toast alerts.
  The lookup only runs for alerts that actually fire (past the cooldown), is cached on a ~1 km grid,
  and is skipped gracefully when there's no position or no internet. Override the endpoint with
  `NOMINATIM_BASE` if you self-host one.

## 1.6.1
- Fix **map replay freezing** while the clock kept running (pausing and resuming temporarily
  un-stuck it). The playback loop stamped its fetch throttle at the *start* of each frame request and
  never waited for one to finish, so once a frame query took longer than the 350 ms throttle (more
  likely as the track log grows), it launched overlapping requests that piled up on the server and
  each invalidated the previous one — so no frame ever rendered. Replay now keeps only **one frame
  request in flight** and measures the throttle from when it **completes**, with an 8 s safety timeout
  so a stalled request can't wedge playback.

## 1.6.0
- Settings now shows the **on-disk size of the log data** — the retention-governed history
  (sightings powering Spotted/Statistics), the alert log, and the replay trail — along with row
  counts and the total database file size, measured with SQLite's `dbstat`.
- New **Purge log now** button to clear all that log data on demand and **reclaim the disk space**
  (runs `VACUUM` + truncates the WAL so the file actually shrinks). Reference/cache tables (aircraft
  DB, photos, frequencies) are kept. The readout refreshes immediately after purging.

## 1.5.3
- **Alerts** tab: pagination, matching the Spotted tab. Pick a page size (10 / 25 / 50 / 100 / All)
  and step through with **‹ Prev / Next ›** plus windowed page numbers. The pager is now a shared
  helper used by both tabs.

## 1.5.2
- Spotted tab: new **All (full history)** period option. The previous widest filter ("Past month")
  was hard-capped at 30 days, so it could never show more than that even with a longer history
  retention. "All" now shows every aircraft still retained, so the Spotted window always matches your
  **log/stats retention** (`retentionDays` in Settings, default 30 days) — there was never a separate,
  shorter retention for this list. Note: the same plane-alert-db aircraft tend to recur daily, so
  today/week/month often show the same count; only their *Times* and *First seen* differ.

## 1.5.1
- Spotted tab: **pagination**. Pick how many aircraft to show per page (10 / 25 / 50 / 100 / All)
  and step through them with **‹ Prev / Next ›** plus a windowed row of page numbers (a few either
  side of the current page, with first/last shortcuts). Only the rows on the visible page fetch their
  routes now, so large spotted lists stay snappy. Changing the period, page size, or sort resets to
  page 1.

## 1.5.0
- New **Range outline** map layer: your receiver's *actual* coverage shape, drawn as a polygon from the
  farthest aircraft seen in each 1° bearing sector. It accumulates over time, persists across restarts,
  and can be reset from Settings. Toggle it from Layers ▸ Range outline (distinct from the perfect
  Distance rings).

## 1.4.1
- Fix tabs (e.g. **Spotted**) disappearing on narrower windows. The top bar had no wrap/scroll, so the
  weather widget plus seven tabs could overflow and clip tabs off the right edge. The bar now wraps
  cleanly to extra rows instead of hiding anything.

## 1.4.0
- More trustworthy routes via a **second source**: routes are now cross-checked between **adsbdb** and
  **hexdb.io** (both free, no key). When both agree (and the geometry fits), the route is marked
  **✓ confirmed**; when they disagree it's flagged as inaccurate (no ETA); hexdb can also supply routes
  adsbdb is missing. The Spotted tab's route column shows the same ✓/⚠ markers.

## 1.3.1
- More trustworthy routes. Database routes (from adsbdb) are keyed by callsign and can be stale/wrong
  for the actual flight, so the route is now **sanity-checked against the aircraft's real position and
  heading**: if the plane is well off the direct corridor between the listed airports, or clearly not
  heading toward the listed destination, the route is shown with a **⚠ warning** (and its ETA is
  suppressed) instead of being presented as fact.

## 1.3.0
- New **current-weather widget** in the top bar (next to the status light): condition icon,
  temperature, wind speed + direction, humidity and precipitation for the receiver's location, via
  **Open-Meteo** (free, no API key). Refreshes every 10 minutes; wind respects the metric/aviation
  unit setting.

## 1.2.2
- Fix unreliable aircraft photos. The app now sends a descriptive **User-Agent**, **throttles**
  planespotters requests and honours **HTTP 429 / Retry-After**, **persists** every result in SQLite
  (so each aircraft is looked up at most once per TTL), and serves images through a **caching image
  proxy** (`/api/photo/:hex`) that stores thumbnails on disk — so photos load consistently instead of
  sporadically. The same User-Agent now goes on the adsbdb and plane-alert-db requests too.

## 1.2.1
- Spotted tab: **sortable** columns (default = most recent spots first), an inline **plane photo**
  per row, and the **route shown automatically** (no more per-row lookup button). Photos/routes are
  fetched in the background and cached so re-sorting is instant.

## 1.2.0
- New **Spotted** tab: lists plane-alert-db aircraft your receiver has actually seen, with their
  details (operator, type, category, tags, registration), how often/when they were seen, closest
  approach, and an on-demand route lookup. Filter by Today / Past week / Past month.

## 1.1.1
- Switch the list **country flags** from emoji to bundled **SVG images** (`flag-icons`, served
  locally) so they render correctly on every OS, including Windows.

## 1.1.0
- Add a **distance-rings** map layer (10 / 25 / 50 / 100 / 200 / 400 km around the receiver), toggled
  from the Layers menu.
- Show a **country flag** per aircraft in the list views (from the ICAO 24-bit address allocation).
- Show the app **version** in the Settings tab; introduce versioning (`server/version.js`).

## 1.0.0
- Initial release: live Leaflet map, dump1090 JSON + SBS sources, zones with ETA, Pushover/Discord/
  browser notifications, plane-alert-db watchlist, routes/ETA, photos, statistics + history, weather
  overlay, frequencies layer, per-hex registration/type database, metric/aviation units, type-based
  pictograms, reception-source colours + filter, and map replay.
