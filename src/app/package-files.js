// Changing the other files a robot was opened from: its meshes, their colors, and any text file.
// What's changed is kept with the upload (storage.js), and goes in the download.
import { keepUpload } from './storage.js';

const MAX_TEXT = 20e6;
export const extOf = (path) => (path.match(/\.([^./]+)$/)?.[1] || '').toLowerCase();
export const isMesh = (path) => /^(stl|dae|obj|glb|gltf|ply|3mf|step|stp|iges|igs|brep|brp)$/.test(extOf(path));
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

/** onChange(upload, path): a file was changed */
export function setupPackageFiles({ robots, onChange }) {
  let keeping = null;
  const find = (upload, path) => upload.entries.find((x) => x.path === path);

  /** content: text, bytes, or a File to put back. Resolves when it's drawn. */
  async function replace(upload, path, content) {
    const entry = find(upload, path);
    entry.original ??= entry.file;
    entry.file = content instanceof File ? content : new File([content], path.split('/').pop());
    entry.edited = entry.file !== entry.original;
    clearTimeout(keeping);
    keeping = setTimeout(() => keepUpload(upload).then(() => robots.emit('list')), 300);
    const using = robots.entries.filter((e) => e.upload === upload);
    for (const e of using) e.meshLib.addFiles([entry]);
    onChange(upload, path);
    robots.emit('list');
    if (!isMesh(path) && !DRAWN.test(extOf(path))) return;
    for (const e of using) {
      // Loaded first, so the part doesn't disappear for a moment.
      const names = [...(e.model?.links.values() || [])].flatMap((l) => [...l.visuals, ...l.collisions]).map((s) => s.geometry).filter((g) => g?.type === 'mesh').map((g) => g.filename);
      await Promise.all([...new Set(names)].map((n) => e.meshLib.get(n).promise));
      if (robots.entries.includes(e)) robots.rebuild(e);
    }
  }

  // ---- undo, in one line with the code's and the joints' ----
  // A step fits where it was done: with as many steps of the others before it.
  const listOf = (e, what) => (e.fileSteps ??= { undo: [], redo: [] })[what];
  /** Change a file as a step to undo. at: { code, poses }, how many steps of those there are now */
  function edit(e, path, content, at) {
    const before = find(e.upload, path).file;
    const drawn = replace(e.upload, path, content);
    listOf(e, 'undo').push({ path, before, after: find(e.upload, path).file, ...at });
    e.fileSteps.redo = [];
    return drawn;
  }
  function next(e, what, at) {
    if (!e?.upload) return null;
    const list = listOf(e, what);
    // Changed since in another way, such as as text: that has its own undo.
    while (list.length && find(e.upload, list.at(-1).path)?.file !== list.at(-1)[what === 'undo' ? 'after' : 'before']) list.pop();
    const top = list.at(-1);
    return top && (what === 'undo' ? at.code <= top.code && at.poses <= top.poses : at.code >= top.code && at.poses >= top.poses) ? top : null;
  }
  function take(e, what, at) {
    const top = listOf(e, what).pop();
    listOf(e, what === 'undo' ? 'redo' : 'undo').push({ ...top, ...at });
    return replace(e.upload, top.path, top[what === 'undo' ? 'before' : 'after']);
  }
  return { find, replace, edit, next, take };
}
