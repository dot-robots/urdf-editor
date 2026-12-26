// Collect files (with their relative paths) from drag-and-drop or <input type=file>, zips unpacked,
// and what ROS packages are among them. And the way back: the same files with the edits in them.
//
// An upload is { entries: [{path, file}], zips: [{file, folder}], packages: [{name, dir, ros}] }: what can be used,
// the zips it came from (which can have more in them) and the folder their files were put in.
import { strFromU8, strToU8, unzip, zip } from 'fflate';

/** @returns {Promise<object>} an upload */
export function filesFromInput(input) {
  return unpack(Array.from(input.files || []).map((file) => ({ path: file.webkitRelativePath || file.name, file })));
}

/** Walks dropped folders recursively. */
export async function filesFromDataTransfer(dt) {
  const entries = Array.from(dt.items || [])
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean);
  if (!entries.length) return unpack(Array.from(dt.files || []).map((file) => ({ path: file.name, file })));
  const out = [];
  await Promise.all(entries.map((e) => walk(e, out)));
  return unpack(out);
}

// Version control, and what building makes: a workspace's install/ has every package again.
const SKIP = /^(\.git|\.svn|node_modules|build|devel|install|log|__MACOSX)$/;
const wanted = (path) => !path.split('/').slice(0, -1).some((dir) => SKIP.test(dir)) && !path.endsWith('.DS_Store');

