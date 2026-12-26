import assert from 'node:assert/strict';
import { test } from 'node:test';
import { massText, parseMass } from '../src/model/mass-text.js';

test('masses typed with and without a unit', () => {
  assert.equal(massText(0.0825), '82.5 g');
  assert.equal(massText(1.23456), '1.23456 kg');
  assert.equal(massText(null), '');
  assert.equal(parseMass('90', '82.5 g'), 0.09);
  assert.equal(parseMass('90', '1.2 kg'), 90);
  assert.equal(parseMass('1,5 kg', '82.5 g'), 1.5);
  assert.equal(parseMass('250G'), 0.25);
  assert.equal(parseMass('.5'), 0.5);
  for (const bad of ['', '0', '-1', '5 lb', 'abc', '1.2.3']) assert.equal(parseMass(bad), null, bad);
  for (const kg of [0.0825, 1.23456, 0.0999, 0.1]) assert.equal(parseMass(massText(kg)), kg);
});
