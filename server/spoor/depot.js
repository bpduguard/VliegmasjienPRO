// The Depot: every unit of rolling stock (trainset, coach or locomotive) ever seen,
// with what it is and the last train it ran. Pure functions; stored by db.js.
import { STOCK, stockFamily } from './stockinfo.js';

const DAY_MS = 86400000;
export const NEW_DAYS = 7; // a unit is "new" this long…
export const LEARN_DAYS = 7; // …but not during the first week, when everything is new

// The composition of a train (ns.js / irail.js: { parts }) → rows for the stock table.
// Regional operators do not publish unit numbers: those count per type.
export function compositionUnits(country, composition, op) {
  const out = new Map();
  for (const p of composition?.parts || []) {
    const type = String(p.type || '').slice(0, 40);
    if (!type) continue;
    const unit = String(p.id || '').slice(0, 16);
    if (!unit && (country !== 'NL' || !op || op === 'ns')) continue; // NS: the unit is still to be assigned
    const family = stockFamily(type);
    const cc = country.toLowerCase();
    const key = unit ? (cc === 'nl' ? `nl:${unit}` : `${cc}:${family}:${unit}`) : `${cc}:${op || '?'}:${type}`;
    if (out.has(key)) continue;
    out.set(key, {
      key, unit, type, sub: p.sub || '', family, op: op || null, cars: p.cars ?? null, lengthM: p.lengthM || null,
      seats1: p.seats1 ?? null, seats2: p.seats2 ?? null, bikes: p.bikes ?? null, facilities: p.facilities || [], image: p.image || ''
    });
  }
  return [...out.values()];
}

const RETIRED = new Set(['AM62', 'M4', 'M5']); // not in the list of types still to find
const stockCountry = (family) => (/^(AM|M\d|I1|HLE)/.test(family) ? 'BE' : 'NL');

// Rolling stock on a line where it does not normally run. `runs`: how many trains of
// earlier days on this line each family ran ({ family: n }), `trains` the number of
// those trains and `days` how many days they span.
export const ODD_MIN_TRAINS = 20, ODD_MIN_DAYS = 5;
export function oddFamilies(families, { runs, trains, days }) {
  if (trains < ODD_MIN_TRAINS || days < ODD_MIN_DAYS) return [];
  return [...new Set(families)].filter((f) => !runs[f]);
}

// One notification for everything special in a round.
export function stockMessage(events) {
  const line = (e) => (e.kind === 'odd' ? `${e.name} on ${e.origin} – ${e.destination} (${e.category} ${e.nr})` : `${e.kind === 'type' ? 'new type: ' : ''}${e.name} ${e.unit || ''} (${e.category} ${e.nr}${e.destination ? ` to ${e.destination}` : ''})`.replace(/ {2,}/g, ' '));
  const shown = events.slice(0, 8).map(line);
  if (events.length > 8) shown.push(`and ${events.length - 8} more`);
  const odd = events.filter((e) => e.kind === 'odd').length, fresh = events.length - odd;
  const title = [fresh ? `${fresh} never seen before` : '', odd ? `${odd} on an unusual line` : ''].filter(Boolean).join(', ');
  return { title: `🏭 Rolling stock: ${title}`, message: shown.join('\n') };
}

export const isNewUnit = (firstTs, startTs, now) => firstTs - startTs >= LEARN_DAYS * DAY_MS && now - firstTs < NEW_DAYS * DAY_MS;

// Rows of the stock table → what the Depot page shows. runningIds: trains on the map now.
export function depotView(rows, { startTs, runningIds = new Set(), today = '', now = Date.now(), photo = () => null } = {}) {
  const types = new Map();
  const items = rows.map((r) => {
    const running = r.last_day === today && runningIds.has(r.train_id) ? r.train_id : null;
    const fresh = isNewUnit(r.first_ts, startTs ?? now, now);
    const k = `${r.country}:${r.family}`;
    let t = types.get(k);
    if (!t) {
      const info = Object.hasOwn(STOCK, r.family) ? STOCK[r.family] : {};
      types.set(k, (t = {
        id: k, family: r.family, country: r.country, name: info.name || r.type, builder: info.builder || null, built: info.built || null, inService: info.inService || null,
        note: info.note || null, vmax: info.vmax || null, photo: photo(r.family), image: '', ops: [], fleet: info.fleet || null, numbered: 0, units: 0, running: 0, fresh: 0
      }));
    }
    t.units++; if (r.unit) t.numbered++; if (running) t.running++; if (fresh) t.fresh++;
    if (!t.image && r.image) t.image = r.image;
    if (r.op && !t.ops.includes(r.op)) t.ops.push(r.op);
    let facilities = [];
    try { facilities = JSON.parse(r.facilities) || []; } catch { /* */ }
    return {
      key: r.key, unit: r.unit, type: r.type, sub: r.sub, typeId: k, op: r.op, country: r.country, cars: r.cars, lengthM: r.length_m, seats1: r.seats1, seats2: r.seats2, bikes: r.bikes,
      facilities, image: r.image, firstTs: r.first_ts, lastTs: r.last_ts, days: r.days, nr: r.nr, category: r.category, origin: r.origin, destination: r.destination, running, fresh
    };
  });
  // types with a known fleet that were not seen yet: something left to find
  const missing = Object.entries(STOCK).filter(([f, x]) => x.fleet && !RETIRED.has(f) && !types.has(`${stockCountry(f)}:${f}`))
    .map(([f, x]) => ({ family: f, country: stockCountry(f), name: x.name, fleet: x.fleet, photo: photo(f) }));
  return {
    missing,
    since: startTs || null, learningUntil: startTs && now - startTs < LEARN_DAYS * DAY_MS ? startTs + LEARN_DAYS * DAY_MS : null,
    types: [...types.values()].sort((a, b) => b.units - a.units), items
  };
}
