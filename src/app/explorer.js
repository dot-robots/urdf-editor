// The files a robot was opened from, above its URDF: click a URDF or xacro to open it.
import { $, esc } from './dom.js';
import { isUrdf, isXacro } from './files.js';

export function setupExplorer({ robots, onOpen }) {
  const el = $('files');
  let shown = null;

  $('fileTree').addEventListener('click', (e) => {
    const b = e.target.closest('[data-path]');
    if (b) onOpen(b.dataset.path);
  });

  function render() {
    const { upload, meshLib: lib } = robots.active || {};
    const key = upload && [lib.urdfPath, upload.entries.length, robots.activeId].join('|');
    if (key === shown) return;
    shown = key;
    el.hidden = !(upload?.entries.length > 1);
    if (el.hidden) return;
    $('fileCount').textContent = upload.entries.length;

    const root = { dirs: new Map(), files: [] };
    for (const { path } of upload.entries) {
      const parts = path.split('/');
      let dir = root;
      for (const name of parts.slice(0, -1)) {
        if (!dir.dirs.has(name)) dir.dirs.set(name, { dirs: new Map(), files: [] });
        dir = dir.dirs.get(name);
      }
      dir.files.push({ name: parts.at(-1), path });
    }
    const packages = new Map(upload.packages.map((p) => [p.dir, p]));
    const folder = (dir, path) =>
      [...dir.dirs].map(([name, d]) => {
        const p = path ? `${path}/${name}` : name;
        const open = !path || lib.urdfPath.startsWith(`${p}/`);
        const pkg = packages.get(p);
        const tag = pkg ? `<span class="badge" title="ROS package ${esc(pkg.name)}">${esc(pkg.ros || 'package')}</span>` : '';
        return `<details ${open ? 'open' : ''}><summary>${esc(name)}${tag}</summary><div>${folder(d, p)}</div></details>`;
      }).join('') +
      dir.files.map(({ name, path: p }) => {
        const opens = isUrdf(p) || isXacro(p) || p === lib.urdfPath;
        return opens
          ? `<button type="button" class="file ${p === lib.urdfPath ? 'current' : ''}" data-path="${esc(p)}" title="Open ${esc(name)}">${esc(name)}</button>`
          : `<div class="file" title="${esc(p)}">${esc(name)}</div>`;
      }).join('');
    $('fileTree').innerHTML = folder(root, '');
    $('fileTree').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  }

  robots.addEventListener('list', render);
}
