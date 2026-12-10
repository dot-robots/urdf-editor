import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { Display, F } from '../displays/base.js';
import { parsePose, frameOf } from '../../mqtt/messages.js';
import { createFrameTriad, disposeTree } from '../../viewer/markers.js';
import { renderForm } from '../../app/form.js';
import { lensSummary } from './calibrate.js';
import { TAG36H11 } from './tag36h11.js';

const ONE = new THREE.Vector3(1, 1, 1);
// The AprilTag library's tag axes (x right, y down, z into the tag) turned into ours
// (x right, y toward the top of the tag, z out of its face): half a turn about x.
const FLIP = new THREE.Matrix4().makeRotationX(Math.PI);
const DEG = 180 / Math.PI;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const first = (v) => (Array.isArray(v) ? v[0] : v);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const fmt = (v, d = 2) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d).replace('-', '−');

/**
 * AprilTags with their poses, as ceiling_camera.py publishes them:
 *   {header: {frame_id: "world"}, family, camera: {frame_id, pose, locked} | null, status,
 *    config_topic, tags: [{id, size, pose, world?, seen?}]}
 * Also takes other detection lists ({detections | markers: [...]}). `pose` is in the header's
 * frame, in any form parsePose takes (Pose, PoseStamped, apriltag_ros' PoseWithCovarianceStamped,
 * {xyz, rpy}…), or pupil-apriltags' raw pose_R / pose_t. id and size may be one-element arrays
 * (apriltag_ros). Returns null if it isn't a tag list.
 */
export function parseTagDetections(m) {
  const list = Array.isArray(m) ? m : m?.detections ?? m?.tags ?? m?.markers;
  if (!Array.isArray(list)) return null;
  const detections = [];
  for (const d of list) {
    if (!d || typeof d !== 'object') continue;
    const id = Number(first(d.id ?? d.tag_id));
    if (!Number.isInteger(id)) continue;
    const size = Number(first(d.size ?? d.tag_size));
    let matrix = null;
    let raw = false;
    if (Array.isArray(d.pose_R) && d.pose_t) {
      const R = d.pose_R;
      const t = [d.pose_t].flat(2).map(Number);
      matrix = new THREE.Matrix4().set(R[0][0], R[0][1], R[0][2], t[0], R[1][0], R[1][1], R[1][2], t[1], R[2][0], R[2][1], R[2][2], t[2], 0, 0, 0, 1);
      raw = true; // the library's own axes
    } else {
      const p = parsePose(d.pose ?? d);
      if (p) matrix = new THREE.Matrix4().compose(p.position, p.quaternion, ONE);
    }
    if (matrix) detections.push({ id, size: size > 0 ? size : null, family: d.family || m?.family, matrix, raw, world: !!d.world, seen: d.seen !== false, error: parseError(d) });
  }
  if (Array.isArray(m)) return { frame: '', family: '', detections, camera: null, status: '', configTopic: '' };
  let camera = null;
  const cp = isObj(m.camera) ? parsePose(m.camera.pose ?? m.camera) : null;
  if (cp) camera = { frame: String(m.camera.frame_id || m.camera.frame || ''), matrix: new THREE.Matrix4().compose(cp.position, cp.quaternion, ONE), locked: !!m.camera.locked, error: parseError(m.camera) };
  return { frame: frameOf(m), family: m.family, detections, camera, status: String(m.status || ''), configTopic: String(m.config_topic || '') };
}

/**
 * A pose's error estimate: a ROS-style 6x6 covariance (36 numbers: x, y, z, then rotation about
 * x, y, z; in the pose's frame) next to the pose, inside it (PoseWithCovariance), or 1-sigma
 * summaries {error: {xy, z, yaw}}. Returns {pos, rot} (3x3 row-major arrays) or null.
 */
function parseError(d) {
  const c = [d.covariance, d.pose?.covariance, d.pose?.pose?.covariance].find((x) => Array.isArray(x) && x.length === 36);
  if (c) {
    const v = c.map(Number);
    if (!v.every(Number.isFinite)) return null;
    const block = (o) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => v[(o + i) * 6 + o + j]));
    return { pos: block(0), rot: block(3) };
  }
  const e = d.error;
  if (isObj(e) && Number.isFinite(+e.xy)) {
    const xy = Number(e.xy) ** 2;
    const z = Number.isFinite(+e.z) ? Number(e.z) ** 2 : xy;
    const yaw = Number.isFinite(+e.yaw) ? Number(e.yaw) ** 2 : 0;
    return { pos: [[xy, 0, 0], [0, xy, 0], [0, 0, z]], rot: [[0, 0, 0], [0, 0, 0], [0, 0, yaw]], summaryOnly: true };
  }
  return null;
}

/** Eigenvalues and eigenvectors (columns of V) of a symmetric 3x3 matrix (Jacobi rotations). */
export function eigSym3(m) {
  const A = m.map((r) => r.slice());
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) {
    const off = A[0][1] ** 2 + A[0][2] ** 2 + A[1][2] ** 2;
    const scale = A[0][0] ** 2 + A[1][1] ** 2 + A[2][2] ** 2;
    if (off <= 1e-24 * scale || off < 1e-300) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (A[p][q] === 0) continue;
      const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const sn = t * c;
      for (let k = 0; k < 3; k++) {
        const a = A[k][p];
        const b = A[k][q];
        A[k][p] = c * a - sn * b;
        A[k][q] = sn * a + c * b;
      }
      for (let k = 0; k < 3; k++) {
        const a = A[p][k];
        const b = A[q][k];
        A[p][k] = c * a - sn * b;
        A[q][k] = sn * a + c * b;
      }
      for (let k = 0; k < 3; k++) {
        const a = V[k][p];
        const b = V[k][q];
        V[k][p] = c * a - sn * b;
        V[k][q] = sn * a + c * b;
      }
    }
  }
  return { values: [A[0][0], A[1][1], A[2][2]], V };
}

/** R * C * R^T for a 3x3 array C and the rotation of a Matrix4. */
function rotateCov(C, m4) {
  const e = m4.elements;
  const R = [[e[0], e[4], e[8]], [e[1], e[5], e[9]], [e[2], e[6], e[10]]];
  const RC = R.map((r) => [0, 1, 2].map((j) => r[0] * C[0][j] + r[1] * C[1][j] + r[2] * C[2][j]));
  return RC.map((r) => [0, 1, 2].map((j) => r[0] * R[j][0] + r[1] * R[j][1] + r[2] * R[j][2]));
}

