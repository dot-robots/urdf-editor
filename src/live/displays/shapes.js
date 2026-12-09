import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { Display, F, disposeObject } from './base.js';
import { parsePose, parsePath, vec3, colorOf, frameOf } from '../../mqtt/messages.js';
import { createFrameTriad } from '../../viewer/markers.js';

const lineMaterial = (color, width, extra = {}) => new LineMaterial({ color: new THREE.Color(color), linewidth: width, worldUnits: false, ...extra });

function fatLine(points, material) {
  const geo = new LineGeometry();
  geo.setPositions(points.flatMap((p) => [p.x, p.y, p.z]));
  const line = new Line2(geo, material);
  line.computeLineDistances();
  line.frustumCulled = false;
  return line;
}

function arrowMesh(length, color, shaftRatio = 0.035, headRatio = 0.1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
  const headLen = Math.min(length * 0.3, headRatio * 3 * length);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(length * shaftRatio, length * shaftRatio, length - headLen, 12), mat);
  shaft.rotation.z = -Math.PI / 2;
  shaft.position.x = (length - headLen) / 2;
  const head = new THREE.Mesh(new THREE.ConeGeometry(length * headRatio, headLen, 18), mat);
  head.rotation.z = -Math.PI / 2;
  head.position.x = length - headLen / 2;
  g.add(shaft, head);
  return g;
}

// ---------------------------------------------------------------------------------------------
/** geometry_msgs/Pose(Stamped), nav_msgs/Odometry, Transform: an arrow or axes, with history. */
export class PoseDisplay extends Display {
  static type = 'pose';
  static label = 'Pose / odometry';
  static description = 'Arrow or axes for PoseStamped, Odometry or Transform messages';
  static defaults = { topic: '', frame: '', shape: 'arrow', color: '#c73737', length: 0.3, keep: 1 };
  static fields = [
    F.topic,
    F.frame,
    { key: 'shape', label: 'Shape', type: 'select', options: [['arrow', 'Arrow'], ['axes', 'Axes']] },
    F.color(),
    { key: 'length', label: 'Size', type: 'number', min: 0.01, step: 0.05, unit: 'm' },
    { key: 'keep', label: 'Keep', type: 'number', min: 1, max: 500, step: 1, help: 'How many past poses to keep on screen.' },
  ];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.items = [];
  }

  makeShape() {
    if (this.cfg.shape === 'axes') {
      const t = createFrameTriad();
      t.scale.setScalar(this.cfg.length);
      return t;
    }
    return arrowMesh(this.cfg.length, this.cfg.color);
  }

  applyConfig(patch = {}) {
    if ('shape' in patch || 'color' in patch || 'length' in patch) {
      const poses = this.items.map((o) => o.matrix.clone());
      this.clear();
      for (const m of poses) this.push(m);
    }
    while (this.items.length > Math.max(1, this.cfg.keep | 0)) this.dropOldest();
  }

  onMessage(msg) {
    const m = msg.json;
    const pose = parsePose(m);
    if (!pose) throw new Error('no pose found in the message');
    // Odometry poses are in header.frame_id (e.g. odom); fall back to the world.
    const frame = this.frameMatrix(m);
    const local = new THREE.Matrix4().compose(pose.position, pose.quaternion, new THREE.Vector3(1, 1, 1));
    this.push(frame.multiply(local));
  }

  push(matrix) {
    const o = this.makeShape();
    o.matrixAutoUpdate = false;
    o.matrix.copy(matrix);
    this.root.add(o);
    this.items.push(o);
    while (this.items.length > Math.max(1, this.cfg.keep | 0)) this.dropOldest();
  }

  dropOldest() {
    const o = this.items.shift();
    o.removeFromParent();
    disposeObject(o);
  }

  clear() {
    while (this.items.length) this.dropOldest();
  }
}

