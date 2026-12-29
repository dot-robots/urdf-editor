import assert from 'node:assert/strict';
import { test } from 'node:test';
import { meshRobot, usesSome } from '../src/app/mesh-robot.js';

const files = (...paths) => paths.map((path) => ({ path }));

test('3D files get a URDF with a part for each', () => {
  assert.equal(meshRobot(files('a.png', 'b.txt')), null);
  const one = meshRobot(files('my part & co.stl', 'my part.mtl'));
  assert.ok(one.includes('<mesh filename="my part &amp; co.stl"/>') && one.includes('<robot name="my part &amp; co">'));
  assert.ok(!one.includes('<joint'));
  const more = meshRobot(files('x/arm.stl', 'y/arm.dae', 'base.obj'));
  assert.deepEqual([...more.matchAll(/<link name="(\w+)"/g)].map((m) => m[1]), ['base', 'arm', 'arm_2', 'base_2']);
  assert.equal(more.match(/<joint /g).length, 3);
});

test('files a robot uses are for that robot', () => {
  const mesh = (filename) => ({ geometry: { type: 'mesh', filename } });
  const model = { links: new Map([['a', { visuals: [mesh('package://bot/meshes/arm.stl')], collisions: [] }]]) };
  assert.ok(usesSome(model, files('downloads/arm.stl')));
  assert.ok(!usesSome(model, files('other.stl')));
  assert.ok(!usesSome(null, files('arm.stl')));
});
