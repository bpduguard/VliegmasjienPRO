// Live delays for trains whose feed has none (Belgium without the official realtime
// feed; the Netherlands, where the GPS feed carries no delays): every
// departure board lists, per train, its delay at that station. Reading the boards
// of the busiest stations in turn gives a recent delay for nearly every train
// that is running, which then corrects its estimated position.
//
// Polite on purpose: one board at a time, a few per minute, only while the train
// map is open or the owner's background features run, and each board cached.
// Pure functions + a small in-memory store.

// The Belgian stations with the most departures in the timetable (UIC codes).
export function busiestStations(index, n = 30) {
  const count = new Map();
  for (const r of index?.runs || []) {
    if (r.cat === 'BUS') continue;
    for (const [si] of r.stops) count.set(si, (count.get(si) || 0) + 1);
  }
  return [...count].map(([si, c]) => [index.stations[si]?.[0], c])
    .filter(([uic]) => /^88\d{5}$/.test(uic || ''))
    .sort((a, b) => b[1] - a[1]).slice(0, n).map(([uic]) => uic);
}

// Observations per train number: { uic → { delay (s), dep (epoch s), seen (ms), track } }.
export function createDelayStore({ keepMs = 2 * 3600 * 1000, country = 'BE' } = {}) {
  const byNr = new Map(), dest = new Map();
  return {
    // departures as normalizeIrailLiveboard gives them, for station `uic`
    add(uic, departures, nowMs = Date.now()) {
      let n = 0;
      for (const d of departures || []) {
        if (!/^\d{1,6}$/.test(d.nr || '') || d.country !== country) continue;
        const dep = Date.parse(d.time) / 1000;
        if (!Number.isFinite(dep)) continue;
        let m = byNr.get(d.nr);
        if (!m) byNr.set(d.nr, (m = new Map()));
        m.set(String(uic), { delay: Number.isFinite(d.delaySec) ? d.delaySec : (d.delayMin || 0) * 60, dep, seen: nowMs, cancelled: !!d.cancelled, track: d.track || null });
        if (d.destination) dest.set(d.nr, d.destination);
        n++;
      }
      return n;
    },
    // nr → the realtime shape the estimator understands (per-stop delays)
    realtime(nowMs = Date.now()) {
      const out = new Map();
      for (const [nr, m] of byNr) {
        for (const [uic, o] of m) if (nowMs - o.seen > keepMs || o.dep * 1000 < nowMs - keepMs) m.delete(uic);
        if (!m.size) { byNr.delete(nr); dest.delete(nr); continue; }
        const stops = [...m].sort((a, b) => a[1].dep - b[1].dep)
          .map(([uic, o]) => ({ uic, delay: o.delay, skipped: o.cancelled, dep: o.dep, track: o.track }));
        out.set(nr, { cancelled: false, delay: stops[0].delay, stops, destination: dest.get(nr) || null });
      }
      return out;
    },
    size: () => byNr.size
  };
}
