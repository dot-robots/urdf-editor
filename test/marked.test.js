import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOfColor } from '../src/model/marked.js';

test('the color of a file that a material is', () => {
  const colors = [{ name: 'a', hex: '#111111' }, { name: 'a', hex: '#222222' }, { name: '', hex: '#333333' }];
  assert.equal(indexOfColor(colors, { name: 'a', hex: '#222222' }), 1); // the same name twice
  assert.equal(indexOfColor(colors, { name: 'a', hex: '#999999' }), 0); // being changed
  assert.equal(indexOfColor(colors, { name: '', hex: '#333333' }), 2);
  assert.equal(indexOfColor(colors, { name: '', hex: '#999999' }), -1);
});
