// The files a robot was opened from, above its URDF. Click a URDF or xacro to open it, a mesh to look at it, and any
// other to edit it as text. A file name that's clicked in the code or the Edit tab is marked here.
import { $, esc } from './dom.js';
import { isUrdf, isXacro } from './files.js';
import { isImage, isMesh } from './package-files.js';
import { matches } from '../model/file-names.js';

/** onUrdf(): back to the robot's own code, onOpen(path), onMesh(path), onText(path); openPath(): the path that's open as text or in 3D */
export function setupExplorer({ robots, onUrdf, onOpen, onMesh, onText, openPath }) {
  const el = $('files');
  let shown = null;
  let marked = null; // the path of the file whose name was clicked
  let opened = new Set(); // the folders that were open before searching
  let searched = '';
  let shownRobot = null;
  const search = $('fileSearch');

  $('fileTree').addEventListener('click', (e) => {
    const { open, mesh, text } = e.target.closest('button')?.dataset || {};
    if (e.target.closest('button')) mark(null);
    if (open) onOpen(open);
    else if (e.target.closest('[data-own]')) onUrdf();
    else if (mesh) onMesh(mesh);
    else if (text) onText(text);
  });

  search.addEventListener('input', render);
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !search.value) return;
    e.stopPropagation(); // only empties the box
    search.value = '';
    render();
  });

  function mark(path) {
    marked = path;
    const button = [...$('fileTree').querySelectorAll('.file:not(.as-text)')].reduce((found, b) => {
      const its = Object.values(b.dataset)[0] === path;
      b.classList.toggle('pointed', its);
      return its ? b : found;
    }, null);
    if (!button) return;
    for (let d = button.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    button.scrollIntoView({ block: 'nearest' });
  }
  robots.addEventListener('find-file', ({ detail: name }) => {
    const { upload, meshLib } = robots.active || {};
    const path = (name && upload && meshLib.fileOf(name)?.path) || null;
    if (path && search.value && !matches(path, search.value.trim())) {
      search.value = '';
      render();
    }
    mark(path);
  });

  function render() {
    if (shownRobot !== robots.activeId) {
      shownRobot = robots.activeId;
      search.value = '';
      marked = null;
    }
    const { upload, name, meshLib: lib } = robots.active || {};
    const own = upload && !lib.urdfPath; // the robot isn't one of the files: they were added to it
    const current = openPath() || lib?.urdfPath;
    const wanted = search.value.trim();
    const key = upload && [wanted, current, lib.urdfPath, robots.activeId, name, upload.entries.map((x) => x.path + (x.edited ? '*' : '')).join('|')].join('|');
    if (key === shown) return;
    shown = key;
    el.hidden = !(upload?.entries.length > (own ? 0 : 1));
    if (el.hidden) return;
    const entries = upload.entries.filter((x) => matches(x.path, wanted));
    $('fileCount').textContent = wanted ? `${entries.length} of ${upload.entries.length}` : upload.entries.length;

    const root = { dirs: new Map(), files: [] };
    for (const { path, edited } of entries) {
      const parts = path.split('/');
      let dir = root;
      for (const name of parts.slice(0, -1)) {
        if (!dir.dirs.has(name)) dir.dirs.set(name, { dirs: new Map(), files: [] });
        dir = dir.dirs.get(name);
      }
      dir.files.push({ name: parts.at(-1), path, edited });
    }
    const packages = new Map(upload.packages.map((p) => [p.dir, p]));
    const file = ({ name, path, edited }) => {
      const robot = isUrdf(path) || isXacro(path) || path === lib.urdfPath;
      const [kind, does] = robot ? ['open', 'Open as a robot'] : isMesh(path) ? ['mesh', 'Look at this 3D file'] : isImage(path) ? ['text', 'Look at this picture'] : ['text', 'Edit as text'];
      return `<div class="file-row"><button type="button" class="file ${path === current ? 'current' : ''} ${robot ? 'robot' : ''}" data-${kind}="${esc(path)}" title="${does}">${esc(name)}${edited ? ' <small>edited</small>' : ''}</button>
        ${isXacro(path) ? `<button type="button" class="file as-text" data-text="${esc(path)}" title="Edit the xacro itself as text" aria-label="Edit ${esc(name)} as text">text</button>` : ''}</div>`;
    };
    const folder = (dir, path) =>
      [...dir.dirs].map(([name, d]) => {
        const p = path ? `${path}/${name}` : name;
        const open = wanted || !path || current?.startsWith(`${p}/`);
        const pkg = packages.get(p);
        const tag = pkg ? `<span class="badge" title="ROS package ${esc(pkg.name)}">${esc(pkg.ros || 'package')}</span>` : '';
        return `<details data-dir="${esc(p)}" ${open ? 'open' : ''}><summary>${esc(name)}${tag}</summary><div>${folder(d, p)}</div></details>`;
      }).join('') + dir.files.map(file).join('');
    const tree = $('fileTree');
    // The folders someone opened stay open, also after searching, which opens them all.
    if (!searched) opened = new Set([...tree.querySelectorAll('details[open]')].map((d) => d.dataset.dir));
    const { scrollTop } = tree;
    tree.innerHTML = folder(root, '') + (own && matches(name, wanted) ? `<div class="file-row"><button type="button" class="file robot ${current ? '' : 'current'}" data-own title="The robot these files were added to">${esc(name)}</button></div>` : '') || '<p>No files match.</p>';
    searched = wanted;
    for (const d of tree.querySelectorAll('details')) d.open ||= opened.has(d.dataset.dir);
    tree.scrollTop = wanted ? 0 : scrollTop;
    if (!wanted) tree.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
    if (marked) mark(marked);
  }

  robots.addEventListener('list', render);
  return { render };
}