// ---------------------------------------------------------------------------------------------
/** nav_msgs/Path, a list of points, or geometry_msgs/PolygonStamped. */
export class PathDisplay extends Display {
  static type = 'path';
  static label = 'Path / polygon';
  static description = 'nav_msgs/Path, PolygonStamped or a list of points';
  static defaults = { topic: '', frame: '', color: '#2f6fd0', width: 3, closed: false };
  static fields = [
    F.topic,
    F.frame,
    F.color(),
    { key: 'width', label: 'Line width', type: 'range', min: 1, max: 10, step: 0.5, unit: 'px' },
    { key: 'closed', label: 'Close the loop (polygon)', type: 'checkbox' },
  ];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.material = lineMaterial(this.cfg.color, this.cfg.width);
    this.line = null;
  }

  applyConfig() {
    this.material.color.set(this.cfg.color);
    this.material.linewidth = this.cfg.width;
  }

  onMessage(msg) {
    const m = msg.json;
    if (!m) throw new Error('expected JSON');
    const isPolygon = !!m.polygon;
    const pts = parsePath(isPolygon ? m.polygon.points : m);
    if ((isPolygon || this.cfg.closed) && pts.length > 2) pts.push(pts[0].clone());
    this.clear();
    if (pts.length < 2) return;
    this.line = fatLine(pts, this.material);
    this.line.matrixAutoUpdate = false;
    this.line.matrix.copy(this.frameMatrix(m));
    this.root.add(this.line);
  }

  clear() {
    if (!this.line) return;
    this.line.removeFromParent();
    this.line.geometry.dispose();
    this.line = null;
  }

  dispose() {
    super.dispose();
    this.material.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
/** Axes at any frame (no topic). */
export class AxesDisplay extends Display {
  static type = 'axes';
  static label = 'Axes';
  static description = 'RGB axes at a frame';
  static needsTopic = false;
  static defaults = { frame: '', length: 0.3 };
  static fields = [
    { ...F.frame, placeholder: 'fixed frame, or robot/link', help: 'Empty for the fixed frame, robot/link (or just a link name) for a robot link.' },
    { key: 'length', label: 'Length', type: 'number', min: 0.01, step: 0.05, unit: 'm' },
  ];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.triad = createFrameTriad();
    this.triad.matrixAutoUpdate = false;
    this.root.add(this.triad);
  }

  tick() {
    const m = this.ctx.frames.worldMatrix(this.cfg.frame || '');
    this.triad.visible = !!m;
    this.error = m ? '' : `frame "${this.cfg.frame}" not found`;
    if (m) this.triad.matrix.copy(m).multiply(new THREE.Matrix4().makeScale(this.cfg.length, this.cfg.length, this.cfg.length));
  }
}

