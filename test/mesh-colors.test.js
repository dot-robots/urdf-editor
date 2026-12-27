import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { readColors, renameInObj } from '../src/app/mesh-colors.js';

const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.002, `${a} is not ${b}`));
/** One color changed: the others stay, and so does the rest of the file. */
function changes(ext, data, i, names) {
  const before = readColors(ext, data);
  assert.deepEqual(before.colors.map((c) => c.name), names);
  const out = before.write(i, [1, 0.5, 0]);
  const after = readColors(ext, out);
  after.colors.forEach((c, k) => near(c.rgba, k === i ? [1, 0.5, 0, c.rgba[3]] : before.colors[k].rgba));
  return out;
}

test('Collada', () => {
  const effect = (id, c) => `<effect id="${id}"><profile_COMMON><technique><phong><emission><color>0 0 0 1</color></emission><diffuse><color sid="diffuse">${c}</color></diffuse></phong></technique></profile_COMMON></effect>`;
  const dae = `<COLLADA><library_effects>${effect('e1', '0.2 0.4 0.8 1')}\n${effect('e2', '1 1 1 0.5')}</library_effects><library_materials><material id="m1" name="Blue é"><instance_effect url="#e1"/></material><material id="m2"><instance_effect url="#e2"/></material></library_materials></COLLADA>`;
  const out = strFromU8(changes('dae', strToU8(dae), 1, ['Blue é', 'm2']));
  assert.equal(out, dae.replace('1 1 1 0.5', '1 0.5 0 0.5'));
});

test('OBJ materials', () => {
  const mtl = '# made by\r\nnewmtl red\r\nKa 0 0 0\r\nKd 0.8 0 0\r\n\r\nnewmtl blue one\r\nKd 0 0 .8\r\nNs 10\r\n';
  assert.equal(strFromU8(changes('mtl', strToU8(mtl), 1, ['red', 'blue one'])), mtl.replace('0 0 .8', '1 0.5 0'));
});

test('STEP: the same color in two places is one', () => {
  const step = "#1=COLOUR_RGB('',0.2,0.4,8.E-1);\n#2=COLOUR_RGB('',1.,0.,0.);\n#3 = COLOUR_RGB ( 'x', 0.2, 0.4, 0.8 );";
  const out = strFromU8(changes('step', strToU8(step), 0, ['', '']));
  assert.equal(out, "#1=COLOUR_RGB('',1.,0.5,0.);\n#2=COLOUR_RGB('',1.,0.,0.);\n#3 = COLOUR_RGB ( 'x', 1.,0.5,0. );");
});

test('glTF and GLB', () => {
  const json = { asset: { version: '2.0' }, materials: [{ name: 'a', pbrMetallicRoughness: { baseColorFactor: [0.2, 0.2, 0.2, 0.5] } }, { name: 'b' }] };
  changes('gltf', strToU8(JSON.stringify(json, null, 2)), 1, ['a', 'b']);
  let text = JSON.stringify(json);
  text = text.padEnd(Math.ceil(text.length / 4) * 4);
  const rest = new Uint8Array([4, 0, 0, 0, 0x42, 0x49, 0x4e, 0, 1, 2, 3, 4]);
  const glb = new Uint8Array(20 + text.length + rest.length);
  const v = new DataView(glb.buffer);
  [0x46546c67, 2, glb.length, text.length, 0x4e4f534a].forEach((n, i) => v.setUint32(i * 4, n, true));
  glb.set(strToU8(text), 20);
  glb.set(rest, 20 + text.length);
  const out = changes('glb', glb, 0, ['a', 'b']);
  assert.deepEqual([...out.slice(-12)], [...rest]);
  assert.equal(new DataView(out.buffer).getUint32(8, true), out.length);
  assert.equal(out.length % 4, 0);
});

