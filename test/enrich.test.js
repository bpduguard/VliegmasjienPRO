import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvLine, parsePlaneAlertCsv } from '../server/enrich.js';

test('parseCsvLine: plain fields', () => {
  assert.deepEqual(parseCsvLine('a,b,c'), ['a', 'b', 'c']);
});

test('parseCsvLine: quoted field containing a comma', () => {
  assert.deepEqual(parseCsvLine('a,"b,c",d'), ['a', 'b,c', 'd']);
});

test('parseCsvLine: escaped quotes inside a quoted field', () => {
  assert.deepEqual(parseCsvLine('"he said ""hi""",x'), ['he said "hi"', 'x']);
});

test('parseCsvLine: trailing empty field is kept', () => {
  assert.deepEqual(parseCsvLine('a,b,'), ['a', 'b', '']);
});

test('parsePlaneAlertCsv: parses a valid row and skips header/invalid', () => {
  const csv = [
    '$ICAO,$Registration,$Operator,$Type,$ICAO Type,#CMPG,$Tag 1,$#Tag 2,$#Tag 3,Category,$#Link',
    '3c6666,D-ABCD,Lufthansa,Airbus A320,A320,Civ,Tag1,,,Airliner,http://x',
    'notahex,X,Y,Z,Z,,,,,,',
    '# a comment line'
  ].join('\n');
  const map = parsePlaneAlertCsv(csv);
  assert.equal(map.size, 1, 'only the one valid hex row');
  const e = map.get('3c6666');
  assert.ok(e, 'hex is lower-cased key');
  assert.equal(e.registration, 'D-ABCD');
  assert.equal(e.operator, 'Lufthansa');
  assert.equal(e.category, 'Airliner');
  assert.deepEqual(e.tags, ['Tag1']);
});

test('parsePlaneAlertCsv: upper-case hex is normalised to lower-case', () => {
  const map = parsePlaneAlertCsv('3C6666,R,O,T,IT,,,,,Cat,');
  assert.ok(map.has('3c6666'));
});
