import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { DEFAULT_UNITS, PRESETS, fmtJoint, kindOf, lengthText, massText, parseMass, retyped, setUnits, shown, standard, unitOf, valueText } from '../src/model/units.js';

afterEach(() => setUnits(DEFAULT_UNITS));

test('shown in inches, written in meters', () => {
  assert.equal(shown('length', '0.10000'), '0.10000'); // as written when it's the standard unit
  setUnits(PRESETS.inch);
  assert.equal(shown('length', '0.0254'), '1');
  assert.equal(shown('length', '${width}'), '${width}');
  assert.equal(standard('length', '2'), '0.0508');
  assert.equal(shown('angle', '1.5707963'), '90');
  assert.equal(shown('mass', '0.45359237'), '1');
  assert.equal(unitOf('inertia').name, 'lb·in²');
  assert.equal(valueText('torque', 0.1129848290276167), '1 lbf·in');
  assert.equal(lengthText(0.0254, true), '1 in');
  assert.deepEqual(fmtJoint({ type: 'prismatic' }, 0.0127), { text: '0.5', unit: 'in' });
});

test('typing over numbers changes only the ones that were typed', () => {
  setUnits(PRESETS.inch);
  assert.equal(shown('length', '0.123456789'), '4.8605');
  assert.equal(retyped('length', '0.123456789 0 0.1', '4.8605 1 3.93701'), '0.123456789 0.0254 0.1');
  assert.equal(retyped('length', '', '1 2 3'), '0.0254 0.0508 0.0762');
  for (const bad of ['', '1 2', '1 2 x', '1 2 3 4']) assert.equal(retyped('length', '0 0 0', bad), null, bad);
});

test('every unit goes there and back', () => {
  for (const length of ['m', 'cm', 'mm', 'in', 'ft']) for (const mass of ['kg', 'g', 'lb', 'oz']) for (const force of ['Nm', 'kgfcm', 'lbfin']) for (const angle of ['deg', 'rad']) {
    setUnits({ length, mass, force, angle });
    for (const kind of ['length', 'angle', 'mass', 'inertia', 'torque', 'force', 'turning', 'speed']) {
      for (const v of [0.0000037, 0.5, 1.5, -12.25]) assert.ok(Math.abs(Number(standard(kind, shown(kind, v))) - v) <= Math.abs(v) * 1e-5, `${v} ${kind} in ${unitOf(kind).name}`);
    }
  }
});

test('masses typed with and without a unit', () => {
  assert.equal(massText(0.0825), '82.5 g');
  assert.equal(massText(1.23456), '1.23456 kg');
  assert.equal(massText(null), '');
  assert.equal(parseMass('90', '82.5 g'), 0.09);
  assert.equal(parseMass('1,5 kg', '82.5 g'), 1.5);
  assert.equal(parseMass('250G'), 0.25);
  assert.equal(parseMass('2 lbs'), 0.90718474);
  for (const bad of ['', '0', '-1', '5 st', 'abc', '1.2.3']) assert.equal(parseMass(bad), null, bad);
  for (const kg of [0.0825, 1.23456, 0.0999, 0.1]) assert.equal(parseMass(massText(kg)), kg);
  setUnits(PRESETS.inch);
  assert.equal(parseMass('1'), 0.45359237);
});

test('what the numbers in the code are', () => {
  assert.equal(kindOf(['origin', 'joint', 'robot'], 'xyz'), 'length');
  assert.equal(kindOf(['origin', 'visual', 'link', 'robot'], 'rpy'), 'angle');
  assert.equal(kindOf(['limit', 'joint', 'robot'], 'upper', 'prismatic'), 'length');
  assert.equal(kindOf(['limit', 'joint', 'robot'], 'effort', 'revolute'), 'torque');
  assert.equal(kindOf(['limit', 'joint', 'robot'], 'lower', 'planar'), undefined);
  assert.equal(kindOf(['inertia', 'inertial', 'link', 'robot'], 'ixy'), 'inertia');
  assert.equal(kindOf(['axis', 'joint', 'robot'], 'xyz', 'revolute'), undefined);
  assert.equal(kindOf(['mesh', 'geometry', 'visual', 'link', 'robot'], 'scale'), undefined);
  assert.equal(kindOf(['limit', 'joint', 'ros2_control', 'robot'], 'lower', 'revolute'), undefined); // not the robot's own joint
});

test('zeros at the end only when asked for', () => {
  const zeros = (on) => (setUnits({ zeros: on, decimals: '2' }), [1.5, 2, 100, 0, -0.001].map((v) => lengthText(v)));
  assert.deepEqual(zeros(false), ['1.5 m', '2 m', '100 m', '0 m', '0 m']);
  assert.deepEqual(zeros(true), ['1.50 m', '2.00 m', '100.00 m', '0.00 m', '0.00 m']);
  setUnits({ decimals: '0' });
  assert.equal(lengthText(100), '100 m');
});
