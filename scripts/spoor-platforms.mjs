// Builds server/spoor/platforms.json: where every platform track of the Dutch and
// Belgian stations lies, so a train can stand on its own track on the map.
// Run by hand when stations change (the download is ~70 MB, too much for every Pi):
//   node scripts/spoor-platforms.mjs <NMBS gtfs zip> <stations json: DATA_DIR/spoor-stations.json>
// NL: ProRail platform edges (with their track number), moved to the nearest track.
// BE: platform positions of the NMBS timetable (one point per platform; an island
//     platform gives both of its tracks the same point) + Infrabel's geometry of every
//     track. Which side of an island has which number follows from the order of the
//     numbers across the station; with one island only, from trains keeping left.
//     (Keeping left says nothing about an island between two parallel lines.)
import fs from 'node:fs';
import { buildIndex, localDate } from '../server/spoor/gtfs.js';
import { listZip, zipLines } from '../server/spoor/zip.js';
import { parseCsvLine, uicFromStopId } from '../server/spoor/gtfs.js';

const [zip, stationsFile] = process.argv.slice(2);
const PRORAIL = 'https://maps.prorail.nl/arcgis/rest/services';
const INFRABEL = 'https://opendata.infrabel.be/api/explore/v2.1/catalog/datasets/geografische-positie-van-alle-spoorsegmenten/exports/json';
const KY = 110574, kx = (lat) => 111320 * Math.cos(lat * Math.PI / 180);
const r5 = (x) => Math.round(x * 1e5) / 1e5;
const getJson = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(180000) }); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.json(); };

// ---- all track of a country as short segments in a grid ([lon, lat] pairs)
function grid(lines) {
  const C = 0.002, cells = new Map();
  for (const l of lines) for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i], n = Math.max(1, Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) / C)), keys = new Set();
    for (let k = 0; k <= n; k++) keys.add(`${Math.floor((a[0] + (b[0] - a[0]) * k / n) / C)}:${Math.floor((a[1] + (b[1] - a[1]) * k / n) / C)}`);
    for (const k of keys) { if (!cells.has(k)) cells.set(k, []); cells.get(k).push([a, b]); }
  }
  // nearest point per segment within maxM of (lat, lon): { d, dx, dy (m), ux, uy (direction) }
  return (lat, lon, maxM) => {
    const X = kx(lat), out = [], cx = Math.floor(lon / C), cy = Math.floor(lat / C), seen = new Set();
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const s of cells.get(`${cx + i}:${cy + j}`) || []) {
      if (seen.has(s)) continue; seen.add(s);
      const ax = (s[0][0] - lon) * X, ay = (s[0][1] - lat) * KY, bx = (s[1][0] - lon) * X, by = (s[1][1] - lat) * KY;
      const L = Math.hypot(bx - ax, by - ay); if (!L) continue;
      const t = Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / (L * L)));
      const dx = ax + t * (bx - ax), dy = ay + t * (by - ay), d = Math.hypot(dx, dy);
      if (d <= maxM) out.push({ d, dx, dy, ux: (bx - ax) / L, uy: (by - ay) / L });
    }
    return out.sort((a, b) => a.d - b.d);
  };
}

const stations = {};
const put = (uic, track, pts) => { (stations[uic] ||= {})[track] = pts.map(([a, b]) => [r5(a), r5(b)]); };

