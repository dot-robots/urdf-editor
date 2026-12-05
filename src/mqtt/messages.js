// Parsers for the MQTT payloads the viewer understands. JSON shapes follow the ROS
// message definitions (as produced by rosbridge / mqtt bridges), plus a few
// simpler forms that are easy to publish from a Python script.
import * as THREE from 'three';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, d = 0) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v)) return +v;
  return d;
};

export function frameOf(m) {
  if (!isObj(m)) return '';
  return String(m.header?.frame_id ?? m.frame_id ?? m.frame ?? '');
}

export function base64ToBytes(s) {
  const comma = s.startsWith('data:') ? s.indexOf(',') + 1 : 0;
  const bin = atob(comma ? s.slice(comma) : s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Number array from a JSON array (nulls -> NaN) or base64 float32. */
export function floatArray(v) {
  if (Array.isArray(v)) return Float32Array.from(v, (x) => (x === null ? NaN : num(x, NaN)));
  if (typeof v === 'string') {
    const b = base64ToBytes(v);
    return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 4));
  }
  return new Float32Array(0);
}

export function vec3(v) {
  if (Array.isArray(v)) return v.length >= 2 ? new THREE.Vector3(num(v[0]), num(v[1]), num(v[2])) : null;
  if (isObj(v) && ('x' in v || 'y' in v || 'z' in v)) return new THREE.Vector3(num(v.x), num(v.y), num(v.z));
  return null;
}

const fromRpy = (r, p, y) => new THREE.Quaternion().setFromEuler(new THREE.Euler(num(r), num(p), num(y), 'ZYX'));

export function quat(q) {
  if (Array.isArray(q)) {
    if (q.length === 4) return new THREE.Quaternion(num(q[0]), num(q[1]), num(q[2]), num(q[3], 1)).normalize();
    if (q.length === 3) return fromRpy(q[0], q[1], q[2]);
    return null;
  }
  if (!isObj(q)) return null;
  if ('w' in q) return new THREE.Quaternion(num(q.x), num(q.y), num(q.z), num(q.w, 1)).normalize();
  if ('qw' in q) return new THREE.Quaternion(num(q.qx), num(q.qy), num(q.qz), num(q.qw, 1)).normalize();
  if ('roll' in q || 'pitch' in q || 'yaw' in q) return fromRpy(q.roll, q.pitch, q.yaw);
  return null;
}

/**
 * Pose from any of:
 *   geometry_msgs Pose / PoseStamped / PoseWithCovariance(Stamped), nav_msgs Odometry,
 *   Transform / TransformStamped,
 *   {x, y, z?, yaw|theta?, roll?, pitch?}  {xyz: [...], rpy: [...]}
 *   {position: [x,y,z], orientation: [qx,qy,qz,qw]}  [x, y, yaw]  [x, y, z, roll, pitch, yaw]
 * Returns {position: Vector3, quaternion: Quaternion} or null.
 */
export function parsePose(m) {
  if (Array.isArray(m)) {
    if (m.length === 3) return { position: new THREE.Vector3(num(m[0]), num(m[1]), 0), quaternion: fromRpy(0, 0, m[2]) };
    if (m.length === 6) return { position: new THREE.Vector3(num(m[0]), num(m[1]), num(m[2])), quaternion: fromRpy(m[3], m[4], m[5]) };
    if (m.length === 7) return { position: new THREE.Vector3(num(m[0]), num(m[1]), num(m[2])), quaternion: quat(m.slice(3)) };
    return null;
  }
  if (!isObj(m)) return null;
  if (isObj(m.pose)) return parsePose(m.pose);
  if (isObj(m.transform)) return parsePose(m.transform);
  const position =
    vec3(m.position) || vec3(m.translation) || vec3(m.xyz) || ('x' in m || 'y' in m ? new THREE.Vector3(num(m.x), num(m.y), num(m.z)) : null);
  let orientation = quat(m.orientation) || quat(m.rotation) || quat(m.quaternion) || (Array.isArray(m.rpy) ? quat(m.rpy) : null);
  if (!orientation && ('yaw' in m || 'theta' in m || 'roll' in m || 'pitch' in m)) {
    orientation = fromRpy(m.roll, m.pitch, m.yaw ?? m.theta);
  }
  if (!position && !orientation) return null;
  return { position: position || new THREE.Vector3(), quaternion: orientation || new THREE.Quaternion() };
}

/**
 * Joint positions from sensor_msgs/JointState ({name: [...], position: [...]}),
 * {joints: {name: value}} / {joints: [{name, position}]} or a flat {name: value} object.
 * @returns {Map<string, number>}
 */
