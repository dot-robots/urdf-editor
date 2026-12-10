import * as THREE from 'three';
import { parseURDF } from '../urdf/parser.js';
import { RobotView } from '../viewer/robot.js';
import { MeshLibrary } from '../viewer/meshes.js';
import { RateMeter } from '../mqtt/hub.js';
import { parseJointState, parsePose, frameOf } from '../mqtt/messages.js';
import { drawTag } from '../live/apriltags/display.js';
import { createFrameTriad } from '../viewer/markers.js';

const rid = () => Math.random().toString(36).slice(2, 9);
const LIVE_TIMEOUT_MS = 1500;
const ONE = new THREE.Vector3(1, 1, 1);
const TAG_SEEN_MS = 2000;

/** An AprilTag carried by a robot: its ID, and where it sits on one of the robot's links. */
export function normTag(t) {
  const id = t?.id === '' || t?.id === null || t?.id === undefined ? null : Number(t.id);
  const vec = (v) => (Array.isArray(v) && v.length === 3 ? v.map((x) => Number(x) || 0) : [0, 0, 0]);
  return { id: Number.isInteger(id) && id >= 0 ? id : null, link: t?.link || '', xyz: vec(t?.xyz), rpy: vec(t?.rpy) };
}

const tagOffset = (tag) =>
  new THREE.Matrix4().compose(new THREE.Vector3(...tag.xyz), new THREE.Quaternion().setFromEuler(new THREE.Euler(tag.rpy[0], tag.rpy[1], tag.rpy[2], 'ZYX')), ONE);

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
    // 'model': only the active robot is shown, at the origin, with its manual joint values.
    // 'live':  every robot at its place in the world, following MQTT.
    this.workspace = 'model';
  }

  setWorkspace(ws) {
    if (ws === this.workspace) return;
    this.workspace = ws;
    for (const e of this.entries) {
      this.applyValues(e);
      e._live = this.isLive(e);
      this.applyPose(e);
      if (e.view) this.queueValues(e);
    }
    this.syncViewer();
    this.emit('list');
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
    if (this.workspace === 'model') this.syncViewer();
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
      // An AprilTag on the robot (ceiling camera): when it's seen, it places the robot.
      tag: normTag(def.tag),
      tagMarker: null, // the tag drawn on the robot, where the settings put it
      tagMatrix: null, // the tag's world pose the robot was last placed by
      placedByTag: false,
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
      remembered: new Map(Object.entries(def.joints || {})), // manual joint values (Model)
      liveValues: null, // latest joint values from MQTT (Live)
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
      if (patch.topics.joints !== undefined && patch.topics.joints !== e.topics.joints) e.liveValues = null;
      e.topics = { ...e.topics, ...patch.topics };
      e.livePose = null;
      this.subscribe(e);
      this.applyPose(e);
    }
    if (patch.follow !== undefined) e.follow = patch.follow;
    if (patch.topics || patch.follow !== undefined) {
      this.applyValues(e);
      this.jointsChanged(e);
      this.queueValues(e);
    }
    if (patch.poseLink !== undefined) {
      e.poseLink = patch.poseLink;
      this.applyPose(e);
    }
    if (patch.pose) {
      e.pose = { xyz: patch.pose.xyz || e.pose.xyz, rpy: patch.pose.rpy || e.pose.rpy };
      this.applyPose(e);
    }
    if (patch.tag) {
      e.tag = normTag({ ...e.tag, ...patch.tag });
      e.tagMatrix = null;
      if (e.tagHidden && e.tag.id === null) {
        e.tagHidden = false;
        this.syncViewer();
      }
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
    const solo = this.workspace === 'model' ? this.active : null;
    // In Live a robot also disappears with its tag, if the tag is set to disappear when not seen.
    for (const e of this.entries) e.group.visible = solo ? e === solo : e.visible && !e.tagHidden;
    this.viewer.setRobots(this.entries.filter((e) => e.view && e.group.visible).map((e) => e.view));
  }

  /** Put the right joint values on a view: the manual ones, or in Live the latest from MQTT. */
  applyValues(e, view = e.view) {
    if (!view) return;
    const live = this.workspace === 'live' && e.follow && e.topics.joints && e.liveValues;
    view.respectLimits = this.settings.respectLimits && !live;
    for (const n of view.values.keys()) view.setValue(n, e.remembered.get(n) ?? 0); // untouched joints: 0, within limits
    if (live) for (const [n, v] of e.liveValues) if (view.values.has(n)) view.setValue(n, v, { clamp: false });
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
    if (this.workspace === 'model') {
      // Editing: the robot sits at the origin, whatever MQTT says.
      e.group.position.set(0, 0, 0);
      e.group.quaternion.identity();
      e.group.updateMatrixWorld(true);
      this.placeTagMarker(e);
      return;
    }
    const live = e.topics.pose && e.livePose;
    const m = new THREE.Matrix4();
    e.poseWarning = '';
    const tag = e.tag.id !== null ? this.frames?.tag(e.tag.id) : null;
    e.placedByTag = !!tag;
    if (tag) {
      // The tag is at link * offset: the robot goes where that puts the tag where the camera sees it.
      e.tagMatrix = tag.matrix.clone();
      m.copy(tag.matrix).multiply(tagOffset(e.tag).invert());
      const link = this.tagLinkOf(e);
      e.poseLinkUsed = link;
      if (link && e.view && link !== e.view.model.roots[0]) m.multiply(e.view.linkMatrix(link).invert());
      m.decompose(e.group.position, e.group.quaternion, new THREE.Vector3());
      e.group.updateMatrixWorld(true);
      this.placeTagMarker(e);
      return;
    }
    e.tagMatrix = null;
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
    this.placeTagMarker(e);
  }

  /** Joint values changed: if the robot is placed by a link below a moving joint, re-place it. */
  jointsChanged(e) {
    const root = e.view?.model.roots[0];
    if (e.view && e.poseLinkUsed && e.poseLinkUsed !== root) this.applyPose(e);
    else if (e.tagMarker && this.tagLinkOf(e) !== root) this.placeTagMarker(e);
  }

  // ---- AprilTags on robots ---------------------------------------------------------------------

  /** The link the robot's tag is on: the one in the settings, else the root link. */
  tagLinkOf(e) {
    const links = e.view?.links;
    if (!links) return null;
    return e.tag.link && links.has(e.tag.link) ? e.tag.link : e.view.model.roots[0];
  }

  /**
   * Every frame (Live): re-place robots whose tag moved. The ceiling camera's tags are drawn by
   * an AprilTags display; this only follows them.
   */
  followTags() {
    if (this.workspace !== 'live' || !this.frames) return;
    for (const e of this.entries) {
      if (e.tag.id === null || !e.view) continue;
      const tag = this.frames.tag(e.tag.id);
      if (!tag ? e.placedByTag : !e.tagMatrix || !tag.matrix.equals(e.tagMatrix)) this.applyPose(e);
      this.showTagMarker(e); // the AprilTags display's settings may have changed
      const seen = !!tag && performance.now() - tag.seen < TAG_SEEN_MS;
      // The tag is set to disappear when it isn't seen: so does the robot.
      const hidden = !!tag?.hidden;
      if (hidden !== e.tagHidden) {
        e.tagHidden = hidden;
        this.syncViewer();
      }
      if (seen !== e.tagSeen || hidden !== e.tagWasHidden) {
        e.tagSeen = seen;
        e.tagWasHidden = hidden;
        this.emit('list');
      }
    }
  }

  /** How the robot's tag is doing, for its badge: {level, text, title}, or null without a tag. */
  tagStatus(e) {
    if (e.tag.id === null) return null;
    const id = e.tag.id;
    if (this.workspace !== 'live') return { level: 'muted', text: `tag ${id}`, title: `Placed by AprilTag ${id} in Live` };
    const tag = this.frames?.tag(id);
    if (!tag) {
      return {
        level: 'warn',
        text: `tag ${id}`,
        title: this.frames?.hasTagSource()
          ? `Waiting for the ceiling camera to see tag ${id}. Until then the position / pose topic places the robot.`
          : `Tag ${id} needs an AprilTags display (Displays → Add display → AprilTags) reading the ceiling camera.`,
      };
    }
    const age = performance.now() - tag.seen;
    if (tag.hidden) {
      return {
        level: 'muted',
        text: `tag ${id} · hidden`,
        title: `Tag ${id} isn't seen, and it's set to disappear when it isn't (AprilTags display), so the robot is hidden until the camera sees it again`,
      };
    }
    if (age < TAG_SEEN_MS) return { level: 'live', text: `tag ${id}`, title: `Placed by AprilTag ${id}, seen now` };
    return { level: 'muted', text: `tag ${id} ${Math.round(age / 1000)} s`, title: `Tag ${id} not seen for ${Math.round(age / 1000)} s: the robot stays where it was last seen` };
  }

  /** Put tag id on one robot (or none): any other robot that had it lets go. */
  assignTag(id, robotId) {
    for (const e of this.entries) {
      if (e.id !== robotId && e.tag.id === id) this.configure(e, { tag: { id: null } });
    }
    const e = robotId ? this.byId(robotId) : null;
    if (e && e.tag.id !== id) this.configure(e, { tag: { id } });
  }

  /**
   * The robot's tag drawn on it, where the settings say it is: to check the offset in Model, and
   * in Live while the camera hasn't seen it (once it has, the AprilTags display draws the tag).
   */
  placeTagMarker(e) {
    const want = e.view && e.tag.id !== null;
    let mk = e.tagMarker;
    if (mk && (!want || mk.view !== e.view || mk.id !== e.tag.id)) {
      if (mk.view === e.view) mk.group.removeFromParent();
      mk.texture.dispose();
      mk.front.geometry.dispose();
      for (const o of [mk.front, mk.back]) o.material.dispose();
      e.tagMarker = mk = null;
    }
    if (!want) return;
    if (!mk) {
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      const texture = drawTag('tag36h11', e.tag.id);
      const plane = new THREE.PlaneGeometry(1, 1);
      const front = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, transparent: true, opacity: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }));
      const back = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ color: 0x8c8c8c, side: THREE.BackSide, transparent: true, opacity: 0.9 }));
      const graphic = new THREE.Group();
      graphic.add(front, back);
      graphic.renderOrder = 2;
      const triad = createFrameTriad();
      group.add(graphic, triad);
      group.traverse((o) => (o.raycast = () => {})); // not part of the robot for hover / clicks
      e.view.root.add(group);
      mk = e.tagMarker = { group, graphic, triad, front, back, texture, view: e.view, id: e.tag.id };
    }
    const link = this.tagLinkOf(e);
    mk.group.matrix.copy(e.view.linkMatrix(link)).multiply(tagOffset(e.tag));
    mk.group.matrixWorldNeedsUpdate = true;
    const size = this.frames?.tagSize(e.tag.id) || 0.1;
    mk.graphic.scale.set((size * 10) / 8, (size * 10) / 8, 1);
    mk.triad.scale.setScalar(Math.max(0.03, size * 0.8));
    this.showTagMarker(e);
  }

  /**
   * The tag on the robot follows the View tab's AprilTags switch and the AprilTags display: hidden
   * with the display, and its image with the tag's "Tag image" setting.
   */
  showTagMarker(e) {
    const mk = e.tagMarker;
    if (!mk) return;
    const look = this.frames?.tagLook(e.tag.id); // null without an AprilTags display
    mk.group.visible = this.settings.tags !== false && (look?.shown ?? true) && (this.workspace === 'model' || !e.placedByTag);
    mk.graphic.visible = look?.graphic ?? true;
  }

  /** The View tab's AprilTags switch changed. */
  showTagMarkers() {
    for (const e of this.entries) this.showTagMarker(e);
  }

  // ---- MQTT ------------------------------------------------------------------------------------------

  subscribe(e) {
    for (const off of e.unsub) off();
    e.unsub = [];
    if (e.topics.joints) e.unsub.push(this.hub.subscribe(e.topics.joints, (m) => this.onJoints(e, m)));
    if (e.topics.pose) e.unsub.push(this.hub.subscribe(e.topics.pose, (m) => this.onPose(e, m)));
  }

  /** Joint states are arriving on the robot's topic (whichever workspace is open). */
  streaming(e) {
    return !!(e.follow && e.topics.joints && e.jointRate.age < LIVE_TIMEOUT_MS);
  }

  /** The robot is moving with MQTT joint states right now (Live workspace only). */
  isLive(e) {
    return this.workspace === 'live' && this.streaming(e);
  }

  onJoints(e, msg) {
    const wasLive = this.isLive(e);
    e.jointRate.tick();
    if (!e.follow) return;
    const values = parseJointState(msg.json);
    e.liveValues ??= new Map();
    for (const [n, v] of values) e.liveValues.set(n, v);
    // While editing, keep the latest values for when Live opens, but don't move the robot.
    if (this.workspace !== 'live' || !e.view) return;
    for (const [n, v] of values) if (e.view.values.has(n)) e.view.setValue(n, v, { clamp: false });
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
        e._live = live; // a stream stopped: the robot stays where the last message put it
        changed = true;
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
      if (!e.view || this.workspace !== 'model') continue; // Live re-applies it when switching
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
      tag: e.tag.id !== null || e.tag.link || e.tag.xyz.some(Boolean) || e.tag.rpy.some(Boolean) ? e.tag : undefined,
    }));
  }
}
