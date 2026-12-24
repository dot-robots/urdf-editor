import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pulledTo, resisted } from '../src/model/resist.js';

test('a slider resists past the soft limits, and still gets to the hard ones', () => {
  const zone = { lo: -2, hi: 2, soft: { lower: -1, upper: 1 }, extra: 0.5 };
  assert.equal(resisted(0.7, zone), 0.7);
  assert.ok(resisted(1.3, zone) > 1 && resisted(1.3, zone) < 1.1);
  assert.equal(resisted(2.5, zone), 2);
  assert.equal(resisted(-2.5, zone), -2);
  for (const v of [-2, -1.4, 0, 1.2, 2]) assert.ok(Math.abs(resisted(pulledTo(v, zone), zone) - v) < 1e-12);
});
