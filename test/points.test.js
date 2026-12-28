import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countPoints } from '../src/model/points.js';

const at = (list) => ({ count: list.length, getX: (i) => list[i][0], getY: (i) => list[i][1], getZ: (i) => list[i][2] });

test('a place where triangles meet is one point', () => {
  const square = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0], [1, 1, 0], [-0, 1, 0]];
  assert.equal(countPoints(at(square)), 4);
  assert.equal(countPoints(at([...square, [9, 9, 9]]), { count: 3, getX: (i) => i }), 3); // what no triangle uses doesn't count
  assert.equal(countPoints(at([])), 0);
  const many = Array.from({ length: 30_000 }, (_, i) => [i % 100, Math.floor(i / 100) % 100, 0.1]);
  assert.equal(countPoints(at(many)), 10_000);
});
