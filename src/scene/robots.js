import { MeshLibrary, RobotView, parseURDF } from '../../vendor/3dview/engine.js';
import { has } from '../app/features.js';

/**
 * Mark the materials that aren't as in the URDF that was opened: a color someone picked shows on a mesh that has its own.
 * shortcut: a renamed link shows its mesh's own colors again, until renames are tracked.
 */
export function markRecolored(model, original) {
  const look = (v) => JSON.stringify([v.material?.color ?? null, v.material?.texture ?? null]);
  for (const [name, link] of model.links) {
    link.visuals.forEach((v, i) => {
      const was = original.links.get(name)?.visuals[i];
      if (v.material && was && look(v) !== look(was)) v.material = { ...v.material, recolored: true };
    });
  }
}

const rid = () => Math.random().toString(36).slice(2, 9);

const clean = (name) => String(name || 'robot').trim().replace(/[\s/]+/g, '_') || 'robot';

/**
 * The robots open in the editor. Only the active one is shown, at the origin. Each entry:
 *   source   'path' (a URDF file on the editor server) or 'inline' (text kept in the config)
 *   view     the RobotView built from the last valid text
 *
 * Events: 'list' (entries/status changed), 'rebuilt' (detail: entry), 'meshes' (detail: entry),
 *         'active', 'save' (something to keep: see app/keep.js), 'removed' (detail: entry), 'adopted' (detail:
 *         entry, changed in another browser), 'disk' (detail: {entry, reloaded}), 'file' (a 3D file is shown, or not any more).
 */
