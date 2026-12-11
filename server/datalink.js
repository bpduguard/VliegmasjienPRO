// Datalink (ACARS / VDL2 / CPDLC / ADS-C) receiver.
//
// Accepts the JSON that the usual open-source decoders emit — the same feeds
// docker-acarshub (github.com/sdr-enthusiasts/docker-acarshub) ingests:
//   - dumpvdl2   (VDL Mode 2)  `--output decoded:json:udp:address=<this host>,port=5555`
//   - acarsdec   (VHF ACARS)   `-j <this host>:5550` (or `-o 4` builds)
//   - vdlm2dec   (VDL Mode 2)  `--jsondump-udp <this host>:5555`
//   - dumphfdl   (HFDL)        `--output decoded:json:udp:address=<this host>,port=5556`
//   - acars_router             TCP serve ports (15550 ACARS, 15555 VDLM2, 15556 HFDL)
// Inputs: any number of UDP listen ports and/or TCP "host:port" targets (we
// connect out, newline-delimited JSON). The decoder is auto-detected per message.
//
// Only frames that carry content are kept (an ACARS message, CPDLC, ADS-C or a
// CPDLC logon); the bulk of VDL2 traffic is link-layer housekeeping and is only
// counted. Messages are linked to an aircraft by ICAO hex (VDL2/HFDL carry it);
// for plain ACARS the hex is resolved from the registration via the live map.
import dgram from 'node:dgram';
import net from 'node:net';
import { getConfig } from './config.js';
import { insertDatalinkRows, pruneDatalink, hexForRegistration } from './db.js';
import { getAircraftList, getAircraft } from './tracker.js';

// ---------------------------------------------------------------- pure helpers

// Split a text buffer into complete top-level JSON object strings. Handles
// newline-delimited JSON, several objects in one UDP datagram and objects split
// across TCP chunks. Returns { objects: [string], rest: string }.
export function splitJsonObjects(buf) {
  const objects = [];
  let depth = 0, inStr = false, esc = false, start = -1;
  for (let i = 0; i < buf.length; i++) {
    const ch = buf[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { if (depth > 0) inStr = true; continue; }
    if (ch === '{') { if (depth === 0) start = i; depth++; }
    else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) { objects.push(buf.slice(start, i + 1)); start = -1; }
    }
  }
  const rest = depth > 0 && start >= 0 ? buf.slice(start) : '';
  return { objects, rest };
}

// Depth-first search for the first value stored under one of `keys`.
export function findKey(obj, keys, maxDepth = 14) {
  const want = new Set(keys);
  const stack = [[obj, 0]];
  while (stack.length) {
    const [o, d] = stack.pop();
    if (!o || typeof o !== 'object' || d > maxDepth) continue;
    for (const [k, v] of Object.entries(o)) {
      if (want.has(k)) return { key: k, value: v };
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') stack.push([v, d + 1]);
  }
  return null;
}

// Keys that are protocol plumbing rather than content — skipped in summaries.
const NOISE_KEYS = new Set([
  'crc_ok', 'err', 'crc', 'more', 'reassembly', 'version', 'ver', 'checksum', 'atn_checksum',
  'spdu_id', 'spdu_type', 'x225_spdu', 'x227_apdu', 'transport_connection', 'priority',
  'blk_id', 'ack', 'mode', 'msg_num_seq', 'gs_addr', 'air_addr', 'tag', 'len', 'mfi'
]);

// Flatten a decoded (CPDLC / ADS-C / context-management) tree into a short list
// of readable "key: value" lines, so the UI can show something meaningful without
// knowing every ASN.1 message shape. Capped to keep rows small.
export function summarizeTree(tree, max = 14) {
  const out = [];
  const walk = (o, label) => {
    if (out.length >= max) return;
    if (o == null) return;
    if (typeof o !== 'object') {
      const v = String(o).trim();
      if (v && label && !NOISE_KEYS.has(label)) out.push(`${label.replace(/_/g, ' ')}: ${v.slice(0, 120)}`);
      else if (v && !label) out.push(v.slice(0, 120));
      return;
    }
    if (Array.isArray(o)) { for (const x of o) walk(x, label); return; }
    for (const [k, v] of Object.entries(o)) {
      if (NOISE_KEYS.has(k)) continue;
      walk(v, k);
      if (out.length >= max) return;
    }
  };
  walk(tree, '');
  return [...new Set(out)];
}

const hexRe = /^[0-9a-f]{6}$/i;
function asHex(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 0xffffff) return v.toString(16).padStart(6, '0');
  const s = String(v).trim().replace(/^0x/i, '');
  return hexRe.test(s) ? s.toLowerCase() : null;
}
const cleanReg = (r) => (r ? String(r).trim().replace(/^\.+/, '').toUpperCase() : '') || null;
const cleanFlight = (f) => (f ? String(f).trim().toUpperCase() : '') || null;
const str = (v) => (v == null ? null : String(v));

