import * as THREE from 'three';
import { parseURDF } from '../urdf/parser.js';
import { RobotView } from '../viewer/robot.js';
import { MeshLibrary } from '../viewer/meshes.js';
import { RateMeter } from '../mqtt/hub.js';
import { parseJointState, parsePose, frameOf } from '../mqtt/messages.js';

const rid = () => Math.random().toString(36).slice(2, 9);
const LIVE_TIMEOUT_MS = 1500;
const ONE = new THREE.Vector3(1, 1, 1);

/**
 * The robots in the scene. Each entry:
 *   source   'path' (a URDF file on the viewer server) or 'inline' (text kept in the config)
 *   group    world placement (static pose, or the live pose from MQTT)
 *   view     the RobotView built from the last valid text
 *
 * Events: 'list' (entries/status changed), 'rebuilt' (detail: entry), 'meshes' (detail: entry),
 *         'values' (detail: entry; live joint values arrived), 'active', 'save' (config should be persisted),
 *         'disk' (detail: {entry, reloaded}).
 */
export class RobotManager extends EventTarget {
  constructor({ viewer, backend, hub, settings }) {
    super();
    this.viewer = viewer;
    this.backend = backend;
    this.hub = hub;
    this.settings = settings; // live reference: { display, respectLimits }
    this.entries = [];
    this.activeId = null;
    this.valuesPending = new Set();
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
   * def: { path } or { text, label }, plus optional name, visible, pose, topics, follow, id.
   * Local file robots can pass a MeshLibrary that already holds their meshes.
   */
  async add(def, { activate = true, meshLib = null, save = true } = {}) {
    const e = {
      id: def.id || rid(),
      name: def.name ? this.uniqueName(def.name) : '',
      source: def.path ? 'path' : 'inline',
      path: def.path || null,
      label: def.label || '',
      text: def.text ?? '',
      savedText: def.text ?? '',
      visible: def.visible ?? true,
      pose: { xyz: def.pose?.xyz?.slice() || [0, 0, 0], rpy: def.pose?.rpy?.slice() || [0, 0, 0] },
      topics: { joints: def.topics?.joints || '', pose: def.topics?.pose || '' },
      follow: def.follow ?? true,
      // Which link the position / pose topic describes ('' = child_frame_id of the message, else the root link).
      poseLink: def.poseLink || '',
      poseLinkUsed: null,
      poseWarning: '',
      local: !!def.local, // opened from files in this browser: meshes don't survive a reload
      transient: !!def.transient, // from the page URL: not saved in the config
      group: new THREE.Group(),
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
      remembered: new Map(Object.entries(def.joints || {})),
      jointRate: new RateMeter(),
      poseRate: new RateMeter(),
      livePose: null,
      unsub: [],
    };
    e.group.name = `robot:${e.id}`;
    this.entries.push(e);
    this.viewer.world.add(e.group);
    if (activate || !this.activeId) this.activeId = e.id;
    this.subscribe(e);
    this.emit('list');
    await this.load(e);
    if (activate) this.emit('active', e);
    if (save) this.emit('save');
    return e;
  }

  remove(e) {
    for (const off of e.unsub) off();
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
    const live = this.isLive(e);
    const view = new RobotView(res.model, e.meshLib, {
      display: this.settings.display,
      respectLimits: this.settings.respectLimits && !live,
      onUpdate: () => e.view === view && this.emit('meshes', e),
    });
    view.entry = e;
    for (const [n, v] of e.remembered) if (view.values.has(n)) view.setValue(n, v, { clamp: !live });
    const old = e.view;
    e.view = view;
    e.model = res.model;
    e.group.add(view.root);
    old?.dispose();
    this.applyPose(e);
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

  /** Poll path robots for changes made outside the viewer. */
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

  // ---- configuration ---------------------------------------------------------------------------

  configure(e, patch) {
    if (patch.name !== undefined && patch.name !== e.name) e.name = this.uniqueName(patch.name, e.id);
    if (patch.topics) {
      e.topics = { ...e.topics, ...patch.topics };
      e.livePose = null;
      this.subscribe(e);
      this.applyPose(e);
    }
    if (patch.follow !== undefined) e.follow = patch.follow;
    if (patch.poseLink !== undefined) {
      e.poseLink = patch.poseLink;
      this.applyPose(e);
    }
    if (patch.pose) {
      e.pose = { xyz: patch.pose.xyz || e.pose.xyz, rpy: patch.pose.rpy || e.pose.rpy };
      this.applyPose(e);
    }
    this.emit('list');
    this.emit('save');
  }

  setVisible(e, visible) {
    e.visible = visible;
    e.group.visible = visible;
    this.syncViewer();
    this.emit('list');
    this.emit('save');
  }

  syncViewer() {
    for (const e of this.entries) e.group.visible = e.visible;
    this.viewer.setRobots(this.entries.filter((e) => e.view && e.visible).map((e) => e.view));
  }

  /**
   * The link whose pose we are given: the one picked in the robot's settings, else the
   * child_frame_id of the pose message (Odometry, TransformStamped), else the root link.
   * Nothing assumes a link is called base_link.
   */
  poseLinkOf(e) {
    const links = e.view?.links;
    if (!links) return null;
    if (e.poseLink && links.has(e.poseLink)) return e.poseLink;
    const child = e.topics.pose && e.livePose?.child;
    if (child) {
      const bare = child.startsWith(`${e.name}/`) ? child.slice(e.name.length + 1) : child;
      if (links.has(bare)) return bare;
    }
    return e.view.model.roots[0];
  }

  /** Place the robot so that its pose link sits at the static or live pose. */
  applyPose(e) {
    const live = e.topics.pose && e.livePose;
    const m = new THREE.Matrix4();
    e.poseWarning = '';
    if (live) {
      m.compose(e.livePose.position, e.livePose.quaternion, ONE);
      // A pose given in another frame (not the fixed frame) is relative to that frame.
      const f = e.livePose.frame;
      if (f && this.frames && !this.frames.isWorld(f)) {
        const obj = this.frames.resolve(f);
        let own = false;
        for (let o = obj; o; o = o.parent) if (o === e.group) own = true;
        const fm = obj && !own ? this.frames.worldMatrix(f) : null;
        if (fm) m.premultiply(fm);
        else e.poseWarning = obj ? `pose frame "${f}" is part of this robot; using the fixed frame` : `unknown frame "${f}"; using the fixed frame`;
      }
    } else {
      m.compose(new THREE.Vector3(...e.pose.xyz), new THREE.Quaternion().setFromEuler(new THREE.Euler(e.pose.rpy[0], e.pose.rpy[1], e.pose.rpy[2], 'ZYX')), ONE);
    }
    const link = this.poseLinkOf(e);
    e.poseLinkUsed = link;
    if (link && e.view && link !== e.view.model.roots[0]) m.multiply(e.view.linkMatrix(link).invert());
    m.decompose(e.group.position, e.group.quaternion, new THREE.Vector3());
    e.group.updateMatrixWorld(true);
  }

  /** Joint values changed: if the robot is placed by a link below a moving joint, re-place it. */
  jointsChanged(e) {
    if (e.view && e.poseLinkUsed && e.poseLinkUsed !== e.view.model.roots[0]) this.applyPose(e);
  }

  // ---- MQTT ------------------------------------------------------------------------------------------

  subscribe(e) {
    for (const off of e.unsub) off();
    e.unsub = [];
    if (e.topics.joints) e.unsub.push(this.hub.subscribe(e.topics.joints, (m) => this.onJoints(e, m)));
    if (e.topics.pose) e.unsub.push(this.hub.subscribe(e.topics.pose, (m) => this.onPose(e, m)));
  }

  /** Joint values are coming from MQTT right now (manual control is paused). */
  isLive(e) {
    return !!(e.follow && e.topics.joints && e.jointRate.age < LIVE_TIMEOUT_MS);
  }

  onJoints(e, msg) {
    const wasLive = this.isLive(e);
    e.jointRate.tick();
    if (!e.follow || !e.view) return;
    const values = parseJointState(msg.json);
    for (const [n, v] of values) {
      if (!e.view.values.has(n)) continue;
      e.view.setValue(n, v, { clamp: false });
      e.remembered.set(n, v);
    }
    if (!wasLive) {
      e.view.respectLimits = false;
      this.emit('list');
    }
    this.jointsChanged(e);
    this.queueValues(e);
  }

  onPose(e, msg) {
    e.poseRate.tick();
    const m = msg.json;
    const p = parsePose(m);
    if (!p) return;
    const clean = (s) => String(s || '').trim().replace(/^\/+/, '');
    p.child = clean(m?.child_frame_id);
    p.frame = clean(frameOf(m));
    const linkChanged = e.livePose?.child !== p.child;
    e.livePose = p;
    this.applyPose(e);
    if (linkChanged) this.emit('list');
  }

  /** Batch UI updates for live joint data to once per animation frame. */
  queueValues(e) {
    this.valuesPending.add(e);
    if (this.valuesRaf) return;
    this.valuesRaf = requestAnimationFrame(() => {
      this.valuesRaf = 0;
      for (const x of this.valuesPending) this.emit('values', x);
      this.valuesPending.clear();
    });
  }

  /** Called a few times a second: notices live streams starting/stopping. */
  pollLive() {
    let changed = false;
    for (const e of this.entries) {
      const live = this.isLive(e);
      if (live !== e._live) {
        e._live = live;
        changed = true;
        if (!live && e.view) {
          e.view.setRespectLimits(this.settings.respectLimits);
          for (const [n, v] of e.view.values) e.remembered.set(n, v);
        }
      }
    }
    if (changed) this.emit('list');
  }

  // ---- display settings ---------------------------------------------------------------------------

  setDisplay(partial) {
    for (const e of this.entries) e.view?.setDisplay(partial);
  }

  setRespectLimits(on) {
    for (const e of this.entries) {
      if (!e.view || this.isLive(e)) continue;
      e.view.setRespectLimits(on);
      for (const [n, v] of e.view.values) e.remembered.set(n, v);
    }
  }

  serialize() {
    return this.entries.filter((e) => !e.transient).map((e) => ({
      id: e.id,
      name: e.name,
      ...(e.source === 'path' ? { path: e.path } : { text: e.text, label: e.label, local: e.local || undefined }),
      visible: e.visible,
      pose: e.pose,
      topics: e.topics,
      follow: e.follow,
      poseLink: e.poseLink || undefined,
    }));
  }
}