// ---------------------------------------------------------------------------------------------
/** History of where a frame has been. */
export class TrailDisplay extends Display {
  static type = 'trail';
  static label = 'Frame trail';
  static description = 'Draws the path a frame has travelled';
  static needsTopic = false;
  static defaults = { frame: '', duration: 10, color: '#c73737', width: 3, fade: true };
  static fields = [
    { ...F.frame, placeholder: 'robot/link, e.g. my_arm/gripper', help: 'Any robot link, whatever it is called: "robot/link", or just the link name.' },
    { key: 'duration', label: 'Length', type: 'range', min: 1, max: 300, step: 1, unit: 's', help: 'How many seconds of history to show.' },
    F.color(),
    { key: 'width', label: 'Line width', type: 'range', min: 1, max: 10, step: 0.5, unit: 'px' },
    { key: 'fade', label: 'Fade older points', type: 'checkbox' },
  ];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.samples = []; // {t, p: Vector3}
    this.material = lineMaterial('#ffffff', this.cfg.width, { vertexColors: true, transparent: true });
    this.line = null;
    this.dirty = false;
    this.lastBuild = 0;
  }

  applyConfig(patch = {}) {
    this.material.linewidth = this.cfg.width;
    if ('frame' in patch) this.clear();
    this.dirty = true;
  }

  tick(now) {
    if (!this.cfg.frame) {
      this.error = '';
      return;
    }
    const m = this.ctx.frames.worldMatrix(this.cfg.frame);
    if (!m) {
      this.error = `frame "${this.cfg.frame}" not found`;
      return;
    }
    this.error = '';
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    const last = this.samples[this.samples.length - 1];
    // Sample when the frame moved (> 1 mm), or at least every 0.25 s so the "now" end keeps up.
    if (!last || last.p.distanceToSquared(p) > 1e-6 || now - last.t > 250) {
      if (last && last.p.distanceToSquared(p) <= 1e-6 && this.samples.length > 1 && this.samples[this.samples.length - 2].p.distanceToSquared(p) <= 1e-6) {
        last.t = now; // stationary: slide the newest sample instead of piling up duplicates
      } else {
        this.samples.push({ t: now, p });
      }
      this.dirty = true;
    }
    const cutoff = now - this.cfg.duration * 1000;
    let drop = 0;
    while (drop < this.samples.length - 1 && this.samples[drop].t < cutoff) drop++;
    if (drop) {
      this.samples.splice(0, drop);
      this.dirty = true;
    }
    if (this.samples.length > 20000) this.samples.splice(0, this.samples.length - 20000);
    // Rebuilding a fat line is cheap but not free: cap it at ~30 Hz.
    if (this.dirty && now - this.lastBuild > 33) this.build(now);
  }

  build(now) {
    this.dirty = false;
    this.lastBuild = now;
    this.clearLine();
    if (this.samples.length < 2) return;
    const color = new THREE.Color(this.cfg.color);
    const bg = new THREE.Color(this.ctx.background());
    const pos = [];
    const col = [];
    const span = this.cfg.duration * 1000;
    const c = new THREE.Color();
    for (const s of this.samples) {
      pos.push(s.p.x, s.p.y, s.p.z);
      const age = Math.min(1, (now - s.t) / span);
      c.copy(color);
      if (this.cfg.fade) c.lerp(bg, age * 0.85);
      col.push(c.r, c.g, c.b);
    }
    const geo = new LineGeometry();
    geo.setPositions(pos);
    geo.setColors(col);
    this.line = new Line2(geo, this.material);
    this.line.frustumCulled = false;
    this.line.renderOrder = 2;
    this.root.add(this.line);
  }

  clearLine() {
    if (!this.line) return;
    this.line.removeFromParent();
    this.line.geometry.dispose();
    this.line = null;
  }

  /** The robot didn't move while paused (it sat at the origin): start a fresh trail. */
  onResume() {
    this.clear();
  }

  clear() {
    this.samples = [];
    this.clearLine();
  }

  status() {
    if (this.cfg.visible && !this.cfg.frame) return { level: 'warn', text: 'pick a frame' };
    const s = super.status();
    if (s.level === 'ok') s.text = `${this.samples.length} points`;
    return s;
  }

  dispose() {
    super.dispose();
    this.material.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
const MARKER = { ARROW: 0, CUBE: 1, SPHERE: 2, CYLINDER: 3, LINE_STRIP: 4, LINE_LIST: 5, CUBE_LIST: 6, SPHERE_LIST: 7, POINTS: 8, TEXT: 9, MESH: 10, TRIANGLES: 11 };
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const unitSphere = new THREE.SphereGeometry(0.5, 20, 14);
const unitCylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 24).rotateX(Math.PI / 2); // ROS cylinders are along Z
const SHARED_GEOS = new Set([unitBox, unitSphere, unitCylinder]);

