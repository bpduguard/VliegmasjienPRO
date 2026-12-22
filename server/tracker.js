// Core tracker: polls dump1090's aircraft.json, maintains live aircraft state,
// classifies aircraft, checks zones + watchlist, fires notifications and
// records sightings into the database.
import { getConfig, saveConfig } from './config.js';
import { haversineKm, secondsToZoneEntry, etaSeconds, bearingDeg, crossTrackKm, alongTrackKm, angleDiff } from './geo.js';
import {
  planeDbLookup, lookupRoute, cachedAirlineName, maybeAutoRefreshPlaneDb,
  aircraftDbLocal, lookupAircraft, cachedRoute
} from './enrich.js';
import { upsertSighting, pruneOldData, insertTrackRows, pruneTracks, withTransaction, loadKnownIdentities, airportsNear, recordKnownType, recordKnownOperator, upsertHangar } from './db.js';
import { checkSky } from './lookup.js';
import { notify, ticker } from './notify.js';
import { runDetections, initDetections, dropDetectState, initGoAround } from './detect.js';
import { isMilitaryHex, startMilFeed } from './milfeed.js';
import { ensureSbs, stopSbs, sbsSnapshot, sbsStatus } from './sbs.js';
import { icaoToCountry } from './country.js';
import { isMilitaryAircraft } from './military.js';
import { initRange, updateRangePoint, saveRange } from './range.js';

// hex -> live aircraft object
const aircraft = new Map();
// Full in-memory trail cap per aircraft. Generous so a selected aircraft keeps
// its whole path while tracked (it's freed when the aircraft expires). The SSE
// snapshot only carries the recent tail (cfg.trailLength); the full trail is
// served by the detail endpoint and re-assembled client-side.
const MAX_TRAIL = 1500;
const HANGAR_WRITE_MS = 15 * 60 * 1000;
// hex -> Set of zone ids the aircraft is currently inside (for enter detection)
const zonePresence = new Map();

let lastPollOk = null;
let lastPollError = null;
let messagesTotal = null;
let broadcast = null;
let hasListeners = () => true; // whether any SSE client is connected

export function setTrackerBroadcast(fn, hasListenersFn) {
  broadcast = fn;
  if (typeof hasListenersFn === 'function') hasListeners = hasListenersFn;
}

export function trackerStatus() {
  return {
    aircraftCount: aircraft.size,
    lastPollOk,
    lastPollError,
    messagesTotal,
    receiver: getConfig().receiver,
    extraSources: extraSourceStatus()
  };
}

export function getAircraftList() {
  return [...aircraft.values()];
}

export function getAircraft(hex) {
  return aircraft.get((hex || '').toLowerCase()) || null;
}

const EMERGENCY_SQUAWKS = new Set(['7500', '7600', '7700']);
// Common business-jet ICAO type prefixes (heuristic).
const BIZJET_TYPES = /^(GLF|GL[0-9]|GLEX|G[0-9]{3}|CL[0-9]{2}|C25|C50|C52|C55|C56|C68|C70|C75|E50P|E55P|E545|E550|E35L|F2TH|F900|FA[0-9]X|FA50|H25|HDJT|LJ[0-9]|PC24|PRM1|ASTR|BE40|GALX)/;

function classify(ac) {
  if (ac.emergency) return 'emergency';
  // Military checked BEFORE the airline branch — air forces use airline-style
  // callsigns (GAF/RCH/BAF/CTM…), so without this they'd be tagged "airline".
  if (ac.military) return 'military'; // readsb/tar1090 dbFlags bit (if present)
  const padb = ac.padbCategory ? ac.padbCategory.toLowerCase() : '';
  if (padb.includes('mil')) return 'military';
  if (isMilitaryAircraft(ac)) return 'military'; // hex block / callsign prefix / type
  const cat = (ac.emitterCategory || '').toUpperCase();
  const t = (ac.type || '').toUpperCase();
  // Physical airframe classes first — a helicopter is a helicopter whatever
  // callsign it uses, and these are otherwise lost in "other"/"private".
  if (cat === 'A7' || (t && HELI_TYPES.test(t))) return 'helicopter';
  if (cat === 'B1') return 'glider';
  if (cat === 'B6' || cat === 'B7') return 'drone'; // UAV
  if (ac.airlineCallsign) return 'airline';
  if (t && BIZJET_TYPES.test(t)) return 'business';
  // Light / general aviation: ICAO emitter A1 (light) / A2 (small), or a known
  // light-aircraft type designator.
  if (cat === 'A1' || cat === 'A2' || (t && LIGHT_TYPES.test(t))) return 'private';
  if (ac.type) return 'other';
  return 'unknown';
}

function detectAirlineCallsign(flight) {
  // Airline callsigns: 3-letter ICAO airline code + flight number (e.g. KLM123, RYR45AB)
  const m = /^([A-Z]{3})\d/.exec((flight || '').trim().toUpperCase());
  return m ? m[1] : null;
}

// How the position/track was received, from dump1090-fa / readsb fields.
// `raw.type` is the underlying message type; `raw.mlat` lists fields derived
// via multilateration. Returns: adsb | adsr | tisb | mlat | modes | uat | adsc | other.
function deriveSource(raw, ac) {
  if (Array.isArray(raw.mlat) && raw.mlat.includes('lat')) return 'mlat';
  const t = (raw.type || '').toLowerCase();
  if (t.startsWith('adsb')) return 'adsb';
  if (t.startsWith('adsr')) return 'adsr';
  if (t.startsWith('tisb')) return 'tisb';
  if (t === 'mlat') return 'mlat';
  if (t === 'mode_s' || t === 'modes') return 'modes';
  if (t === 'uat' || t === 'adsb_uat') return 'uat';
  if (t === 'adsc') return 'adsc';
  if (t) return 'other';
  // No type field (e.g. SBS feed): a decoded position implies ADS-B, otherwise Mode-S only.
  return (raw.lat ?? ac.lat) != null ? 'adsb' : 'modes';
}