export function parseJointState(m) {
  const out = new Map();
  if (!isObj(m)) return out;
  if (Array.isArray(m.name) && Array.isArray(m.position)) {
    m.name.forEach((n, i) => {
      const v = num(m.position[i], NaN);
      if (Number.isFinite(v)) out.set(String(n), v);
    });
    return out;
  }
  const src = m.joints ?? m.positions ?? m;
  if (Array.isArray(src)) {
    for (const j of src) if (isObj(j) && j.name !== undefined) out.set(String(j.name), num(j.position ?? j.value, NaN));
  } else if (isObj(src)) {
    for (const [k, v] of Object.entries(src)) {
      if (k === 'header') continue;
      const n = num(v, NaN);
      if (Number.isFinite(n)) out.set(k, n);
    }
  }
  for (const [k, v] of out) if (!Number.isFinite(v)) out.delete(k);
  return out;
}

/** sensor_msgs/LaserScan -> xyz points in the scan frame. */
export function parseLaserScan(m) {
  const ranges = floatArray(m.ranges);
  const n = ranges.length;
  const intens = m.intensities ? floatArray(m.intensities) : null;
  const amin = num(m.angle_min, -Math.PI);
  const amax = num(m.angle_max, Math.PI);
  const inc = num(m.angle_increment, n > 1 ? (amax - amin) / (n - 1) : 0);
  const rmin = num(m.range_min, 0);
  const rmax = num(m.range_max, Infinity);
  const pos = new Float32Array(n * 3);
  const rs = new Float32Array(n);
  const is = intens && intens.length === n ? new Float32Array(n) : null;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const r = ranges[i];
    if (!Number.isFinite(r) || r < rmin || r > rmax) continue;
    const a = amin + i * inc;
    pos[k * 3] = r * Math.cos(a);
    pos[k * 3 + 1] = r * Math.sin(a);
    rs[k] = r;
    if (is) is[k] = intens[i];
    k++;
  }
  return { positions: pos.subarray(0, k * 3), ranges: rs.subarray(0, k), intensities: is ? is.subarray(0, k) : null, count: k };
}

const DTYPES = {
  1: ['getInt8', 1],
  2: ['getUint8', 1],
  3: ['getInt16', 2],
  4: ['getUint16', 2],
  5: ['getInt32', 4],
  6: ['getUint32', 4],
  7: ['getFloat32', 4],
  8: ['getFloat64', 8],
};

/**
 * Point clouds from:
 *   sensor_msgs/PointCloud2 JSON (fields + base64/array data; x,y,z + rgb/rgba/intensity),
 *   {points: [[x,y,z], ...] | [x,y,z, ...] | [{x,y,z}], colors?: [[r,g,b], ...] | [r,g,b, ...]},
 *   or a binary payload of little-endian float32 x,y,z triples.
 * Returns {positions, colors|null (0-1), values|null (intensity), count}.
 */
export function parsePointCloud(msg) {
  const m = msg.json;
  if (!m) {
    const b = msg.bytes;
    const aligned = b.byteOffset % 4 === 0 ? b : b.slice();
    const f = new Float32Array(aligned.buffer, aligned.byteOffset, Math.floor(aligned.byteLength / 12) * 3);
    return finitePoints(f, null, null);
  }
  if (Array.isArray(m.fields) && m.data !== undefined) return parsePointCloud2(m);
  const pts = m.points ?? m;
  let positions;
  if (Array.isArray(pts) && pts.length && Array.isArray(pts[0])) positions = Float32Array.from(pts.flatMap((p) => [num(p[0]), num(p[1]), num(p[2])]));
  else if (Array.isArray(pts) && pts.length && isObj(pts[0])) positions = Float32Array.from(pts.flatMap((p) => [num(p.x), num(p.y), num(p.z)]));
  else positions = floatArray(pts);
  let colors = null;
  if (m.colors) {
    const c = Array.isArray(m.colors) && Array.isArray(m.colors[0]) ? m.colors.flatMap((x) => x.slice(0, 3)) : m.colors;
    colors = Float32Array.from(c, (x) => num(x));
    if (colors.some((x) => x > 1)) for (let i = 0; i < colors.length; i++) colors[i] /= 255;
  }
  return finitePoints(positions, colors, m.intensities ? floatArray(m.intensities) : null);
}

function parsePointCloud2(m) {
  const bytes = typeof m.data === 'string' ? base64ToBytes(m.data) : Uint8Array.from(m.data);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = !m.is_bigendian;
  const step = num(m.point_step, 16);
  const n = Math.min(num(m.width, 0) * num(m.height, 1) || Infinity, Math.floor(bytes.byteLength / step));
  const field = (name) => m.fields.find((f) => f.name === name);
  const fx = field('x');
  const fy = field('y');
  const fz = field('z');
  if (!fx || !fy || !fz) throw new Error('PointCloud2 needs x, y and z fields');
  const frgb = field('rgb') || field('rgba');
  const fi = field('intensity');
  const read = (f, base) => {
    const [fn] = DTYPES[f.datatype] || DTYPES[7];
    return dv[fn](base + f.offset, le);
  };
  const positions = new Float32Array(n * 3);
  const colors = frgb ? new Float32Array(n * 3) : null;
  const values = fi ? new Float32Array(n) : null;
  for (let i = 0; i < n; i++) {
    const base = i * step;
    positions[i * 3] = read(fx, base);
    positions[i * 3 + 1] = read(fy, base);
    positions[i * 3 + 2] = read(fz, base);
    if (colors) {
      const v = dv.getUint32(base + frgb.offset, le); // packed float or uint32: same bits
      colors[i * 3] = ((v >> 16) & 255) / 255;
      colors[i * 3 + 1] = ((v >> 8) & 255) / 255;
      colors[i * 3 + 2] = (v & 255) / 255;
    }
    if (values) values[i] = read(fi, base);
  }
  return finitePoints(positions, colors, values);
}

