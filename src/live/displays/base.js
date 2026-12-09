import * as THREE from 'three';
import { RateMeter } from '../../mqtt/hub.js';
import { frameOf } from '../../mqtt/messages.js';

export const rid = () => Math.random().toString(36).slice(2, 9);

/** Turbo colormap (polynomial fit), t in [0, 1] -> [r, g, b] in [0, 1]. */
export function turbo(t) {
  t = Math.min(1, Math.max(0, t));
  const r = 0.13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))));
  const g = 0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))));
  const b = 0.1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))));
  return [Math.min(1, Math.max(0, r)), Math.min(1, Math.max(0, g)), Math.min(1, Math.max(0, b))];
}

export function disposeObject(root) {
  root.traverse((o) => {
    o.geometry?.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      m.map?.dispose?.();
      m.dispose?.();
    }
  });
}

// Common form fields.
export const F = {
  topic: { key: 'topic', label: 'Topic', type: 'topic', placeholder: 'e.g. dot_rover/scan' },
  frame: {
    key: 'frame',
    label: 'Frame',
    type: 'frame',
    placeholder: 'from message (header.frame_id)',
    help: 'Leave empty to use the frame in the message. Fixed frame names (set below the list) mean the world; use robot/link for a robot link, e.g. my_robot/chassis.',
  },
  color: (def) => ({ key: 'color', label: 'Color', type: 'color', default: def }),
  size: { key: 'size', label: 'Point size', type: 'range', min: 1, max: 12, step: 0.5, unit: 'px' },
  decay: { key: 'decay', label: 'Decay time', type: 'range', min: 0, max: 30, step: 0.5, unit: 's', help: 'How long old messages stay visible. 0 shows only the latest.' },
  alpha: { key: 'alpha', label: 'Alpha', type: 'range', min: 0.05, max: 1, step: 0.05 },
};

/**
 * A display: something drawn from a topic (or a frame) in the 3D view or as an overlay.
 * Subclasses set static type/label/description/fields/defaults and implement onMessage/tick.
 */
export class Display {
  static type = '';
  static label = '';
  static description = '';
  static needsTopic = true;
  /** What to do with messages while paused (Model workspace): keep the 'latest', 'queue' all, or 'process' them. */
  static whilePaused = 'latest';
  static fields = [];
  static defaults = {};

  constructor(cfg, ctx) {
    this.ctx = ctx;
    this.cfg = { visible: true, ...this.constructor.defaults, ...cfg };
    this.id = this.cfg.id;
    this.root = new THREE.Group();
    this.root.name = `display:${this.constructor.type}:${this.id}`;
    this.root.visible = this.cfg.visible;
    ctx.world.add(this.root);
    this.rate = new RateMeter();
    this.error = '';
    this.unsub = null;
    this.resubscribe();
  }

  resubscribe() {
    this.unsub?.();
    this.unsub = null;
    if (this.constructor.needsTopic && this.cfg.topic) {
      this.unsub = this.ctx.hub.subscribe(this.cfg.topic, (msg) => this.receive(msg));
    }
  }

  receive(msg) {
    this.rate.tick();
    const mode = this.ctx.paused?.() ? this.constructor.whilePaused : 'process';
    if (mode === 'latest') this.held = [msg]; // only the newest matters: drawn when Live opens
    else if (mode === 'queue') {
      this.held ??= [];
      if (this.held.push(msg) > 1000) this.held.shift();
    } else this.process(msg);
  }

  /** Back from pause: draw what arrived meanwhile, now that robots are back in place. */
  resume() {
    const held = this.held || [];
    this.held = null;
    this.onResume?.();
    for (const msg of held) this.process(msg);
  }

  process(msg) {
    this.lastTopic = msg.topic;
    try {
      const r = this.onMessage(msg);
      if (r?.then) r.then(() => (this.error = ''), (err) => (this.error = err.message || String(err)));
      else this.error = '';
    } catch (err) {
      this.error = err.message || String(err);
    }
  }

  setConfig(patch) {
    const topicChanged = 'topic' in patch && patch.topic !== this.cfg.topic;
    Object.assign(this.cfg, patch);
    this.root.visible = !!this.cfg.visible;
    if (topicChanged) {
      this.clear?.();
      this.error = '';
      this.rate = new RateMeter();
      this.resubscribe();
    }
    this.applyConfig(patch);
  }

  /** Frame to draw a message in: the configured override, else the message's own frame. */
  frameMatrix(msgJson) {
    const id = (this.cfg.frame || '').trim() || frameOf(msgJson);
    const m = this.ctx.frames.worldMatrix(id, { topic: this.lastTopic });
    if (!m) throw new Error(`frame "${id}" not found`);
    return m;
  }

  status() {
    if (!this.cfg.visible) return { level: 'off', text: 'hidden' };
    if (this.constructor.needsTopic) {
      if (!this.cfg.topic) return { level: 'warn', text: 'set a topic' };
      if (!this.ctx.hub.connected) return { level: 'off', text: 'MQTT not connected' };
    }
    if (this.error) return { level: 'error', text: this.error };
    if (!this.constructor.needsTopic) return { level: 'ok', text: this.cfg.frame || 'fixed frame' };
    if (!this.rate.count) return { level: 'idle', text: 'waiting for messages' };
    const age = this.rate.age;
    if (age > 5000) return { level: 'idle', text: `no messages for ${Math.round(age / 1000)} s` };
    const hz = this.rate.hz;
    return { level: 'ok', text: hz ? `${hz < 10 ? hz.toFixed(1) : Math.round(hz)} Hz` : 'receiving' };
  }

  // Overridable hooks
  onMessage() {}
  applyConfig() {}
  tick() {}

  dispose() {
    this.unsub?.();
    this.clear?.();
    this.root.removeFromParent();
    disposeObject(this.root);
  }

  serialize() {
    return { ...this.cfg };
  }
}

/** Helper for displays that keep several timed batches around (decay time). */
export class Batches {
  constructor(root) {
    this.root = root;
    this.items = [];
  }

  add(obj, max = 400) {
    obj.userData.t = performance.now();
    this.root.add(obj);
    this.items.push(obj);
    while (this.items.length > max) this.drop(this.items.shift());
  }

  prune(decaySec) {
    const now = performance.now();
    if (!(decaySec > 0)) {
      while (this.items.length > 1) this.drop(this.items.shift());
      return;
    }
    while (this.items.length > 1 && now - this.items[0].userData.t > decaySec * 1000) this.drop(this.items.shift());
    if (this.items.length === 1 && now - this.items[0].userData.t > decaySec * 1000) this.drop(this.items.shift());
  }

  drop(obj) {
    obj.removeFromParent();
    obj.geometry?.dispose();
  }

  clear() {
    for (const o of this.items) this.drop(o);
    this.items = [];
  }
}
