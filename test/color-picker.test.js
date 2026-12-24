import assert from 'node:assert/strict';
import test from 'node:test';
import { hexToHsv, hsvToHex, parseHex } from '../src/app/color-picker.js';

test('a colour stays the same through hue, saturation and brightness', () => {
  for (let i = 0; i < 0x1000000; i += 4099) {
    const hex = `#${i.toString(16).padStart(6, '0')}`;
    assert.equal(hsvToHex(hexToHsv(hex)), hex);
  }
  assert.deepEqual(hexToHsv('#00ff00'), [120, 1, 1]);
  assert.equal(hsvToHex([240, 1, 1]), '#0000ff');
});

test('typed codes', () => {
  assert.equal(parseHex(' C73737'), '#c73737');
  assert.equal(parseHex('#fa0'), '#ffaa00');
  for (const bad of ['', '#12', 'red', '#12345g', '#1234567']) assert.equal(parseHex(bad), null, bad);
});