// ICAO type-designator heuristics for the map pictogram. The ADS-B emitter
// category (A1..A7/B1..B7) is the primary signal; these regexes only refine or
// fill in when the category is generic/absent. Boundaries (?![0-9]) prevent
// short codes like C17 (Globemaster) from matching C172 (Cessna).
const HELI_TYPES = /^(EC2[05]|EC30|EC35|EC45|EC55|EC75|H1[0-9]{2}|H2[0-9]{2}|A109|A119|A129|A139|A149|A169|A189|R22|R44|R66|S55|S58|S61|S64|S70|S76|S92|B06|B47|B06T|B412|B427|B429|B505|AS3[0-9]|AS50|AS55|AS65|UH[0-9]{2}|CH[0-9]{2}|AH[0-9]{2}|MH[0-9]{2}|MI[0-9]{1,2}|NH90|EH10|BK17|EXPL|GAZL|LYNX|PUMA|TIGR|KA[0-9]{2})(?![A-Z0-9])/;
const FIGHTER_TYPES = /^(F1[045]|F16|F18|F22|F35|F4|F5|EUFI|RFAL|GR[0-9]|MIG[0-9]|SU[0-9]{2}|J39|A10|HARR|HUNT|TOR|F117|B1|B2|B52)(?![A-Z0-9])/;
const HEAVY_TYPES = /^(B74[0-9]|B77[0-9]|B78[0-9]|A33[0-9]|A34[0-9]|A35[0-9]|A38[0-9]|B76[0-9]|MD11|IL76|IL96|AN12|AN22|A124|A225|C5|C5M|C17|C130|C30J|KC10|KC13|KC46|E3[A-Z]{2}|A400|BLCF)(?![0-9])/;
// Heavies with four engines get their own pictogram; the remaining heavies are
// widebody twins (B767/777/787, A330/350) or tri-jets (MD11, KC10), drawn with two.
const QUAD_TYPES = /^(B74[0-9]|A34[0-9]|A38[0-9]|IL76|IL96|AN12|AN22|A124|A225|C5|C5M|C17|C130|C30J|KC13|E3[A-Z]{2}|A400|BLCF|BA46|RJ70|RJ85|RJ1H)(?![0-9])/;
const LIGHT_TYPES = /^(C1[0-9]{2}|C20[0-9]|C210|P28[A-Z]|PA[0-9]{2}|DA[0-9]{2}|DV20|DR[0-9]{2}|SR2[02]|M20[A-Z]|DG[0-9]{2}|BE3[0-9]|BE58|BE76|RV[0-9]{1,2}|TBM[0-9]|TB[0-9]{2}|PC[0-9]|AA[0-9]|G1[0-9]{2}|GLAS|VL3|GLST|EUPA|SAVG|EXTR|Z42|AT[0-9]{2}|GA8)(?![A-Z])/;

// Returns a pictogram kind for the map marker. Shape reflects the physical
// airframe class; the marker *colour* (set in the UI) conveys role, so a
// military transport shows as a heavy in green, a military heli as a heli in
// green, and only fast jets get the delta "military" shape.
function iconKind(ac) {
  const cat = (ac.emitterCategory || '').toUpperCase();
  const t = (ac.type || '').toUpperCase();
  if (cat === 'A7' || HELI_TYPES.test(t)) return 'heli';
  if (cat === 'B1') return 'glider';
  if (cat === 'B2') return 'balloon'; // lighter-than-air
  if (cat === 'B6' || cat === 'B7') return 'drone'; // UAV / space
  if (cat === 'A6' || FIGHTER_TYPES.test(t)) return 'military'; // high-performance / fast jet
  if (QUAD_TYPES.test(t)) return 'heavy4'; // any category: a BAe 146 / Avro RJ is A3 but still has 4 engines
  if (cat === 'A5' || HEAVY_TYPES.test(t)) return 'heavy';
  if (cat === 'A1' || cat === 'B4' || LIGHT_TYPES.test(t)) return 'light';
  if (cat === 'A3' || cat === 'A4' || cat === 'A2') return 'airliner';
  if (ac.airlineCallsign || t) return 'airliner';
  return 'unknown';
}

// Replay recording: at most one stored position per aircraft per interval.
const TRACK_RECORD_MS = 8000;
const lastTrackRec = new Map(); // hex -> ts of last recorded track point
// Sighting persistence throttle: the row is rewritten at most this often per
// aircraft (running extremes are kept in memory + a final flush on expiry), so
// we don't rewrite every aircraft's row every 2s — much gentler on the SD card.
const SIGHTING_WRITE_MS = 10000;

// ── multi-source: extra aircraft.json feeds merged onto the primary ──────────
const extraStatus = new Map(); // id -> { name, ok, count, error }
export function extraSourceStatus() { return [...extraStatus.values()]; }

