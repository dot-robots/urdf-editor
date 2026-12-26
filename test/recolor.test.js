import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markRecolored } from '../src/scene/robots.js';

test("only a changed color goes before the mesh's own", () => {
  const model = (...colors) => ({ links: new Map([['a', { visuals: colors.map((color) => ({ material: color && { color } })) }]]) });
  const marked = (now, was) => (markRecolored(now, was), now.links.get('a').visuals.map((v) => !!v.material?.recolored));
  const white = [1, 1, 1, 1], red = [1, 0, 0, 1];
  assert.deepEqual(marked(model(white, red, red, null), model(white, white, null, white)), [false, true, true, false]);
  assert.deepEqual(marked(model(white, red), model(white)), [false, false]); // a new part
});
