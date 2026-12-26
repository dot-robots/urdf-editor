import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rolled, spinRate, wrapped } from '../src/model/roll.js';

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
