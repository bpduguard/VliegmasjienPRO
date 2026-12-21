// iRail (api.irail.be): the open community API for the Belgian railways (NMBS/SNCB).
// No key needed. iRail asks clients not to harvest it, so this module only fetches
// the (rarely changing) station list and data for one train when someone asks for
// it, and everything is cached.
import { getJson } from './http.js';

export const IRAIL_BASE = 'https://api.irail.be/v1';

const num = (v) => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : null;
};
const str = (v) => (v == null ? '' : String(v).trim());

export async function fetchIrailStations(lang = 'nl') {
  const json = await getJson(`${IRAIL_BASE}/stations/?format=json&lang=${encodeURIComponent(lang)}`, { timeoutMs: 20000 });
  return normalizeIrailStations(json);
}

// iRail ids look like "BE.NMBS.008821006": the last part is the UIC code with a
// leading zero. locationX is the longitude, locationY the latitude.
export function normalizeIrailStations(json) {
  const list = Array.isArray(json?.station) ? json.station : [];
  const out = [];
  for (const s of list) {
    const lat = num(s?.locationY);
    const lon = num(s?.locationX);
    const name = str(s?.name || s?.standardname);
    if (!name || lat == null || lon == null || (lat === 0 && lon === 0)) continue;
    const m = /(\d{7,9})$/.exec(str(s?.id));
    const uic = m ? m[1].replace(/^0+/, '') : '';
    out.push({
      uic,
      code: '',
      name,
      // the first two UIC digits are the country: 88 = Belgium, 84 = the Netherlands
      country: uic.startsWith('88') ? 'BE' : uic.startsWith('84') ? 'NL' : '',
      lat, lon,
      source: 'irail'
    });
  }
  return out;
}
