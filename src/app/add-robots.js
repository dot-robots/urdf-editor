// Opening robots: by path on the robot (needs the server), from files or a package folder on this
// computer (picked or dropped), a sample, or a link (?path=… / ?urdf=… / ?sample=…).
import { $, esc } from './dom.js';
import { actions } from './menus.js';
import { filesFromInput, filesFromDataTransfer, isUrdf, isXacro } from './files.js';
import { MeshLibrary } from '../viewer/meshes.js';
import { SAMPLES } from '../samples/index.js';

/** onAdded() refreshes the lists that show robots. */
export function setupAddRobots({ robots, viewer, backend, toast, onAdded }) {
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

  // ---- files from this computer ----
  async function openEntries(entries, { meshesOnly = false } = {}) {
    if (!entries.length) return;
    let urdfs = meshesOnly ? [] : entries.filter((e) => isUrdf(e.path));
    if (!urdfs.length && !meshesOnly) {
      // Some packages ship the description as robot.xml.
      for (const e of entries.filter((x) => /\.xml$/i.test(x.path) && x.file.size < 5e6)) {
        if (/<robot[\s>]/.test(await e.file.text())) urdfs.push(e);
      }
    }
    const xacros = entries.filter((e) => isXacro(e.path));

    if (urdfs.length) {
      const chosen = urdfs.length === 1 ? urdfs[0] : await pickUrdf(urdfs);
      if (!chosen) return;
      const meshLib = new MeshLibrary();
      meshLib.addFiles(entries);
      meshLib.urdfPath = chosen.path;
      const name = chosen.path.split('/').pop();
      await addRobot({ text: await chosen.file.text(), label: `${name} (local files)`, local: true }, { meshLib });
      const extra = entries.length - 1;
      toast(`Opened ${name}${extra ? ` (+${extra} files)` : ''}`);
      return;
    }
    const e = robots.active;
    if (!e) return toast('Add a robot first, then its meshes.', true);
    e.meshLib.addFiles(entries);
    if (xacros.length) {
      toast('Xacro needs expanding first: run "xacro robot.urdf.xacro > robot.urdf", or add it by path so the server expands it', true);
    } else {
      toast(`Added ${entries.length} file${entries.length > 1 ? 's' : ''} to ${e.name}`);
    }
    robots.rebuild(e);
  }

  function pickUrdf(urdfs) {
    const pick = $('pickDialog');
    const list = $('pickList');
    list.textContent = '';
    return new Promise((resolve) => {
      let chosen = null;
      for (const u of urdfs) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = u.path;
        b.addEventListener('click', () => {
          chosen = u;
          pick.close();
        });
        list.appendChild(b);
      }
      pick.addEventListener('close', () => resolve(chosen), { once: true });
      pick.showModal();
    });
  }

  for (const id of ['fileInput', 'folderInput', 'meshInput']) {
    $(id).addEventListener('change', (e) => {
      const entries = filesFromInput(e.target);
      e.target.value = '';
      openEntries(entries, { meshesOnly: id === 'meshInput' });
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
      openEntries(await filesFromDataTransfer(e.dataTransfer));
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

  return { addRobot, openFromLink };
}
