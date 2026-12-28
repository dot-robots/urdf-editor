import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jointEdit, liftEdits, partsFrom } from '../src/model/ground.js';

test('everything on the root moves up, and nothing else', () => {
  const at = (z) => ({ origin: { xyz: [0.1, 0, z] } });
  const model = {
    roots: ['base'],
    links: new Map([['base', { visuals: [at(0), at(-0.02)], collisions: [at(0)], inertial: at(0.01) }], ['wheel', { visuals: [at(0)], collisions: [], inertial: null }]]),
    joints: new Map([['axle', at(-0.03)], ['next', at(1)]]),
    childJoints: new Map([['base', ['axle']], ['wheel', ['next']]]),
  };
  const edits = liftEdits(model, 0.05);
  assert.deepEqual(edits.map((e) => `${e.path.map((p) => p.name ?? `${p.tag}${p.index ?? ''}`).join('/')} ${e.attrs.xyz}`), [
    'base/visual0/origin 0.1 0 0.05', 'base/visual1/origin 0.1 0 0.03', 'base/collision0/origin 0.1 0 0.05', 'base/inertial/origin 0.1 0 0.06', 'axle/origin 0.1 0 0.02',
  ]);
});

test('one part goes up with what hangs from it, by its joint', () => {
  const joint = (child) => ({ child, origin: { xyz: [0.1, 0, 0.2] } });
  const model = { joints: new Map([['a', joint('arm')], ['b', joint('hand')], ['c', joint('leg')]]), childJoints: new Map([['base', ['a', 'c']], ['arm', ['b']]]) };
  assert.deepEqual([...partsFrom(model, 'arm')], ['arm', 'hand']);
  assert.equal(jointEdit(model, 'a', [0, 0.05, 0]).attrs.xyz, '0.1 0.05 0.2'); // the frame it's in lies on its side
});
