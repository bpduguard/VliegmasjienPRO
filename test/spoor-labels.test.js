// Train labels on the map: never on top of each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeLabels, crosses, arrowRadius } from '../public/js/spoor/labels.js';

const boxes = (items, out) => items.filter((t) => !out.get(t.id).dot).map((t) => {
  const { dx, dy } = out.get(t.id);
  return [t.x + dx - t.w / 2, t.y + dy - t.h / 2, t.x + dx + t.w / 2, t.y + dy + t.h / 2, t.id];
});
function assertApart(items, out) {
  const b = boxes(items, out);
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
    const [p, q] = [b[i], b[j]];
    assert.ok(p[2] <= q[0] || q[2] <= p[0] || p[3] <= q[1] || q[3] <= p[1], `${p[4]} overlaps ${q[4]}`);
  }
}
const label = (id, x, y, more = {}) => ({ id, x, y, w: 80, h: 20, ...more });

test('a label alone stays on its train', () => {
  const out = placeLabels([label('a', 100, 100, { heading: 90 }), label('b', 400, 100)]);
  assert.deepEqual([...out.values()], [{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }]);
});

test('two trains at one platform: both labels readable, the second just beside its train', () => {
  const items = [label('a', 100, 100), label('b', 102, 101)];
  const out = placeLabels(items);
  assertApart(items, out);
  const b = out.get('b');
  assert.ok(!b.dot && Math.hypot(b.dx, b.dy) < 30);
  assert.equal(b.under, true); // label a lies over train b: no dot
});

test('a busy station and random crowds: never an overlap, all shown when there is room', () => {
  const station = Array.from({ length: 12 }, (_, i) => label(`t${i}`, 300 + (i % 3) * 4, 300 + i, i % 2 ? { heading: i * 30 } : {}));
  const out = placeLabels(station);
  assertApart(station, out);
  assert.equal([...out.values()].filter((o) => o.dot).length, 0);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const crowd = Array.from({ length: 570 }, (_, i) => label(`c${i}`, rnd() * 900, rnd() * 700, { w: 40 + rnd() * 60, heading: rnd() < 0.7 ? rnd() * 360 : null }));
  const far = placeLabels(crowd, { max: 24 });
  assert.equal(far.size, 570);
  assertApart(crowd, far);
  assert.ok([...far.values()].some((o) => o.dot)); // no room for all of them
});

test('the selected train keeps its place', () => {
  const items = [label('a', 100, 100, { prev: { dx: 0, dy: 0 } }), label('z', 100, 100, { first: true })];
  assert.deepEqual(placeLabels(items).get('z'), { dx: 0, dy: 0 });
});

test('a label that moved aside stays there while it can', () => {
  const prev = { dx: 0, dy: 46 };
  const items = [label('a', 100, 100, { prev: { dx: 0, dy: 0 } }), label('b', 100, 104, { prev })];
  const b = placeLabels(items).get('b');
  assert.deepEqual([b.dx, b.dy], [0, 46]);
  const later = [label('a', 400, 100), label('b', 100, 104, { prev })];
  assert.deepEqual(placeLabels(later).get('b'), { dx: 0, dy: 0 });
});

test('crosses and arrowRadius', () => {
  const b = { x0: 10, x1: 20, y0: -5, y1: 5 };
  assert.equal(crosses(0, 0, 30, 0, b), true);
  assert.equal(crosses(0, 0, 5, 0, b), false);
  assert.equal(crosses(0, 0, 0, 30, b), false);
  assert.equal(Math.round(arrowRadius(80, 20, 0)), 21);
  assert.equal(Math.round(arrowRadius(80, 20, 90)), 51);
});

test('no label covers a station, not even that of the selected train', () => {
  const station = { x: 200, y: 200, r: 11 };
  const items = [label('a', 200, 200, { first: true }), label('b', 201, 200), label('c', 230, 200, { heading: 90, prev: { dx: 0, dy: 0 } })];
  const out = placeLabels(items, { keepClear: [station] });
  assertApart(items, out);
  for (const [x0, y0, x1, y1, id] of boxes(items, out)) assert.ok(x1 <= 189 || x0 >= 211 || y1 <= 189 || y0 >= 211, id);
  assert.ok([...out.values()].every((o) => !o.dot));
  assert.equal(out.get('a').under, true); // the station has the dot
});