/** 1-sigma: worst horizontal direction (m), height (m), heading about the tag's face normal (rad). */
function errorSummary(err, world) {
  const [[a, b], [, c]] = err.pos;
  const xy = Math.sqrt(Math.max(0, (a + c) / 2 + Math.sqrt(((a - c) / 2) ** 2 + b * b)));
  const e = world.elements;
  const n = [e[8], e[9], e[10]];
  let yaw = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) yaw += n[i] * err.rot[i][j] * n[j];
  return { xy, z: Math.sqrt(Math.max(0, err.pos[2][2])), yaw: Math.sqrt(Math.max(0, yaw)) };
}

const mm = (v) => (v < 0.0095 ? `${(v * 1000).toFixed(1)}` : `${Math.round(v * 1000)}`);

// Shared shapes for the error estimates: a unit sphere, and its three axis circles.
let SPHERE = null;
let RINGS = null;
function errorGeometries() {
  if (!SPHERE) {
    SPHERE = new THREE.SphereGeometry(1, 28, 16);
    const pts = [];
    const n = 64;
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      for (let i = 0; i < n; i++) {
        for (const k of [i, i + 1]) {
          const p = [0, 0, 0];
          p[a] = Math.cos((2 * Math.PI * k) / n);
          p[b] = Math.sin((2 * Math.PI * k) / n);
          pts.push(...p);
        }
      }
    }
    RINGS = new THREE.BufferGeometry();
    RINGS.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }
  return { sphere: SPHERE, rings: RINGS };
}

const ERR_COLOR = 0xc73737;
const FAN_SEGS = 24;

/** Where a tag's centre (or the camera) probably is: an ellipsoid with its three axis circles. */
function makeEllipsoid() {
  const { sphere, rings } = errorGeometries();
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  // Drawn over everything (like a hovered joint): the shape is mostly inside the tag and the robot.
  const fill = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ color: ERR_COLOR, transparent: true, opacity: 0.16, depthWrite: false, depthTest: false }));
  const lines = new THREE.LineSegments(rings, new THREE.LineBasicMaterial({ color: ERR_COLOR, transparent: true, opacity: 0.85, depthTest: false }));
  fill.renderOrder = lines.renderOrder = 10;
  group.add(fill, lines);
  group.visible = false;
  return { group, fill, lines };
}

/** Its heading: a fan in the tag's plane around the direction of the tag's top (+y). */
function makeFan() {
  const n = FAN_SEGS;
  const fillGeo = new THREE.BufferGeometry();
  fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((n + 2) * 3), 3));
  const idx = [];
  for (let i = 0; i < n; i++) idx.push(0, i + 1, i + 2);
  fillGeo.setIndex(idx);
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((n + 3 + 2) * 3), 3));
  const group = new THREE.Group();
  const fill = new THREE.Mesh(fillGeo, new THREE.MeshBasicMaterial({ color: ERR_COLOR, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false, depthTest: false }));
  const edge = new THREE.Line(edgeGeo, new THREE.LineBasicMaterial({ color: ERR_COLOR, transparent: true, opacity: 0.95, depthTest: false }));
  fill.renderOrder = edge.renderOrder = 10;
  group.add(fill, edge);
  group.visible = false;
  return { group, fill, edge, half: -1, radius: -1 };
}

/** Shape the fan: half-angle `half` (rad) either side of +y, `radius` long, just above the tag. */
function shapeFan(fan, half, radius) {
  if (Math.abs(fan.half - half) < 1e-4 && Math.abs(fan.radius - radius) < 1e-6) return;
  fan.half = half;
  fan.radius = radius;
  const z = Math.max(0.0015, radius * 0.01);
  const fp = fan.fill.geometry.attributes.position;
  const ep = fan.edge.geometry.attributes.position;
  fp.setXYZ(0, 0, 0, z);
  ep.setXYZ(0, 0, 0, z);
  for (let i = 0; i <= FAN_SEGS; i++) {
    const a = Math.PI / 2 - half + (2 * half * i) / FAN_SEGS;
    fp.setXYZ(i + 1, radius * Math.cos(a), radius * Math.sin(a), z);
    ep.setXYZ(i + 1, radius * Math.cos(a), radius * Math.sin(a), z);
  }
  // Back to the centre, then out along the heading itself.
  ep.setXYZ(FAN_SEGS + 2, 0, 0, z);
  ep.setXYZ(FAN_SEGS + 3, 0, radius * 1.08, z);
  ep.setXYZ(FAN_SEGS + 4, 0, radius * 1.08, z);
  fp.needsUpdate = ep.needsUpdate = true;
  fan.fill.geometry.computeBoundingSphere();
  fan.edge.geometry.computeBoundingSphere();
}

const SNAP_M = 0.5; // a pose that jumps further than this is drawn there at once, not glided to

/**
 * Glide a drawn pose (s: {p, q}, kept between frames) a fraction a (0..1) of the way to matrix
 * m, and return the matrix to draw. The first pose, a big jump or a = 1: straight there.
 */
function glide(s, m, a) {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  m.decompose(p, q, scale);
  if (!s.p || a >= 1 || s.p.distanceTo(p) > SNAP_M) {
    s.p = p;
    s.q = q;
  } else {
    s.p.lerp(p, a);
    s.q.slerp(q, a);
  }
  s.m ??= new THREE.Matrix4();
  return s.m.compose(s.p, s.q, scale);
}

/** Put an ellipsoid at a position with a 3x3 covariance, reaching k sigma. */
function shapeEllipsoid(ell, position, cov, k) {
  const { values, V } = eigSym3(cov);
  const ax = [0, 1, 2].map((i) => new THREE.Vector3(V[0][i], V[1][i], V[2][i]));
  if (ax[0].clone().cross(ax[1]).dot(ax[2]) < 0) ax[2].negate();
  const m = new THREE.Matrix4().makeBasis(ax[0], ax[1], ax[2]);
  m.scale(new THREE.Vector3(...values.map((v) => Math.max(k * Math.sqrt(Math.max(v, 0)), 1e-5))));
  m.setPosition(position);
  ell.group.matrix.copy(m);
  ell.group.matrixWorldNeedsUpdate = true;
}

