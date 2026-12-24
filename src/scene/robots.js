import { MeshLibrary, RobotView, parseURDF } from '../../vendor/3dview/engine.js';

const rid = () => Math.random().toString(36).slice(2, 9);

/**
 * The robots open in the editor. Only the active one is shown, at the origin. Each entry:
 *   source   'path' (a URDF file on the editor server) or 'inline' (text kept in the config)
 *   view     the RobotView built from the last valid text
 *
 * Events: 'list' (entries/status changed), 'rebuilt' (detail: entry), 'meshes' (detail: entry),
 *         'active', 'save' (config should be persisted), 'disk' (detail: {entry, reloaded}).
 */
export class RobotManager extends EventTarget {
  constructor({ viewer, backend, settings }) {
    super();
    this.viewer = viewer;
    this.backend = backend;
    this.settings = settings; // live reference: { display, respectLimits }
    this.entries = [];
    this.activeId = null;
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  get active() {
    return this.entries.find((e) => e.id === this.activeId) || null;
  }

  byId(id) {
    return this.entries.find((e) => e.id === id) || null;
  }

  setActive(id) {
    if (this.activeId === id) return;
    this.activeId = id;
    this.syncViewer();
    this.emit('active', this.active);
    this.emit('list');
  }

  uniqueName(base, exceptId) {
    const clean = String(base || 'robot').trim().replace(/[\s/]+/g, '_') || 'robot';
    const taken = new Set(this.entries.filter((e) => e.id !== exceptId).map((e) => e.name));
    if (!taken.has(clean)) return clean;
    let i = 2;
    while (taken.has(`${clean}_${i}`)) i++;
    return `${clean}_${i}`;
  }

  // ---- adding / removing ----------------------------------------------------------------

  /**
   * def: { path } or { text, label }, plus optional name, id.
   * Local file robots can pass a MeshLibrary that already holds their meshes.
   */
  async add(def, { activate = true, meshLib = null, save = true } = {}) {
    const id = def.id || rid();
    const e = {
      id,
      name: def.name ? this.uniqueName(def.name) : '',
      source: def.path ? 'path' : 'inline',
      path: def.path || null,
      label: def.label || '',
      text: def.text ?? '',
      savedText: def.text ?? '',
      local: !!def.local, // opened from files in this browser: meshes don't survive a reload
      upload: def.upload || null, // the files it came from (app/files.js), to download them again
      openedText: def.openedText ?? def.text ?? '', // before any edits
      transient: !!def.transient, // from the page URL: not saved in the config
      group: this.viewer.addGroup(`robot:${id}`),
      view: null,
      model: null,
      diagnostics: [],
      parseError: null,
      loadError: null,
      loading: false,
      readOnly: false,
      dirty: false,
      diskChanged: false,
      mtime: 0,
      meshLib: meshLib || new MeshLibrary(),
      remembered: new Map(Object.entries(def.joints || {})), // joint values set with the sliders
    };
    this.entries.push(e);
    if (activate || !this.activeId) this.activeId = e.id;
    this.emit('list');
    await this.load(e);
    if (activate) this.emit('active', e);
    if (save) this.emit('save');
    return e;
  }

  remove(e) {
    e.view?.dispose();
    e.group.removeFromParent();
    this.entries = this.entries.filter((x) => x !== e);
    if (this.activeId === e.id) {
      this.activeId = this.entries[0]?.id || null;
      this.emit('active', this.active);
    }
    this.syncViewer();
    this.emit('list');
    this.emit('save');
  }

  // ---- loading + building -------------------------------------------------------------------

  async load(e, { force = false } = {}) {
    if (e.source === 'path') {
      e.loading = true;
      this.emit('list');
      try {
        const r = await this.backend.readUrdf(e.path);
        e.path = r.path;
        e.savedText = r.text;
        e.mtime = r.mtime;
        e.readOnly = r.readOnly;
        e.loadError = null;
        e.diskChanged = false;
        if (!e.dirty || force) {
          e.text = r.text;
          e.dirty = false;
        }
        e.meshLib.resolver = this.backend.assetResolver(r.path);
        if (force) e.meshLib.cache.clear(); // meshes may have changed too
        if (!e.label) e.label = r.path;
      } catch (err) {
        e.loadError = err.message;
      }
      e.loading = false;
    }
    this.rebuild(e);
  }

  rebuild(e) {
    if (!e.text && e.loadError) {
      this.emit('rebuilt', e);
      this.emit('list');
      return;
    }
    const res = parseURDF(e.text);
    e.diagnostics = res.diagnostics;
    if (!res.ok) {
      e.parseError = res.diagnostics.find((d) => d.severity === 'error') || res.diagnostics[0];
      this.emit('rebuilt', e);
      this.emit('list');
      return;
    }
    e.parseError = null;
    if (!e.name) e.name = this.uniqueName(res.model.name, e.id);
    const view = new RobotView(res.model, e.meshLib, {
      display: this.settings.display,
      respectLimits: this.settings.respectLimits,
      onUpdate: () => e.view === view && this.emit('meshes', e),
    });
    view.entry = e;
    this.applyValues(e, view);
    const old = e.view;
    e.view = view;
    e.model = res.model;
    e.group.add(view.root);
    old?.dispose();
    this.syncViewer();
    this.emit('rebuilt', e);
    this.emit('list');
  }

  /** Editor text changed. */
  setText(e, text) {
    e.text = text;
    e.dirty = e.source === 'path' ? text !== e.savedText : false;
    this.rebuild(e);
    if (e.source === 'inline') this.emit('save');
  }

  async saveToDisk(e) {
    const r = await this.backend.saveUrdf(e.path, e.text);
    e.savedText = e.text;
    e.dirty = false;
    e.diskChanged = false;
    e.mtime = r.mtime;
    this.emit('list');
  }

  /** Save under a new name and go on editing that file. The original stays as it was last saved. */
  async saveAs(e, path) {
    const { text } = e;
    const r = await this.backend.createUrdf(path, text);
    Object.assign(e, { source: 'path', path: r.path, label: r.path, mtime: r.mtime, savedText: text, dirty: e.text !== text });
    Object.assign(e, { local: false, upload: null, transient: false, readOnly: false, diskChanged: false, loadError: null });
    e.name = this.uniqueName(r.path.split('/').pop().replace(/\.urdf$/i, ''), e.id);
    e.meshLib.resolver = this.backend.assetResolver(r.path);
    this.rebuild(e);
    this.emit('save');
  }

  /** Poll path robots for changes made outside the editor. */
  async checkDisk() {
    for (const e of this.entries) {
      if (e.source !== 'path' || e.loading || !e.mtime) continue;
      try {
        const { mtime } = await this.backend.statUrdf(e.path);
        if (mtime <= e.mtime + 1e-6) continue;
        if (e.dirty) {
          if (!e.diskChanged) {
            e.diskChanged = true;
            this.emit('list');
            this.emit('disk', { entry: e, reloaded: false });
          }
        } else {
          await this.load(e, { force: true });
          this.emit('disk', { entry: e, reloaded: true });
        }
      } catch {
        /* file temporarily missing (e.g. being rewritten): try again next time */
      }
    }
  }

  /** Only the robot being edited is in the 3D view. */
  syncViewer() {
    const solo = this.active;
    for (const e of this.entries) e.group.visible = e === solo;
    this.viewer.setRobots(solo?.view ? [solo.view] : []);
  }

  /** Put the slider values on a view (untouched joints: 0, within limits). */
  applyValues(e, view = e.view) {
    if (!view) return;
    view.respectLimits = this.settings.respectLimits;
    for (const n of view.values.keys()) view.setValue(n, e.remembered.get(n) ?? 0);
  }

  // ---- display settings ---------------------------------------------------------------------------

  setDisplay(partial) {
    for (const e of this.entries) e.view?.setDisplay(partial);
  }

  setRespectLimits(on) {
    for (const e of this.entries) {
      if (!e.view) continue;
      e.view.setRespectLimits(on);
      for (const [n, v] of e.view.values) e.remembered.set(n, v);
    }
  }

  serialize() {
    return this.entries.filter((e) => !e.transient).map((e) => ({
      id: e.id,
      name: e.name,
      ...(e.source === 'path' ? { path: e.path } : { text: e.text, openedText: e.openedText === e.text ? undefined : e.openedText, label: e.label, local: e.local || undefined }),
    }));
  }
}
