import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytes, comparedTo, count, meshHints } from '../src/model/debug.js';

test('numbers to read at a glance', () => {
  assert.deepEqual([0, 999, 1234, 9_996, 120_440, 999_960, 1_234_567].map(count), ['0', '999', '1.23k', '10k', '120.4k', '1M', '1.23M']);
  assert.deepEqual([12, 45_678, 999_900, 3_210_000].map(bytes), ['12 B', '45.7 kB', '1 MB', '3.21 MB']);
});

test('what is pointed out about a mesh file', () => {
  const fine = { triangles: 4000, pieces: 2, bytes: 2e5, textures: [], visual: ['a'], collision: ['a'] };
  assert.deepEqual(meshHints(fine), []);
  assert.equal(meshHints({ ...fine, triangles: 200_000 }).length, 2); // to draw, and to check collisions with
  assert.equal(meshHints({ ...fine, triangles: 200_000, collision: [] }).length, 1);
  assert.equal(meshHints({ ...fine, pieces: 50, bytes: 5e7, textures: [{ width: 4096, height: 4096 }] }).length, 3);
});

test('compared with the original', () => {
  assert.match(comparedTo(200, 104, String), /was 200 \(−48%\)/);
  assert.match(comparedTo(100, 110, String), /was 100 \(\+10%\)/);
  assert.match(comparedTo(10_000, 9_999, String), /was 10000</);
  assert.deepEqual([comparedTo(5, 5, String), comparedTo(undefined, 5, String), comparedTo(false, 5, String)], ['', '', '']);
});