async function fetchExtraSources(cfg) {
  const out = [];
  const active = new Set();
  for (const src of cfg.extraSources || []) {
    if (!src || src.enabled === false || !src.url) continue;
    active.add(src.id);
    const name = src.name || src.id;
    try {
      const res = await fetch(src.url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const aircraft = j.aircraft || [];
      out.push({ name, aircraft });
      extraStatus.set(src.id, { id: src.id, name, ok: Date.now(), count: aircraft.length, error: null });
    } catch (e) {
      extraStatus.set(src.id, { id: src.id, name, ok: extraStatus.get(src.id)?.ok || null, count: 0, error: e.message });
    }
  }
  for (const id of [...extraStatus.keys()]) if (!active.has(id)) extraStatus.delete(id);
  return out;
}

// Overlay `incoming` onto `base` for the same hex: the fresher fix (lower `seen`)
// wins, and either way any field the winner is missing is filled from the other.
function mergeRaw(base, incoming) {
  const fresher = (incoming.seen ?? 1e9) < (base.seen ?? 1e9);
  for (const k in incoming) {
    if (incoming[k] == null) continue;
    if (fresher || base[k] == null) base[k] = incoming[k];
  }
}
// Merge the primary + extra feeds into one aircraft list keyed by ICAO hex, and
// tag each with the set of receivers that saw it (and whether the primary did).
function mergeAircraft(primaryName, primaryList, extras) {
  const merged = new Map();
  const add = (list, name, isPrimary) => {
    for (const raw of list || []) {
      const hex = (raw.hex || '').toLowerCase().replace('~', '');
      if (!hex) continue;
      let m = merged.get(hex);
      if (!m) { m = { raw: { ...raw }, receivers: new Set() }; merged.set(hex, m); }
      else mergeRaw(m.raw, raw);
      m.receivers.add(name);
      if (isPrimary) m.primary = true;
    }
  };
  add(primaryList, primaryName, true);
  for (const ex of extras) add(ex.aircraft, ex.name, false);
  const aircraft = [];
  for (const m of merged.values()) { m.raw._receivers = [...m.receivers]; m.raw._primary = !!m.primary; aircraft.push(m.raw); }
  return aircraft;
}

async function pollOnce() {
  const cfg = getConfig();
  if (cfg.safeMode) return; // safe mode: no feed fetch, no DB writes, no broadcast
  let primaryData;
  if (cfg.source?.mode === 'sbs') {
    ensureSbs(cfg.source.sbsHost, cfg.source.sbsPort);
    const st = sbsStatus();
    if (!st.connected) {
      lastPollError = st.error || `connecting to ${cfg.source.sbsHost}:${cfg.source.sbsPort}…`;
      return;
    }
    primaryData = sbsSnapshot();
    lastPollOk = Date.now();
    lastPollError = null;
  } else {
    stopSbs();
    try {
      const res = await fetch(cfg.dump1090Url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      primaryData = await res.json();
      lastPollOk = Date.now();
      lastPollError = null;
    } catch (e) {
      lastPollError = e.message;
      return;
    }
  }
  // Merge extra sources (e.g. a mobile receiver) onto the primary feed.
  const extras = await fetchExtraSources(cfg);
  const data = extras.length
    ? { messages: primaryData.messages, aircraft: mergeAircraft(cfg.source?.name || 'Primary', primaryData.aircraft, extras) }
    : primaryData;
  messagesTotal = data.messages ?? messagesTotal;
  const now = Date.now();
  const seen = new Set();
  const trackBuf = []; // replay position points recorded this poll

  // All sighting writes for this poll go into a single transaction — one disk
  // commit instead of one per aircraft, which is much gentler on the SD card.
  withTransaction(() => {
  for (const raw of data.aircraft || []) {
    const hex = (raw.hex || '').toLowerCase().replace('~', '');
    if (!hex) continue;
    seen.add(hex);
    let ac = aircraft.get(hex);
    const isNew = !ac;
    if (!ac) {
      ac = { hex, firstSeen: now, trail: [] };
      aircraft.set(hex, ac);
    }
    ac.lastSeen = now;
    ac.flight = (raw.flight || ac.flight || '').trim();
    ac.squawk = raw.squawk ?? ac.squawk;
    ac.lat = raw.lat ?? ac.lat;
    ac.lon = raw.lon ?? ac.lon;
    // When the receiver actually heard this position: readsb/dump1090 report its age
    // as seen_pos, which can be tens of seconds with weak reception. Using the poll
    // time instead makes a stale fix followed by a fresh one look like a teleport.
    if (raw.lat != null && raw.lon != null) ac.posTs = now - Math.max(0, raw.seen_pos ?? 0) * 1000;
    ac.alt_baro = raw.alt_baro === 'ground' ? 0 : raw.alt_baro ?? ac.alt_baro;
    // Only recompute when the message actually carries altitude — otherwise carry
    // the previous state forward (like every other field), so a message that omits
    // alt_baro doesn't momentarily flip a parked aircraft to "airborne".
    if (raw.alt_baro !== undefined) ac.onGround = raw.alt_baro === 'ground';
    ac.alt_geom = raw.alt_geom ?? ac.alt_geom;
    ac.gs = raw.gs ?? ac.gs;
    ac.ias = raw.ias ?? ac.ias;
    ac.track = raw.track ?? ac.track;
    ac.baro_rate = raw.baro_rate ?? raw.geom_rate ?? ac.baro_rate;
    ac.rssi = raw.rssi ?? ac.rssi;
    // ADS-B position-quality indicators (for the integrity/spoofing detector)
    ac.nic = raw.nic ?? ac.nic;
    ac.nacp = raw.nac_p ?? raw.nacp ?? ac.nacp;
    ac.sil = raw.sil ?? ac.sil;
    ac.messages = raw.messages ?? ac.messages;
    ac.seen = raw.seen ?? 0;
    ac.emitterCategory = raw.category || ac.emitterCategory;
    ac.source = deriveSource(raw, ac);
    ac.receivers = raw._receivers || null; // which physical receivers saw it (multi-source)
    // readsb/tar1090 extras when available
    ac.registration = raw.r || ac.registration;
    ac.type = raw.t || ac.type;
    ac.military = !!((raw.dbFlags ?? 0) & 1) || ac.military || false;
    // Military/state fleet feed (adsb.lol/adsb.fi) — authoritative hex list.
    ac.milConfirmed = isMilitaryHex(hex);
    if (ac.milConfirmed) ac.military = true;
    ac.emergency =
      (raw.emergency && raw.emergency !== 'none') || EMERGENCY_SQUAWKS.has(ac.squawk || '');

    // plane-alert-db enrichment (special / interesting aircraft)
    const padb = planeDbLookup(hex);
    if (padb) {
      ac.registration = ac.registration || padb.registration;
      ac.type = ac.type || padb.icaoType || padb.type;
      ac.typeName = padb.type || ac.typeName;
      ac.operator = padb.operator || ac.operator;
      ac.padbCategory = padb.category;
      ac.padbTags = padb.tags;
      ac.padbLink = padb.link;
      // News-ticker only (no push): a notable plane-alert-db aircraft just appeared.
      if (isNew) {
        const who = padb.operator || ac.flight || padb.registration || hex.toUpperCase();
        const tag = Array.isArray(padb.tags) && padb.tags.length ? ` · ${padb.tags[0]}` : '';
        ticker({ kind: 'spotted', title: `📖 New catch — ${who}${tag}`, hex, callsign: ac.flight, lat: ac.lat, lon: ac.lon });
      }
    }

    // hex → registration / type / operator for the rest (most aircraft).
    // Fast path: locally stored entry. Unknown hexes get a one-time background
    // lookup that backfills these fields and the sighting record.
    if (!ac.registration || !ac.type) {
      const local = aircraftDbLocal(hex);
      if (local) {
        ac.registration = ac.registration || local.registration;
        ac.type = ac.type || local.type;
        ac.typeName = ac.typeName || local.typeLong;
        ac.operator = ac.operator || local.operator;
      } else {
        backgroundAircraftLookup(ac, now);
      }
    }

    ac.airlineCallsign = detectAirlineCallsign(ac.flight);
    ac.classification = classify(ac);
    // Military traffic often uses airline-style callsigns (RCH, GAF…) — don't
    // count those as airlines in stats/filters.
    if (ac.classification === 'military') ac.airlineCallsign = null;
    ac.airline = ac.airlineCallsign
      ? cachedAirlineName(ac.flight) || ac.airline || ac.airlineCallsign
      : null;

    // Route origin/destination airport codes (for the stats) — from the cached,
    // cross-checked route; skip when the two sources disagree.
    if (ac.flight) {
      const cr = cachedRoute(ac.flight);
      if (cr?.route && cr.agreement !== 'conflict') {
        ac.origin = cr.route.origin?.iata || cr.route.origin?.icao || ac.origin || null;
        ac.destination = cr.route.destination?.iata || cr.route.destination?.icao || ac.destination || null;
      }
    }

    // Map pictogram only depends on category/type/callsign — memoize it so the
    // regexes don't re-run for every aircraft on every snapshot.
    const ikey = `${ac.emitterCategory || ''}|${ac.type || ''}|${ac.airlineCallsign || ''}`;
    if (ac._iconKey !== ikey) { ac._iconKey = ikey; ac.iconKind = iconKind(ac); }

    // distance from receiver
    const rcv = cfg.receiver;
    if (rcv.lat != null && ac.lat != null) {
      ac.distKm = +haversineKm(rcv.lat, rcv.lon, ac.lat, ac.lon).toFixed(1);
      // Accumulate the reception-range outline from the PRIMARY receiver only, so a
      // mobile/extra source doesn't inflate the home range map. (undefined = single
      // source = primary.)
      if (!ac.onGround && raw._primary !== false) updateRangePoint(rcv, ac.lat, ac.lon, ac.alt_baro, ac.distKm, now);
    }

    // trail
    if (ac.lat != null && ac.lon != null) {
      const last = ac.trail[ac.trail.length - 1];
      if (!last || last[0] !== ac.lat || last[1] !== ac.lon) {
        ac.trail.push([ac.lat, ac.lon, ac.alt_baro ?? null, now]);
        if (ac.trail.length > MAX_TRAIL) ac.trail.splice(0, ac.trail.length - MAX_TRAIL);
      }
    }

    // zone math (ETA + inside detection)
    ac.zones = computeZones(ac, cfg);

    // record a replay track point (throttled per aircraft)
    if (ac.lat != null && ac.lon != null && now - (lastTrackRec.get(hex) || 0) >= TRACK_RECORD_MS) {
      lastTrackRec.set(hex, now);
      trackBuf.push({
        ts: now, hex, lat: ac.lat, lon: ac.lon,
        alt: Number.isFinite(ac.alt_baro) ? ac.alt_baro : null,
        gs: Number.isFinite(ac.gs) ? Math.round(ac.gs) : null,
        trk: Number.isFinite(ac.track) ? Math.round(ac.track) : null,
        callsign: ac.flight || null, src: ac.source || null
      });
    }

    // Running session extremes — kept in memory so the sighting write below can be
    // throttled without ever losing a peak altitude/speed or closest approach.
    if (Number.isFinite(ac.alt_baro)) ac.sMaxAlt = Math.max(ac.sMaxAlt ?? -Infinity, ac.alt_baro);
    if (Number.isFinite(ac.alt_baro) && !ac.onGround && ac.alt_baro > 0) ac.sMinAlt = Math.min(ac.sMinAlt ?? Infinity, ac.alt_baro);
    if (Number.isFinite(ac.gs)) ac.sMaxSpeed = Math.max(ac.sMaxSpeed ?? -Infinity, ac.gs);
    if (ac.distKm != null) ac.sMinDist = Math.min(ac.sMinDist ?? Infinity, ac.distKm);
    if (ac.zones?.length) { ac.sZones ??= new Set(); for (const z of ac.zones) if (z.inside && z.name) ac.sZones.add(z.name); }

    // persist sighting — first appearance writes immediately, then at most once per
    // SIGHTING_WRITE_MS; the exact last_seen is captured by the flush on expiry.
    try {
      if (!ac._sightingAt || now - ac._sightingAt >= SIGHTING_WRITE_MS) {
        upsertSighting(ac, now);
        ac._sightingAt = now;
      }
      // The Hangar (one permanent row per airframe): at first sight, when more becomes
      // known about it, now and then while it stays in view, and when it leaves.
      const hk = `${ac.registration || ''}|${ac.type || ''}|${ac.airline || ''}|${ac.operator || ''}|${ac.classification || ''}`;
      if (ac._hangarKey !== hk || now - ac._hangarAt > HANGAR_WRITE_MS) { upsertHangar(ac, now); ac._hangarKey = hk; ac._hangarAt = now; }
      // Permanent "ever seen" ledgers (once per session per field, as identity
      // enriches). Feeds the rarity detector's all-time memory + the stats tab.
      if (ac.type && !ac._recType) { ac._recType = true; recordKnownType(ac.type, now); }
      if (ac.operator && !ac._recOp) { ac._recOp = true; recordKnownOperator(ac.operator, now); }
    } catch (e) {
      console.warn('[db] sighting failed:', e.message);
    }

    checkAlerts(ac, cfg);
    try { runDetections(ac, cfg, now); } catch (e) { console.warn('[detect] error:', e.message); }
    backgroundRouteLookup(ac);
  }
  // Flush this poll's replay track points inside the SAME transaction, so the
  // whole poll is a single commit (halves WAL churn on the SD card).
  if (trackBuf.length) {
    try { insertTrackRows(trackBuf); } catch (e) { console.warn('[db] track insert failed:', e.message); }
  }
  });

  // expire aircraft not seen for 60s
  const toFlush = [];
  const toHangar = [];
  for (const [hex, ac] of aircraft) {
    if (!seen.has(hex) && now - ac.lastSeen > 60000) {
      // If newer data arrived after the last throttled write, flush the final
      // state (exact last_seen + any late peak) before dropping the aircraft.
      if (ac._sightingAt && ac._sightingAt < ac.lastSeen) toFlush.push(ac);
      toHangar.push(ac);
      aircraft.delete(hex);
      zonePresence.delete(hex);
      lastTrackRec.delete(hex);
      dropDetectState(hex);
    }
  }
  if (toFlush.length || toHangar.length) {
    try {
      withTransaction(() => {
        for (const ac of toFlush) upsertSighting(ac, ac.lastSeen);
        for (const ac of toHangar) upsertHangar(ac, ac.lastSeen);
      });
    }
    catch (e) { console.warn('[db] expiry flush failed:', e.message); }
  }

  try { checkSky([...aircraft.values()], cfg, now); } catch (e) { console.warn('[sky] error:', e.message); }

  // Only build the (per-aircraft) snapshot when a browser is actually listening —
  // pure wasted CPU on the Pi in headless / notification-only operation.
  if (broadcast && hasListeners()) broadcast('aircraft', snapshotDelta());
}

function computeZones(ac, cfg) {
  if (ac.lat == null || !cfg.zones.length) return [];
  const out = [];
  for (const z of cfg.zones) {
    const dist = haversineKm(ac.lat, ac.lon, z.lat, z.lon);
    const inside = dist <= z.radiusKm;
    let etaSec = null;
    if (!inside) {
      etaSec = secondsToZoneEntry(ac.lat, ac.lon, ac.track, ac.gs, z.lat, z.lon, z.radiusKm);
      // only surface "approaching" if entry is within 30 minutes
      if (etaSec != null && etaSec > 1800) etaSec = null;
    }
    out.push({ id: z.id, name: z.name, inside, distKm: +dist.toFixed(1), etaSec: etaSec != null ? Math.round(etaSec) : null });
  }
  return out;
}

function checkAlerts(ac, cfg) {
  const label = ac.flight || ac.registration || ac.hex.toUpperCase();

  // Zone entry alerts
  let present = zonePresence.get(ac.hex);
  if (!present) { present = new Set(); zonePresence.set(ac.hex, present); }
  for (const zs of ac.zones || []) {
    const zone = cfg.zones.find((z) => z.id === zs.id);
    if (!zone) continue;
    if (zs.inside && !present.has(zs.id)) {
      present.add(zs.id);
      if (zone.notify !== false) {
        notify({
          key: `zone:${zone.id}:${ac.hex}`,
          kind: 'zone',
          title: `✈ ${label} entered zone “${zone.name}”`,
          message: alertBody(ac),
          aircraft: ac
        });
      }
    } else if (!zs.inside && present.has(zs.id)) {
      present.delete(zs.id);
    }
  }

  // Watchlist alerts (plane-alert-db style matching: hex, registration or callsign)
  const wl = cfg.watchlist.find(
    (w) =>
      (w.icao && w.icao.toLowerCase() === ac.hex) ||
      (w.registration && ac.registration && w.registration.toUpperCase() === ac.registration.toUpperCase()) ||
      (w.callsign && ac.flight && w.callsign.toUpperCase() === ac.flight.toUpperCase())
  );
  if (wl && wl.notify !== false) {
    notify({
      key: `watch:${ac.hex}`,
      kind: 'watchlist',
      title: `⭐ Watchlist: ${[ac.registration || wl.registration, wl.operator].filter(Boolean).join(' · ') || label} spotted`,
      message: alertBody(ac),
      aircraft: ac,
      url: wl.link || undefined
    });
  }

  if (cfg.notifyEmergency && ac.emergency) {
    notify({
      key: `emerg:${ac.hex}`,
      kind: 'emergency',
      title: `🚨 EMERGENCY squawk ${ac.squawk || ''} — ${label}`,
      message: alertBody(ac),
      aircraft: ac
    });
  }

  if (cfg.notifyMilitary && ac.classification === 'military') {
    notify({
      key: `mil:${ac.hex}`,
      kind: 'military',
      title: `🪖 Military aircraft: ${label}`,
      message: alertBody(ac),
      aircraft: ac
    });
  }

  tickerArrivalLanding(ac);
}

// News-ticker only (no push): announce once when a flight with a known destination
// reaches the "Landing" arrivals status (same rule the Arrivals board uses). Resets
// once it's well clear again, so a later arrival re-announces.
function tickerArrivalLanding(ac) {
  if (ac.onGround || ac.lat == null || !ac.flight) { ac.arrLanding = false; return; }
  const dest = cachedRoute(ac.flight)?.route?.destination;
  if (!dest || dest.lat == null) return;
  const toGoKm = haversineKm(ac.lat, ac.lon, dest.lat, dest.lon);
  const etaSec = etaSeconds(ac.lat, ac.lon, ac.gs, dest.lat, dest.lon);
  if (etaSec == null) return;
  const landing = arrivalStatus(toGoKm, Math.round(etaSec), ac.baro_rate ?? null) === 'Landing';
  if (landing && !ac.arrLanding) {
    ac.arrLanding = true;
    const to = dest.iata || dest.icao || dest.name || 'destination';
    ticker({ kind: 'landing', title: `🛬 ${ac.flight} landing at ${to}`, hex: ac.hex, callsign: ac.flight, lat: ac.lat, lon: ac.lon });
  } else if (!landing && toGoKm > 40) {
    ac.arrLanding = false;
  }
}

const COMPASS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = (deg) => COMPASS16[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

export function alertBody(ac) {
  const metric = getConfig().ui?.units === 'metric';
  const lines = [];
  // identity: type · operator
  const id = [ac.typeName || ac.type, ac.operator].filter(Boolean).join(' · ');
  if (id) lines.push(id);
  // registration · squawk
  const reg = [ac.registration && `Reg ${ac.registration}`, ac.squawk && `squawk ${ac.squawk}`].filter(Boolean).join(' · ');
  if (reg) lines.push(reg);
  // altitude (with climb/descent arrow) · speed · heading (respecting units)
  const dyn = [];
  if (ac.onGround) {
    dyn.push('on ground');
  } else if (Number.isFinite(ac.alt_baro)) {
    const alt = metric ? `${Math.round(ac.alt_baro * 0.3048).toLocaleString()} m` : `${ac.alt_baro.toLocaleString()} ft`;
    const trend = ac.baro_rate > 100 ? ' ↑' : ac.baro_rate < -100 ? ' ↓' : '';
    dyn.push(alt + trend);
  }
  if (Number.isFinite(ac.gs)) dyn.push(metric ? `${Math.round(ac.gs * 1.852)} km/h` : `${Math.round(ac.gs)} kt`);
  if (Number.isFinite(ac.track)) dyn.push(`hdg ${Math.round(ac.track)}° ${compass(ac.track)}`);
  if (dyn.length) lines.push(dyn.join(' · '));
  // route, if we already know it
  const cr = ac.flight ? cachedRoute(ac.flight) : null;
  const o = cr?.route?.origin, d = cr?.route?.destination;
  if (o || d) lines.push(`${o?.iata || o?.icao || '?'} → ${d?.iata || d?.icao || '?'}`);
  // distance from receiver
  if (ac.distKm != null) lines.push(`${ac.distKm} km from receiver`);
  return lines.join('\n') || 'No extra data';
}

// Resolve airline names lazily for airline callsigns (cached in enrich.js).
const routeLookupPending = new Set();
function backgroundRouteLookup(ac) {
  if (!ac.airlineCallsign || !ac.flight) return;
  if (cachedAirlineName(ac.flight)) return;
  if (routeLookupPending.has(ac.flight)) return;
  if (routeLookupPending.size > 5) return; // throttle concurrent lookups
  routeLookupPending.add(ac.flight);
  lookupRoute(ac.flight)
    .catch(() => {})
    .finally(() => routeLookupPending.delete(ac.flight));
}

// One-time hex → reg/type/operator lookup for unknown aircraft; on success,
// backfill the live object and the current sighting so the list and the type
// statistics fill in.
const acLookupPending = new Set();
function backgroundAircraftLookup(ac, now) {
  if (acLookupPending.has(ac.hex)) return;
  if (acLookupPending.size > 6) return; // throttle concurrent lookups
  acLookupPending.add(ac.hex);
  lookupAircraft(ac.hex)
    .then((entry) => {
      if (!entry) return;
      if (!ac.registration) ac.registration = entry.registration || ac.registration;
      if (!ac.type) ac.type = entry.type || ac.type;
      if (!ac.typeName) ac.typeName = entry.typeLong || ac.typeName;
      if (!ac.operator) ac.operator = entry.operator || ac.operator;
      // re-record so the sighting (and therefore the type stats) gets the type
      if (entry.registration || entry.type) {
        try { upsertSighting(ac, now); } catch { /* non-fatal */ }
      }
    })
    .catch(() => {})
    .finally(() => acLookupPending.delete(ac.hex));
}

// Compact snapshot for the SSE stream / list endpoint.
// Build the wire object for a single aircraft. `tail` bounds the trail length.
// With `since` set (a live delta update), only the trail points recorded after
// that time are sent, as `trailAdd`, instead of the whole `trail`.
function snapshotAircraft(ac, tail, since = null) {
  return {
    hex: ac.hex,
    flight: ac.flight || null,
    registration: ac.registration || null,
    type: ac.type || null,
    typeName: ac.typeName || null,
    operator: ac.operator || null,
    airline: ac.airline || null,
    airlineCallsign: ac.airlineCallsign || null,
    country: icaoToCountry(ac.hex),
    classification: ac.classification,
    source: ac.source || null,
    receivers: ac.receivers || null,
    padbCategory: ac.padbCategory || null,
    category: ac.emitterCategory || null,
    iconKind: ac.iconKind || iconKind(ac), // memoized in pollOnce; fallback for safety
    lat: ac.lat ?? null,
    lon: ac.lon ?? null,
    alt: ac.alt_baro ?? null,
    altGeom: ac.alt_geom ?? null,
    gs: ac.gs ?? null,
    ias: ac.ias ?? null,
    track: ac.track ?? null,
    vr: ac.baro_rate ?? null,
    squawk: ac.squawk ?? null,
    emergency: !!ac.emergency,
    military: ac.classification === 'military',
    onGround: !!ac.onGround,
    rssi: ac.rssi ?? null,
    messages: ac.messages ?? null,
    seen: ac.seen ?? null,
    // How old the position is (ms) at snapshot time — relative, so the browser can
    // dead-reckon from the true fix time without depending on server/client clocks.
    posAge: Number.isFinite(ac.posTs) ? Math.max(0, Date.now() - ac.posTs) : null,
    distKm: ac.distKm ?? null,
    firstSeen: ac.firstSeen,
    zones: ac.zones || [],
    ...(since == null
      ? { trail: ac.trail.length > tail ? ac.trail.slice(-tail) : ac.trail }
      : { trailAdd: trailSince(ac.trail, since, tail) })
  };
}
function trailSince(trail, since, tail) {
  let i = trail.length;
  while (i > 0 && trail.length - i < tail && trail[i - 1][3] > since) i--;
  return trail.slice(i);
}

// Live updates: the full trails (up to trailLength points per aircraft, ~5 KB per
// plane) made up most of every broadcast, although only the newest point changes.
// A browser gets one full snapshot() when it connects and then these deltas, which
// carry only the points recorded since the previous one; it keeps the trails
// itself (the SSE stream is ordered, and a reconnect starts with a full snapshot).
let lastDeltaTs = 0;
export function snapshotDelta() {
  const tail = getConfig().trailLength || 120;
  const since = lastDeltaTs;
  const ts = Date.now();
  lastDeltaTs = ts;
  return {
    ts,
    delta: true,
    trailMax: tail,
    receiver: getConfig().receiver,
    status: { lastPollOk, lastPollError, messagesTotal },
    aircraft: getAircraftList().map((ac) => snapshotAircraft(ac, tail, since))
  };
}

export function snapshot() {
  const tail = getConfig().trailLength || 120; // recent trail tail sent per aircraft
  return {
    ts: Date.now(),
    receiver: getConfig().receiver,
    status: { lastPollOk, lastPollError, messagesTotal },
    aircraft: getAircraftList().map((ac) => snapshotAircraft(ac, tail))
  };
}

// Extended detail for the side panel, including route + ETAs.
export async function aircraftDetail(hex) {
  const ac = getAircraft(hex);
  if (!ac) return null;
  const { route, error: routeError, agreement, sources } =
    ac.flight ? await lookupRoute(ac.flight) : { route: null, error: null, agreement: null, sources: [] };
  let etaDest = null;
  let distToDestKm = null;
  let distFromOriginKm = null;
  if (route?.destination?.lat != null && ac.lat != null) {
    distToDestKm = +haversineKm(ac.lat, ac.lon, route.destination.lat, route.destination.lon).toFixed(0);
    const eta = etaSeconds(ac.lat, ac.lon, ac.gs, route.destination.lat, route.destination.lon);
    if (eta != null) etaDest = Math.round(eta);
  }
  if (route?.origin?.lat != null && ac.lat != null) {
    distFromOriginKm = +haversineKm(ac.lat, ac.lon, route.origin.lat, route.origin.lon).toFixed(0);
  }
  // Database routes are keyed by callsign and can be stale/wrong for the actual
  // flight. Sanity-check the route against where the plane really is and where
  // it's heading, so an implausible route is flagged rather than trusted.
  const routeCheck = checkRouteGeometry(ac, route, distToDestKm);
  // Combine the geometry check with cross-source agreement (adsbdb vs hexdb):
  //  - geometry says off-route -> low (physical evidence wins)
  //  - sources disagree -> low
  //  - both sources agree and geometry is fine -> confirmed
  let confidence = routeCheck.confidence;
  let issue = routeCheck.issue;
  if (confidence !== 'low') {
    if (agreement === 'conflict') {
      confidence = 'low';
      issue = 'the two route databases (adsbdb and hexdb) disagree on this flight';
    } else if (agreement === 'confirmed') {
      confidence = 'confirmed';
    }
  }
  return {
    ...snapshotOne(ac),
    route,
    routeError,
    routeConfidence: confidence,
    routeIssue: issue,
    routeSources: sources,
    etaDestSec: confidence === 'low' ? null : etaDest,
    distToDestKm,
    distFromOriginKm,
    // full trail (with timestamps) so the client can draw the complete path and
    // show gaps — the SSE snapshot only carries the recent tail.
    trailFull: ac.trail,
    // "departed" approximation: when we (or the route) first saw this flight
    firstSeen: ac.firstSeen
  };
}

// Arrivals layer: every tracked aircraft with a (cached) route whose destination
// has coordinates, grouped by destination airport, each with ETA + origin. Uses
// only already-cached routes so it stays fast over many aircraft; the route cache
// is filled lazily by backgroundRouteLookup() as airliners are tracked.
export function arrivalsSnapshot() {
  const now = Date.now();
  const byAirport = new Map(); // key -> { airport, arrivals: [] }
  for (const ac of aircraft.values()) {
    if (ac.lat == null || ac.lon == null || ac.onGround || !ac.flight) continue;
    const cr = cachedRoute(ac.flight);
    const route = cr?.route;
    const dest = route?.destination;
    if (!dest || dest.lat == null) continue;

    const distToDestKm = +haversineKm(ac.lat, ac.lon, dest.lat, dest.lon).toFixed(0);
    const etaRaw = etaSeconds(ac.lat, ac.lon, ac.gs, dest.lat, dest.lon);
    if (etaRaw == null) continue; // no/!positive groundspeed → can't estimate

    // Drop implausible routes (off-corridor / flying away) and conflicting sources,
    // and planes essentially already at the destination.
    const check = checkRouteGeometry(ac, route, distToDestKm);
    if (check.confidence === 'low' || cr.agreement === 'conflict') continue;
    if (distToDestKm < 3) continue;

    const key = dest.icao || dest.iata || dest.name || `${dest.lat},${dest.lon}`;
    if (!byAirport.has(key)) {
      byAirport.set(key, {
        airport: {
          icao: dest.icao || null, iata: dest.iata || null,
          name: dest.name || null, country: dest.country || null,
          lat: dest.lat, lon: dest.lon
        },
        arrivals: []
      });
    }
    const o = route.origin;
    byAirport.get(key).arrivals.push({
      hex: ac.hex,
      callsign: ac.flight,
      registration: ac.registration || null,
      type: ac.type || null,
      operator: ac.airline || ac.operator || null,
      origin: o ? { iata: o.iata || null, icao: o.icao || null, name: o.name || null, country: o.country || null } : null,
      distKm: distToDestKm,
      etaSec: Math.round(etaRaw),
      arrivalMs: now + Math.round(etaRaw) * 1000,
      alt: ac.alt_baro ?? null,
      gs: ac.gs != null ? Math.round(ac.gs) : null
    });
  }
  const airports = [...byAirport.values()];
  for (const a of airports) a.arrivals.sort((x, y) => x.etaSec - y.etaSec);
  airports.sort((a, b) => b.arrivals.length - a.arrivals.length);
  return { generatedAt: now, airports };
}

// A live "arrivals board" (airport FIDS style): a flat list of every tracked
// aircraft with a plausible, coordinate-bearing destination route — each row with
// origin/destination, ETA, distance flown vs. still to go, and a live status.
// Sorted soonest-arriving first. Same plausibility filtering as the arrivals layer.
export function arrivalsBoard() {
  const now = Date.now();
  const rows = [];
  for (const ac of aircraft.values()) {
    if (ac.lat == null || ac.lon == null || ac.onGround || !ac.flight) continue;
    const cr = cachedRoute(ac.flight);
    const route = cr?.route;
    const dest = route?.destination;
    if (!dest || dest.lat == null) continue;

    const toGoKm = haversineKm(ac.lat, ac.lon, dest.lat, dest.lon);
    const etaRaw = etaSeconds(ac.lat, ac.lon, ac.gs, dest.lat, dest.lon);
    if (etaRaw == null) continue; // no/!positive groundspeed → can't estimate

    const check = checkRouteGeometry(ac, route, +toGoKm.toFixed(0));
    if (check.confidence === 'low' || cr.agreement === 'conflict') continue;
    if (toGoKm < 3) continue;

    const o = route.origin;
    const hasOrigin = o && o.lat != null;
    const flownKm = hasOrigin ? haversineKm(o.lat, o.lon, ac.lat, ac.lon) : null;
    const routeKm = hasOrigin ? haversineKm(o.lat, o.lon, dest.lat, dest.lon) : null;
    // Progress from flown vs flown+toGo so it's robust to off-corridor deviations.
    const progress = flownKm != null ? Math.max(0, Math.min(1, flownKm / (flownKm + toGoKm))) : null;
    const etaSec = Math.round(etaRaw);
    const vr = ac.baro_rate ?? null;

    rows.push({
      hex: ac.hex,
      callsign: ac.flight,
      registration: ac.registration || null,
      type: ac.type || null,
      typeName: ac.typeName || null,
      operator: ac.airline || ac.operator || null,
      origin: o ? { iata: o.iata || null, icao: o.icao || null, name: o.name || null, country: o.country || null } : null,
      destination: { iata: dest.iata || null, icao: dest.icao || null, name: dest.name || null, country: dest.country || null },
      etaSec, arrivalMs: now + etaSec * 1000,
      toGoKm: +toGoKm.toFixed(0),
      flownKm: flownKm != null ? +flownKm.toFixed(0) : null,
      routeKm: routeKm != null ? +routeKm.toFixed(0) : null,
      progress,
      alt: ac.alt_baro ?? null,
      gs: ac.gs != null ? Math.round(ac.gs) : null,
      vr: vr != null ? Math.round(vr) : null,
      status: arrivalStatus(toGoKm, etaSec, vr)
    });
  }
  rows.sort((a, b) => a.etaSec - b.etaSec);
  return { generatedAt: now, count: rows.length, arrivals: rows };
}

// A coarse, live-feeling status like a real board shows.
function arrivalStatus(toGoKm, etaSec, vr) {
  if (toGoKm < 10 || etaSec < 180) return 'Landing';
  if (toGoKm < 40 || etaSec < 600) return 'Approaching';
  if (vr != null && vr < -300) return 'Descending';
  return 'En route';
}

// Returns { confidence: 'ok'|'low'|null, issue }. `null` when we can't judge
// (no route, or aircraft has no position). 'low' means the route is
// geometrically implausible for this aircraft right now.
function checkRouteGeometry(ac, route, distToDestKm) {
  const o = route?.origin, d = route?.destination;
  if (!route || ac.lat == null || o?.lat == null || d?.lat == null) return { confidence: null, issue: null };
  const routeLen = haversineKm(o.lat, o.lon, d.lat, d.lon);
  if (routeLen < 30) return { confidence: null, issue: null }; // origin≈dest, can't judge

  // 1) Is the plane anywhere near the direct corridor between the two airports?
  const xtk = Math.abs(crossTrackKm(ac.lat, ac.lon, o.lat, o.lon, d.lat, d.lon));
  const atk = alongTrackKm(ac.lat, ac.lon, o.lat, o.lon, d.lat, d.lon);
  const corridor = Math.max(150, 0.35 * routeLen); // airways wander; be generous
  const offCorridor = xtk > corridor || atk < -200 || atk > routeLen + 200;

  // 2) En-route (well clear of both airports), is it actually heading to the dest?
  const enRoute = (distToDestKm ?? 0) > 80 && haversineKm(ac.lat, ac.lon, o.lat, o.lon) > 80;
  const flyingAway =
    enRoute && ac.track != null && angleDiff(ac.track, bearingDeg(ac.lat, ac.lon, d.lat, d.lon)) > 90;

  if (offCorridor) return { confidence: 'low', issue: 'aircraft is well off the direct corridor between the listed airports' };
  if (flyingAway) return { confidence: 'low', issue: 'aircraft is not heading toward the listed destination' };
  return { confidence: 'ok', issue: null };
}

function snapshotOne(ac) {
  // Build just this aircraft's wire object instead of rebuilding the whole
  // snapshot (which also re-slices every other aircraft's trail).
  return snapshotAircraft(ac, getConfig().trailLength || 120);
}

async function detectReceiver() {
  const cfg = getConfig();
  if (cfg.receiver.lat != null) return;
  // receiver.json only exists on the HTTP source; with SBS set it manually.
  if (cfg.source?.mode === 'sbs') return;
  try {
    const url = cfg.dump1090Url.replace(/aircraft\.json.*/, 'receiver.json');
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const r = await res.json();
      if (r.lat != null && r.lon != null) {
        saveConfig({ receiver: { lat: r.lat, lon: r.lon } });
        console.log(`[tracker] receiver location detected: ${r.lat}, ${r.lon}`);
      }
    }
  } catch { /* fine — user can set it in Settings */ }
}

let pollTimer = null;
// (Re)build the go-around detector's nearby-airport index from the frequency DB.
// Called at startup and whenever the frequency dataset is (re)loaded.
export function rebuildAirportIndex() {
  const r = getConfig().receiver;
  if (r.lat == null) return;
  try {
    const a = airportsNear(r.lat, r.lon, 200);
    initGoAround(a);
    console.log(`[detect] go-around airport index: ${a.length} airports`);
  } catch (e) { console.warn('[detect] airport index failed:', e.message); }
}

// Re-seed the in-memory caches from disk after a restore, so it takes effect
// without a full restart (rarity ledgers, range outline, airport index).
export function reloadFromDisk() {
  try { initDetections(loadKnownIdentities()); } catch (e) { console.warn('[restore] detect reseed:', e.message); }
  try { initRange(); } catch (e) { console.warn('[restore] range reload:', e.message); }
  rebuildAirportIndex();
}

export function startTracker() {
  detectReceiver();
  initRange();
  try { initDetections(loadKnownIdentities()); } catch (e) { console.warn('[detect] seed failed:', e.message); }
  // Airport index for the go-around detector; the receiver may be auto-detected a
  // moment after start, so build it now and again shortly after.
  rebuildAirportIndex();
  setTimeout(rebuildAirportIndex, 12000);
  startMilFeed();
  maybeAutoRefreshPlaneDb();
  const loop = async () => {
    try {
      await pollOnce();
    } catch (e) {
      console.warn('[tracker] poll error:', e.message);
    }
    pollTimer = setTimeout(loop, getConfig().pollIntervalMs);
  };
  loop();
  // persist the accumulating range outline periodically (and on the way out)
  setInterval(() => { if (!getConfig().safeMode) saveRange(); }, 60000);
  process.once('SIGTERM', () => saveRange(true));
  process.once('SIGINT', () => saveRange(true));
  // housekeeping every 6h: prune DB + maybe refresh plane-alert-db
  setInterval(() => {
    if (getConfig().safeMode) return; // no DB writes in safe mode
    try { pruneOldData(getConfig().retentionDays); } catch (e) { console.warn('[db] prune failed:', e.message); }
    try { pruneTracks(getConfig().replayRetentionDays); } catch (e) { console.warn('[db] track prune failed:', e.message); }
    maybeAutoRefreshPlaneDb();
  }, 6 * 3600000);
}