// Turn one decoder JSON object into a normalized message, or null when the frame
// carries no content worth keeping. Shape:
// { ts, src, hex, reg, flight, kind, label, sublabel, dir, freq, sig, station,
//   msgno, text, decoded }
export function normalizeMessage(o) {
  if (!o || typeof o !== 'object') return null;
  let ts = Date.now(), src = 'acars', hex = null, dir = null, freq = null, sig = null, station = null;

  if (o.vdl2) {
    // dumpvdl2
    const v = o.vdl2;
    src = 'vdl2';
    if (v.t?.sec) ts = v.t.sec * 1000 + Math.round((v.t.usec || 0) / 1000);
    if (v.freq) freq = v.freq / 1e6;
    if (typeof v.sig_level === 'number') sig = v.sig_level;
    station = str(v.station || o.station_id || null);
    const a = v.avlc || {};
    if (a.src?.type === 'Aircraft') { hex = asHex(a.src.addr); dir = 'down'; }
    else if (a.dst?.type === 'Aircraft') { hex = asHex(a.dst.addr); dir = 'up'; }
  } else if (o.hfdl) {
    // dumphfdl
    const h = o.hfdl;
    src = 'hfdl';
    if (h.t?.sec) ts = h.t.sec * 1000 + Math.round((h.t.usec || 0) / 1000);
    if (h.freq) freq = h.freq / 1e6;
    if (typeof h.sig_level === 'number') sig = h.sig_level;
    station = str(h.station || o.station_id || null);
    const icao = findKey(h, ['icao']);
    hex = asHex(icao?.value);
    const s = h.lpdu?.src?.type || '';
    dir = /aircraft/i.test(s) ? 'down' : /ground/i.test(s) ? 'up' : null;
  } else {
    // acarsdec / vdlm2dec (flat objects)
    const app = String(o.app?.name || '').toLowerCase();
    src = app.includes('vdlm2') || o.vdl2 || (o.freq && o.freq > 136.5 && o.freq < 137.1 && o.icao != null) ? 'vdl2' : 'acars';
    if (typeof o.timestamp === 'number') ts = Math.round(o.timestamp * 1000);
    if (typeof o.freq === 'number') freq = o.freq > 1e5 ? o.freq / 1e6 : o.freq;
    if (typeof o.level === 'number') sig = o.level;
    station = str(o.station_id || null);
    hex = asHex(o.icao);
    // acarsdec marks direction loosely: uplinks have no msgno / have "toaddr"
    if (o.toaddr != null) dir = 'up';
    else if (o.msgno || o.flight) dir = 'down';
  }

  // ACARS payload (nested under "acars" for dumpvdl2/dumphfdl, flat for acarsdec).
  const acarsHit = (o.vdl2 || o.hfdl) ? findKey(o.vdl2 || o.hfdl, ['acars']) : null;
  const acars = acarsHit ? acarsHit.value : (o.label != null || o.text != null ? o : null);

  // Decoded applications: CPDLC (FANS-1/A or ATN), ADS-C, ATN context management.
  const root = o.vdl2 || o.hfdl || o.libacars || o;
  const cpdlc = findKey(root, ['cpdlc', 'fans1a_cpdlc_msg', 'fans1a_cpdlc_connect_request',
    'fans1a_cpdlc_connect_confirm', 'fans1a_cpdlc_disconnect_request']);
  const adsc = cpdlc ? null : findKey(root, ['adsc_v2', 'adsc_msg', 'adsc_disconnect_request']);
  const cm = cpdlc || adsc ? null : findKey(root, ['context_mgmt']);

  if (!acars && !cpdlc && !adsc && !cm) return null; // link-layer housekeeping only

  const decodedHit = cpdlc || adsc || cm;
  const kind = cpdlc ? 'cpdlc' : adsc ? 'adsc' : cm ? 'cm' : 'acars';
  const text = acars ? (str(acars.msg_text ?? acars.text) || '').trim() : '';
  const reg = cleanReg(acars?.reg ?? acars?.tail ?? findKey(root, ['air_addr'])?.value);
  const flight = cleanFlight(acars?.flight);
  const label = acars?.label != null ? String(acars.label) : (kind === 'cm' ? 'CM' : null);
  const sublabel = acars?.sublabel != null ? String(acars.sublabel) : null;
  const msgno = acars ? str(acars.msg_num ?? acars.msgno ?? null) : null;
  let decoded = null;
  if (decodedHit) {
    const lines = summarizeTree(decodedHit.value);
    decoded = { type: decodedHit.key, lines };
  } else if (o.libacars && typeof o.libacars === 'object') {
    decoded = { type: 'libacars', lines: summarizeTree(o.libacars) };
  }
  return {
    ts, src, hex, reg, flight, kind, label, sublabel, dir,
    freq: freq != null ? Math.round(freq * 1000) / 1000 : null,
    sig: sig != null ? Math.round(sig * 10) / 10 : null,
    station, msgno, text: text || null, decoded
  };
}

