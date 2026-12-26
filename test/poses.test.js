import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PoseHistory } from '../src/model/poses.js';

const pose = (a) => new Map([['a', a]]);

test('joints and code are undone in the order they were done', () => {
  const h = new PoseHistory();
  // code (1 step), a joint to 1, code (2 steps)
  h.moving(pose(0), 1);
  assert.equal(h.next('undo', 2, pose(1)), null); // the code first
  assert.ok(h.next('undo', 1, pose(1)));
  assert.equal(h.take('undo', pose(1)).get('a'), 0);
  assert.equal(h.next('undo', 1, pose(0)), null);
  assert.equal(h.next('redo', 0, pose(0)), null); // that code step was undone too, so it's first
  assert.ok(h.next('redo', 1, pose(0)));
  assert.equal(h.take('redo', pose(0)).get('a'), 1);
  assert.ok(h.next('undo', 1, pose(1)));
});

test('one movement is one step, and none is no step', () => {
  const h = new PoseHistory();
  for (const v of [0, 0.1, 0.2]) h.moving(pose(v), 0);
  assert.equal(h.undo.length, 1);
  h.moving(pose(0.3), 1); // the code changed in between
  assert.equal(h.undo.length, 2);
  assert.ok(h.next('undo', 0, pose(0.3)));
  assert.equal(h.undo.length, 1); // it was still at 0.3
});
