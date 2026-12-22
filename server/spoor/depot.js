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
        note: info.note || null, vmax: info.vmax || null, photo: photo(r.family), image: '', ops: [], units: 0, running: 0, fresh: 0
      }));
    }
    t.units++; if (running) t.running++; if (fresh) t.fresh++;
    if (!t.image && r.image) t.image = r.image;
    if (r.op && !t.ops.includes(r.op)) t.ops.push(r.op);
    let facilities = [];
    try { facilities = JSON.parse(r.facilities) || []; } catch { /* */ }
    return {
      key: r.key, unit: r.unit, type: r.type, sub: r.sub, typeId: k, op: r.op, country: r.country, cars: r.cars, lengthM: r.length_m, seats1: r.seats1, seats2: r.seats2, bikes: r.bikes,
      facilities, image: r.image, firstTs: r.first_ts, lastTs: r.last_ts, days: r.days, nr: r.nr, category: r.category, origin: r.origin, destination: r.destination, running, fresh
    };
  });
  return {
    since: startTs || null, learningUntil: startTs && now - startTs < LEARN_DAYS * DAY_MS ? startTs + LEARN_DAYS * DAY_MS : null,
    types: [...types.values()].sort((a, b) => b.units - a.units), items
  };
}
