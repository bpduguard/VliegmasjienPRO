import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitJsonObjects, normalizeMessage, summarizeTree, parsePorts, parseTargets, findKey } from '../server/datalink.js';

// dumpvdl2 JSON (field names as in dumpvdl2 fmtr-json.c / avlc.c and libacars acars.c)
const vdl2Acars = {
  vdl2: {
    app: { name: 'dumpvdl2', ver: '2.4.0' },
    t: { sec: 1765450960, usec: 123456 },
    freq: 136975000, burst_len_octets: 92, hdr_bits_fixed: 0, octets_corrected_by_fec: 0, idx: 0,
    sig_level: -31.8, noise_level: -51.6, freq_skew: -1.2,
    avlc: {
      src: { addr: '484F6A', type: 'Aircraft', status: 'Airborne' },
      dst: { addr: '11A2C4', type: 'Ground station' },
      cr: 'Command', frame_type: 'I',
      acars: {
        err: false, crc_ok: true, more: false, reassembly: 'skipped', reg: '.PH-BXA', mode: '2',
        label: 'H1', blk_id: '5', ack: '!', flight: 'KL1234', msg_num: 'M01', msg_num_seq: 'A',
        msg_text: 'REQ WX EHAM'
      }
    }
  }
};

const vdl2Housekeeping = {
  vdl2: {
    t: { sec: 1765450961, usec: 0 }, freq: 136975000, sig_level: -30,
    avlc: { src: { addr: '06A0B7', type: 'Aircraft', status: 'Airborne' }, dst: { addr: '29E0C5', type: 'Ground station' },
      cr: 'Response', frame_type: 'S', cmd: 'Receive Ready', pf: false }
  }
};

const vdl2AtnCpdlc = {
  vdl2: {
    t: { sec: 1765450962, usec: 0 }, freq: 136875000, sig_level: -28,
    avlc: {
      src: { addr: '11A2C4', type: 'Ground station' }, dst: { addr: '4CA123', type: 'Aircraft' },
      frame_type: 'I',
      x25: { clnp: { cotp: { x225_spdu: {}, cpdlc: { atc_uplink_msg: { header: { msg_id: 3 }, msg_data: { msg_elements: [{ choice: 'uM20Altitude', data: { alt: 'FL350' } }] } } } } } }
    }
  }
};

const acarsdec = {
  timestamp: 1765450970.5, station_id: 'home', channel: 1, freq: 131.725, level: -22.4, error: 0, mode: '2',
  label: '_d', block_id: '7', ack: false, tail: '.G-EUPT', flight: 'BA0435', msgno: 'S12A', text: '', end: true,
  app: { name: 'acarsdec' }
};

const hfdl = {
  hfdl: {
    t: { sec: 1765450980, usec: 0 }, freq: 8977000, sig_level: -15,
    lpdu: { src: { type: 'Aircraft', id: 21, ac_info: { icao: '3C6444' } }, dst: { type: 'Ground station', id: 7 },
      hfnpdu: { acars: { reg: '.D-AIXA', label: '5Z', flight: 'LH0400', msg_text: 'POS N52 E004' } } }
  }
};

test('splitJsonObjects: ndjson, concatenated, braces in strings, partial tail', () => {
  const a = JSON.stringify({ x: 1, s: 'a { b } "c"' });
  const b = JSON.stringify({ y: { z: [1, 2] } });
  const { objects, rest } = splitJsonObjects(`${a}\n${b}${'{"part":'}`);
  assert.equal(objects.length, 2);
  assert.deepEqual(JSON.parse(objects[0]), { x: 1, s: 'a { b } "c"' });
  assert.equal(rest, '{"part":');
  assert.equal(splitJsonObjects(rest + '1}').objects.length, 1);
});

test('normalizeMessage: dumpvdl2 ACARS downlink', () => {
  const m = normalizeMessage(vdl2Acars);
  assert.equal(m.src, 'vdl2');
  assert.equal(m.hex, '484f6a');
  assert.equal(m.dir, 'down');
  assert.equal(m.reg, 'PH-BXA');
  assert.equal(m.flight, 'KL1234');
  assert.equal(m.label, 'H1');
  assert.equal(m.kind, 'acars');
  assert.equal(m.text, 'REQ WX EHAM');
  assert.equal(m.freq, 136.975);
  assert.equal(m.ts, 1765450960123);
});

test('normalizeMessage: VDL2 link-layer housekeeping is dropped', () => {
  assert.equal(normalizeMessage(vdl2Housekeeping), null);
});

test('normalizeMessage: ATN CPDLC uplink is decoded and linked to the aircraft', () => {
  const m = normalizeMessage(vdl2AtnCpdlc);
  assert.equal(m.kind, 'cpdlc');
  assert.equal(m.dir, 'up');
  assert.equal(m.hex, '4ca123');
  assert.ok(m.decoded.lines.some((l) => l.includes('FL350')));
  assert.ok(m.decoded.lines.some((l) => l.includes('uM20Altitude')));
});

test('normalizeMessage: acarsdec flat JSON', () => {
  const m = normalizeMessage(acarsdec);
  assert.equal(m.src, 'acars');
  assert.equal(m.hex, null); // resolved later from the registration
  assert.equal(m.reg, 'G-EUPT');
  assert.equal(m.flight, 'BA0435');
  assert.equal(m.label, '_d');
  assert.equal(m.text, null);
  assert.equal(m.freq, 131.725);
  assert.equal(m.ts, 1765450970500);
});

test('normalizeMessage: dumphfdl ACARS with ICAO from ac_info', () => {
  const m = normalizeMessage(hfdl);
  assert.equal(m.src, 'hfdl');
  assert.equal(m.hex, '3c6444');
  assert.equal(m.dir, 'down');
  assert.equal(m.reg, 'D-AIXA');
  assert.equal(m.freq, 8.977);
});

test('normalizeMessage: vdlm2dec numeric icao', () => {
  const m = normalizeMessage({ timestamp: 1, freq: 136.975, icao: 0x484f6a, label: 'SA', tail: 'PH-BXA', text: '0EV' });
  assert.equal(m.hex, '484f6a');
  assert.equal(m.src, 'vdl2');
});

test('summarizeTree skips plumbing keys and caps output', () => {
  const lines = summarizeTree({ crc_ok: true, version: 1, a: { b: 'x', c: [1, 2, 3] } }, 3);
  assert.deepEqual(lines, ['b: x', 'c: 1', 'c: 2']);
});

test('findKey finds nested keys', () => {
  assert.equal(findKey({ a: { b: { cpdlc: 5 } } }, ['cpdlc']).value, 5);
  assert.equal(findKey({ a: 1 }, ['cpdlc']), null);
});

test('parsePorts / parseTargets', () => {
  assert.deepEqual(parsePorts('5550, 5555;5555 abc 70000'), [5550, 5555]);
  assert.deepEqual(parseTargets('acars_router:15555, 192.168.1.5:15550 bad:port x:0').map((t) => t.key),
    ['acars_router:15555', '192.168.1.5:15550']);
});
