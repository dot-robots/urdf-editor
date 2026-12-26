import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liftEdits } from '../src/model/ground.js';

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
