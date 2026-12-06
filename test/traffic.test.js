import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDatexSituations } from '../server/traffic.js';

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<d2LogicalModel>
 <payloadPublication>
  <situation id="S1">
   <situationRecord xsi:type="Accident" id="rec-1">
    <generalPublicComment><comment><values><value lang="nl">Ongeval op de A2</value></values></comment></generalPublicComment>
    <validity><validityTimeSpecification>
      <overallStartTime>2026-01-01T10:00:00Z</overallStartTime>
      <overallEndTime>2026-01-01T11:00:00Z</overallEndTime>
    </validityTimeSpecification></validity>
    <groupOfLocations><locationForDisplay><latitude>52.1</latitude><longitude>5.3</longitude></locationForDisplay></groupOfLocations>
   </situationRecord>
   <situationRecord xsi:type="MaintenanceWorks" id="rec-2">
    <generalPublicComment><comment><values><value>Wegwerkzaamheden N201</value></values></comment></generalPublicComment>
    <groupOfLocations><locationForDisplay><pointCoordinates><latitude>52.3</latitude><longitude>4.9</longitude></pointCoordinates></locationForDisplay></groupOfLocations>
   </situationRecord>
   <situationRecord xsi:type="MaintenanceWorks" id="rec-3">
    <generalPublicComment><comment><values><value>Geen locatie</value></values></comment></generalPublicComment>
   </situationRecord>
  </situation>
 </payloadPublication>
</d2LogicalModel>`;

test('parseDatexSituations: extracts coords, type and comment; skips records without coords', () => {
  const pts = parseDatexSituations(SAMPLE, 'incident');
  assert.equal(pts.length, 2, 'two of three records have coordinates');
  const a = pts.find((p) => p.title === 'Accident');
  assert.ok(a, 'accident record present');
  assert.equal(a.lat, 52.1); assert.equal(a.lon, 5.3);
  assert.equal(a.desc, 'Ongeval op de A2');
  assert.equal(a.start, '2026-01-01T10:00:00Z');
  assert.equal(a.end, '2026-01-01T11:00:00Z');
  const m = pts.find((p) => p.title === 'Maintenance Works');
  assert.ok(m, 'nested pointCoordinates were found');
  assert.equal(m.lat, 52.3); assert.equal(m.lon, 4.9);
  assert.equal(m.desc, 'Wegwerkzaamheden N201');
  assert.ok(!pts.some((p) => p.desc === 'Geen locatie'), 'record without coords is dropped');
});

test('parseDatexSituations: kind is carried through and 0,0 / invalid coords rejected', () => {
  const xml = `<d2LogicalModel><payloadPublication><situation>
    <situationRecord xsi:type="BridgeOpening"><groupOfLocations><latitude>0</latitude><longitude>0</longitude></groupOfLocations></situationRecord>
    <situationRecord xsi:type="BridgeOpening"><groupOfLocations><latitude>51.9</latitude><longitude>4.47</longitude></groupOfLocations></situationRecord>
  </situation></payloadPublication></d2LogicalModel>`;
  const pts = parseDatexSituations(xml, 'bridge');
  assert.equal(pts.length, 1, '0,0 is rejected, the real point is kept');
  assert.equal(pts[0].kind, 'bridge');
  assert.equal(pts[0].lat, 51.9);
});

test('parseDatexSituations: malformed XML yields an empty list, never throws', () => {
  assert.deepEqual(parseDatexSituations('<not><closed>', 'incident'), []);
  assert.deepEqual(parseDatexSituations('', 'incident'), []);
});