// Common ACARS labels (ARINC 618/620). Only well-established meanings; anything
// else is shown as the raw label. Airline-defined labels vary per operator.
export const LABELS = {
  '_d': 'Acknowledgement (no text)',
  'Q0': 'Link test',
  'SQ': 'Ground station squitter',
  'SA': 'Media advisory (link status)',
  'H1': 'Crew / FMS message',
  'QP': 'OUT (left the gate)',
  'QQ': 'OFF (took off)',
  'QR': 'ON (landed)',
  'QS': 'IN (at the gate)',
  'AA': 'ATC / CPDLC (FANS-1/A) uplink',
  'BA': 'ATC / CPDLC (FANS-1/A) downlink',
  'A6': 'ADS-C request (uplink)',
  'B6': 'ADS-C report (downlink)',
  'CM': 'CPDLC logon / context management'
};

// ---------------------------------------------------------------- runtime

const inputs = new Map(); // key -> { kind, target, socket, connected, error, messages, frames, lastTs, timer }
const stats = { frames: 0, kept: 0, dropped: 0, parseErrors: 0, since: Date.now() };
let pending = [];
let flushTimer = null;
let pruneTimer = null;
let broadcastFn = null;
const recentKeys = new Map(); // dedupe key -> ts

export function setDatalinkBroadcast(fn) { broadcastFn = fn; }

export function datalinkConfig() {
  const c = getConfig().datalink || {};
  return {
    enabled: !!c.enabled,
    udpPorts: parsePorts(c.udpPorts),
    tcpTargets: parseTargets(c.tcpTargets),
    retentionDays: Math.max(1, Math.min(365, parseInt(c.retentionDays, 10) || 14))
  };
}
// "Configured" = switched on AND at least one input set. Only then does the UI
// show the Datalink tab / detail section (no empty pages for everyone else).
export function datalinkActive() {
  const c = datalinkConfig();
  return c.enabled && (c.udpPorts.length > 0 || c.tcpTargets.length > 0);
}

export function parsePorts(v) {
  const list = Array.isArray(v) ? v : String(v ?? '').split(/[\s,;]+/);
  const out = [];
  for (const p of list) {
    const n = parseInt(p, 10);
    if (n >= 1 && n <= 65535 && !out.includes(n)) out.push(n);
  }
  return out;
}
export function parseTargets(v) {
  const list = Array.isArray(v) ? v : String(v ?? '').split(/[\s,;]+/);
  const out = [];
  for (const t of list) {
    const m = String(t).trim().match(/^\[?([A-Za-z0-9.\-_:]+?)\]?:(\d{1,5})$/);
    if (!m) continue;
    const port = parseInt(m[2], 10);
    if (port < 1 || port > 65535) continue;
    const key = `${m[1]}:${port}`;
    if (!out.some((x) => x.key === key)) out.push({ host: m[1], port, key });
  }
  return out;
}

function resolveIdentity(m) {
  // Fill in the hex from the live map (registration / flight) when the decoder
  // didn't carry one (plain ACARS), and fill reg/flight from the map when it did.
  if (!m.hex && m.reg) {
    const key = m.reg.replace(/-/g, '');
    const live = getAircraftList().find((a) => (a.registration || '').toUpperCase().replace(/-/g, '') === key);
    m.hex = live?.hex || hexForRegistration(m.reg) || null;
  }
  if (m.hex) {
    const ac = getAircraft(m.hex);
    if (ac) {
      if (!m.reg && ac.registration) m.reg = String(ac.registration).toUpperCase();
      m.callsign = ac.flight ? String(ac.flight).trim() : null;
    }
  }
  return m;
}

function isDuplicate(m) {
  const now = Date.now();
  if (recentKeys.size > 5000) {
    for (const [k, t] of recentKeys) if (now - t > 60000) recentKeys.delete(k);
  }
  const key = [m.hex || m.reg || '', m.kind, m.label || '', m.msgno || '', (m.text || '').slice(0, 200),
    m.decoded ? m.decoded.lines.join('|').slice(0, 200) : ''].join('§');
  const prev = recentKeys.get(key);
  recentKeys.set(key, now);
  return prev != null && now - prev < 30000;
}

