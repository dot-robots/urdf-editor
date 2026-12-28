// How much smaller the robot's 3D files are than when they were opened: all that was done to them so far, and undone.
import { MeshLibrary } from '../../vendor/3dview/engine.js';
import { $ } from '../app/dom.js';
import { canCut } from '../app/mesh-faces.js';
import { extOf, meshNames } from '../app/package-files.js';
import { bytes } from './debug.js';
import { countsIn } from './points.js';

/** Before, after and what went, as a table. files: [{ before, after }], each { size, triangles, points } */
export function savedTable(files) {
  const number = (n) => n.toLocaleString('en');
  const rows = [['File size', 'size', bytes], ['Faces', 'triangles', number], ['Points', 'points', number]].map(([name, key, text]) => {
    const [a, b] = ['before', 'after'].map((when) => files.reduce((n, f) => n + f[when][key], 0));
    const percent = a ? Math.round((100 * Math.abs(a - b)) / a) : 0;
    return `<tr><th scope="row">${name}</th><td>${text(a)}</td><td>${text(b)}</td><td>${a === b ? 'none' : `${b < a ? '−' : '+'}${text(Math.abs(a - b))} <small>${percent || 'under 1'}%</small>`}</td></tr>`;
  });
  return `<table class="saved"><thead><tr><td></td><th scope="col">Before</th><th scope="col">After</th><th scope="col">Removed</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

const known = new WeakMap(); // File -> its counts

/** { size, triangles, points } of a robot's file as `lib` has it, or null if it can't be read. */
export async function countsOf(file, name, lib) {
  if (!known.has(file)) {
    const { state, value } = await lib.get(name).promise.then(() => lib.get(name));
    if (state !== 'ok') return null;
    known.set(file, { size: file.size, ...countsIn(value) });
  }
  return known.get(file);
}

export function setupSaved({ robots }) {
  let turn = 0;
  let soon = 0;
  async function render() {
    const mine = ++turn;
    const e = robots.active;
    const card = $('optimizeSoFar');
    const entries = (e?.upload?.entries || []).filter((x) => canCut(extOf(x.path)));
    if (!e?.model || !entries.some((x) => x.edited)) return void (card.hidden = true);
    const files = [];
    for (const name of meshNames(e.model)) {
      const rec = e.meshLib.fileOf(name);
      const entry = entries.find((x) => x.path === rec?.path);
      if (!entry || files.some((f) => f.entry === entry)) continue;
      const { files: all, packages, urdfPath } = e.meshLib;
      const as = (file) => (rec.file === file ? e.meshLib : Object.assign(new MeshLibrary(), { packages, urdfPath, files: all.map((f) => (f.path === rec.path ? { ...f, file } : f)) }));
      const after = await countsOf(entry.file, name, as(entry.file));
      const before = entry.edited ? await countsOf(entry.original, name, as(entry.original)) : after;
      await new Promise((resolve) => setTimeout(resolve)); // the page goes on between two
      if (mine !== turn) return;
      if (before && after) files.push({ entry, before, after });
    }
    card.hidden = files.every((f) => f.before.triangles === f.after.triangles);
    $('optimizeSoFarTable').innerHTML = savedTable(files);
  }
  for (const type of ['active', 'files', 'rebuilt', 'meshes']) robots.addEventListener(type, () => {
    clearTimeout(soon);
    soon = setTimeout(render, 150);
  });
}