/** visualization_msgs/Marker and MarkerArray (the common types). */
export class MarkerDisplay extends Display {
  static whilePaused = 'queue'; // every message can add or delete markers
  static type = 'marker';
  static label = 'Markers';
  static description = 'visualization_msgs/Marker or MarkerArray';
  static defaults = { topic: '', frame: '' };
  static fields = [F.topic, { ...F.frame, help: 'Override the frame of every marker (normally each marker says its own frame).' }];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.markers = new Map(); // ns/id -> {obj, expires, frameLocked, frame, local}
  }

  onMessage(msg) {
    const m = msg.json;
    if (!m) throw new Error('expected JSON');
    const list = Array.isArray(m) ? m : Array.isArray(m.markers) ? m.markers : [m];
    for (const mk of list) this.apply(mk);
  }

  apply(mk) {
    const action = mk.action ?? 0;
    const key = `${mk.ns ?? ''}/${mk.id ?? 0}`;
    if (action === 3) {
      for (const k of [...this.markers.keys()]) if (!mk.ns || k.startsWith(`${mk.ns}/`)) this.remove(k);
      return;
    }
    this.remove(key);
    if (action === 2) return;
    const obj = this.build(mk);
    if (!obj) return;
    const pose = parsePose(mk.pose || {}) || parsePose({});
    const s = vec3(mk.scale) || new THREE.Vector3(1, 1, 1);
    const local = new THREE.Matrix4().compose(pose.position, pose.quaternion, new THREE.Vector3(1, 1, 1));
    const frame = (this.cfg.frame || '').trim() || frameOf(mk);
    obj.userData.scale = s;
    obj.matrixAutoUpdate = false;
    const hint = { topic: this.lastTopic };
    const fm = this.ctx.frames.worldMatrix(frame, hint);
    if (!fm) throw new Error(`frame "${frame}" not found`);
    obj.matrix.copy(fm).multiply(local);
    this.root.add(obj);
    const life = mk.lifetime ? (mk.lifetime.sec ?? mk.lifetime.secs ?? 0) + (mk.lifetime.nanosec ?? mk.lifetime.nsecs ?? 0) * 1e-9 : 0;
    this.markers.set(key, { obj, expires: life > 0 ? performance.now() + life * 1000 : 0, frameLocked: !!mk.frame_locked, frame, hint, local });
  }

  build(mk) {
    const type = mk.type ?? 0;
    const [r, g, b, a] = colorOf(mk.color, [1, 1, 1, 1]);
    const color = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
    const s = vec3(mk.scale) || new THREE.Vector3(1, 1, 1);
    const mat = () => new THREE.MeshStandardMaterial({ color, transparent: a < 1, opacity: a, roughness: 0.6 });
    const pts = (mk.points || []).map((p) => vec3(p) || new THREE.Vector3());
    const ptColors = (mk.colors || []).map((c) => colorOf(c));
    const holder = new THREE.Group();
    switch (type) {
      case MARKER.ARROW: {
        if (pts.length >= 2) {
          const dir = pts[1].clone().sub(pts[0]);
          const len = dir.length();
          const arrow = arrowMesh(len || 1e-3, color, (s.x / 2) / (len || 1), (s.y / 2) / (len || 1));
          arrow.position.copy(pts[0]);
          arrow.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.normalize());
          holder.add(arrow);
        } else {
          const arrow = arrowMesh(s.x || 1, color, (s.y || 0.1) / 2 / (s.x || 1), (s.z || 0.1) / (s.x || 1));
          holder.add(arrow);
        }
        holder.traverse((o) => o.material && Object.assign(o.material, { transparent: a < 1, opacity: a }));
        break;
      }
      case MARKER.CUBE:
      case MARKER.SPHERE:
      case MARKER.CYLINDER: {
        const geo = type === MARKER.CUBE ? unitBox : type === MARKER.SPHERE ? unitSphere : unitCylinder;
        const mesh = new THREE.Mesh(geo, mat());
        mesh.scale.copy(s);
        holder.add(mesh);
        break;
      }
      case MARKER.LINE_STRIP:
      case MARKER.LINE_LIST: {
        if (pts.length < 2) return null;
        const lm = lineMaterial(color, Math.max(1, (s.x || 0.01) * 200), { vertexColors: ptColors.length === pts.length, transparent: a < 1, opacity: a });
        if (lm.vertexColors) lm.color.set(0xffffff);
        let line;
        if (type === MARKER.LINE_STRIP) {
          const geo = new LineGeometry();
          geo.setPositions(pts.flatMap((p) => [p.x, p.y, p.z]));
          if (lm.vertexColors) geo.setColors(ptColors.flatMap((c) => c.slice(0, 3)));
          line = new Line2(geo, lm);
        } else {
          const n = pts.length - (pts.length % 2);
          const geo = new LineSegmentsGeometry();
          geo.setPositions(pts.slice(0, n).flatMap((p) => [p.x, p.y, p.z]));
          if (lm.vertexColors) geo.setColors(ptColors.slice(0, n).flatMap((c) => c.slice(0, 3)));
          line = new LineSegments2(geo, lm);
        }
        line.frustumCulled = false;
        holder.add(line);
        break;
      }
      case MARKER.CUBE_LIST:
      case MARKER.SPHERE_LIST: {
        if (!pts.length) return null;
        const geo = type === MARKER.CUBE_LIST ? unitBox : unitSphere;
        const m = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: a < 1, opacity: a, roughness: 0.6 });
        const inst = new THREE.InstancedMesh(geo, m, pts.length);
        const mtx = new THREE.Matrix4();
        pts.forEach((p, i) => {
          mtx.compose(p, new THREE.Quaternion(), s);
          inst.setMatrixAt(i, mtx);
          const c = ptColors[i];
          inst.setColorAt(i, c ? new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace) : color);
        });
        holder.add(inst);
        break;
      }
      case MARKER.POINTS: {
        if (!pts.length) return null;
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const cols = new Float32Array(pts.length * 3);
        pts.forEach((_, i) => {
          const c = ptColors[i] ? new THREE.Color().setRGB(ptColors[i][0], ptColors[i][1], ptColors[i][2], THREE.SRGBColorSpace) : color;
          cols.set([c.r, c.g, c.b], i * 3);
        });
        geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        holder.add(new THREE.Points(geo, new THREE.PointsMaterial({ size: s.x || 0.02, vertexColors: true, transparent: a < 1, opacity: a })));
        break;
      }
      case MARKER.TEXT: {
        const sprite = textSprite(String(mk.text ?? ''), color, a);
        const h = s.z || 0.1;
        sprite.scale.set(h * sprite.userData.aspect, h, 1);
        holder.add(sprite);
        break;
      }
      case MARKER.TRIANGLES: {
        if (pts.length < 3) return null;
        const n = pts.length - (pts.length % 3);
        const geo = new THREE.BufferGeometry().setFromPoints(pts.slice(0, n));
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, mat());
        mesh.material.side = THREE.DoubleSide;
        mesh.scale.copy(s);
        holder.add(mesh);
        break;
      }
      default:
        throw new Error(`marker type ${type} is not supported`);
    }
    return holder;
  }

  remove(key) {
    const e = this.markers.get(key);
    if (!e) return;
    e.obj.removeFromParent();
    e.obj.traverse((o) => {
      if (o.geometry && !SHARED_GEOS.has(o.geometry)) o.geometry.dispose();
      if (o.material) {
        o.material.map?.dispose();
        o.material.dispose();
      }
    });
    this.markers.delete(key);
  }

  tick(now) {
    for (const [k, e] of this.markers) {
      if (e.expires && now > e.expires) this.remove(k);
      else if (e.frameLocked) {
        const fm = this.ctx.frames.worldMatrix(e.frame, e.hint);
        if (fm) e.obj.matrix.copy(fm).multiply(e.local);
      }
    }
  }

  clear() {
    for (const k of [...this.markers.keys()]) this.remove(k);
  }

  status() {
    const s = super.status();
    if (s.level === 'ok') s.text += ` · ${this.markers.size} markers`;
    return s;
  }

  dispose() {
    this.clear();
    this.unsub?.();
    this.root.removeFromParent();
  }
}

function textSprite(text, color, alpha) {
  const font = 64;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = `600 ${font}px Manjari, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 16;
  canvas.width = w;
  canvas.height = font + 16;
  ctx.font = `600 ${font}px Manjari, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = `#${color.getHexString()}`;
  ctx.fillText(text, 8, canvas.height / 2 + 4);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: alpha, depthWrite: false }));
  sprite.userData.aspect = canvas.width / canvas.height;
  return sprite;
}

