import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pulledTo, resisted } from '../src/model/resist.js';

test('a slider sticks at the soft limits, then catches up with the pointer', () => {
  const zone = { lo: -2, hi: 2, soft: { lower: -1, upper: 1 }, stick: 0.4 };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);
  near(resisted(0.7, zone), 0.7);
  assert.ok(resisted(1.2, zone) > 1 && resisted(1.2, zone) < 1.1);
  for (const x of [1.4, 1.7, 2, -1.4, -1.9]) near(resisted(x, zone), x); // caught up
  near(resisted(2.5, zone), 2);
  near(resisted(-2.5, zone), -2);
  for (const v of [-2, -1.4, -1.1, 0, 1, 1.2, 2]) near(resisted(pulledTo(v, zone), zone), v);
  const narrow = { ...zone, soft: { lower: -1.9, upper: 1.9 } }; // less room than it sticks for
  near(resisted(2, narrow), 2);
  assert.ok(resisted(1.95, narrow) < 1.95);
});
