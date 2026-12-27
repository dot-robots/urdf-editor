import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileNames } from '../src/model/file-names.js';

const files = ['ws/rover/meshes/wheel10.stl', 'ws/rover/meshes/wheel2.stl', 'ws/rover/meshes/big_wheel.dae', 'ws/rover/skin.png', 'ws/other/x.stl'];
const robot = { files, packages: [['rover', 'ws/rover']], urdf: 'ws/rover/urdf/r.urdf', used: [] };

test('names in a package, the best first', () => {
  assert.deepEqual(fileNames('mesh', 'wheel', robot), ['package://rover/meshes/wheel2.stl', 'package://rover/meshes/wheel10.stl', 'package://rover/meshes/big_wheel.dae']);
  assert.deepEqual(fileNames('texture', '', robot), ['package://rover/skin.png']);
});
test('relative names, if the URDF has those', () => {
  const used = ['../meshes/wheel2.stl'];
  assert.deepEqual(fileNames('mesh', 'WHEEL2', { ...robot, used }), used);
  assert.ok(fileNames('mesh', '', { ...robot, used }).includes('../../other/x.stl'));
  assert.deepEqual(fileNames('mesh', 'package://rover/meshes/b', { ...robot, used }), ['package://rover/meshes/big_wheel.dae']);
});
test('a package without a package.xml', () => {
  const used = ['package://bot/meshes/wheel2.stl'];
  assert.ok(fileNames('mesh', '', { ...robot, packages: [], used }).includes('package://bot/meshes/wheel10.stl'));
});
test('files added next to a URDF on its own', () => {
  assert.deepEqual(fileNames('mesh', '', { files: ['a.stl'], packages: [], urdf: '', used: [] }), ['a.stl']);
  assert.deepEqual(fileNames('mesh', '', { files: ['a.stl', 'b.stl'], packages: [], urdf: '', used: ['package://r/m/a.stl'] }), ['b.stl', 'package://r/m/a.stl']);
});
