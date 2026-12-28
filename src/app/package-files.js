// Changing the other files a robot was opened from: its meshes, their colors, and any text file.
// What's changed is kept with the upload (storage.js), and goes in the download.
import { keepUpload } from './storage.js';

const MAX_TEXT = 20e6;
export const extOf = (path) => (path.match(/\.([^./]+)$/)?.[1] || '').toLowerCase();
export const isMesh = (path) => /^(stl|dae|obj|glb|gltf|ply|3mf|step|stp|iges|igs|brep|brp)$/.test(extOf(path));
export const isImage = (path) => /^(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/.test(extOf(path)); // that a browser can show
const DRAWN = /^(mtl|bin|png|jpe?g|tga|bmp|webp)$/; // what meshes use

/** What a file says, or null if it isn't text that can be written back as it was. */
export function asText(data) {
  if (data.length > MAX_TEXT || data.subarray(0, 8000).includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return null;
  }
}

/** The mesh files a robot uses, as in its URDF, each once. */
export const meshNames = (model) => [...new Set([...(model?.links.values() || [])].flatMap((l) => [...l.visuals, ...l.collisions]).map((s) => s.geometry).filter((g) => g?.type === 'mesh').map((g) => g.filename))];

/** What can be undone after a reload: a file goes back to the original, which is kept with it. Those changed together go together. */
export function stepsAfterReload(entries, at) {
  const steps = new Map();
  for (const x of entries) {
    if (!x.edited || !x.original) continue;
    const key = x.step?.now ?? x;
    if (!steps.has(key)) steps.set(key, { files: [], code: x.step?.code ?? at.code, poses: at.poses, now: x.step?.now ?? 0 });
    steps.get(key).files.push({ path: x.path, before: x.original, after: x.file });
  }
  return [...steps.values()].sort((a, b) => a.now - b.now);
}

/** onChange(upload, path): a file was changed */
export function setupPackageFiles({ robots, onChange }) {
  let keeping = null;
  let changing = false; // the files and the steps don't fit each other then, and next() would drop steps
  const find = (upload, path) => upload.entries.find((x) => x.path === path);

  /** changes: [{ path, content: text, bytes, or a File to put back }]. Resolves when they're drawn. */
  async function replaceAll(upload, changes) {
    robots.emit('files');
    const entries = changes.map(({ path, content }) => {
      const entry = find(upload, path);
      entry.original ??= entry.file;
      entry.file = content instanceof File ? content : new File([content], path.split('/').pop());
      entry.edited = entry.file !== entry.original;
      return entry;
    });
    clearTimeout(keeping);
    keeping = setTimeout(() => keepUpload(upload).then(() => robots.emit('list')), 300);
    const using = robots.entries.filter((e) => e.upload === upload);
    for (const e of using) e.meshLib.addFiles(entries);
    for (const { path } of changes) onChange(upload, path);
    robots.emit('list');
    if (!changes.some(({ path }) => isMesh(path) || DRAWN.test(extOf(path)))) return;
    for (const e of using) {
      // Loaded first, so the part doesn't disappear for a moment.
      await Promise.all(meshNames(e.model).map((n) => e.meshLib.get(n).promise));
      if (robots.entries.includes(e)) robots.rebuild(e);
    }
  }
  const replace = (upload, path, content) => replaceAll(upload, [{ path, content }]);

  // ---- undo, in one line with the code's and the joints' ----
  // A step is { files: [{ path, before, after }], code, poses }. It fits where it was done: with as many steps of the others before it.
  function listOf(e, what, at) {
    e.fileSteps ??= { undo: stepsAfterReload(e.upload.entries.filter((x) => isMesh(x.path) || DRAWN.test(extOf(x.path))), at), redo: [] };
    return e.fileSteps[what];
  }
  /** Change files as one step to undo. changes: as for replaceAll. at: { code, poses }, how many steps of those there are now */
  function edit(e, changes, at) {
    const list = listOf(e, 'undo', at);
    const entries = changes.map(({ path }) => find(e.upload, path));
    const before = entries.map((x) => x.file);
    const now = Date.now();
    for (const x of entries) x.step = { code: at.code, now }; // for after a reload
    changing = true;
    const drawn = replaceAll(e.upload, changes);
    changing = false;
    list.push({ files: entries.map((x, i) => ({ path: x.path, before: before[i], after: x.file })), ...at });
    e.fileSteps.redo = [];
    return drawn;
  }
  function next(e, what, at) {
    if (!e?.upload || changing) return null;
    const list = listOf(e, what, at);
    // Changed since in another way, such as as text: that has its own undo.
    const fits = (f) => find(e.upload, f.path)?.file === f[what === 'undo' ? 'after' : 'before'];
    while (list.length && !list.at(-1).files.some(fits)) list.pop();
    const top = list.at(-1);
    if (!top) return null;
    top.files = top.files.filter(fits);
    return (what === 'undo' ? at.code <= top.code && at.poses <= top.poses : at.code >= top.code && at.poses >= top.poses) ? top : null;
  }
  function take(e, what, at) {
    const top = listOf(e, what, at).pop();
    listOf(e, what === 'undo' ? 'redo' : 'undo', at).push({ ...top, ...at });
    changing = true;
    const drawn = replaceAll(e.upload, top.files.map((f) => ({ path: f.path, content: f[what === 'undo' ? 'before' : 'after'] })));
    changing = false;
    return drawn;
  }
  return { find, replace, edit, next, take };
}
