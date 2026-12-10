import * as THREE from 'three';

/** Frame ids treated as the fixed world frame unless the scene config says otherwise. */
export const DEFAULT_FIXED_FRAMES = ['world', 'map', 'odom'];

const clean = (id) => String(id || '').trim().replace(/^\/+/, '');
const ns = (topic) => clean(topic).split('/')[0];

/**
 * Resolves frame ids to scene objects. No link name is special:
 *   a fixed frame name (configurable; default world, map, odom) or ""  -> world
 *   "<robot name>/<link>"                                              -> that robot's link
 *   "<robot name>"                                                     -> that robot's root link
 *   "<link>"                                                           -> the robot that has that link
 *   a name from a frame source (e.g. AprilTag and camera frames)       -> that frame
 * When several robots have the same link (they all have a base_link, say), the robot whose
 * name or topics share the message topic's first segment wins (dot_rover/scan -> dot_rover),
 * then the robot being edited, then the first one.
 */
export class Frames {
  constructor(world, robots) {
    this.world = world;
    this.robots = robots; // RobotManager
    this.sources = new Set(); // { frameNames(): string[], frameObject(name): Object3D|null }
    this.setFixedFrames(DEFAULT_FIXED_FRAMES);
  }

  /** Something that owns named frames (an AprilTag display, say). Its names win over robot links. */
  addSource(source) {
    this.sources.add(source);
  }

  removeSource(source) {
    this.sources.delete(source);
  }

  setFixedFrames(names) {
    this.fixed = (names?.length ? names : DEFAULT_FIXED_FRAMES).map(clean).filter(Boolean);
    this.worldNames = new Set(['', ...this.fixed]);
  }

  isWorld(id) {
    return this.worldNames.has(clean(id));
  }

  /** @param hint {{topic?: string}} the topic the frame id came from, to break ties */
  resolve(id, hint = {}) {
    id = clean(id);
    if (this.worldNames.has(id)) return this.world;
    for (const s of this.sources) {
      const obj = s.frameObject(id);
      if (obj) return obj;
    }
    const entries = this.robots.entries.filter((e) => e.view);
    const root = (e) => e.view.links.get(e.view.model.roots[0])?.obj || null;
    const slash = id.indexOf('/');
    if (slash > 0) {
      const e = entries.find((x) => x.name === id.slice(0, slash));
      if (e) {
        const link = id.slice(slash + 1);
        return link ? e.view.links.get(link)?.obj || null : root(e);
      }
    }
    const named = entries.find((x) => x.name === id);
    if (named) return root(named);
    const owners = entries.filter((e) => e.view.links.has(id));
    if (!owners.length) return null;
    if (owners.length > 1) {
      const space = ns(hint.topic);
      const match =
        space && owners.find((e) => e.name === space || [e.topics.joints, e.topics.pose].some((t) => t && ns(t) === space));
      const pick = match || owners.find((e) => e === this.robots.active) || owners[0];
      return pick.view.links.get(id).obj;
    }
    return owners[0].view.links.get(id).obj;
  }

  /** World transform of a frame right now, or null if it doesn't exist. */
  worldMatrix(id, hint, target = new THREE.Matrix4()) {
    const obj = this.resolve(id, hint);
    if (!obj) return null;
    obj.updateWorldMatrix(true, false);
    return target.copy(this.world.matrixWorld).invert().multiply(obj.matrixWorld);
  }

  /** An AprilTag by ID, from a source that has it (an AprilTags display): {matrix (world), seen, size, hidden}. */
  tag(id) {
    for (const s of this.sources) {
      const t = s.tagFrame?.(id);
      if (!t) continue;
      t.object.updateWorldMatrix(true, false);
      return { matrix: new THREE.Matrix4().copy(this.world.matrixWorld).invert().multiply(t.object.matrixWorld), seen: t.seen, size: t.size, hidden: !!t.hidden };
    }
    return null;
  }

  tagSize(id) {
    for (const s of this.sources) {
      const t = s.tagFrame?.(id);
      if (t) return t.size;
    }
    for (const s of this.sources) if (s.pi?.cfg) return Number(s.pi.cfg.tag_sizes?.[id]) || Number(s.pi.cfg.tag_size) || null;
    return null;
  }

  /** How the AprilTags display draws a tag: {shown: the display is on, graphic: the tag's image is}. */
  tagLook(id) {
    for (const s of this.sources) if (s.graphicOn) return { shown: !!s.cfg.visible, graphic: !!s.graphicOn(id) };
    return null;
  }

  hasTagSource() {
    for (const s of this.sources) if (s.tagFrame) return true;
    return false;
  }

  /** All frame names, for autocompletion. */
  list() {
    const out = [...this.fixed];
    for (const s of this.sources) out.push(...s.frameNames());
    for (const e of this.robots.entries) {
      if (!e.view) continue;
      for (const l of e.view.links.keys()) out.push(`${e.name}/${l}`);
    }
    return out;
  }
}