test('3MF, and kinds without a list of colors', () => {
  const model = '<model><resources><basematerials id="1"><base name="PLA" displaycolor="#336699FF"/><base name="B" displaycolor="#FFFFFF"/></basematerials></resources></model>';
  const out = changes('3mf', zipSync({ '3D/3dmodel.model': strToU8(model), 'x.txt': strToU8('x') }), 0, ['PLA', 'B']);
  assert.match(strFromU8(unzipSync(out)['3D/3dmodel.model']), /#FF8000FF/);
  assert.equal(readColors('stl', new Uint8Array(4)), null);
});

test('materials with the same color become one', () => {
  const effect = (id, c) => `<effect id="${id}"><profile_COMMON><diffuse><color>${c}</color></diffuse></profile_COMMON></effect>`;
  const material = (id, e) => `<material id="${id}" name="${id}"><instance_effect url="#${e}"/></material>`;
  const dae = `<COLLADA>${effect('e1', '1 0 0 1')}${effect('e2', '1.0 0 0 1')}${effect('e3', '0 0 1 1')}${material('a', 'e1')}${material('b', 'e2')}${material('c', 'e3')}<instance_material symbol="x" target="#b"/><instance_material symbol="y" target="#c"/></COLLADA>`;
  const found = readColors('dae', strToU8(dae));
  assert.deepEqual(found.same, [[0, 1]]);
  const out = strFromU8(found.combine());
  assert.equal(out, dae.replace(material('b', 'e2'), '').replace('target="#b"', 'target="#a"'));
  assert.deepEqual(readColors('dae', strToU8(out)).same, []);

  const look = (c) => ({ pbrMetallicRoughness: { baseColorFactor: c } });
  const json = { materials: [look([1, 0, 0, 1]), look([0, 1, 0, 1]), look([1, 0, 0, 1]), look([0, 0, 1, 1]), look([1, 0, 0, 0.5])], meshes: [{ primitives: [{ material: 2 }, { material: 3 }, { material: 4 }, {}] }] };
  const next = JSON.parse(strFromU8(readColors('gltf', strToU8(JSON.stringify(json))).combine()));
  assert.equal(next.materials.length, 4);
  assert.deepEqual(next.meshes[0].primitives.map((p) => p.material), [0, 2, 3, undefined]);
});

test('one can be left out of a group', () => {
  const json = { asset: { version: '2.0' }, materials: ['a', 'b', 'c'].map((name) => ({ name })), meshes: [{ primitives: [0, 1, 2].map((material) => ({ material })) }] };
  const found = readColors('gltf', strToU8(JSON.stringify(json)));
  assert.deepEqual(found.same, [[0, 1, 2]]);
  const next = JSON.parse(strFromU8(found.combine([[0, 2]])));
  assert.deepEqual(next.materials.map((m) => m.name), ['a', 'b']);
  assert.deepEqual(next.meshes[0].primitives.map((p) => p.material), [0, 1, 0]);
});

test('renaming a material', () => {
  const rename = (ext, text, name, i = 0) => strFromU8(readColors(ext, strToU8(text)).rename(i, name));
  const dae = (tag) => `<effect id="e"><phong><diffuse><color>1 0 0 1</color></diffuse></phong></effect><material ${tag}><instance_effect url="#e"/></material>`;
  assert.equal(rename('dae', dae('id="m" name="old"'), 'A & ü'), dae('id="m" name="A &amp; ü"'));
  assert.equal(rename('dae', dae('id="m"'), 'new'), dae('name="new" id="m"'));
  assert.equal(rename('mtl', 'newmtl a\nKd 1 0 0\n newmtl  mtl \r\nKd 0 1 0\n', 'b', 1), 'newmtl a\nKd 1 0 0\n newmtl  b \r\nKd 0 1 0\n');
  assert.equal(JSON.parse(rename('gltf', '{"materials":[{"name":"a"}]}', 'b')).materials[0].name, 'b');
  assert.equal(strFromU8(renameInObj(strToU8('usemtl a\nf 1 2 3\nusemtl ab\r\nusemtl a\r\n'), 'a', 'ü')), 'usemtl ü\nf 1 2 3\nusemtl ab\r\nusemtl ü\r\n');
  assert.ok(!readColors('step', strToU8("#1=COLOUR_RGB('',1.,0.,0.);")).canRename);
});
