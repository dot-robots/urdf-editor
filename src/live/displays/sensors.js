import * as THREE from 'three';
import { Display, Batches, F, turbo } from './base.js';
import { parseLaserScan, parsePointCloud, parseOccupancyGrid, quat, vec3 } from '../../mqtt/messages.js';
import { createFrameTriad } from '../../viewer/markers.js';

const hexToRgb = (hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};

function pointsObject(positions, colors, matrix, material) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const pts = new THREE.Points(geo, material);
  pts.matrixAutoUpdate = false;
  pts.matrix.copy(matrix);
  pts.frustumCulled = false;
  return pts;
}

function colorize(values, count) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < count; i++) {
    if (values[i] < lo) lo = values[i];
    if (values[i] > hi) hi = values[i];
  }
  const span = hi - lo || 1;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) out.set(turbo((values[i] - lo) / span), i * 3);
  return out;
}

function flat(count, rgb) {
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) out.set(rgb, i * 3);
  return out;
}

class PointsDisplay extends Display {
  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.material = new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true });
    this.batches = new Batches(this.root);
    this.applyConfig();
  }

  applyConfig() {
    this.material.size = this.cfg.size * this.ctx.pixelRatio();
  }

  tick() {
    this.batches.prune(this.cfg.decay);
  }

  clear() {
    this.batches.clear();
  }

  dispose() {
    super.dispose();
    this.material.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
export class LaserScanDisplay extends PointsDisplay {
  static type = 'laserscan';
  static label = 'Laser scan';
  static description = '2D lidar (sensor_msgs/LaserScan)';
  static defaults = { topic: '', frame: '', colorMode: 'flat', color: '#c73737', size: 4, decay: 0 };
  static fields = [
    F.topic,
    F.frame,
    { key: 'colorMode', label: 'Color by', type: 'select', options: [['flat', 'Single color'], ['intensity', 'Intensity'], ['range', 'Range']] },
    F.color(),
    F.size,
    F.decay,
  ];

  onMessage(msg) {
    const m = msg.json;
    if (!m) throw new Error('expected a JSON LaserScan');
    const scan = parseLaserScan(m);
    const matrix = this.frameMatrix(m);
    const mode = this.cfg.colorMode === 'intensity' && !scan.intensities ? 'range' : this.cfg.colorMode;
    const colors =
      mode === 'flat' ? flat(scan.count, hexToRgb(this.cfg.color)) : colorize(mode === 'range' ? scan.ranges : scan.intensities, scan.count);
    this.batches.add(pointsObject(scan.positions, colors, matrix, this.material));
    this.batches.prune(this.cfg.decay);
  }
}

// ---------------------------------------------------------------------------------------------
export class PointCloudDisplay extends PointsDisplay {
  static type = 'pointcloud';
  static label = 'Point cloud';
  static description = 'Depth camera / 3D lidar (PointCloud2, point lists or raw float32 xyz)';
  static defaults = { topic: '', frame: '', colorMode: 'auto', color: '#c73737', size: 3, decay: 0 };
  static fields = [
    F.topic,
    F.frame,
    {
      key: 'colorMode',
      label: 'Color by',
      type: 'select',
      options: [['auto', 'Auto (RGB if present)'], ['rgb', 'RGB'], ['height', 'Height'], ['intensity', 'Intensity'], ['flat', 'Single color']],
    },
    F.color(),
    F.size,
    F.decay,
  ];

  onMessage(msg) {
    const cloud = parsePointCloud(msg);
    const matrix = this.frameMatrix(msg.json);
    let mode = this.cfg.colorMode;
    if (mode === 'auto') mode = cloud.colors ? 'rgb' : 'height';
    if ((mode === 'rgb' && !cloud.colors) || (mode === 'intensity' && !cloud.values)) mode = 'height';
    let colors;
    if (mode === 'rgb') colors = cloud.colors;
    else if (mode === 'intensity') colors = colorize(cloud.values, cloud.count);
    else if (mode === 'height') {
      // Color by height in the world, like RViz's "Axis" color transformer.
      const e = matrix.elements;
      const p = cloud.positions;
      const z = new Float32Array(cloud.count);
      for (let i = 0; i < cloud.count; i++) z[i] = e[2] * p[i * 3] + e[6] * p[i * 3 + 1] + e[10] * p[i * 3 + 2] + e[14];
      colors = colorize(z, cloud.count);
    } else colors = flat(cloud.count, hexToRgb(this.cfg.color));
    this.batches.add(pointsObject(cloud.positions, colors, matrix, this.material));
    this.batches.prune(this.cfg.decay);
  }
}

// ---------------------------------------------------------------------------------------------
const MAP_SCHEMES = {
  map(v) {
    if (v < 0) return [160, 160, 160, 110];
    const g = Math.round(255 * (1 - Math.min(100, v) / 100));
    return [g, g, g, 255];
  },
  // Same meaning on a dark scene: free space dark, walls light.
  mapDark(v) {
    if (v < 0) return [110, 110, 110, 70];
    const g = Math.round(52 + (232 - 52) * (Math.min(100, v) / 100));
    return [g, g, g, 255];
  },
  costmap(v) {
    if (v <= 0) return [0, 0, 0, 0];
    if (v >= 100) return [190, 40, 200, 255];
    if (v >= 99) return [40, 210, 230, 255];
    const [r, g, b] = turbo(v / 98);
    return [r * 255, g * 255, b * 255, 220];
  },
  raw(v) {
    if (v < 0) return [0, 0, 0, 0];
    const g = Math.round(255 * (1 - Math.min(100, v) / 100));
    return [g, g, g, 255];
  },
};

export class MapDisplay extends Display {
  static type = 'map';
  static label = 'Map';
  static description = 'Occupancy grid (nav_msgs/OccupancyGrid)';
  static defaults = { topic: '', frame: '', alpha: 0.8, scheme: 'map', height: 0 };
  static fields = [
    F.topic,
    F.frame,
    { key: 'scheme', label: 'Colors', type: 'select', options: [['map', 'Map'], ['costmap', 'Costmap'], ['raw', 'Raw']] },
    F.alpha,
    { key: 'height', label: 'Height', type: 'number', step: 0.01, unit: 'm', help: 'Lift the map above (or below) the grid.' },
  ];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: this.cfg.alpha });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.renderOrder = -2;
    this.mesh.visible = false;
    this.holder = new THREE.Group();
    this.holder.matrixAutoUpdate = false;
    this.holder.add(this.mesh);
    this.root.add(this.holder);
    this.last = null;
  }

  applyConfig(patch = {}) {
    this.material.opacity = this.cfg.alpha;
    if (this.last && ('scheme' in patch || this.paintedDark !== !!this.ctx.dark?.())) this.paint(this.last);
    if ('height' in patch && this.last) this.place(this.last);
  }

  onMessage(msg) {
    const m = msg.json;
    if (!m) throw new Error('expected a JSON OccupancyGrid');
    const grid = parseOccupancyGrid(m);
    grid.matrix = this.frameMatrix(m).clone();
    this.last = grid;
    this.paint(grid);
    this.place(grid);
  }

  paint(grid) {
    const { width: w, height: h, data } = grid;
    let tex = this.material.map;
    if (!tex || tex.image.width !== w || tex.image.height !== h) {
      tex?.dispose();
      tex = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.LinearFilter;
      tex.colorSpace = THREE.SRGBColorSpace;
      this.material.map = tex;
      this.material.needsUpdate = true;
    }
    this.paintedDark = !!this.ctx.dark?.();
    const name = this.cfg.scheme === 'map' && this.paintedDark ? 'mapDark' : this.cfg.scheme;
    const scheme = MAP_SCHEMES[name] || MAP_SCHEMES.map;
    const out = tex.image.data;
    const lut = new Array(256);
    for (let v = -128; v < 128; v++) lut[v & 255] = scheme(v);
    for (let i = 0; i < w * h; i++) out.set(lut[data[i] & 255], i * 4);
    tex.needsUpdate = true;
  }

  place(grid) {
    const { width: w, height: h, resolution: r, origin, matrix } = grid;
    // Cell (0, 0) sits at the map origin; the plane is centred, so shift by half its size.
    this.mesh.scale.set(w * r, h * r, 1);
    this.mesh.position.set((w * r) / 2, (h * r) / 2, 0);
    const o = new THREE.Matrix4().compose(origin.position.clone().add(new THREE.Vector3(0, 0, this.cfg.height || 0)), origin.quaternion, new THREE.Vector3(1, 1, 1));
    this.holder.matrix.copy(matrix).multiply(o);
    this.mesh.visible = true;
  }

  dispose() {
    this.material.map?.dispose();
    super.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
const unitCone = new THREE.ConeGeometry(1, 1, 32, 1, true).rotateZ(Math.PI / 2).translate(0.5, 0, 0);

export class RangeDisplay extends Display {
  static type = 'range';
  static label = 'Range';
  static description = 'Sonar / IR distance (sensor_msgs/Range)';
  static defaults = { topic: '', frame: '', color: '#2f6fd0', alpha: 0.35 };
  static fields = [F.topic, F.frame, F.color(), F.alpha];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.cone = new THREE.Mesh(unitCone, this.material);
    this.cone.visible = false;
    this.holder = new THREE.Group();
    this.holder.matrixAutoUpdate = false;
    this.holder.add(this.cone);
    this.root.add(this.holder);
    this.applyConfig();
  }

  applyConfig() {
    this.material.color.set(this.cfg.color);
    this.material.opacity = this.cfg.alpha;
  }

  onMessage(msg) {
    const m = msg.json;
    const range = typeof m === 'number' ? m : Number(m?.range);
    if (!Number.isFinite(range)) throw new Error('expected {range, field_of_view}');
    const fov = Number(m?.field_of_view ?? 0.3);
    this.holder.matrix.copy(this.frameMatrix(m));
    const r = Math.max(range, 1e-4);
    this.cone.scale.set(r, r * Math.tan(fov / 2), r * Math.tan(fov / 2));
    this.cone.visible = true;
  }

  dispose() {
    this.cone.geometry = new THREE.BufferGeometry(); // keep the shared cone alive
    super.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
export class ImuDisplay extends Display {
  static type = 'imu';
  static label = 'IMU';
  static description = 'Orientation + acceleration (sensor_msgs/Imu)';
  static defaults = { topic: '', frame: '', size: 0.1, relative: false, showAccel: true, accelScale: 0.02, color: '#c73737' };
  static fields = [
    F.topic,
    F.frame,
    { key: 'size', label: 'Axes size', type: 'number', step: 0.01, min: 0.005, unit: 'm' },
    { key: 'relative', label: 'Orientation is relative to the frame', type: 'checkbox' },
    { key: 'showAccel', label: 'Show acceleration', type: 'checkbox' },
    { key: 'accelScale', label: 'Accel scale', type: 'number', step: 0.005, min: 0, unit: 'm per m/s²' },
    F.color('#c73737'),
  ];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.triad = createFrameTriad();
    this.triad.visible = false;
    this.arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 0.1, this.cfg.color);
    this.arrow.visible = false;
    this.root.add(this.triad, this.arrow);
    this.applyConfig();
  }

  applyConfig() {
    this.triad.scale.setScalar(this.cfg.size);
    this.arrow.setColor(this.cfg.color);
    if (!this.cfg.showAccel) this.arrow.visible = false;
  }

  onMessage(msg) {
    const m = msg.json;
    if (!m) throw new Error('expected a JSON Imu message');
    const frame = this.frameMatrix(m);
    const pos = new THREE.Vector3();
    const frameQ = new THREE.Quaternion();
    frame.decompose(pos, frameQ, new THREE.Vector3());
    const q = quat(m.orientation) || new THREE.Quaternion();
    this.triad.position.copy(pos);
    this.triad.quaternion.copy(this.cfg.relative ? frameQ.clone().multiply(q) : q);
    this.triad.visible = true;
    const a = vec3(m.linear_acceleration);
    if (this.cfg.showAccel && a && a.length() > 1e-6) {
      const dir = a.clone().applyQuaternion(frameQ);
      const len = a.length() * this.cfg.accelScale;
      this.arrow.position.copy(pos);
      this.arrow.setDirection(dir.normalize());
      this.arrow.setLength(len, Math.min(len * 0.3, this.cfg.size * 0.5), Math.min(len * 0.15, this.cfg.size * 0.25));
      this.arrow.visible = true;
    }
  }
}