export class RobotManager extends EventTarget {
  constructor({ viewer, backend, settings }) {
    super();
    this.viewer = viewer;
    this.backend = backend;
    this.settings = settings; // live reference: { display, respectLimits }
    this.entries = [];
    this.activeId = null;
    this.around = null; // { key, shape, rest }: only this shape, and how solid the others are (model/isolate.js)
    this.file = null; // the RobotView of a 3D file that's shown instead (model/mesh-file.js)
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
    const wanted = clean(base);
    const taken = new Set(this.entries.filter((e) => e.id !== exceptId).map((e) => e.name));
    if (!taken.has(wanted)) return wanted;
    let i = 2;
    while (taken.has(`${wanted}_${i}`)) i++;
    return `${wanted}_${i}`;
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
      text: def.text ?? def.draft ?? '',
      savedText: def.text ?? '',
      local: !!def.local, // opened from files on this computer
      alone: !!def.alone, // 3D files without a URDF: this one was made for them (app/mesh-robot.js)
      upload: def.upload || null, // the files it came from (app/files.js)
      files: def.files || null, // the id of those, also when they're in another browser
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
      dirty: def.draft !== undefined, // edits that aren't in the file yet
      saving: false,
      diskChanged: false,
      mtime: def.mtime || 0, // of the file the edits are based on
      diskMtime: 0, // of the file as it is
      meshLib: meshLib || new MeshLibrary(),
      remembered: new Map(Object.entries(def.joints || {})), // joint values set with the sliders
      ignored: def.ignored || [], // [a, b]: links that may overlap, see model/collisions.js
      looks: def.looks || {}, // shapes with an opacity of their own: see model/shapes.js
    };
    this.entries.push(e);
    if (activate || !this.activeId) this.activeId = e.id;
    this.emit('list');
    await this.load(e);
    if (activate) this.emit('active', e);
    if (save) this.emit('save');
    return e;
  }

  remove(e, { save = true } = {}) {
    e.view?.dispose();
    e.group.removeFromParent();
    this.entries = this.entries.filter((x) => x !== e);
    if (this.activeId === e.id) {
      this.activeId = this.entries[0]?.id || null;
      this.emit('active', this.active);
    }
    this.syncViewer();
    this.emit('list');
    if (!save) return;
    this.emit('removed', e);
    this.emit('save');
  }

  /** Take over a robot as another browser left it. */
  async adopt(e, def) {
    const same = def.text === (e.source === 'inline' ? e.text : undefined) && def.path === (e.path ?? undefined) && def.draft === (e.dirty ? e.text : undefined);
    e.remembered = new Map(Object.entries(def.joints || {}));
    e.looks = def.looks || {};
    e.ignored = def.ignored || [];
    if (e === this.active) this.emit('ignored');
    e.name = def.name;
    if (same) {
      this.applyValues(e);
    } else {
      Object.assign(e, { source: def.path ? 'path' : 'inline', path: def.path || null, text: def.text ?? def.draft ?? e.text, dirty: def.draft !== undefined, mtime: def.mtime || 0, diskChanged: false });
      if (def.path) e.meshLib.resolver = this.backend.assetResolver(def.path);
      else Object.assign(e, { savedText: e.text, openedText: def.openedText ?? e.text });
      await this.load(e);
    }
    this.emit('adopted', e);
  }

  setElsewhere(e, def) {
    e.elsewhere = def;
    this.emit('list');
  }

  // ---- loading + building -------------------------------------------------------------------

  async load(e, { force = false } = {}) {
    if (e.source === 'path') {
      e.loading = true;
      this.emit('list');
      try {
        const r = await this.backend.readUrdf(e.path);
        e.path = r.path;
        e.savedText = r.text.replace(/\r\n?/g, '\n'); // as in the editor; the server puts the file's own back
        e.diskMtime = r.mtime;
        e.readOnly = r.readOnly;
        e.loadError = null;
        if (e.text === e.savedText) e.dirty = false;
        e.diskChanged = e.dirty && e.mtime !== r.mtime;
        if (!e.dirty) {
          e.text = e.savedText;
          e.mtime = r.mtime;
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
    const { name } = res.model;
    // A file saved under another name keeps that, until the robot's name is changed.
    const renamed = e.model ? e.model.name !== name : e.source === 'inline' && e.name.replace(/_\d+$/, '') !== clean(name).replace(/_\d+$/, '');
    if (!e.name || renamed) e.name = this.uniqueName(name, e.id);
    const first = e.openedText ?? (e.firstText ??= e.savedText ?? e.text);
    if (first !== e.text) {
      if (e.first?.text !== first) e.first = { text: first, model: parseURDF(first).model };
      if (e.first.model) markRecolored(res.model, e.first.model);
    }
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
    if (text !== e.text) e.transient = false; // a robot from a link: once it's edited it's kept
    e.text = text;
    e.dirty = e.source === 'path' ? text !== e.savedText : false;
    this.rebuild(e);
    this.emit('save');
  }

  async saveToDisk(e) {
    const { text } = e;
    e.saving = true;
    try {
      const r = await this.backend.saveUrdf(e.path, text);
      // What was typed meanwhile isn't in the file.
      Object.assign(e, { savedText: text, dirty: e.text !== text, diskChanged: false, mtime: r.mtime, diskMtime: r.mtime });
    } finally {
      e.saving = false;
    }
    this.emit('list');
    this.emit('save');
  }

  /** Save under a new name and go on editing that file. The original stays as it was last saved. */
  async saveAs(e, path) {
    const { text } = e;
    const r = await this.backend.createUrdf(path, text);
    Object.assign(e, { source: 'path', path: r.path, label: r.path, mtime: r.mtime, diskMtime: r.mtime, savedText: text, dirty: e.text !== text });
    Object.assign(e, { local: false, upload: null, files: null, transient: false, readOnly: false, diskChanged: false, loadError: null });
    e.name = this.uniqueName(r.path.split('/').pop().replace(/\.urdf$/i, ''), e.id);
    e.meshLib.resolver = this.backend.assetResolver(r.path);
    this.rebuild(e);
    this.emit('save');
  }

  /** Poll path robots for changes made outside the editor. */
  async checkDisk() {
    for (const e of this.entries) {
      if (e.source !== 'path' || e.loading || e.saving || !e.diskMtime) continue;
      try {
        const { mtime } = await this.backend.statUrdf(e.path);
        if (mtime === e.diskMtime || e.saving) continue; // not "newer": a copied or restored file can be older
        if (e.dirty) {
          Object.assign(e, { diskChanged: true, diskMtime: mtime });
          this.emit('list');
        } else await this.load(e, { force: true });
        this.emit('disk', { entry: e, reloaded: !e.dirty });
      } catch {
        /* file temporarily missing (e.g. being rewritten): try again next time */
      }
    }
  }

  /** Only the robot being edited is in the 3D view, or a 3D file. */
  syncViewer() {
    const solo = this.active;
    for (const e of this.entries) e.group.visible = e === solo && (!this.file || !!this.around?.rest);
    if (solo?.view) this.dim(solo);
    const view = this.file || solo?.view;
    this.viewer.setRobots(view ? [view] : []);
  }

  /** While one shape is isolated (this.around), the others are as faint as was chosen, without markers. */
  dim(e) {
    const { view } = e;
    if (!this.around) {
      if (!view.dimmed) return;
      view.dimmed = false;
      view.setDisplay({ ...this.settings.display });
      return void view.setShapeLooks(this.canFade ? e.looks : {});
    }
    const { key, rest } = this.around;
    const looks = {};
    for (const [name, l] of view.model.links) {
      l.visuals.forEach((_, i) => (looks[`${name} visual ${i}`] = rest));
      l.collisions.forEach((_, i) => (looks[`${name} collision ${i}`] = 0));
    }
    looks[key] = this.file ? 0 : 1; // the file is there itself
    view.dimmed = true;
    view.setDisplay({ joints: false, limits: false, frames: false, names: false, connections: false, masses: false, inertias: false });
    view.setShapeLooks(looks);
  }

  /** Where the isolated shape is: its Object3D. */
  get aroundPlace() {
    const { link, kind, index } = this.around.shape;
    return this.active.view.links.get(link)[kind].children[index];
  }

  get canFade() {
    return has('tabs.check') && has('check tab.shapes'); // else they couldn't be brought back
  }

  /** Put the slider values on a view (untouched joints: 0, within limits). */
  applyValues(e, view = e.view) {
    if (!view) return;
    view.respectLimits = this.settings.respectLimits;
    if (this.canFade && !view.dimmed) view.setShapeLooks(e.looks);
    for (const n of view.values.keys()) view.setValue(n, e.remembered.get(n) ?? 0);
  }

  // ---- display settings ---------------------------------------------------------------------------

  setDisplay(partial) {
    for (const e of this.entries) e.view?.setDisplay(partial);
    if (this.around) this.syncViewer(); // no markers there
    for (const key of ['opacity', 'heatKeep', 'heatCells']) if (key in partial) this.file?.setDisplay({ [key]: partial[key] }); // the rest is about robots
  }

  setRespectLimits(on) {
    for (const e of this.entries) {
      if (!e.view) continue;
      e.view.setRespectLimits(on);
      for (const [n, v] of e.view.values) e.remembered.set(n, v);
    }
  }

  /** What's kept of a robot: add() makes it again from this. */
  serialize(e) {
    const joints = Object.fromEntries([...e.remembered].filter(([, v]) => v));
    return {
      id: e.id,
      name: e.name,
      ...(e.source === 'path' ? { path: e.path, ...(e.dirty && !e.readOnly && { draft: e.text, mtime: e.mtime }) }
        : { text: e.text, openedText: e.openedText === e.text ? undefined : e.openedText, label: e.label, local: e.local || undefined, alone: e.alone || undefined }),
      files: e.upload?.id ?? e.files ?? undefined,
      urdfPath: e.meshLib.urdfPath || undefined,
      joints: Object.keys(joints).length ? joints : undefined,
      looks: Object.keys(e.looks).length ? e.looks : undefined,
      ignored: e.ignored.length ? e.ignored : undefined,
    };
  }
}
