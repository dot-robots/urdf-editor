import * as THREE from 'three';
import { rid } from './base.js';
import { LaserScanDisplay, PointCloudDisplay, MapDisplay, RangeDisplay, ImuDisplay } from './sensors.js';
import { PoseDisplay, PathDisplay, AxesDisplay, TrailDisplay, MarkerDisplay } from './shapes.js';
import { ImageDisplay, VideoDisplay, ValueDisplay } from './overlays.js';
import { AprilTagDisplay } from '../apriltags/display.js';

export const DISPLAY_TYPES = [
  LaserScanDisplay,
  PointCloudDisplay,
  MapDisplay,
  ImageDisplay,
  VideoDisplay,
  TrailDisplay,
  PoseDisplay,
  PathDisplay,
  MarkerDisplay,
  RangeDisplay,
  ImuDisplay,
  AxesDisplay,
  ValueDisplay,
  AprilTagDisplay,
];
const BY_TYPE = new Map(DISPLAY_TYPES.map((t) => [t.type, t]));

/**
 * All sensor displays. Events: 'list' (added/removed/renamed), 'save' (config should be persisted).
 * ctx: { world, hub, frames, overlay, pixelRatio(), background() }
 */
export class DisplayManager extends EventTarget {
  constructor(ctx) {
    super();
    // All display objects live in one layer, so the Model workspace can hide them at once.
    this.layer = new THREE.Group();
    this.layer.name = 'displays';
    ctx.world.add(this.layer);
    this.paused = false;
    this.ctx = {
      ...ctx,
      world: this.layer,
      paused: () => this.paused,
      requestSave: () => this.emit('save'), // a display changed its own config (e.g. locked a pose)
      configChanged: (d) => this.dispatchEvent(new CustomEvent('config', { detail: d })), // ... and its settings should show it
      framesChanged: () => this.emit('frames'), // a display's frame names changed
    };
    this.items = [];
  }

  /** Paused (Model workspace): hidden, not animated, and incoming data is held instead of drawn. */
  setPaused(paused) {
    if (paused === this.paused) return;
    this.paused = paused;
    this.layer.visible = !paused;
    if (paused) for (const d of this.items) d.unswap?.(); // Model: the 3D view gets its room back
    if (!paused) for (const d of this.items) d.resume();
  }

  emit(type) {
    this.dispatchEvent(new Event(type));
  }

  typeOf(d) {
    return d.constructor;
  }

  add(type, cfg = {}, { save = true } = {}) {
    const T = BY_TYPE.get(type);
    if (!T) return null;
    const d = new T({ ...cfg, type, id: cfg.id || rid() }, this.ctx);
    this.items.push(d);
    this.emit('list');
    if (save) this.emit('save');
    return d;
  }

  load(list = []) {
    for (const d of this.items) d.dispose();
    this.items = [];
    for (const cfg of list) {
      try {
        this.add(cfg.type, cfg, { save: false });
      } catch (err) {
        console.warn('Skipping display', cfg, err);
      }
    }
    this.emit('list');
  }

  remove(d) {
    d.dispose();
    this.items = this.items.filter((x) => x !== d);
    this.emit('list');
    this.emit('save');
  }

  update(d, patch) {
    d.setConfig(patch);
    if ('name' in patch || 'visible' in patch || 'topic' in patch || 'frame' in patch) this.emit('list');
    this.emit('save');
  }

  move(d, delta) {
    const i = this.items.indexOf(d);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= this.items.length) return;
    this.items.splice(i, 1);
    this.items.splice(j, 0, d);
    // Overlay cards follow list order.
    for (const x of this.items) if (x.card) this.ctx.overlay.append(x.card);
    this.emit('list');
    this.emit('save');
  }

  tick(now) {
    if (this.paused) return;
    for (const d of this.items) {
      if (!d.cfg.visible) continue;
      try {
        d.tick(now);
      } catch (err) {
        d.error = err.message || String(err);
      }
    }
  }

  /** Re-apply settings that depend on the device pixel ratio or theme. */
  refresh() {
    for (const d of this.items) d.applyConfig({});
  }

  serialize() {
    return this.items.map((d) => d.serialize());
  }
}
