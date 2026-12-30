import assert from 'node:assert/strict';
import { test } from 'node:test';
import { colorsIn, withOpacity } from '../src/model/color-fields.js';

test('the colors in a line', () => {
  const line = `<material name="a"><color rgba="1 0.5 0 1"/></material><color rgba = '0 0 1'/>`;
  const found = colorsIn(line);
  assert.deepEqual(found.map((c) => line.slice(c.from, c.to)), ['1 0.5 0 1', '0 0 1']);
  assert.deepEqual(found[0].rgba, [1, 0.5, 0, 1]);
  for (const bad of ['rgba=""', 'rgba="1 0"', 'rgba="1 0 0 1 1"', 'rgba="${red}"', 'rgba="1 0 0', 'xyz="1 0 0"']) assert.deepEqual(colorsIn(bad), [], bad);
});
test('the opacity stays, unless the new color has one', () => {
  assert.equal(withOpacity([1, 0, 0], [0, 0, 0, 0.5]), '1 0 0 0.5');
  assert.equal(withOpacity([1, 0, 0], [0, 0, 0]), '1 0 0');
  assert.equal(withOpacity([1, 0, 0, 1], [0, 0, 0, 0.5]), '1 0 0 1');
});
