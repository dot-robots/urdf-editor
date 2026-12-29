// Opening robots: by path on the robot (needs the server), from files or a package folder on this
// computer (picked or dropped), a sample, or a link (?path=… / ?urdf=… / ?sample=…).
import { $, esc } from './dom.js';
import { actions } from './menus.js';
import { filesFromInput, filesFromDataTransfer, findRobots, isXacro } from './files.js';
import { isMesh } from './package-files.js';
import { setupExplorer } from './explorer.js';
import { expandXacro } from './xacro.js';
import { MeshLibrary } from '../../vendor/3dview/engine.js';
import { SAMPLES } from '../samples/index.js';
import { meshRobot, usesSome } from './mesh-robot.js';
import { keepUpload, loadUpload } from './storage.js';

/** onAdded() refreshes the lists that show robots. files: { onUrdf, onText, onMesh, openPath }, see explorer.js */
export function setupAddRobots({ robots, viewer, backend, toast, onAdded, files }) {
  async function addRobot(def, opts = {}) {
    const e = await robots.add({ ...def }, opts);
    if (!e.view) e.frameOnLoad = true; // frame it once it first builds
    else {
      const view = e.view;
      viewer.frame(true);
      view.ready.then(() => !view.disposed && viewer.frame(true));
    }
    onAdded();
    return e;
  }

  // ---- by path, on the robot running the server ----
  const dlg = $('addDialog');
  const openAddDialog = async () => {
    $('addError').textContent = '';
    $('addServer').hidden = !backend.server;
    $('addNoServer').hidden = backend.server;
    $('addConfirm').hidden = !backend.server;
    $('hostName').textContent = backend.info?.hostname || 'the robot';
    dlg.showModal();
    if (backend.server) $('addPath').focus();
  };
  $('findBtn').addEventListener('click', async () => {
    const list = $('foundList');
    list.innerHTML = '<small>Searching…</small>';
    try {
      const paths = await backend.findUrdfs();
      list.innerHTML = paths.length ? '' : '<small>No .urdf files found under the home folder.</small>';
      for (const p of paths) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = p;
        b.addEventListener('click', () => {
          $('addPath').value = p;
          $('addPath').focus();
        });
        list.appendChild(b);
      }
    } catch (err) {
      list.innerHTML = `<small>${esc(err.message)}</small>`;
    }
  });
  $('addPath').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    $('addConfirm').click();
  });
  $('addForm').addEventListener('submit', async (ev) => {
    if (ev.submitter?.value !== 'add') return;
    ev.preventDefault();
    const path = $('addPath').value.trim();
    if (!path) {
      $('addError').textContent = 'Enter the full path of a .urdf file.';
      return;
    }
    if (robots.entries.some((e) => e.path === path)) {
      $('addError').textContent = 'That URDF is already open.';
      return;
    }
    $('addConfirm').disabled = true;
    try {
      await backend.statUrdf(path);
      dlg.close();
      $('addPath').value = '';
      const e = await addRobot({ path });
      if (e.loadError) toast(`Couldn't read ${path}: ${e.loadError}`, true);
      else toast(`Opened ${e.name}. It stays in the list until you close it.`);
    } catch (err) {
      $('addError').textContent = err.message;
    } finally {
      $('addConfirm').disabled = false;
    }
  });
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-action]')) dlg.close();
  });

  // ---- files from this computer: a URDF or xacro, with its meshes, as files, folders or zips ----
  async function openUpload(reading, { meshesOnly = false, alone = false } = {}) { // both: without looking for a URDF. For the robot that's open, or on their own
    try {
      const upload = await reading;
      const { entries } = upload;
      if (!entries.length) return;
      const [robot] = meshesOnly || alone ? [] : await findRobots(entries);
      if (robot) {
        await openFile(robot.path, upload);
        return;
      }
      const e = robots.active;
      // For a robot from this computer they're likely its meshes. For another one only if it uses them.
      const its = meshesOnly || (!alone && e && ((e.local && !e.alone) || usesSome(e.model, entries)));
      const text = !its && meshRobot(entries);
      if (text) return void (await openAlone(text, upload));
      if (alone) return toast('No 3D files in there.', true);
      if (!e) return toast('No URDF, xacro or 3D file in there.', true);
      robots.emit('files');
      useFiles(e.meshLib, upload);
      if (e.upload) {
        const added = new Set(entries.map((x) => x.path));
        e.upload.entries = [...e.upload.entries.filter((x) => !added.has(x.path)), ...entries];
        e.upload.zips.push(...upload.zips);
        e.upload.packages.push(...upload.packages);
      } else e.upload = upload;
      keep(e.upload);
      toast(`Added ${entries.length} file${entries.length > 1 ? 's' : ''} to ${e.name}`);
      robots.rebuild(e);
      robots.emit('list'); // now, as keeping big files takes a while
      robots.emit('save');
    } catch (err) {
      toast(err.message, true);
    }
  }

  /** 3D files without a robot. A single one is shown right away, with the tools for it. */
  async function openAlone(text, upload) {
    const meshLib = new MeshLibrary();
    useFiles(meshLib, upload);
    keep(upload);
    const e = await addRobot({ text, label: 'without a URDF', local: true, alone: true, upload }, { meshLib });
    const [first, ...more] = upload.entries.filter((x) => isMesh(x.path));
    if (!more.length && robots.active === e) files.onMesh(first.path);
    toast(more.length ? `Opened ${more.length + 1} 3D files. Simplify them all in the Check tab, or click one in the file list.` : `Opened ${first.path.split('/').pop()}. Download gives you the 3D file back.`);
  }

  function useFiles(meshLib, { entries, packages }) {
    meshLib.addFiles(entries);
    for (const { name, dir } of packages) meshLib.packages.set(name, dir);
  }

  const keep = (upload) => keepUpload(upload).then(() => robots.emit('list'));

  /** Open robots again from what was kept of them (see serialize in scene/robots.js). */
  async function restore(defs) {
    const uploads = await Promise.all(defs.map((def) => def.files && loadUpload(def.files)));
    await Promise.all(defs.map((def, i) => {
      const meshLib = new MeshLibrary();
      if (uploads[i]) useFiles(meshLib, uploads[i]);
      meshLib.urdfPath = def.urdfPath;
      return robots.add({ ...def, upload: uploads[i] }, { activate: false, save: false, meshLib });
    }));
  }

  /** Open one of the files as a robot; the others are where its meshes are. */
  async function openFile(path, upload) {
    const meshLib = new MeshLibrary();
    useFiles(meshLib, upload);
    const { file } = upload.entries.find((e) => e.path === path);
    const name = path.split('/').pop();
    let text;
    try {
      text = isXacro(path) ? await expandXacro(path, upload.entries, meshLib.packages) : await file.text();
    } catch (err) {
      throw new Error(`Couldn't expand ${name}: ${err.message}`);
    }
    meshLib.urdfPath = path;
    if (!upload.id) keep(upload);
    await addRobot({ text, label: `${name} (local files)`, local: true, upload }, { meshLib });
    toast(isXacro(path) ? `Opened ${name}, expanded to a URDF. Edits go in a URDF next to it, not in the xacro.` : `Opened ${name}`);
  }

  setupExplorer({
    robots,
    ...files,
    async onOpen(path) {
      const { upload, meshLib } = robots.active;
      files.onUrdf();
      if (path === meshLib.urdfPath) return;
      const already = robots.entries.find((e) => e.upload === upload && e.meshLib.urdfPath === path);
      if (already) return robots.setActive(already.id);
      try {
        await openFile(path, upload);
      } catch (err) {
        toast(err.message, true);
      }
    },
  });

  for (const id of ['fileInput', 'folderInput', 'meshInput', 'aloneInput']) {
    $(id).addEventListener('change', (e) => {
      const upload = filesFromInput(e.target); // the list is copied before the input is emptied
      e.target.value = '';
      openUpload(upload, { meshesOnly: id === 'meshInput', alone: id === 'aloneInput' });
    });
  }

  // Dropped anywhere on the page.
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    depth++;
    document.body.classList.add('dragging-files');
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    if (--depth <= 0) {
      depth = 0;
      document.body.classList.remove('dragging-files');
    }
  });
  window.addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault());
  // Capture phase so CodeMirror doesn't paste dropped files into the document.
  window.addEventListener(
    'drop',
    async (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      document.body.classList.remove('dragging-files');
      openUpload(filesFromDataTransfer(e.dataTransfer));
    },
    true,
  );

  // ---- samples (in the Open menu) ----
  for (const s of SAMPLES) {
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitem');
    b.innerHTML = `<strong>${s.title}</strong><small>${s.blurb}</small>`;
    b.addEventListener('click', () => addRobot({ text: s.text, label: `example · ${s.title}` }));
    $('samplesMenu').appendChild(b);
  }

  Object.assign(actions, {
    'add-path': () => openAddDialog(),
    'add-robot': () => openAddDialog(),
    'open-files': () => $('fileInput').click(),
    'open-folder': () => $('folderInput').click(),
    'open-meshes': () => $('aloneInput').click(),
    'add-meshes': () => $('meshInput').click(),
  });

  /**
   * ?path=<file on the server>: open it and keep it in the list (the viewer's Edit URDF links here).
   * ?urdf=<url> and ?sample=<id>: shown, but not saved in the list.
   */
  async function openFromLink(params) {
    const path = params.get('path');
    if (path) {
      const e = robots.entries.find((x) => x.path === path) || (await addRobot({ path }));
      robots.setActive(e.id);
      if (e.loadError) toast(`Couldn't read ${path}: ${e.loadError}`, true);
    }
    if (params.get('urdf')) {
      const url = params.get('urdf');
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        const meshLib = new MeshLibrary();
        meshLib.baseUrl = res.url || url;
        await addRobot({ text: await res.text(), label: url, transient: true }, { meshLib, save: false });
      } catch (err) {
        toast(`Couldn't load ${url}: ${err.message}`, true);
      }
    }
    if (params.get('sample')) {
      const s = SAMPLES.find((x) => x.id === params.get('sample')) || SAMPLES[0];
      await addRobot({ text: s.text, label: `sample · ${s.title}`, transient: true }, { save: false });
    }
  }

  return { openFromLink, restore };
}
