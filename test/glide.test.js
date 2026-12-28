import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offsetFor } from '../src/app/glide.js';

test('scrolls by as little as it takes', () => {
  assert.equal(offsetFor(10, 40, 100), 0); // it's in view
  assert.equal(offsetFor(-30, 0, 100), -30);
  assert.equal(offsetFor(90, 130, 100), 30);
  assert.equal(offsetFor(50, 300, 100), 50); // too high for it: from its top
  assert.equal(offsetFor(200, 220, 100, true), 160);
});