/** The black-and-white pattern of a tag, white border included (10 x 10 cells for tag36h11). */
export function drawTag(family, id) {
  const cell = 8;
  const c = document.createElement('canvas');
  c.width = c.height = 10 * cell;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 10 * cell, 10 * cell);
  g.fillStyle = '#000';
  g.fillRect(cell, cell, 8 * cell, 8 * cell);
  const code = (family || 'tag36h11') === 'tag36h11' ? TAG36H11[id] : undefined;
  g.fillStyle = '#fff';
  if (code !== undefined) {
    // 36 bits, most significant first, row by row from the top-left data cell; 1 = white.
    for (let k = 0; k < 36; k++) {
      if (Math.floor(code / 2 ** (35 - k)) % 2) g.fillRect((2 + (k % 6)) * cell, (2 + Math.floor(k / 6)) * cell, cell, cell);
    }
  } else {
    // A family we have no codes for: its id, and an arrow to the top of the tag.
    g.fillRect(2 * cell, 2 * cell, 6 * cell, 6 * cell);
    g.fillStyle = '#000';
    g.font = `700 ${2.2 * cell}px sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(id), 5 * cell, 5.9 * cell);
    g.beginPath();
    g.moveTo(5 * cell, 2.4 * cell);
    g.lineTo(4 * cell, 3.7 * cell);
    g.lineTo(6 * cell, 3.7 * cell);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.anisotropy = 4;
  return tex;
}

function label(kind) {
  const el = document.createElement('div');
  el.className = `label3d label3d--${kind}`;
  el.appendChild(document.createElement('span'));
  return new CSS2DObject(el);
}

function setLabel(obj, text, extraClass = '') {
  const span = obj.element.firstChild;
  if (span.textContent !== text) span.textContent = text;
  const cls = `label3d ${obj.element.dataset.base || ''} ${extraClass}`.trim();
  if (!obj.element.dataset.base) obj.element.dataset.base = [...obj.element.classList].find((c) => c.startsWith('label3d--')) || '';
  if (obj.element.className !== cls) obj.element.className = cls;
}


// Settings of ceiling_camera.py, edited here and sent to the Pi (which saves them).
const PI_FIELDS = [
  { type: 'heading', label: 'World (kept on the Pi)' },
  { key: 'world_tag', label: 'World tag ID', type: 'number', min: 0, step: 1, help: 'The tag that marks the world frame, e.g. one taped to the floor.' },
  {
    key: 'world_tag_xyz',
    label: 'World tag position in the world',
    type: 'vec3',
    unit: 'm',
    help: 'All zero puts the world origin at the centre of the tag: x to the right of the printed tag, y toward its top, z up out of its face.',
  },
  { key: 'world_tag_rpy', label: 'World tag rotation', type: 'angles3', unit: '°' },
  {
    key: 'tag_size',
    label: 'Tag size',
    type: 'number',
    min: 0.005,
    step: 0.005,
    unit: 'm',
    help: 'Edge of the black square, as printed: measure it, distances scale with it. Tags of another size can be set in their rows below.',
  },
  { type: 'heading', label: 'Camera and tags (kept on the Pi)' },
  {
    key: 'camera_locked',
    label: 'Lock the camera where it is',
    type: 'checkbox',
    help: 'For a fixed camera: the Pi keeps its pose, so tags are still placed while the world tag is covered (by a robot, say). Untick to measure it again.',
  },
  {
    key: 'smoothing',
    label: 'Camera smoothing',
    type: 'range',
    min: 0,
    max: 0.98,
    step: 0.01,
    help: "The camera and the world tag don't move, so the tag's corners are averaged over frames before the camera is worked out: more is steadier and more accurate, but slower to catch up if the camera is bumped.",
  },
  {
    key: 'flat',
    label: 'Tags lie flat, face up',
    type: 'checkbox',
    help: "Solves only each tag's position and heading, with its face parallel to the world tag's. Small tags seen almost straight on can flip their tilt (a known AprilTag ambiguity); for tags on the floor or on top of robots this removes it and makes them more accurate.",
  },
  { type: 'heading', label: 'Error estimate (kept on the Pi)' },
  {
    key: 'corner_noise',
    label: 'Corner noise',
    type: 'number',
    min: 0,
    step: 0.05,
    unit: 'px',
    help: "How far the detector's tag corners stray (1σ). The detector's own fit is used when it's worse. 0.2–0.5 for a sharp, well-lit picture.",
  },
  {
    key: 'lens_error_percent',
    label: 'Lens model error',
    type: 'number',
    min: 0,
    step: 0.5,
    unit: '%',
    help: "How far off the focal length may be: distances from the world tag stretch by as much. The lens's own unless you set it: about 3 % while it's guessed, 0.3–0.5 % once calibrated (Video stream display: Calibrate the lens).",
  },
  { key: 'size_error_mm', label: 'Tag size measured to', type: 'number', min: 0, step: 0.1, unit: 'mm', help: 'A tag 1 % too big or small puts it 1 % too far from or close to the camera.' },
];

const ago = (s) => (s < 60 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

// ---------------------------------------------------------------------------------------------
/**
 * The tags a ceiling camera sees, already placed in the world by ceiling_camera.py on the Pi
 * (which also measures the camera from the world tag). Tags and the camera become named frames
 * (tag_3, or what you rename them to) that robots and other displays can use. The Pi's own
 * settings (world tag, tag sizes, camera lock) are shown here and sent back to it over MQTT.
 */
export class AprilTagDisplay extends Display {
  static type = 'apriltags';
  static label = 'AprilTags';
  static description = 'Ceiling camera: tags and the camera, placed in the world by the Pi';
  static defaults = {
    topic: '',
    cameraName: '',
    cameraLabel: '',
    graphics: true,
    errors: true,
    errorSigma: '2',
    lost: 'keep',
    labels: true,
    labelPose: false,
    tagSize: 0.1,
    axes: 0.1,
    fade: 2,
    smooth: 0.1,
    tags: {}, // id -> {name, label, graphic, error, lost}
  };
  static fields = [
    {
      ...F.topic,
      placeholder: 'e.g. ceiling_cam/tags',
      help: "From Spotter, the ceiling camera's Pi: the camera and the tags it sees, already in the world frame.",
    },
    { type: 'heading', label: 'Camera frame' },
    { key: 'cameraName', label: 'Frame name', type: 'text', placeholder: 'from the Pi, e.g. ceiling_cam' },
    { key: 'cameraLabel', label: 'Display name', type: 'text', placeholder: 'shown in the 3D view' },
    { type: 'heading', label: 'Drawing' },
    { key: 'graphics', label: 'Show tag images', type: 'checkbox', help: "Draws each tag's pattern on its frame, so you can see how the axes sit on the tag. Each tag can override this below." },
    {
      key: 'errors',
      label: 'Show error estimates',
      type: 'checkbox',
      help: "From the Pi: an ellipsoid where each tag's centre (and the camera) probably is, and a fan for the tag's heading. Each tag can override this below.",
    },
    {
      key: 'errorSigma',
      label: 'Error shapes reach',
      type: 'select',
      options: [
        ['1', '1σ (68 % sure, along any one direction)'],
        ['2', '2σ (95 % sure)'],
        ['3', '3σ (99.7 % sure)'],
      ],
    },
    {
      key: 'lost',
      label: 'Tags that aren\'t seen',
      type: 'select',
      options: [
        ['keep', 'stay where they were last seen'],
        ['hide', 'disappear until they\'re seen again'],
      ],
      help: 'Each tag can override this below. A robot placed by a tag that disappears disappears with it.',
    },
    {
      key: 'smooth',
      label: 'Smooth motion',
      type: 'range',
      min: 0,
      max: 0.5,
      step: 0.02,
      unit: 's',
      help: 'Tags, the camera and the robots on tags glide to each new position over about this long, instead of jumping there. More: smoother, but a little behind. 0: exactly as measured.',
    },
    { key: 'fade', label: 'Fade tags not seen for', type: 'range', min: 0, max: 30, step: 0.5, unit: 's', help: 'For tags that stay. 0 never fades them.' },
    { key: 'labels', label: 'Show names', type: 'checkbox' },
    { key: 'labelPose', label: 'Names show the position in the world', type: 'checkbox' },
    { key: 'axes', label: 'Axes length', type: 'number', min: 0.01, step: 0.05, unit: 'm' },
  ];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    // Settings that moved to the Pi (ceiling_camera.py) in this version.
    for (const k of ['worldTag', 'worldXyz', 'worldRpy', 'lockCamera', 'cameraPose', 'smoothing', 'flat', 'tagAxes']) delete this.cfg[k];
    this.tags = new Map(); // id -> tag object
    this.textures = new Map();
    this.camFrame = ''; // the camera's frame name, from the Pi
    this.camMatrix = null; // the camera in the world
    this.camLocked = false;
    this.worldId = null;
    this.piStatus = '';
    this.pi = { topic: '', cfg: null, unsub: null, pending: null, timer: 0, error: '' };
    this.ui = null;
    this.uiAt = 0;
    this.makeCamera();
    ctx.frames.addSource(this);
    this.subscribePi(this.guessConfigTopic());
    this.place();
  }

  // ---- naming ---------------------------------------------------------------------------------

  tagCfg(id) {
    return this.cfg.tags?.[id] || {};
  }
  tagName(id) {
    return (this.tagCfg(id).name || '').trim() || `tag_${id}`;
  }
  tagLabel(id) {
    return (this.tagCfg(id).label || '').trim() || this.tagName(id);
  }
  graphicOn(id) {
    return this.tagCfg(id).graphic ?? this.cfg.graphics;
  }
  errorOn(id) {
    return this.tagCfg(id).error ?? this.cfg.errors;
  }
  /** 'keep' (stay where last seen) or 'hide' (disappear until seen again). */
  lostMode(id) {
    return this.tagCfg(id).lost ?? this.cfg.lost ?? 'keep';
  }
  get sigmas() {
    return Math.min(3, Math.max(1, Number(this.cfg.errorSigma) || 2));
  }
  cameraName() {
    return (this.cfg.cameraName || '').trim() || this.camFrame || 'camera';
  }
  cameraLabel() {
    return (this.cfg.cameraLabel || '').trim() || this.cameraName();
  }

  /** Rename / relabel / show-hide the image of one tag. Returns an error message, or ''. */
  setTag(id, patch) {
    if ('name' in patch) {
      const name = (patch.name || '').trim();
      if (name && name !== this.tagName(id)) {
        const taken =
          name === this.cameraName() ||
          [...this.tags.keys()].some((k) => k !== id && this.tagName(k) === name) ||
          this.ctx.frames.isWorld(name) ||
          (this.ctx.frames.resolve(name) && this.ctx.frames.resolve(name) !== this.tags.get(id)?.group);
        if (taken) return `"${name}" is already a frame`;
      }
    }
    const next = { ...this.tagCfg(id), ...patch };
    for (const k of Object.keys(next)) if (next[k] === '' || next[k] === undefined || next[k] === null) delete next[k];
    const tags = { ...this.cfg.tags };
    if (Object.keys(next).length) tags[id] = next;
    else delete tags[id];
    this.cfg.tags = tags;
    this.place();
    this.ctx.requestSave?.();
    if ('name' in patch) this.ctx.framesChanged?.();
    return '';
  }

  // ---- frames (for Frames.resolve, and robots that carry a tag) ----------------------------------

  frameNames() {
    const ids = new Set([...this.tags.keys(), ...Object.keys(this.cfg.tags || {}).map(Number)]);
    return [this.cameraName(), ...[...ids].sort((a, b) => a - b).map((id) => this.tagName(id))];
  }

  frameObject(name) {
    if (name === this.cameraName()) return this.camMatrix ? this.cam.group : null;
    for (const t of this.tags.values()) if (t.placed && !t.hidden && this.tagName(t.id) === name) return t.group;
    return null;
  }

  /**
   * A tag by its ID, for a robot placed by it: {object, seen (ms clock), size, hidden}, or null.
   * hidden: not seen, and set to disappear when it isn't (the robot disappears with it).
   */
  tagFrame(id) {
    const t = this.tags.get(id);
    return t?.placed ? { object: t.group, seen: t.seen, size: this.sizeOf(t), hidden: t.hidden } : null;
  }

  sizeOf(t) {
    const pi = this.pi.cfg;
    return t.size || Number(pi?.tag_sizes?.[t.id]) || Number(pi?.tag_size) || Number(this.cfg.tagSize) || 0.1;
  }

  // ---- scene objects ---------------------------------------------------------------------------

  makeCamera() {
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    const triad = createFrameTriad();
    // Viewing pyramid along +z (camera optical frame: x right, y down), with a tick on the
    // image's top edge so you can tell which way is up in the picture.
    const w = 0.64;
    const h = 0.48;
    const c = [
      [-w, -h, 1], [w, -h, 1], [w, h, 1], [-w, h, 1],
    ];
    const pts = [];
    for (const p of c) pts.push(0, 0, 0, ...p);
    for (let i = 0; i < 4; i++) pts.push(...c[i], ...c[(i + 1) % 4]);
    pts.push(-0.14, -h, 1, 0, -h - 0.16, 1, 0, -h - 0.16, 1, 0.14, -h, 1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const frustum = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xc73737, transparent: true, opacity: 0.85 }));
    const tag = label('cam');
    group.add(triad, frustum, tag);
    const ell = makeEllipsoid();
    this.root.add(group, ell.group);
    this.cam = { group, triad, frustum, label: tag, ell };
  }

  texture(family, id) {
    const key = `${family || 'tag36h11'}:${id}`;
    let t = this.textures.get(key);
    if (!t) this.textures.set(key, (t = drawTag(family, id)));
    return t;
  }

  tag(id) {
    let t = this.tags.get(id);
    if (t) return t;
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    const plane = new THREE.PlaneGeometry(1, 1);
    const front = new THREE.Mesh(
      plane,
      new THREE.MeshBasicMaterial({ map: this.texture(this.family, id), toneMapped: false, transparent: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }),
    );
    const back = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ color: 0x8c8c8c, side: THREE.BackSide, transparent: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }));
    const graphic = new THREE.Group();
    graphic.add(front, back);
    graphic.renderOrder = 1;
    const triad = createFrameTriad();
    const lbl = label('tag');
    const fan = makeFan();
    group.add(graphic, triad, lbl, fan.group);
    const ell = makeEllipsoid();
    this.root.add(group, ell.group);
    t = { id, group, graphic, front, back, triad, label: lbl, fan, ell, size: null, family: this.family, seen: 0, present: false, placed: false, hidden: false, world: null, err: null, errKey: '' };
    this.tags.set(id, t);
    this.ctx.framesChanged?.();
    return t;
  }

  // ---- messages --------------------------------------------------------------------------------

  onMessage(msg) {
    const parsed = parseTagDetections(msg.json);
    if (!parsed) throw new Error('not a list of AprilTags');
    if (parsed.configTopic) this.subscribePi(parsed.configTopic);
    if (parsed.status !== this.piStatus) this.uiDirty = true;
    this.piStatus = parsed.status;
    if (parsed.family) this.family = parsed.family;

    // The poses are in the world, or in a frame the scene has (a robot's camera link, say).
    let base = null;
    const f = parsed.frame;
    if (f && !this.ctx.frames.isWorld(f)) {
      const obj = this.ctx.frames.resolve(f, { topic: msg.topic });
      let own = false;
      for (let o = obj; o; o = o.parent) if (o === this.root) own = true;
      base = obj && !own ? this.ctx.frames.worldMatrix(f, { topic: msg.topic }) : null;
      if (!base) {
        throw new Error(
          own || f === this.camFrame
            ? `tag poses are relative to the camera ("${f}"): run ceiling_camera.py on the Pi, which places them in the world`
            : `tag poses are in frame "${f}", which isn't in the scene`,
        );
      }
    }
    const inWorld = (m) => (base ? base.clone().multiply(m) : m);

    const cam = parsed.camera;
    if (cam?.frame && cam.frame !== this.camFrame) {
      this.camFrame = cam.frame;
      if (!this.cfg.cameraName) this.ctx.framesChanged?.();
    }
    this.camMatrix = cam ? inWorld(cam.matrix) : null;
    this.camLocked = !!cam?.locked;
    this.camErr = cam?.error && this.camMatrix ? this.errorInWorld(cam.error, base) : null;
    this.camErrKey = '';

    const now = performance.now();
    const world = parsed.detections.find((d) => d.world);
    this.worldId = world ? world.id : null;
    const present = new Set();
    for (const d of parsed.detections) {
      const m = d.matrix;
      if (d.raw) m.multiply(FLIP);
      const t = this.tag(d.id);
      t.world = inWorld(m);
      t.err = d.error ? this.errorInWorld(d.error, base) : null;
      t.errKey = '';
      if (d.seen) {
        t.seen = now;
        present.add(d.id);
      }
      if (d.size) t.size = d.size;
      const fam = d.family || this.family;
      if (fam && fam !== t.family) {
        t.family = fam;
        t.front.material.map = this.texture(fam, d.id);
        t.front.material.needsUpdate = true;
      }
    }
    // A tag missing from this message isn't seen right now.
    for (const t of this.tags.values()) {
      if (t.present !== present.has(t.id)) this.uiDirty = true; // the list says so straight away
      t.present = present.has(t.id);
    }
    this.place(now);
  }

  /** An error estimate given in the message's frame -> the world. */
  errorInWorld(err, base) {
    return base ? { ...err, pos: rotateCov(err.pos, base), rot: rotateCov(err.rot, base) } : err;
  }

  applyConfig(patch = {}) {
    if ('cameraName' in patch) this.ctx.framesChanged?.();
    if ('topic' in patch) this.subscribePi(this.guessConfigTopic());
    this.place();
  }

  // ---- the Pi's settings -----------------------------------------------------------------------

  /** ceiling_cam/tags -> ceiling_cam/config (the messages name it too, once they arrive). */
  guessConfigTopic() {
    const t = (this.cfg.topic || '').trim();
    return /\/tags$/.test(t) ? t.replace(/\/tags$/, '/config') : '';
  }

  subscribePi(topic) {
    if (topic === this.pi.topic) return;
    this.pi.unsub?.();
    this.pi = { topic, cfg: null, unsub: null, pending: null, timer: 0, error: '' };
    if (topic) this.pi.unsub = this.ctx.hub.subscribe(topic, (msg) => this.onPiConfig(msg));
    this.uiDirty = true;
  }

  onPiConfig(msg) {
    const c = msg.json;
    if (!isObj(c)) return;
    // Keep what is still being sent, so a field doesn't jump back while you type.
    this.pi.cfg = { ...c, ...(this.pi.pending || {}) };
    this.pi.error = '';
    this.uiDirty = true;
  }

  setTopicOfPi() {
    return this.pi.cfg?.set_topic || (this.pi.topic ? `${this.pi.topic}/set` : '');
  }

  /** Change settings on the Pi. Sent a moment after the last change (holding an arrow sends many). */
  sendPi(patch) {
    const pi = this.pi;
    if (!pi.cfg) return;
    if (patch.tag_sizes) patch = { ...patch, tag_sizes: { ...(pi.pending?.tag_sizes || {}), ...patch.tag_sizes } };
    pi.pending = { ...(pi.pending || {}), ...patch };
    const sizes = { ...(pi.cfg.tag_sizes || {}) };
    for (const [k, v] of Object.entries(patch.tag_sizes || {})) if (v) sizes[k] = v; else delete sizes[k];
    pi.cfg = { ...pi.cfg, ...patch, tag_sizes: sizes };
    clearTimeout(pi.timer);
    pi.timer = setTimeout(() => {
      if (this.pi !== pi || !pi.pending) return;
      const ok = this.ctx.hub.publish(this.setTopicOfPi(), pi.pending);
      pi.error = ok ? '' : 'Not sent: MQTT is not connected.';
      pi.pending = null;
      this.uiDirty = true;
    }, 150);
  }

  // ---- drawing ---------------------------------------------------------------------------------

  place(now = performance.now()) {
    const cfg = this.cfg;
    this.root.visible = !!cfg.visible && this.ctx.tagsShown?.() !== false; // the View tab's AprilTags switch
    const axes = Math.max(0.005, Number(cfg.axes) || 0.1);
    const k = this.sigmas;
    const c = this.cam;
    // Drawn poses glide to the newest measured one (cfg.smooth: the time constant, s), the same
    // however often messages come and whatever the frame rate.
    const dt = now - (this.placedAt ?? now);
    this.placedAt = now;
    const tau = Math.max(0, Number(cfg.smooth) || 0) * 1000;
    const a = tau > 0 ? 1 - Math.exp(-Math.max(0, dt) / tau) : 1;
    c.group.visible = !!this.camMatrix;
    if (!this.camMatrix) this.camGlide = {};
    if (this.camMatrix) {
      c.group.matrix.copy(glide((this.camGlide ??= {}), this.camMatrix, a));
      c.group.matrixWorldNeedsUpdate = true;
      c.triad.scale.setScalar(axes * 1.5);
      c.frustum.scale.setScalar(axes * 2.5);
      setLabel(c.label, `${this.cameraLabel()}${cfg.labelPose ? ` · ${this.where(this.camMatrix)}` : ''}${this.camLocked ? ' · locked' : ''}`);
      c.label.visible = !!cfg.labels;
    }
    c.ell.group.visible = !!(this.camMatrix && this.camErr && cfg.errors);
    if (c.ell.group.visible && this.camErrKey !== `${k}`) {
      this.camErrKey = `${k}`;
      shapeEllipsoid(c.ell, new THREE.Vector3().setFromMatrixPosition(this.camMatrix), this.camErr.pos, k);
    }
    if (c.ell.group.visible) {
      c.ell.group.matrix.copyPosition(c.group.matrix);
      c.ell.group.matrixWorldNeedsUpdate = true;
    }

    const lostAfter = 500; // ms without a message saying it's seen, for tags set to disappear
    for (const t of this.tags.values()) {
      const W = t.world;
      const isWorld = t.id === this.worldId;
      const lost = !t.present || now - t.seen > lostAfter;
      t.placed = !!W;
      t.hidden = !!W && !isWorld && lost && this.lostMode(t.id) === 'hide';
      t.group.visible = !!W && !t.hidden;
      const showErr = t.group.visible && !!t.err && !!this.errorOn(t.id) && !isWorld;
      t.ell.group.visible = showErr;
      t.fan.group.visible = showErr;
      if (!t.group.visible) {
        t.glide = {}; // back in view: straight to where it is
        continue;
      }
      t.group.matrix.copy(glide((t.glide ??= {}), W, a));
      t.group.matrixWorldNeedsUpdate = true;
      const size = this.sizeOf(t);
      t.graphic.scale.set((size * 10) / 8, (size * 10) / 8, 1); // white border included
      t.graphic.visible = !!this.graphicOn(t.id);
      t.triad.scale.setScalar(axes);
      const age = t.seen ? (now - t.seen) / 1000 : Infinity;
      const stale = !isWorld && cfg.fade > 0 && age > cfg.fade;
      t.front.material.opacity = t.back.material.opacity = stale ? 0.3 : 1;
      if (t.err) {
        const key = `${k}:${size}:${axes}`;
        if (t.errKey !== key) {
          t.errKey = key;
          t.errSummary = errorSummary(t.err, W);
          shapeEllipsoid(t.ell, new THREE.Vector3().setFromMatrixPosition(W), t.err.pos, k);
          shapeFan(t.fan, Math.min(Math.PI, k * t.errSummary.yaw), Math.max(size * 1.4, axes * 1.6)); // past the y arrow
        }
        if (showErr) {
          t.ell.group.matrix.copyPosition(t.group.matrix); // with the tag, as it glides
          t.ell.group.matrixWorldNeedsUpdate = true;
        }
        t.ell.fill.material.opacity = stale ? 0.06 : 0.16;
        t.ell.lines.material.opacity = stale ? 0.3 : 0.85;
      }
      let text = this.tagLabel(t.id);
      if (isWorld) text += ' · world';
      if (cfg.labelPose) text += ` · ${this.where(W)}`;
      if (showErr) text += ` · ±${mm(k * t.errSummary.xy)} mm`;
      if (stale) text += ` · not seen ${ago(age)}`;
      setLabel(t.label, text, `${isWorld ? 'label3d--worldtag' : ''}${stale ? ' is-stale' : ''}`);
      t.label.visible = !!cfg.labels;
    }
  }

  /** "xy ±a mm · z ±b mm · yaw ±c°" at the chosen number of sigmas. */
  errorText(summary) {
    const k = this.sigmas;
    return `${k}σ: xy ±${mm(k * summary.xy)} · z ±${mm(k * summary.z)} mm · yaw ±${(k * summary.yaw * DEG).toFixed(1)}°`;
  }

  /** "x, y, z m · yaw" of a world matrix. */
  where(m, long = false) {
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    const e = new THREE.Euler().setFromRotationMatrix(m, 'ZYX');
    if (long) return `x ${fmt(p.x)}  y ${fmt(p.y)}  z ${fmt(p.z)} m · yaw ${fmt(e.z * DEG, 0)}°`;
    return `${fmt(p.x)}, ${fmt(p.y)}, ${fmt(p.z)} m · yaw ${fmt(e.z * DEG, 0)}°`;
  }

  tick(now) {
    this.place(now);
    if (this.ui && (this.uiDirty || now - this.uiAt > 250)) {
      this.uiAt = now;
      this.updateSettings(now);
    }
  }

  /** Forget every tag seen so far. */
  clear() {
    for (const t of this.tags.values()) {
      t.group.removeFromParent();
      t.ell.group.removeFromParent();
      t.label.element.remove(); // three leaves a label's element behind when its parent is removed
      t.front.geometry.dispose(); // the texture stays cached for when the tag comes back
      for (const o of [t.fan.fill, t.fan.edge]) o.geometry.dispose();
      for (const o of [t.ell.fill, t.ell.lines]) o.material.dispose(); // the shapes are shared
      disposeTree(t.group);
    }
    this.tags.clear();
    this.camMatrix = null;
    this.camErr = null;
    this.worldId = null;
    this.piStatus = '';
    if (this.ui) {
      this.ui.rows.textContent = '';
      this.ui.byId.clear();
    }
    if (this.disposed) return;
    this.place();
    this.ctx.framesChanged?.();
  }

  dispose() {
    this.disposed = true;
    this.ctx.frames.removeSource(this);
    this.pi.unsub?.();
    clearTimeout(this.pi.timer);
    this.clear();
    this.cam.label.element.remove();
    this.cam.ell.group.removeFromParent();
    for (const o of [this.cam.ell.fill, this.cam.ell.lines]) o.material.dispose();
    disposeTree(this.cam.group);
    this.cam.frustum.geometry.dispose();
    super.dispose();
    for (const t of this.textures.values()) t.dispose();
    this.ctx.framesChanged?.();
  }

  status() {
    const s = super.status();
    if (s.level === 'off' || s.level === 'error' || (s.level === 'warn' && !this.cfg.topic)) return s;
    if (this.rate.count && this.rate.age < 5000 && /^(waiting|calibrating)/.test(this.piStatus)) return { level: 'warn', text: this.piStatus };
    if (s.level !== 'ok') return s;
    const seen = [...this.tags.values()].filter((t) => t.id !== this.worldId && t.seen && performance.now() - t.seen < 1000).length;
    return { ...s, text: `${seen} tag${seen === 1 ? '' : 's'} · ${s.text}${this.camLocked ? ' · camera locked' : ''}` };
  }

  // ---- settings: the Pi's settings, then one row per tag ----------------------------------------

  renderSettings(el) {
    el.innerHTML = `<div class="pi-box"><p class="pi-note"></p><div class="pi-lens" hidden><p></p></div><div class="pi-form"></div><p class="field-error pi-error" hidden></p></div>
      <h4 class="form-heading">Frames</h4>
      <p class="field-help">The camera and every tag it has seen. Rename a frame to use it in other displays (a trail, say); the display name is what the 3D label says. To move a robot with a tag, pick the robot here, then set where the tag sits on it in the robot's settings.</p>
      <div class="tag-cam"></div><div class="tag-rows"></div>`;
    this.ui = {
      el,
      piNote: el.querySelector('.pi-note'),
      piForm: el.querySelector('.pi-form'),
      piError: el.querySelector('.pi-error'),
      piLens: el.querySelector('.pi-lens'),
      piShown: null,
      cam: el.querySelector('.tag-cam'),
      rows: el.querySelector('.tag-rows'),
      byId: new Map(),
      robotsKey: '',
    };
    this.uiDirty = true;
    this.updateSettings(performance.now());
  }

  /** The Pi's settings form: redrawn when they change, but not under a field being edited. */
  updatePiForm() {
    const ui = this.ui;
    const pi = this.pi;
    const note = !pi.topic
      ? 'Set the topic to ceiling_camera.py\'s (e.g. ceiling_cam/tags) to see and change the camera\'s settings here.'
      : !pi.cfg
        ? `Waiting for the camera's settings on ${pi.topic}. Is ceiling_camera.py running on the Pi?`
        : `Settings of ceiling_camera.py, saved on the Pi. Changes are sent on ${this.setTopicOfPi()}.`;
    if (ui.piNote.textContent !== note) ui.piNote.textContent = note;
    ui.piError.textContent = pi.error;
    ui.piError.hidden = !pi.error;
    this.updateLens();
    if (!pi.cfg) {
      ui.piForm.textContent = '';
      ui.piShown = null;
      return;
    }
    const values = Object.fromEntries(PI_FIELDS.filter((f) => f.key).map((f) => [f.key, pi.cfg[f.key]]));
    values.lens_error_percent ??= pi.cfg.lens_error_auto; // empty on the Pi: the lens's own (3 % when guessed)
    const key = JSON.stringify(values);
    if (key === ui.piShown || ui.piForm.contains(document.activeElement)) return;
    ui.piShown = key;
    renderForm(ui.piForm, PI_FIELDS, values, (patch) => {
      ui.piShown = JSON.stringify({ ...JSON.parse(ui.piShown), ...patch }); // what the form already shows
      this.sendPi(patch);
    });
  }

  /** The lens line: guessed or calibrated (calibrating is in the Video stream display). */
  updateLens() {
    const ui = this.ui;
    const cfg = this.pi.cfg;
    const can = !!cfg?.calibrate_topic;
    ui.piLens.hidden = !can;
    if (!can) return;
    const s = lensSummary(cfg.lens);
    const p = ui.piLens.firstElementChild;
    const text = `${s.text} To calibrate it: the Video stream display's settings.`;
    if (p.textContent !== text) p.textContent = text;
    ui.piLens.className = `pi-lens pi-lens--${s.level}`;
  }

  updateSettings(now) {
    const ui = this.ui;
    if (!ui.el.isConnected) {
      this.ui = null;
      return;
    }
    this.uiDirty = false;
    this.updatePiForm();
    const camErr = this.camErr && this.camMatrix ? errorSummary(this.camErr, this.camMatrix) : null;
    const camText = this.camMatrix
      ? `<b>${esc(this.cameraLabel())}</b> (${esc(this.cameraName())}) at ${esc(this.where(this.camMatrix, true))}${this.camLocked ? ' · locked' : ''}${camErr ? `<br><span class="tag-err">${esc(this.errorText(camErr))}</span>` : ''}`
      : `<b>${esc(this.cameraLabel())}</b>: not placed yet.${this.piStatus ? ` The Pi says: ${esc(this.piStatus)}.` : ''}`;
    if (ui.cam.innerHTML !== camText) ui.cam.innerHTML = camText;

    const robots = this.ctx.robots?.entries || [];
    const robotsKey = robots.map((e) => `${e.id}:${e.name}:${e.tag?.id ?? ''}`).join('|');
    const robotsChanged = robotsKey !== ui.robotsKey;
    ui.robotsKey = robotsKey;

    const ids = [...new Set([...this.tags.keys(), ...Object.keys(this.cfg.tags || {}).map(Number)])].sort((a, b) => a - b);
    for (const [id, row] of ui.byId) {
      if (!ids.includes(id)) {
        row.el.remove();
        ui.byId.delete(id);
      }
    }
    let prev = null;
    const defaultSize = this.pi.cfg ? Number(this.pi.cfg.tag_size) || '' : '';
    for (const id of ids) {
      let row = ui.byId.get(id);
      if (!row) {
        row = this.tagRow(id);
        ui.byId.set(id, row);
        row.robotsKey = null;
      }
      const want = prev ? prev.nextSibling : ui.rows.firstChild;
      if (row.el !== want) ui.rows.insertBefore(row.el, want);
      prev = row.el;
      const t = this.tags.get(id);
      const isWorld = id === this.worldId;
      const age = t?.seen ? (now - t.seen) / 1000 : null;
      const where = t?.world ? this.where(t.world) : 'not placed yet';
      const seenNow = !!t?.present && age !== null && age < 1;
      const seenText =
        age === null ? 'not seen' : seenNow ? 'seen now' : `${age < 1 ? 'not seen now' : `seen ${ago(age)} ago`}${t?.hidden ? ' · hidden' : ''}`;
      const seen = isWorld ? `world · ${seenText}` : seenText;
      if (row.where.textContent !== where) row.where.textContent = where;
      const errText = isWorld ? 'the world tag: exact by definition' : t?.err && t.world ? this.errorText(t.errSummary || errorSummary(t.err, t.world)) : 'no error estimate in the messages';
      if (row.err.textContent !== errText) row.err.textContent = errText;
      if (row.seen.textContent !== seen) row.seen.textContent = seen;
      row.seen.classList.toggle('is-live', seenNow);
      row.label.placeholder = this.tagName(id); // what the label says when this is empty
      row.graphic.checked = !!this.graphicOn(id);
      row.error.checked = !!this.errorOn(id);
      row.error.disabled = isWorld;
      row.lost.disabled = isWorld;
      const lost = isWorld ? 'world' : this.lostMode(id);
      if (row.lost.value !== lost) row.lost.value = lost;

      // Size: kept on the Pi.
      row.size.disabled = !this.pi.cfg;
      row.size.title = this.pi.cfg ? 'Edge of the black square (sent to the Pi). Empty: the tag size above.' : 'Needs the settings of ceiling_camera.py';
      row.size.placeholder = defaultSize ? String(defaultSize) : '';
      if (document.activeElement !== row.size) {
        const v = this.pi.cfg?.tag_sizes?.[id];
        const text = v ? String(v) : '';
        if (row.size.value !== text) row.size.value = text;
      }
      // Robot: which robot (if any) carries this tag.
      row.robot.disabled = isWorld || !this.ctx.robots;
      if (robotsChanged || row.robotsKey === null) {
        row.robotsKey = robotsKey;
        const on = robots.find((e) => e.tag?.id === id);
        row.robot.innerHTML = `<option value="">${isWorld ? '(the world tag)' : 'none'}</option>${robots
          .map((e) => `<option value="${esc(e.id)}" ${e === on ? 'selected' : ''}>${esc(e.name || '(loading)')}</option>`)
          .join('')}`;
      }
    }
  }

  tagRow(id) {
    const el = document.createElement('div');
    el.className = 'tag-row';
    const c = this.tagCfg(id);
    el.innerHTML = `<div class="tag-row-head"><span class="tag-id">ID ${id}</span><span class="tag-seen"></span></div>
      <div class="tag-where"></div>
      <div class="tag-where tag-err"></div>
      <div class="tag-fields">
        <label><span>Frame name</span><input type="text" class="tag-name" spellcheck="false" autocomplete="off" value="${esc(c.name || '')}" placeholder="tag_${id}"/></label>
        <label><span>Display name</span><input type="text" class="tag-label" spellcheck="false" autocomplete="off" value="${esc(c.label || '')}" placeholder="${esc(this.tagName(id))}"/></label>
        <label><span>Size (m)</span><input type="number" class="tag-size" min="0.005" step="0.005"/></label>
        <label><span>On robot</span><select class="tag-robot"></select></label>
        <label class="tag-wide"><span>When it isn't seen</span><select class="tag-lost">
          <option value="keep">stay where it was last seen</option>
          <option value="hide">disappear until it's seen again</option>
          <option value="world" hidden>always shown: it's the world tag</option>
        </select></label>
      </div>
      <div class="tag-checks">
        <label class="check"><input type="checkbox" class="tag-graphic"/><span class="checkbox"></span><span>Tag image</span></label>
        <label class="check"><input type="checkbox" class="tag-error-check"/><span class="checkbox"></span><span>Error estimate</span></label>
      </div>
      <p class="field-error" hidden></p>`;
    const row = {
      el,
      where: el.querySelector('.tag-where'),
      seen: el.querySelector('.tag-seen'),
      name: el.querySelector('.tag-name'),
      label: el.querySelector('.tag-label'),
      size: el.querySelector('.tag-size'),
      robot: el.querySelector('.tag-robot'),
      graphic: el.querySelector('.tag-graphic'),
      error: el.querySelector('.tag-error-check'),
      lost: el.querySelector('.tag-lost'),
      err: el.querySelector('.tag-err'),
      message: el.querySelector('.field-error'),
    };
    const showError = (msg) => {
      row.message.textContent = msg;
      row.message.hidden = !msg;
    };
    row.name.addEventListener('change', () => {
      const err = this.setTag(id, { name: row.name.value.trim() });
      showError(err);
      if (err) row.name.value = this.tagCfg(id).name || '';
    });
    row.label.addEventListener('change', () => showError(this.setTag(id, { label: row.label.value.trim() })));
    for (const inp of [row.name, row.label, row.size]) inp.addEventListener('keydown', (e) => e.key === 'Enter' && inp.blur());
    row.size.addEventListener('change', () => {
      const v = Number(row.size.value);
      if (row.size.value !== '' && !(v > 0)) {
        showError('The size is the edge of the black square in metres, e.g. 0.1');
        return;
      }
      showError('');
      this.sendPi({ tag_sizes: { [id]: row.size.value === '' ? null : v } });
    });
    row.robot.addEventListener('change', () => this.ctx.assignTag?.(id, row.robot.value || null));
    // Same as the display's setting: no override.
    row.graphic.addEventListener('change', () => {
      this.setTag(id, { graphic: row.graphic.checked === !!this.cfg.graphics ? undefined : row.graphic.checked });
    });
    row.error.addEventListener('change', () => {
      this.setTag(id, { error: row.error.checked === !!this.cfg.errors ? undefined : row.error.checked });
    });
    row.lost.addEventListener('change', () => {
      this.setTag(id, { lost: row.lost.value === (this.cfg.lost || 'keep') ? undefined : row.lost.value });
    });
    return row;
  }
}
