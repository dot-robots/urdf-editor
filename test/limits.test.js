import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freeUntil, limitEdits, newLimits } from '../src/model/limits.js';

const run = (search) => { let s; do s = search.next(); while (!s.done); return s.value; };

test('a joint goes on until something is in the way, and stops just before it', () => {
  const hit = (v) => (v > 1.234 ? 'wall' : v < -0.5 ? 'floor' : undefined);
  const up = run(freeUntil(hit, 0, 3, 0.02));
  assert.equal(up.by, 'wall');
  assert.ok(up.value <= 1.234 && up.value > 1.2339);
  assert.ok(Math.abs(run(freeUntil(hit, 0, -3, 0.02)).value + 0.5) < 1e-4);
  assert.equal(run(freeUntil(hit, 0, 1, 0.02)), null);
  assert.equal(run(freeUntil(hit, 0, 0, 0.02)), null);
});

test('limits only change where something is in the way', () => {
  const now = { lower: -1, upper: 1 };
  assert.deepEqual(newLimits(now, { lower: null, upper: { value: 0.123456 } }), { lower: -1, upper: 0.1234 });
  assert.deepEqual(newLimits(now, { lower: { value: -0.123456 }, upper: null }), { lower: -0.1234, upper: 1 });
  assert.equal(newLimits(now, { lower: null, upper: null }), null);
  assert.equal(newLimits(null, { lower: null, upper: { value: 1 } }), null); // no range without the other side
  assert.equal(newLimits(null, { lower: { value: 0 }, upper: { value: 0.00001 } }), null); // no room
});

test('soft limits stay within the new ones', () => {
  const joint = (soft) => ({ type: 'revolute', limit: { lower: -2, upper: 2 }, safety: soft && { soft } });
  const model = { joints: new Map([['a', joint({ lower: -1.5, upper: 0.5 })], ['b', joint({ lower: -0.5, upper: 0.5 })], ['c', joint()]]) };
  const limits = { lower: -1, upper: 1 };
  assert.deepEqual(limitEdits(model, new Map([['a', limits], ['b', limits], ['c', limits]])).map((e) => [e.path[0].name, e.path[1].tag, ...Object.values(e.attrs)]), [
    ['a', 'limit', '-1', '1'], ['a', 'safety_controller', '-1', '0.5'], ['b', 'limit', '-1', '1'], ['c', 'limit', '-1', '1'],
  ]);
});
