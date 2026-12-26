import assert from 'node:assert/strict';
import { test } from 'node:test';
import { behind, rolled, spinRate, wrapped } from '../src/model/roll.js';

test('rolling over an end of the slider', () => {
  assert.equal(rolled(3.1, 3.2), 1);
  assert.equal(rolled(-3.1, -3.2), -1);
  assert.equal(rolled(3 * Math.PI + 0.1, 3 * Math.PI - 0.1), -1); // after more turns too
  assert.equal(rolled(-0.1, 0.1), 0);
  assert.equal(rolled(3, 0), 0);
  assert.equal(rolled(0, 6), 0); // typed in
  assert.equal(rolled(undefined, 3.2), 0);
  assert.ok(Math.abs(wrapped(3 * Math.PI + 0.1) - (0.1 - Math.PI)) < 1e-9);
});

test('it keeps turning only past the ends', () => {
  const at = (x) => spinRate({ x, left: 100, right: 300 });
  assert.equal(at(200), 0);
  assert.ok(at(301) > 0 && at(350) > at(301) && at(99) < 0);
  assert.equal(at(2000), 2 * Math.PI);
});

test('back on the slider, the thumb goes to the pointer the short way', () => {
  const p = { left: 100, perPx: Math.PI / 100, lo: -Math.PI, hi: Math.PI };
  const off = (x, value) => behind({ ...p, x, value }, 16);
  assert.ok(Math.abs(off(208, 0)) < 1e-9); // the middle
  assert.ok(Math.abs(off(208, 6 * Math.PI + 0.3) + 0.3) < 1e-9); // after three turns
  assert.ok(Math.abs(off(298, -3) - (wrapped(0.9 * Math.PI) + 3 - 2 * Math.PI)) < 1e-9);
  assert.ok(off(500, Math.PI - 0.5) < 0.5); // not over the end
});
