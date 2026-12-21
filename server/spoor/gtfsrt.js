// GTFS-Realtime TripUpdates, decoded by hand: only the few protobuf fields we need
// (trip id, start date, per-stop delays, cancellations), so no protobuf library.
// Used for the official NMBS/SNCB realtime feed, which the owner requests from
// NMBS (it needs a contract/key); without it Belgian trains follow the timetable.
import { UpstreamError } from './http.js';

// --------------------------------------------------------------- protobuf reader
function reader(buf) {
  let pos = 0, lastLo = 0;
  const varint = () => {
    // lo keeps the exact low 32 bits: a negative int32 is a 10-byte varint
    // whose full value does not fit a double
    let res = 0, lo = 0, shift = 0, b;
    do {
      if (pos >= buf.length) throw new Error('truncated varint');
      b = buf[pos++];
      res += (b & 0x7f) * 2 ** shift;
      if (shift < 32) lo = (lo | ((b & 0x7f) << shift)) >>> 0;
      shift += 7;
    } while (b & 0x80);
    lastLo = lo;
    return res;
  };
  return {
    done: () => pos >= buf.length,
    // yields [fieldNumber, wireType, value]: value is a number (varint) or a Buffer
    next() {
      const key = varint();
      const field = Math.floor(key / 8), wt = key & 7;
      if (wt === 0) { const v = varint(); return [field, wt, v, lastLo]; }
      if (wt === 2) { const len = varint(); const v = buf.subarray(pos, pos + len); pos += len; return [field, wt, v]; }
      if (wt === 1) { pos += 8; return [field, wt, null]; }
      if (wt === 5) { pos += 4; return [field, wt, null]; }
      throw new Error(`unsupported wire type ${wt}`);
    }
  };
}
const fields = (buf, fn) => { const r = reader(buf); while (!r.done()) fn(...r.next()); };
// int32 delays are sent as two's-complement varints (negative = early)
const int32 = (lo) => lo | 0;

function decodeEvent(buf) {
  const e = {};
  fields(buf, (f, wt, v, lo) => { if (f === 1 && wt === 0) e.delay = int32(lo); if (f === 2 && wt === 0) e.time = v; });
  return e;
}

// FeedMessage → [{ tripId, startDate, cancelled, delay, stops: [{ seq, stopId, arrDelay, depDelay, skipped }] }]
export function decodeTripUpdates(buf) {
  const out = [];
  fields(buf, (f, wt, ent) => {
    if (f !== 2 || wt !== 2) return; // FeedMessage.entity
    fields(ent, (ef, ewt, tu) => {
      if (ef !== 3 || ewt !== 2) return; // FeedEntity.trip_update
      const u = { tripId: '', startDate: '', cancelled: false, delay: null, stops: [] };
      fields(tu, (tf, twt, v, tlo) => {
        if (tf === 1 && twt === 2) { // TripDescriptor
          fields(v, (df, dwt, dv) => {
            if (df === 1 && dwt === 2) u.tripId = dv.toString('utf8');
            if (df === 3 && dwt === 2) u.startDate = dv.toString('utf8');
            if (df === 4 && dwt === 0 && dv === 3) u.cancelled = true; // CANCELED
          });
        } else if (tf === 2 && twt === 2) { // StopTimeUpdate
          const s = { seq: null, stopId: '', arrDelay: null, depDelay: null, skipped: false };
          fields(v, (sf, swt, sv) => {
            if (sf === 1 && swt === 0) s.seq = sv;
            if (sf === 4 && swt === 2) s.stopId = sv.toString('utf8');
            if (sf === 2 && swt === 2) s.arrDelay = decodeEvent(sv).delay ?? null;
            if (sf === 3 && swt === 2) s.depDelay = decodeEvent(sv).delay ?? null;
            if (sf === 5 && swt === 0 && sv === 1) s.skipped = true; // SKIPPED
          });
          u.stops.push(s);
        } else if (tf === 5 && twt === 0) u.delay = int32(tlo);
      });
      if (u.tripId || u.stops.length) out.push(u);
    });
  });
  return out;
}

// --------------------------------------------------------------- fetch
// url and key come from the owner (Settings). http(s) only, no redirects, timeout.
export async function fetchTripUpdates(url, key) {
  if (!/^https?:\/\//i.test(url || '')) throw new UpstreamError('realtime URL must be http(s)');
  let res;
  try {
    res = await fetch(url, {
      headers: { 'user-agent': 'SpoormasjienPRO (self-hosted train map)', ...(key ? { 'Ocp-Apim-Subscription-Key': key } : {}) },
      redirect: 'error', signal: AbortSignal.timeout(20000)
    });
  } catch (e) { throw new UpstreamError(e?.name === 'TimeoutError' ? 'timeout' : (e?.message || 'network error')); }
  if (!res.ok) throw new UpstreamError(`HTTP ${res.status}`, res.status);
  return decodeTripUpdates(Buffer.from(await res.arrayBuffer()));
}

// Per train number: the latest delay we know, in seconds, keyed `${nr}`.
// GTFS trip ids → train numbers go through the timetable (tripToNr).
export function delaysByTrain(updates, tripToNr) {
  const out = new Map();
  for (const u of updates) {
    const nr = tripToNr(u.tripId);
    if (!nr) continue;
    const stops = u.stops.map((s) => ({ seq: s.seq, uic: (/(\d{7})(?:_\w+)?$/.exec(s.stopId) || [])[1] || '', delay: s.depDelay ?? s.arrDelay, skipped: s.skipped }));
    out.set(nr, { cancelled: u.cancelled, delay: u.delay, stops });
  }
  return out;
}