async function walk(entry, out) {
  if (entry.isFile) {
    const file = await new Promise((res, rej) => entry.file(res, rej));
    out.push({ path: entry.fullPath.replace(/^\//, ''), file });
    return;
  }
  if (!entry.isDirectory || SKIP.test(entry.name)) return;
  const reader = entry.createReader();
  // readEntries returns results in batches; keep reading until it returns nothing.
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    await Promise.all(batch.map((e) => walk(e, out)));
  }
}

/** Zips replaced by what's in them, and without the folders nobody needs. In a fixed order: folders are read all at once. */
async function unpack(entries) {
  const isZip = (e) => /\.zip$/i.test(e.path);
  const zips = await Promise.all(entries.filter(isZip).map(readZip));
  const all = [...entries.filter((e) => !isZip(e)), ...zips.flatMap((z) => z.entries)]
    .filter((e) => wanted(e.path))
    .sort((a, b) => a.path.localeCompare(b.path));
  return { entries: all, zips: zips.map(({ file, folder }) => ({ file, folder })), packages: await findPackages(all) };
}

const run = (fn, ...args) => new Promise((resolve, reject) => fn(...args, (err, out) => (err ? reject(err) : resolve(out))));
const bytes = async (file) => new Uint8Array(await file.arrayBuffer());

async function readZip({ path, file }) {
  const files = await run(unzip, await bytes(file), { filter: (f) => !f.name.endsWith('/') && wanted(f.name) }).catch((err) => {
    throw new Error(`${path} can't be unzipped: ${err.message}`);
  });
  // Files that aren't in one folder of their own go in one named after the zip.
  const names = Object.keys(files);
  const inOneFolder = new Set(names.map((n) => (n.includes('/') ? n.split('/')[0] : ''))).size === 1 && names[0]?.includes('/');
  const folder = inOneFolder ? '' : `${path.replace(/\.zip$/i, '')}/`;
  return { file, folder, entries: names.map((name) => ({ path: folder + name, file: new File([files[name]], name.split('/').pop()), zipped: true })) };
}

/** What the zip library leaves out: which files are executable or links, and when they changed. name -> zip options */
function zipAttributes(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const found = new Map();
  let end = data.length - 22;
  while (end > 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return found;
  let at = view.getUint32(end + 16, true);
  while (at + 46 <= data.length && view.getUint32(at, true) === 0x02014b50) {
    const [name, extra, comment] = [28, 30, 32].map((o) => view.getUint16(at + o, true));
    const [time, date] = [view.getUint16(at + 12, true), view.getUint16(at + 14, true)];
    const mtime = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
    found.set(strFromU8(data.subarray(at + 46, at + 46 + name), !(view.getUint16(at + 8, true) & 0x800)), {
      os: data[at + 5], attrs: view.getUint32(at + 38, true), ...(mtime.getFullYear() >= 1980 && { mtime }),
    });
    at += 46 + name + extra + comment;
  }
  return found;
}

/**
 * What was uploaded, with edits in it: one file as that file, anything else as a zip.
 * @param edits Map of path -> text; new paths are added
 * @returns {Promise<{name: string, content: Blob|File}>}
 */
export async function packUpload({ entries, zips }, edits) {
  if (entries.length === 1 && !zips.length && !(edits.size && entries[0].edited)) {
    const [path, text] = [...edits][0] || [entries[0].path, null];
    return { name: path.split('/').pop(), content: text === null ? entries[0].file : new Blob([text]) };
  }
  const files = {};
  for (const z of zips) { // from the zip itself, for what isn't used here, such as .git
    const data = await bytes(z.file);
    const attributes = zipAttributes(data);
    for (const [name, content] of Object.entries(await run(unzip, data))) files[z.folder + name] = [content, attributes.get(name) || {}];
  }
  const loose = entries.filter((e) => !e.zipped);
  for (const { path, file } of entries.filter((e) => e.zipped && e.edited)) files[path] = [await bytes(file), { ...files[path]?.[1], mtime: file.lastModified }];
  for (const { path, file } of loose) files[path] = [await bytes(file), { mtime: file.lastModified }];
  for (const [path, text] of edits) files[path] = [strToU8(text), { ...files[path]?.[1], mtime: Date.now() }];

  let name = 'robot.zip';
  let out = files;
  const top = new Set(Object.keys(files).map((p) => (p.includes('/') ? p.split('/')[0] : '')));
  if (zips.length === 1 && !loose.length) {
    name = zips[0].file.name;
    out = Object.fromEntries(Object.entries(files).map(([p, f]) => [p.slice(zips[0].folder.length), f]));
  } else if (top.size === 1 && !top.has('')) name = `${[...top][0]}.zip`;
  return { name, content: new Blob([await run(zip, out)], { type: 'application/zip' }) };
}

/** The ROS packages among the files. ros: 'ROS 1', 'ROS 2' or 'ROS 1 + 2' */
async function findPackages(entries) {
  const found = await Promise.all(entries.filter((e) => /(^|\/)package\.xml$/.test(e.path)).map(async ({ path, file }) => {
    const doc = new DOMParser().parseFromString(await file.text(), 'application/xml');
    const name = doc.querySelector('package > name')?.textContent.trim();
    if (!name) return null;
    const tools = [...doc.querySelectorAll('buildtool_depend, build_type')].map((el) => el.textContent).join(' ');
    const versions = [/catkin/.test(tools) && '1', /ament/.test(tools) && '2'].filter(Boolean);
    return { name, dir: path.split('/').slice(0, -1).join('/'), ros: versions.length ? `ROS ${versions.join(' + ')}` : '' };
  }));
  return found.filter(Boolean);
}

export const isUrdf = (p) => /\.urdf$/i.test(p);
export const isXacro = (p) => /\.xacro$/i.test(p) && !/\.srdf\.xacro$/i.test(p); // SRDF: MoveIt's, not a robot model

/** The files that can be opened as a robot, the likeliest first. */
export async function findRobots(entries) {
  const urdfs = entries.filter((e) => isUrdf(e.path));
  const others = await Promise.all(entries.map(async (e) => {
    if (!(isXacro(e.path) || /\.xml$/i.test(e.path)) || e.file.size > 5e6) return null;
    const robot = (await e.file.text()).replace(/<!--[\s\S]*?-->/g, '').match(/<robot[\s>][^>]*/)?.[0];
    if (!robot) return null;
    // Xacros with only macros in them, to include in others, usually don't name a robot.
    return isXacro(e.path) && !/\sname\s*=/.test(robot) ? null : e;
  }));
  const depth = (e) => e.path.split('/').length;
  const rank = (e) => (/\.urdf(\.xacro)?$/i.test(e.path) ? 0 : 1);
  const rest = others.filter(Boolean).sort((a, b) => isXacro(b.path) - isXacro(a.path) || rank(a) - rank(b) || depth(a) - depth(b));
  return [...urdfs.sort((a, b) => depth(a) - depth(b)), ...rest];
}

/** @param content text or a Blob */
export function download(filename, content) {
  const url = URL.createObjectURL(new Blob([content]));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
