import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ignorePair, isIgnored } from '../src/model/collisions.js';

test('a pair of links is ignored in either order, once, until it is checked again', () => {
  const said = [];
  const robots = { active: { ignored: [] }, emit: (name) => said.push(name) };
  ignorePair(robots, 'shaft', 'bearing', true);
  ignorePair(robots, 'bearing', 'shaft', true);
  assert.equal(robots.active.ignored.length, 1);
  assert.ok(isIgnored(robots.active.ignored, 'shaft', 'bearing') && isIgnored(robots.active.ignored, 'bearing', 'shaft'));
  assert.ok(!isIgnored(robots.active.ignored, 'shaft', 'frame'));
  ignorePair(robots, 'shaft', 'bearing', false);
  assert.deepEqual(robots.active.ignored, []);
  assert.ok(said.includes('save'));
});
