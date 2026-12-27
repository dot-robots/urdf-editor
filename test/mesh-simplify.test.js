import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8 } from 'fflate';
import { simplified } from '../src/app/mesh-faces.js';
import { LEVELS, ready } from '../src/app/mesh-simplify.js';

await ready;
const LEVEL = LEVELS[2]; // below this, the library's rounding leaves flat sides a few triangles more
// A box of 1 with n × n squares on each side: 12 triangles are enough. [corner, corner, corner, side] each
const box = (n) => {
  const out = [];
  for (let side = 0; side < 6; side++) {
    const at = (i, j) => {
      const p = [0, 0, 0];
      p[side % 3] = side < 3 ? 0 : 1;
      p[(side + 1) % 3] = i / n;
      p[(side + 2) % 3] = j / n;
      return p;
    };
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
        for (const t of [[a, b, c], [a, c, d]]) out.push([...(side < 3 ? t.reverse() : t), side]);
      }
    }
  }
  return out;
};
/** 6 times its volume: the same if its shape is, and no triangle is missing or the wrong way round. */
const volume = (triangles) => triangles.reduce((sum, [a, b, c]) => sum + a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]), 0);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} is not ${b}`);

test('STL, binary: flat sides need two triangles, and keep their colors', () => {
  const all = box(8);
  const data = new Uint8Array(84 + all.length * 50);
  const view = new DataView(data.buffer);
  view.setUint32(80, all.length, true);
  all.forEach(([a, b, c, side], i) => {
    [...a, ...b, ...c].forEach((v, k) => view.setFloat32(84 + i * 50 + 12 + k * 4, v, true));
    view.setUint16(84 + i * 50 + 48, side ? 7 : 9, true);
  });
  const { out, before, after } = simplified('stl', data, LEVEL);
  assert.deepEqual([before, after, out.length], [768, 12, 84 + 600]);
  const left = new DataView(out.buffer);
  const read = Array.from({ length: 12 }, (_, i) => [0, 1, 2, 3].map((p) => [0, 1, 2].map((k) => left.getFloat32(84 + i * 50 + p * 12 + k * 4, true))));
  near(volume(read.map((t) => t.slice(1))), 6);
  assert.equal(read.filter((_, i) => left.getUint16(84 + i * 50 + 48, true) === 9).length, 2);
  for (const [normal, a] of read) near(normal.reduce((s, n, k) => s + n * a[k], 0), normal.some((n) => n > 0.5) ? 1 : 0); // outward
});

test('STL as text', () => {
  const facets = box(4).map((t) => `facet normal 0 0 0\n outer loop\n${t.slice(0, 3).map((p) => `  vertex ${p.join(' ')}\n`).join('')} endloop\nendfacet\n`).join('');
  const { out, after } = simplified('stl', strToU8(`solid my box\n${facets}endsolid my box\n`), LEVEL);
  const text = strFromU8(out);
  assert.equal(after, 12);
  assert.match(text, /^solid my box\n {2}facet normal /);
  const at = [...text.matchAll(/vertex (.*)/g)].map((m) => m[1].split(' ').map(Number));
  near(volume(Array.from({ length: 12 }, (_, i) => at.slice(i * 3, i * 3 + 3))), 6);
});

test('OBJ: materials keep their triangles, corners are numbered anew, lines still fit', () => {
  const all = box(4);
  const text = ['mtllib a.mtl', ...all.flatMap((t) => t.slice(0, 3).map((p) => `v ${p.join(' ')}`)), 'vn 0 0 1', 'usemtl red', ...all.map((t, i) => (i === 100 ? 'usemtl blue\n' : '') + `f ${i * 3 + 1} ${i * 3 + 2} ${i * 3 + 3}`), 'l -1 -2', ''].join('\n');
  const { out, before, after } = simplified('obj', strToU8(text), LEVEL);
  const lines = strFromU8(out).split('\n');
  const v = lines.filter((l) => l.startsWith('v ')).map((l) => l.split(' ').slice(1).map(Number));
  const f = lines.filter((l) => l.startsWith('f ')).map((l) => l.split(' ').slice(1).map((i) => v[i - 1]));
  assert.equal(before, 192);
  assert.ok(after === f.length && after < 40, `${after}`);
  near(volume(f), 6);
  assert.ok(lines.indexOf('usemtl red') < lines.findIndex((l) => l.startsWith('f ')) && lines.includes('usemtl blue') && !lines.includes('vn 0 0 1'));
  assert.deepEqual(lines.find((l) => l.startsWith('l ')).split(' ').slice(1).map((i) => v[i - 1]), [all.at(-1)[2], all.at(-1)[1]]);
});

test('Collada: normals stay with their corners', () => {
  const all = box(4);
  const normals = [0, 1, 2, 3, 4, 5].map((s) => [0, 1, 2].map((k) => (k === s % 3 ? (s < 3 ? -1 : 1) : 0)).join(' ')).join(' ');
  const text = `<COLLADA><library_geometries><geometry id="g"><mesh>
