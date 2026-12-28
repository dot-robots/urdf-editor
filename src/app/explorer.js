// The files a robot was opened from, above its URDF. Click a URDF or xacro to open it, a mesh to look at it, and any
// other to edit it as text.
import { $, esc } from './dom.js';
import { isUrdf, isXacro } from './files.js';
import { isImage, isMesh } from './package-files.js';

/** onUrdf(): back to the robot's own code, onOpen(path), onMesh(path), onText(path); openPath(): the path that's open as text or in 3D */
export function setupExplorer({ robots, onUrdf, onOpen, onMesh, onText, openPath }) {
  const el = $('files');
  let shown = null;

  $('fileTree').addEventListener('click', (e) => {
    const { open, mesh, text } = e.target.closest('button')?.dataset || {};
    if (open) onOpen(open);
    else if (e.target.closest('[data-own]')) onUrdf();
    else if (mesh) onMesh(mesh);
    else if (text) onText(text);
  });

  function render() {
    const { upload, name, meshLib: lib } = robots.active || {};
    const own = upload && !lib.urdfPath; // the robot isn't one of the files: they were added to it
    const current = openPath() || lib?.urdfPath;
    const key = upload && [current, lib.urdfPath, robots.activeId, name, upload.entries.map((x) => x.path + (x.edited ? '*' : '')).join('|')].join('|');
    if (key === shown) return;
    shown = key;
    el.hidden = !(upload?.entries.length > (own ? 0 : 1));
    if (el.hidden) return;
    $('fileCount').textContent = upload.entries.length;

    const root = { dirs: new Map(), files: [] };
    for (const { path, edited } of upload.entries) {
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
        const open = !path || current?.startsWith(`${p}/`);
        const pkg = packages.get(p);
        const tag = pkg ? `<span class="badge" title="ROS package ${esc(pkg.name)}">${esc(pkg.ros || 'package')}</span>` : '';
        return `<details data-dir="${esc(p)}" ${open ? 'open' : ''}><summary>${esc(name)}${tag}</summary><div>${folder(d, p)}</div></details>`;
      }).join('') + dir.files.map(file).join('');
    const tree = $('fileTree');
    // The folders someone opened stay open.
    const opened = new Set([...tree.querySelectorAll('details[open]')].map((d) => d.dataset.dir));
    const { scrollTop } = tree;
    tree.innerHTML = folder(root, '') + (own ? `<div class="file-row"><button type="button" class="file robot ${current ? '' : 'current'}" data-own title="The robot these files were added to">${esc(name)}</button></div>` : '');
    for (const d of tree.querySelectorAll('details')) d.open ||= opened.has(d.dataset.dir);
    tree.scrollTop = scrollTop;
    tree.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  }

  robots.addEventListener('list', render);
  return { render };
}
