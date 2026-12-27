import assert from 'node:assert/strict';
import { test } from 'node:test';
import { targetOf, written } from '../src/model/handle.js';

test('what a handle is put on', () => {
  assert.deepEqual(targetOf([{ tag: 'joint', name: 'j' }, { tag: 'origin' }]), { kind: 'joint', name: 'j' });
  assert.deepEqual(targetOf([{ tag: 'link', name: 'l' }, { tag: 'visual', index: 2 }, { tag: 'origin' }]), { kind: 'visual', link: 'l', index: 2 });
  assert.deepEqual(targetOf([{ tag: 'link', name: 'l' }, { tag: 'inertial' }, { tag: 'origin' }]), { kind: 'inertial', link: 'l', index: 0 });
});

test('only what was dragged is written again', () => {
  assert.equal(written([1.5, 0.1, Math.PI / 2], ['1.50', '0.1', '0']), '1.50 0.1 1.570796');
  assert.equal(written([-1e-8, 0, 0], ['1', '0', '0']), '0 0 0');
});