<source id="p"><float_array id="pa" count="${all.length * 9}">${all.map((t) => t.slice(0, 3).flat().join(' ')).join(' ')}</float_array><technique_common><accessor source="#pa" count="${all.length * 3}" stride="3"/></technique_common></source>
<source id="n"><float_array id="na" count="18">${normals}</float_array><technique_common><accessor source="#na" count="6" stride="3"/></technique_common></source>
<vertices id="v"><input semantic="POSITION" source="#p"/></vertices>
<triangles count="${all.length}"><input semantic="VERTEX" source="#v" offset="0"/><input semantic="NORMAL" source="#n" offset="1"/><p>${all.map((t, i) => [0, 1, 2].map((k) => `${i * 3 + k} ${t[3]}`).join(' ')).join(' ')}</p></triangles></mesh></geometry></library_geometries></COLLADA>`;
  const { out, after } = simplified('dae', strToU8(text), LEVEL);
  const now = strFromU8(out);
  assert.equal(after, 12);
  assert.match(now, /<triangles count="12">/);
  const list = (re) => now.match(re)[1].split(' ').map(Number);
  const [p, n, index] = [list(/id="pa"[^>]*>([^<]*)/), list(/id="na"[^>]*>([^<]*)/), list(/<p>([^<]*)/)];
  const at = (from, i) => from.slice(i * 3, i * 3 + 3);
  const read = Array.from({ length: 12 }, (_, i) => [0, 1, 2].map((k) => at(p, index[(i * 3 + k) * 2])));
  near(volume(read), 6);
  read.forEach((t, i) => t.forEach((c, k) => near(at(n, index[(i * 3 + k) * 2 + 1]).reduce((s, x, j) => s + x * c[j], 0), at(n, index[(i * 3 + k) * 2 + 1]).includes(1) ? 1 : 0)));
});

test('a round part stays round: no corner moves, and the surface stays within what the level allows', () => {
  const ball = [];
  const [rings, around] = [96, 192];
  const at = (i, j) => [Math.sin((Math.PI * i) / rings) * Math.cos((2 * Math.PI * (j % around)) / around), Math.sin((Math.PI * i) / rings) * Math.sin((2 * Math.PI * (j % around)) / around), Math.cos((Math.PI * i) / rings)];
  for (let i = 0; i < rings; i++) for (let j = 0; j < around; j++) ball.push(...(i ? [[at(i, j), at(i + 1, j), at(i, j + 1)]] : []), ...(i < rings - 1 ? [[at(i, j + 1), at(i + 1, j), at(i + 1, j + 1)]] : []));
  const text = ball.map((t, i) => `${t.map((p) => `v ${p.join(' ')}\n`).join('')}f ${i * 3 + 1} ${i * 3 + 2} ${i * 3 + 3}\n`).join('');
  let last = Infinity;
  for (const level of LEVELS) {
    const lines = strFromU8(simplified('obj', strToU8(text), level).out).split('\n');
    const v = lines.filter((l) => l.startsWith('v ')).map((l) => l.split(' ').slice(1).map(Number));
    const f = lines.filter((l) => l.startsWith('f ')).map((l) => l.split(' ').slice(1).map((i) => v[i - 1]));
    assert.ok(f.length <= last);
    last = f.length;
    for (const p of v) near(Math.hypot(...p), 1);
    const dent = Math.max(...f.map((t) => 1 - Math.hypot(...[0, 1, 2].map((k) => (t[0][k] + t[1][k] + t[2][k]) / 3))));
    assert.ok(dent < level.shape * 2 * 8, `${level.name}: ${dent}`); // it's 2 wide, and the error is an average: single spots are further off
  }
  assert.ok(last < ball.length / 10, `${last} of ${ball.length}`);
});
