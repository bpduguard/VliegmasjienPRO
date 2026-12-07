// Optional public ADS-B overlay: crowdsourced aircraft from adsb.lol / adsb.fi
// for a radius around the receiver. This is a DISPLAY-ONLY feed — it is never
// written to the database and never touches the sightings/tracks/statistics
// pipeline, which stays exclusively your own antenna. Cached + rate-limited so
// we stay well within the providers' free limits (we also feed them back).
import { extFetch } from './enrich.js';
import { haversineKm } from './geo.js';

const NM_KM = 1.852;

const SOURCES = {
  // both take a radius in nautical miles, centred on lat/lon
  adsblol: (lat, lon, r) => `https://api.adsb.lol/v2/point/${lat}/${lon}/${r}`,
  adsbfi: (lat, lon, r) => `https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/${r}`
};
export const MAX_RADIUS_NM = 250; // the providers' free "point" APIs cap here
const TTL = 10000;                // don't refetch the same view more than ~every 10s
const cache = new Map();          // key -> { ts, data }

// Map one readsb/ADSBx v2 `ac` entry to the compact shape the client needs.
function mapAircraft(a) {
  const gs = a.gs ?? null;
  const altNum = typeof a.alt_baro === 'number' ? a.alt_baro : null;
  // On the ground when the feed flags it "ground", or when the target is
  // effectively stationary: a groundspeed under ~30 kt is parked/taxiing, never
  // flying (airliners don't cruise that slow). This is independent of field
  // elevation, unlike a raw altitude threshold, and catches the feeds that report
  // a low numeric altitude for a grounded aircraft instead of the "ground" flag —
  // the parked fleets at distant hubs that otherwise reappear at larger radius.
  // A parked aircraft that reports a position but no velocity (gs null) and no
  // real altitude is a surface contact too; a genuine flight always reports gs.
  const ground = a.alt_baro === 'ground'
    || (gs != null && gs < 30)
    || (gs == null && (altNum == null || altNum <= 0));
  return {
    hex: (a.hex || a.icao || '').toLowerCase().replace('~', ''),
    flight: (a.flight || '').trim() || null,
    registration: a.r || null,
    type: a.t || null,
    category: a.category || null,
    alt: ground ? 0 : altNum,
    gs,
    track: a.track ?? a.true_heading ?? null,
    squawk: a.squawk || null,
    emergency: a.emergency && a.emergency !== 'none' ? a.emergency : null,
    onGround: ground,
    lat: a.lat ?? null,
    lon: a.lon ?? null
  };
}

// Returns { src, aircraft, count, stale? }. Throws only if there's no data at all.
export async function getPublicFeed(src, lat, lon, radiusNm) {
  const build = SOURCES[src];
  if (!build) throw new Error('unknown source');
  const r = Math.min(MAX_RADIUS_NM, Math.max(10, Math.round(Number(radiusNm)) || 150));
  const key = `${src}:${lat.toFixed(3)}:${lon.toFixed(3)}:${r}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < TTL) return hit.data;
  try {
    const url = process.env.PUBLICFEED_TEST_URL || build(lat.toFixed(4), lon.toFixed(4), r);
    const resp = await extFetch(url, { signal: AbortSignal.timeout(12000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const j = await resp.json();
    const list = j.ac || j.aircraft || [];
    const aircraft = list.map(mapAircraft)
      .filter((a) => a.hex && Number.isFinite(a.lat) && Number.isFinite(a.lon))
      // Airborne only: a 150 NM radius covers dozens of airports whose parked /
      // taxiing aircraft pile into overlapping blobs at each field — pure clutter
      // for a "what's flying near me" overlay. Your own antenna still shows ground
      // traffic nearby; this filter is only for the public overlay.
      .filter((a) => !a.onGround)
      // Hard distance bound: this is a "within R NM of the receiver" overlay, so
      // nothing outside that radius may ever be shown. Whatever a provider returns
      // (an out-of-area record, a bad/!= position, a decode glitch), an aircraft
      // farther than the requested radius is dropped — this is the invariant that
      // kills any phantom marker far from the receiver, not just a clutter trim.
      .filter((a) => haversineKm(lat, lon, a.lat, a.lon) <= r * NM_KM * 1.15)
      .slice(0, 600); // safety cap so a very busy area can't flood the client
    const data = { src, aircraft, count: aircraft.length };
    cache.set(key, { ts: Date.now(), data });
    if (cache.size > 40) cache.clear();
    return data;
  } catch (e) {
    if (hit) return { ...hit.data, stale: true }; // ride out a brief provider hiccup
    throw e;
  }
}
