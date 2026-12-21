// Merge the station lists of the different sources into one, keyed by UIC code, so
// a border station (Roosendaal, Essen, Maastricht…) appears once. For each country
// the home operator's record wins: NS for the Netherlands, iRail (NMBS) for Belgium.

const PREFERRED = { NL: 'ns', BE: 'irail' };

export function mergeStations(...lists) {
  const byKey = new Map();
  for (const list of lists) {
    for (const s of list || []) {
      // no UIC code: fall back to name + rounded position so it isn't merged wrongly
      const key = s.uic || `${s.name.toLowerCase()}@${s.lat.toFixed(3)},${s.lon.toFixed(3)}`;
      const prev = byKey.get(key);
      if (!prev) { byKey.set(key, { ...s }); continue; }
      const country = prev.country || s.country;
      const pref = PREFERRED[country];
      const winner = s.source === pref && prev.source !== pref ? s : prev;
      const other = winner === s ? prev : s;
      byKey.set(key, { ...winner, country, code: winner.code || other.code });
    }
  }
  // only the Netherlands and Belgium for now: the other countries in the iRail list
  // are just the international stops of Belgian trains
  return [...byKey.values()]
    .filter((s) => s.country === 'NL' || s.country === 'BE')
    .map(({ uic, code, name, country, lat, lon }) => ({ uic, code, name, country, lat: round5(lat), lon: round5(lon) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const round5 = (v) => Math.round(v * 1e5) / 1e5;
