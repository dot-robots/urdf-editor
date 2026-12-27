import assert from 'node:assert/strict';
import { test } from 'node:test';
import { switched } from '../src/model/shapes.js';

const display = { links: true, opacity: 0.8, collision: false };
const a = { link: 'a', kind: 'visual', index: 0 };
const c = { link: 'a', kind: 'collision', index: 1 };

test('hiding and showing a shape', () => {
  assert.deepEqual(switched({}, [a, c], false, display), { 'a visual 0': 0 }); // the collision shape is hidden already
  assert.deepEqual(switched({ 'a visual 0': 0 }, [a], true, display), {}); // like the rest again
  assert.deepEqual(switched({}, [a, c], true, display), { 'a collision 1': 0.35 });
  assert.deepEqual(switched({ 'a collision 1': 0.35 }, [c], false, display), {});
  assert.deepEqual(switched({ 'a visual 0': 0.2 }, [a], true, display), { 'a visual 0': 0.2 }); // faded stays faded
});
