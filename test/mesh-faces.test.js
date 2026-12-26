import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8 } from 'fflate';
import { triangleKey, without } from '../src/app/mesh-faces.js';

const cut = (ext, text, ...triangles) => strFromU8(without(ext, typeof text === 'string' ? strToU8(text) : text, new Set(triangles.map(triangleKey))));
const A = [0, 0, 0, 1, 0, 0, 0, 1, 0.1];
const B = [0, 0, 5, 1, 0, 5, 0, 1, 5];

test('STL, binary and text', () => {
  const data = new Uint8Array(84 + 100);
  const view = new DataView(data.buffer);
  view.setUint32(80, 2, true);
  [A, B].forEach((t, k) => t.forEach((v, i) => view.setFloat32(84 + k * 50 + 12 + i * 4, v, true)));
  view.setUint16(84 + 98, 77, true);
  const out = without('stl', data, new Set([triangleKey(A)]));
  assert.equal(out.length, 134);
  assert.equal(new DataView(out.buffer).getUint32(80, true), 1);
  assert.deepEqual([...out.slice(84)], [...data.slice(134)]);
  const facet = (t) => `  facet normal 0 0 1\n    outer loop\n${[0, 3, 6].map((i) => `      vertex ${t.slice(i, i + 3).map((v) => v.toExponential(6)).join(' ')}\n`).join('')}    endloop\n  endfacet\n`;
  assert.equal(cut('stl', `solid x\n${facet(A)}${facet(B)}endsolid x\n`, B), `solid x\n${facet(A)}endsolid x\n`);
});

test('OBJ: a face with four corners can lose half, and numbers can count backwards', () => {
  const head = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvn 0 0 1\nusemtl red\n';
  assert.equal(cut('obj', `${head}f 1//1 2//1 3//1 4//1\nf -4 -3 -1\n`, [0, 0, 0, 1, 0, 0, 1, 1, 0]), `${head}f 1//1 3//1 4//1\nf -4 -3 -1\n`);
  assert.equal(cut('obj', `${head}f 1 2 3\nf -4 -3 -1\n`, [0, 0, 0, 1, 0, 0, 0, 1, 0]), `${head}f 1 2 3\n\n`);
});

const dae = (primitives) => `<COLLADA><library_geometries><geometry id="g"><mesh>
<source id="p"><float_array id="pa" count="18">0 0 0 1 0 0 0 1 0.1 0 0 5 1 0 5 0 1 5</float_array><technique_common><accessor source="#pa" count="6" stride="3"/></technique_common></source>
<source id="n"><float_array id="na" count="6">0 0 1 0 0 -1</float_array><technique_common><accessor source="#na" count="2" stride="3"/></technique_common></source>
<vertices id="v"><input semantic="POSITION" source="#p"/></vertices>
${primitives}</mesh></geometry></library_geometries></COLLADA>`;
const IN = '<input semantic="VERTEX" source="#v" offset="0"/><input semantic="NORMAL" source="#n" offset="1"/>';

test('Collada: the numbers nothing uses go too', () => {
  const out = cut('dae', dae(`<triangles material="m" count="2">${IN}<p>0 0 1 0 2 0 3 1 4 1 5 1</p></triangles>`), A);
  assert.match(out, /count="9">0 0 5 1 0 5 0 1 5</);
  assert.match(out, /<accessor source="#pa" count="3"/);
  assert.match(out, /count="3">0 0 -1</);
  assert.match(out, /<triangles material="m" count="1">.*<p>0 0 1 0 2 0<\/p>/);
  const none = cut('dae', dae(`<triangles count="1">${IN}<p>0 0 1 0 2 0</p></triangles><triangles count="1">${IN}<p>3 1 4 1 5 1</p></triangles>`), A);
  assert.equal(none.match(/<triangles/g).length, 1);
});

test('Collada: half of a face with four corners, and lines keep the numbers', () => {
  const out = cut('dae', dae(`<polylist count="1">${IN}<vcount>4</vcount><p>0 0 1 0 4 0 2 0</p></polylist><lines count="1"><input semantic="VERTEX" source="#v" offset="0"/><p>3 4</p></lines>`), A);
  assert.match(out, /<polylist count="1">.*<vcount>3<\/vcount><p>1 0 4 0 2 0<\/p>/);
  assert.match(out, /count="18">/);
});

test('all or nothing', () => {
  assert.throws(() => cut('obj', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n', B), /aren’t in the file/);
});

test('keys tell triangles apart, and are the same for the same one', () => {
  assert.equal(triangleKey([0, 1, 2, 3, 4, 5, 6, 7, 0.1]), triangleKey([-0, 1, 2, 3, 4, 5, 6, 7, Math.fround(0.1)]));
  const keys = new Set();
  for (let i = 0; i < 100_000; i++) keys.add(triangleKey([i % 100, Math.floor(i / 100), 0, 1, 0, 0, 0, 1, i / 7]));
  assert.equal(keys.size, 100_000);
});