function finitePoints(positions, colors, values) {
  const n = Math.floor(positions.length / 3);
  let k = 0;
  const p = new Float32Array(n * 3);
  const c = colors ? new Float32Array(n * 3) : null;
  const v = values ? new Float32Array(n) : null;
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    p[k * 3] = x;
    p[k * 3 + 1] = y;
    p[k * 3 + 2] = z;
    if (c && colors.length >= (i + 1) * 3) c.set(colors.subarray(i * 3, i * 3 + 3), k * 3);
    if (v) v[k] = values[i];
    k++;
  }
  return { positions: p.subarray(0, k * 3), colors: c ? c.subarray(0, k * 3) : null, values: v ? v.subarray(0, k) : null, count: k };
}

/** nav_msgs/OccupancyGrid (data as JSON array or base64 int8). */
export function parseOccupancyGrid(m) {
  const info = m.info || m;
  const width = num(info.width);
  const height = num(info.height);
  const resolution = num(info.resolution, 0.05);
  if (!width || !height) throw new Error('OccupancyGrid needs info.width and info.height');
  let data;
  if (typeof m.data === 'string') {
    const b = base64ToBytes(m.data);
    data = new Int8Array(b.buffer, b.byteOffset, b.byteLength);
  } else {
    data = Int8Array.from(m.data || [], (x) => num(x, -1));
  }
  if (data.length < width * height) throw new Error(`map data has ${data.length} cells, expected ${width * height}`);
  return { width, height, resolution, origin: parsePose(info.origin) || parsePose({}), data };
}

/** Path from nav_msgs/Path ({poses: [PoseStamped]}), {points: [[x,y,z]]} or an array of poses. */
export function parsePath(m) {
  const list = Array.isArray(m) ? m : m.poses ?? m.points ?? [];
  const out = [];
  for (const p of list) {
    const pose = Array.isArray(p) ? { position: vec3(p) } : parsePose(p);
    if (pose?.position) out.push(pose.position);
  }
  return out;
}

/**
 * Image payload -> ImageBitmap. Accepts raw JPEG/PNG bytes, a data: URL,
 * sensor_msgs/CompressedImage JSON ({format, data: base64}) or a raw
 * sensor_msgs/Image ({width, height, encoding: rgb8|bgr8|rgba8|bgra8|mono8, data}).
 */
export async function decodeImage(msg) {
  const m = msg.json;
  let bytes = msg.bytes;
  if (typeof m === 'string' && m.startsWith('data:')) bytes = base64ToBytes(m);
  else if (isObj(m)) {
    const raw = typeof m.data === 'string' ? base64ToBytes(m.data) : Uint8Array.from(m.data || []);
    if (m.encoding && m.width && m.height) return rawImage(raw, m);
    bytes = raw;
  }
  const type = bytes[0] === 0x89 ? 'image/png' : 'image/jpeg';
  return createImageBitmap(new Blob([bytes], { type }));
}

function rawImage(raw, m) {
  const w = num(m.width);
  const h = num(m.height);
  const enc = String(m.encoding).toLowerCase();
  const ch = { rgb8: 3, bgr8: 3, rgba8: 4, bgra8: 4, mono8: 1, '8uc1': 1, '8uc3': 3 }[enc];
  if (!ch) throw new Error(`unsupported image encoding "${m.encoding}"`);
  const step = num(m.step, w * ch);
  const img = new ImageData(w, h);
  const d = img.data;
  const bgr = enc.startsWith('bgr');
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = y * step + x * ch;
      const o = (y * w + x) * 4;
      if (ch === 1) {
        d[o] = d[o + 1] = d[o + 2] = raw[s];
      } else {
        d[o] = raw[s + (bgr ? 2 : 0)];
        d[o + 1] = raw[s + 1];
        d[o + 2] = raw[s + (bgr ? 0 : 2)];
      }
      d[o + 3] = ch === 4 ? raw[s + 3] : 255;
    }
  }
  return createImageBitmap(img);
}

/** Read a dotted path such as "battery.voltage" or "ranges[0]" from an object. */
export function getPath(obj, path) {
  if (!path) return obj;
  let cur = obj;
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function colorOf(c, fallback = [1, 1, 1, 1]) {
  if (!isObj(c)) return fallback;
  const v = [num(c.r, fallback[0]), num(c.g, fallback[1]), num(c.b, fallback[2]), num(c.a, fallback[3])];
  return v.some((x) => x > 1) ? v.map((x, i) => (i < 3 ? x / 255 : x)) : v;
}
