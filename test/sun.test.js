import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNight, placeOf, sunriseAfter } from '../src/app/sun.js';

const MINUTE = 60000;
test('sunset and sunrise, as almanacs have them', () => {
  for (const [zone, set, rise] of [
    ['America/New_York', '2026-12-29T16:37-05:00', '2026-12-30T07:20-05:00'],
    ['Europe/London', '2026-06-21T21:21+01:00', '2026-06-22T04:43+01:00'],
    ['Australia/Sydney', '2026-12-21T20:05+11:00', '2026-12-22T05:41+11:00'],
  ]) {
    const place = placeOf(zone);
    const [down, up] = [Date.parse(set), Date.parse(rise)];
    assert.ok(!isNight(down - 5 * MINUTE, place) && isNight(down + 5 * MINUTE, place), `${zone} sunset`);
    assert.ok(isNight(up - 5 * MINUTE, place) && !isNight(up + 5 * MINUTE, place), `${zone} sunrise`);
    assert.ok(Math.abs(sunriseAfter(down + 60 * MINUTE, place) - up) < 10 * MINUTE);
  }
});
test('where the sun stays down or up', () => {
  const now = Date.parse('2026-12-21T12:00Z');
  assert.equal(sunriseAfter(now, [80, 15]), now + 864e5);
  assert.ok(!isNight(Date.parse('2026-06-21T00:00Z'), [80, 15]));
});
test('time zones', () => {
  assert.deepEqual(placeOf('Asia/Calcutta'), placeOf('Asia/Kolkata')); // browsers use both
  assert.ok(placeOf('America/Argentina/Buenos_Aires')[0] < -30);
  assert.deepEqual(placeOf('UTC', 300), [0, -75]);
  assert.deepEqual(placeOf(''), placeOf('constructor'));
});
