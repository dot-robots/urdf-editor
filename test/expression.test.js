import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate } from '../src/model/expression.js';

const D = Math.PI / 180;
const one = (text, kind, size = 1) => +evaluate(text, kind, size)[0].value.toPrecision(12);

test('sums, in the usual order', () => {
  const cases = { '1+2*3': 7, '(1+2)*3': 9, '-2^2': -4, '2^3^2': 512, '10/4/5': 0.5, '10 - 4 - 3': 3, '2*-3': -6, '--2': 2, '1,5 + 2,5': 4, '2e-3*1000': 2, '.5+5.': 5.5, '3 × 4 ÷ 2': 6, '2²': 4, '((((1))))': 1, 'pi': +Math.PI.toPrecision(12), '−3': -3 };
  for (const [text, value] of Object.entries(cases)) assert.equal(one(text), value, text);
});

test('units, whatever is shown', () => {
  const mm = 0.001;
  const cases = { '25': 0.025, '25 mm': 0.025, '1in': 0.0254, '1/2 in': 0.0127, '1/2"': 0.0127, '3/4 in + 3 mm': 0.02205, '1 in + 2': 0.0274, '2 + 1 in': 0.0274, '2*(5+1cm)': 0.03, '1 ft/2': 0.1524, '-1 IN': -0.0254, '10mm/2mm': 0.005 };
  for (const [text, value] of Object.entries(cases)) assert.equal(one(text, 'length', mm), value, text);
  assert.equal(one('90', 'angle', D), +(Math.PI / 2).toPrecision(12));
  assert.equal(one('pi/2 rad', 'angle', D), +(Math.PI / 2).toPrecision(12));
  assert.equal(one('2pi rad', 'angle', D), +(2 * Math.PI).toPrecision(12));
  assert.equal(one('45° + 45 deg', 'angle', 1), +(Math.PI / 2).toPrecision(12));
  assert.equal(one('60 rpm', 'turning', D), +(2 * Math.PI).toPrecision(12));
  assert.equal(one('180 deg/s', 'turning', 1), +Math.PI.toPrecision(12));
  assert.equal(one('50 mm/s', 'speed', 1), 0.05);
  assert.equal(one('2 kg*m^2', 'inertia', 1), 2);
  assert.equal(one('5 g·mm²', 'inertia', 1), 5e-9);
  for (const text of ['1.5 N·m', '1.5 Nm', '1500 N*mm']) assert.equal(one(text, 'torque', 1), 1.5, text);
  assert.equal(one('10 kgf·cm', 'torque', 1), 0.980665);
});

test('what makes no sense says so', () => {
  for (const [text, kind, message] of [
    ['5 mm', 'angle', /isn't an angle/], ['5 mm', undefined, /without a unit/], ['5 mm + 2 kg', 'length', /can't be added/], ['5 mm * 2 mm', 'length', /isn't a length/],
    ['5 parsec', 'length', /isn't a unit/], ['constructor', 'length', /isn't a unit/], ['1/0', 'length', /divides by 0/], ['1/(2-2)', undefined, /divides by 0/],
    ...['', '1.2.3', '1 2', '(1', '1)', '1+', '*2', '2 ** ', 'alert(1)', '1;2', '#', '9^9^9^9'].map((t) => [t, undefined, /./]), ['1'.repeat(400), undefined, /too long/],
  ]) assert.throws(() => evaluate(text, kind, 1), message, text);
});

test('several numbers', () => {
  const all = (text) => evaluate(text, 'length', 1, true).map((n) => +n.value.toPrecision(9));
  assert.deepEqual(all('1 -2 3'), [1, -2, 3]);
  assert.deepEqual(all('1 - 2 3'), [-1, 3]);
  assert.deepEqual(all('1-2, 3; 4'), [-1, 3, 4]);
  assert.deepEqual(all('10 mm 1/2 in (2 -1)*3'), [0.01, 0.0127, 3]);
  assert.deepEqual(evaluate('0.10 1+1', 'length', 1, true).map((n) => n.text), ['0.10', '1+1']);
});