// ------------------------------------------------------------------ Netherlands
async function layer(path, fields) {
  const out = [];
  for (let k = 0; ;) {
    const j = await getJson(`${PRORAIL}/${path}/query?where=1%3D1&outFields=${fields}&outSR=4326&returnGeometry=true&resultOffset=${k}&resultRecordCount=2000&orderByFields=OBJECTID&f=json`);
    if (j.error) throw new Error(JSON.stringify(j.error));
    out.push(...j.features); k += j.features.length;
    if (!j.exceededTransferLimit || !j.features.length) return out;
  }
}
{
  const [walls, tracks] = await Promise.all([layer('Transfer/MapServer/2', 'OBJECTID,DIENSTREGELPUNTSPOORNAAM,STATIONSNAAM_AFKORTING,IN_GEBRUIK'), layer('ProRail_basiskaart/MapServer/9', 'OBJECTID')]);
  const near = grid(tracks.flatMap((t) => t.geometry?.paths || []));
  const uicOf = new Map(JSON.parse(fs.readFileSync(stationsFile)).filter((s) => s.code && s.country === 'NL').map((s) => [s.code.toUpperCase(), s.uic]));
  const longest = new Map(); let off = 0;
  for (const w of walls) {
    const a = w.attributes, uic = uicOf.get(String(a.STATIONSNAAM_AFKORTING || '').toUpperCase()), track = String(a.DIENSTREGELPUNTSPOORNAAM || '').trim();
    if (!uic || !/^[1-9]\d?[a-z]?$/.test(track) || a.IN_GEBRUIK === 'Nee') continue;
    for (const p of w.geometry?.paths || []) {
      // a point every ~50 m along the edge, on the track beside it
      const pts = []; let len = 0, next = 0;
      p.forEach(([lon, lat], i) => {
        if (i) len += Math.hypot((lon - p[i - 1][0]) * kx(lat), (lat - p[i - 1][1]) * KY);
        if (len < next && i < p.length - 1) return;
        next = len + 50;
        const n = near(lat, lon, 6)[0];
        if (n) pts.push([lat + n.dy / KY, lon + n.dx / kx(lat)]); else off++;
      });
      const key = `${uic}|${track}`;
      if (pts.length && len > (longest.get(key) || 0)) { longest.set(key, len); put(uic, track, pts); }
    }
  }
  console.log(`NL: ${longest.size} tracks; ${off} edge points without a track within 6 m`);
}

