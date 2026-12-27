import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { filesFromInput, findRobots, packUpload } from '../src/app/files.js';

const zip = (name, files) => new File([zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))], name);
globalThis.DOMParser = class { parseFromString() { return { querySelector: () => null }; } }; // no packages here
const read = async (files) => (await filesFromInput({ files })).entries;
const paths = (entries) => entries.map((e) => e.path);

test('zips are unpacked, without build and version control folders', async () => {
  const loose = zip('arm.zip', { 'arm.urdf': '<robot name="a"/>', 'meshes/a.stl': 'x', 'build/arm.urdf': '', '.git/HEAD': '' });
  const packed = zip('b.zip', { 'arm-main/arm.urdf': '<robot name="a"/>', 'arm-main/package.xml': '<package/>' });
  assert.deepEqual(paths(await read([loose])), ['arm/arm.urdf', 'arm/meshes/a.stl']);
  assert.deepEqual(paths(await read([packed])), ['arm-main/arm.urdf', 'arm-main/package.xml']);
  await assert.rejects(read([new File(['no'], 'bad.zip')]), /bad\.zip can't be unzipped/);
});

test('the likeliest robot comes first', async () => {
  const files = {
    'p/urdf/macros.xacro': '<!-- <robot name="x"> --><robot xmlns:xacro="x"/>',
    'p/urdf/arm.xacro': '<robot name="arm" xmlns:xacro="x"/>',
    'p/urdf/arm.urdf.xacro': '<robot xmlns:xacro="x"\n name="arm"/>',
    'p/config/arm.srdf.xacro': '<robot name="arm"/>',
    'p/package.xml': '<package/>',
  };
  const robots = async (f) => paths(await findRobots(Object.entries(f).map(([path, text]) => ({ path, file: new File([text], path) }))));
  assert.deepEqual(await robots(files), ['p/urdf/arm.urdf.xacro', 'p/urdf/arm.xacro']);
  assert.equal((await robots({ ...files, 'p/deep/er/arm.urdf': '<robot/>' }))[0], 'p/deep/er/arm.urdf');
});

test('the download is the upload with the edits in it', async () => {
  const unpacked = async ({ content }) => {
    const files = unzipSync(new Uint8Array(await content.arrayBuffer()));
    return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strFromU8(v)]));
  };
  const original = { 'arm.urdf': 'old', 'meshes/a.stl': 'x', '.git/HEAD': 'ref' };
  const script = [strToU8('run'), { os: 3, attrs: (0o100755 << 16) >>> 0 }];
  const file = new File([zipSync({ ...Object.fromEntries(Object.entries(original).map(([k, v]) => [k, strToU8(v)])), 'go.sh': script })], 'arm.zip');
  const out = await packUpload(await filesFromInput({ files: [file] }), new Map([['arm/arm.urdf', 'new']]), 'my_bot');
  assert.equal(out.name, 'my_bot.zip');
  assert.deepEqual(await unpacked(out), { ...original, 'go.sh': 'run', 'arm.urdf': 'new' });
  const raw = Buffer.from(await out.content.arrayBuffer());
  assert.ok(raw.includes(Buffer.from([0, 0, 0xed, 0x81])), 'go.sh is still executable');

  const inFolder = (path, text) => Object.assign(new File([text], path.split('/').pop()), { webkitRelativePath: path });
  const folder = await filesFromInput({ files: [inFolder('bot/a.urdf', 'old'), inFolder('bot/m/a.stl', 'x')] });
  const packed = await packUpload(folder, new Map([['bot/a.urdf', 'new']]), 'my_bot');
  assert.equal(packed.name, 'my_bot.zip');
  assert.deepEqual(await unpacked(packed), { 'bot/a.urdf': 'new', 'bot/m/a.stl': 'x' });

  const alone = await packUpload(await filesFromInput({ files: [new File(['old'], 'a.urdf')] }), new Map([['a.urdf', 'new']]), 'my_bot');
  assert.equal(alone.name, 'my_bot.urdf');
  assert.equal(await alone.content.text(), 'new');
  const xacro = await packUpload(await filesFromInput({ files: [new File(['old'], 'a.urdf.xacro')] }), new Map(), 'v1.2');
  assert.equal(xacro.name, 'v1.2.urdf.xacro');
});
