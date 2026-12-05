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
 * When several robots have the same link (they all have a base_link, say), the robot whose
 * name or topics share the message topic's first segment wins (dot_rover/scan -> dot_rover),
 * then the robot being edited, then the first one.
 */
export class Frames {
  constructor(world, robots) {
    this.world = world;
    this.robots = robots; // RobotManager
    this.setFixedFrames(DEFAULT_FIXED_FRAMES);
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

  /** All frame names, for autocompletion. */
  list() {
    const out = [...this.fixed];
    for (const e of this.robots.entries) {
      if (!e.view) continue;
      for (const l of e.view.links.keys()) out.push(`${e.name}/${l}`);
    }
    return out;
  }
}
