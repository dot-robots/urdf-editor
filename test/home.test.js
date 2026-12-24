import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeEdits } from '../src/model/home.js';

test('a new home moves limits and mimic offsets along', () => {
  const joint = (more) => ({ type: 'revolute', limit: { lower: -1, upper: 2 }, safety: null, mimic: null, ...more });
  const model = { joints: new Map([
    ['a', joint({ safety: { soft: { lower: -0.5, upper: 1.5 } } })],
    ['b', joint({ mimic: { joint: 'a', multiplier: -2, offset: 0.1 } })],
    ['c', joint()],
  ]) };
  const attrs = (edits, name, tag) => edits.find((e) => e.path[0].name === name && e.path[1].tag === tag)?.attrs;
  const origin = () => ({ xyz: [1, 0, 1e-9], rpy: [0, 0.5, 0] });

  // Only a: b keeps its own zero, and follows as before.
  const one = homeEdits(model, new Map([['a', 0.5]]), origin);
  assert.deepEqual(attrs(one, 'a', 'origin'), { xyz: '1 0 0', rpy: '0 0.5 0' });
  assert.deepEqual(attrs(one, 'a', 'limit'), { lower: '-1.5', upper: '1.5' });
  assert.deepEqual(attrs(one, 'a', 'safety_controller'), { soft_lower_limit: '-1', soft_upper_limit: '1' });
  assert.deepEqual(attrs(one, 'b', 'mimic'), { offset: '-0.9' });
  assert.ok(!one.some((e) => e.path[0].name === 'c'));

  // Both, from where they are: no offset is left.
  assert.deepEqual(attrs(homeEdits(model, new Map([['a', 0.5], ['b', -0.9]]), origin), 'b', 'mimic'), { offset: '0' });
});