// ------------------------------------------------------------------ Belgium
{
  const near = grid((await getJson(INFRABEL)).map((s) => s.geo_shape?.geometry?.coordinates).filter((c) => Array.isArray(c?.[0])));
  const at = new Map(); // uic → [{ lat, lon, tracks }]
  let head = null;
  for await (const line of zipLines(zip, (await listZip(zip)).get('stops.txt'))) {
    const f = parseCsvLine(line);
    if (!head) { head = f; continue; }
    const r = Object.fromEntries(head.map((h, i) => [h.trim(), f[i]]));
    const uic = uicFromStopId(r.stop_id), track = (r.platform_code || '').trim();
    if (!/^88/.test(uic || '') || !/^[0-9A-Z]{1,4}$/i.test(track)) continue;
    const list = at.get(uic) || at.set(uic, []).get(uic), lat = +r.stop_lat, lon = +r.stop_lon;
    const p = list.find((x) => x.lat === lat && x.lon === lon) || (list.push({ lat, lon, tracks: [] }), list.at(-1));
    p.tracks.push(track);
  }
  // Which way do trains leave from each track? Belgian trains keep left.
  const day = Date.now(), idx = await buildIndex(zip, [localDate(day)]), votes = new Map();
  for (const run of idx.runs) run.stops.forEach(([si, , , track], i) => {
    if (!track) return;
    const s = idx.stations[si], a = idx.stations[(run.stops[i - 1] || run.stops[i])[0]], b = idx.stations[(run.stops[i + 1] || run.stops[i])[0]];
    const x = (b[3] - a[3]) * kx(s[2]), y = (b[2] - a[2]) * KY, L = Math.hypot(x, y);
    if (L) { const k = `${s[0]}|${track}`, v = votes.get(k) || [0, 0]; votes.set(k, [v[0] + x / L, v[1] + y / L]); }
  });
  let single = 0, island = 0, byOrder = 0, byLeft = 0, unsure = 0, agree = 0, disagree = 0; const twice = [];
  for (const [uic, list] of at) {
    const ref = list.map((p) => near(p.lat, p.lon, 14)[0]).find(Boolean);
    if (!ref) continue;
    const nx = -ref.uy, ny = ref.ux; // across the tracks: left of (ux, uy)
    const o = list[0], across = (p) => (p.lon - o.lon) * kx(o.lat) * nx + (p.lat - o.lat) * KY * ny;
    // Does the track number rise in that direction? Compared within a series (1–6,
    // 11–14, 21–24: levels on top of each other in Antwerp), else over all of them.
    const num = (p) => { const n = p.tracks.map((t) => parseInt(t, 10)).filter(Number.isFinite); return n.length ? n.reduce((a, b) => a + b) / n.length : null; };
    const rising = (ps) => {
      let up = 0, pairs = 0;
      for (const p of ps) for (const q of ps) if (num(p) < num(q) && Math.abs(across(q) - across(p)) > 4) { up += Math.sign(across(q) - across(p)); pairs++; }
      return pairs && Math.abs(up) >= pairs * 0.6 ? Math.sign(up) : 0;
    };
    const numbered = list.filter((p) => num(p) != null), ser = (n) => Math.floor((parseInt(n, 10) - 1) / 10), series = (p) => ser(num(p)), all = rising(numbered);
    const orderOf = (p) => rising(numbered.filter((q) => series(q) === series(p))) || all;
    const later = [];
    for (const p of list) {
      const c = near(p.lat, p.lon, 14), here = c.filter((k) => Math.abs(k.ux * ref.ux + k.uy * ref.uy) > 0.7);
      const side = (s) => here.find((k) => Math.sign(k.dx * nx + k.dy * ny) === s);
      const L = side(1), R = side(-1), place = (t, k) => put(uic, t, [[p.lat + k.dy / KY, p.lon + k.dx / kx(p.lat)]]);
      const tracks = p.tracks.filter((t) => /^\d/.test(t)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
      const left = (t) => { const v = votes.get(`${uic}|${t}`); if (!v) return 0; const along = v[0] * ref.ux + v[1] * ref.uy; return Math.abs(along) < 3 ? 0 : Math.sign(along); }; // +1: its trains run along (ux,uy), so the track is the left one
      if (tracks.length === 1 && c[0]) {
        if (L && R && Math.abs(L.d - R.d) < 1) { later.push([p, tracks[0], L, R]); continue; } // an island with one number
        single++; place(tracks[0], c[0]); continue;
      }
      if (tracks.length !== 2 || !L || !R) { if (tracks.length) unsure += tracks.length; continue; }
      island++;
      const order = orderOf(p), l = left(tracks[0]) - left(tracks[1]), keep = Math.sign(l);
      if (order && keep) { if ((order > 0) === (keep < 0)) agree++; else { disagree++; } }
      const hi = order || -keep; // +1: the higher number lies on the left side
      if (!hi) { unsure += 2; continue; }
      if (order) byOrder++; else byLeft++;
      place(tracks[1], hi > 0 ? L : R); place(tracks[0], hi > 0 ? R : L);
    }
    // the free side, when the other one has its number already
    const same = ([p], [q]) => { const dx = (q[1] - p[1]) * kx(p[0]), dy = (q[0] - p[0]) * KY; return Math.abs(dx * nx + dy * ny) < 1.5 && Math.hypot(dx, dy) < 60; };
    const spot = (p, k) => [[p.lat + k.dy / KY, p.lon + k.dx / kx(p.lat)]];
    for (const [p, t, L, R] of later) {
      const free = [L, R].filter((k) => !Object.entries(stations[uic] || {}).some(([o, q]) => ser(o) === ser(t) && same(q, spot(p, k))));
      if (free.length === 1) { single++; put(uic, t, spot(p, free[0])); } else unsure++;
    }
    // two numbers on one track (of one level): one of them is wrong, so leave both out
    const t = Object.entries(stations[uic] || {}), bad = new Set();
    t.forEach(([a, q], i) => t.slice(i + 1).forEach(([b, w]) => { if (ser(a) === ser(b) && same(q, w)) { bad.add(a).add(b); twice.push(`${uic}:${a}=${b}`); } }));
    for (const k of bad) { delete stations[uic][k]; unsure++; }
  }
  console.log(`BE: ${single} single, ${island} islands (${byOrder} by order, ${byLeft} by left-hand running), ${unsure} tracks left out; the two ways agree ${agree}×, differ ${disagree}×`);
  console.log(`  two numbers on one track, left out: ${twice.join(' ')}`);
}
const out = { source: 'Platform tracks. NL: ProRail (platform edges, track). BE: NMBS/SNCB timetable (platform positions), Infrabel open data (track). Built by scripts/spoor-platforms.mjs', stations };
fs.writeFileSync(new URL('../server/spoor/platforms.json', import.meta.url), JSON.stringify(out).replace(/("\d{7}":)/g, '\n$1') + '\n');
console.log(Object.keys(stations).length, 'stations');