export function ingestText(text, input) {
  const { objects } = splitJsonObjects(text);
  for (const s of objects) ingestObjectString(s, input);
}
function ingestObjectString(s, input) {
  stats.frames++;
  if (input) { input.frames++; input.lastTs = Date.now(); }
  let o;
  try { o = JSON.parse(s); } catch { stats.parseErrors++; return; }
  let m;
  try { m = normalizeMessage(o); } catch { stats.parseErrors++; return; }
  if (!m) { stats.dropped++; return; }
  resolveIdentity(m);
  if (isDuplicate(m)) { stats.dropped++; return; }
  stats.kept++;
  if (input) input.messages++;
  pending.push(m);
  if (pending.length > 2000) pending = pending.slice(-2000); // DB stalled: cap memory
  if (broadcastFn) { try { broadcastFn('datalink', publicRow(m)); } catch { /* */ } }
}

export function publicRow(m) {
  return {
    ts: m.ts, src: m.src, hex: m.hex, reg: m.reg, flight: m.flight, callsign: m.callsign || null,
    kind: m.kind, label: m.label, sublabel: m.sublabel, labelText: LABELS[m.label] || null,
    dir: m.dir, freq: m.freq, sig: m.sig, station: m.station, msgno: m.msgno, text: m.text,
    decoded: m.decoded
  };
}

function flush() {
  if (!pending.length) return;
  const rows = pending;
  pending = [];
  try { insertDatalinkRows(rows); } catch (e) { console.warn('[datalink] store failed:', e.message); }
}

function openUdp(port) {
  const key = `udp:${port}`;
  const input = { kind: 'udp', target: `0.0.0.0:${port}`, connected: false, error: null, messages: 0, frames: 0, lastTs: null };
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  input.socket = sock;
  sock.on('message', (buf) => ingestText(buf.toString('utf8'), input));
  sock.on('error', (e) => { input.error = e.message; input.connected = false; try { sock.close(); } catch { /* */ } });
  sock.on('listening', () => { input.connected = true; input.error = null; });
  try { sock.bind(port); } catch (e) { input.error = e.message; }
  inputs.set(key, input);
}

function openTcp(t) {
  const key = `tcp:${t.key}`;
  const input = { kind: 'tcp', target: t.key, connected: false, error: null, messages: 0, frames: 0, lastTs: null, buf: '' };
  inputs.set(key, input);
  const connect = () => {
    if (inputs.get(key) !== input) return; // replaced / stopped
    const s = net.connect({ host: t.host, port: t.port });
    input.socket = s;
    s.setKeepAlive(true, 30000);
    s.setEncoding('utf8');
    s.on('connect', () => { input.connected = true; input.error = null; input.buf = ''; });
    s.on('data', (chunk) => {
      input.buf += chunk;
      if (input.buf.length > 4 * 1024 * 1024) input.buf = ''; // garbage protection
      const { objects, rest } = splitJsonObjects(input.buf);
      input.buf = rest;
      for (const o of objects) ingestObjectString(o, input);
    });
    s.on('error', (e) => { input.error = e.message; });
    s.on('close', () => {
      input.connected = false;
      if (inputs.get(key) === input) input.timer = setTimeout(connect, 10000);
    });
  };
  connect();
}

function closeAll() {
  for (const input of inputs.values()) {
    if (input.timer) clearTimeout(input.timer);
    try { input.kind === 'udp' ? input.socket?.close() : input.socket?.destroy(); } catch { /* */ }
  }
  inputs.clear();
}

let appliedSig = '';
// (Re)apply the configuration: open/close inputs to match it. Safe to call often.
export function applyDatalinkConfig() {
  const c = datalinkConfig();
  const sig = JSON.stringify(c.enabled ? [c.udpPorts, c.tcpTargets.map((t) => t.key)] : null);
  if (sig === appliedSig) return;
  appliedSig = sig;
  closeAll();
  if (!c.enabled) return;
  for (const p of c.udpPorts) openUdp(p);
  for (const t of c.tcpTargets) openTcp(t);
  console.log(`[datalink] listening: ${[...inputs.values()].map((i) => `${i.kind} ${i.target}`).join(', ') || 'no inputs'}`);
}

export function startDatalink() {
  applyDatalinkConfig();
  if (!flushTimer) flushTimer = setInterval(flush, 5000);
  if (!pruneTimer) {
    const prune = () => { try { pruneDatalink(datalinkConfig().retentionDays); } catch { /* */ } };
    setTimeout(prune, 60000);
    pruneTimer = setInterval(prune, 3600000);
  }
}

export function datalinkStatus() {
  flush(); // make "stored" counts include what just arrived
  return {
    active: datalinkActive(),
    inputs: [...inputs.values()].map((i) => ({
      kind: i.kind, target: i.target, connected: i.connected, error: i.error,
      frames: i.frames, messages: i.messages, lastTs: i.lastTs
    })),
    frames: stats.frames, kept: stats.kept, dropped: stats.dropped, parseErrors: stats.parseErrors, since: stats.since
  };
}

export function flushDatalink() { flush(); }
