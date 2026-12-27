// The same shape with fewer triangles, looking the same. MeshoptSimplifier folds edges away where that moves the surface, its
// shading and its colors the least, and only uses corners there already are: so a file's own numbers stay as they are.
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

/** How much may change. shape: how far the surface may move on average, as a part of the mesh's size; single spots move a few times that. shading: how much its normals may turn, in radians. */
export const LEVELS = [
  { name: 'Safest', shape: 0.0001, shading: 0.02 },
  { name: 'Looks the same', shape: 0.0002, shading: 0.03 }, // chosen by comparing pictures: from 0.0005 on round holes get corners you can see up close
  { name: 'Hard to see', shape: 0.0005, shading: 0.05 },
  { name: 'Visible up close', shape: 0.001, shading: 0.1 },
  { name: 'Smallest', shape: 0.004, shading: 0.25 },
];
const UV = 0.002; // how far a picture on it may shift, as a part of the picture
const COLOR = 0.03;
const SAME = Math.cos(Math.PI / 180); // normals closer than this are the same one
const CREASE = Math.cos(Math.PI / 6); // a sharper edge than this is one to keep, in files that don't say

export const { ready } = MeshoptSimplifier;
const SIZE = 11; // numbers for a corner: x y z, normal, u v, r g b
const row = new Float32Array(SIZE);
const words = new Uint32Array(row.buffer);

/** Normals for corners without: those of the triangles around it, on its own side of sharp edges. data: SIZE numbers for each corner, 3 in a triangle. */
function addNormals(data) {
  const corners = data.length / SIZE;
  const at = new Map();
  const spots = new Uint32Array(corners);
  for (let c = 0; c < corners; c++) {
    const key = `${data[c * SIZE]} ${data[c * SIZE + 1]} ${data[c * SIZE + 2]}`;
    if (!at.has(key)) at.set(key, at.size);
    spots[c] = at.get(key);
  }
  const face = new Float64Array(corners); // of each triangle, as long as twice its area
  for (let c = 0; c < corners; c += 3) {
    const p = (i, k) => data[(c + i) * SIZE + k] - data[c * SIZE + k];
    for (let k = 0; k < 3; k++) face[c + k] = p(1, (k + 1) % 3) * p(2, (k + 2) % 3) - p(1, (k + 2) % 3) * p(2, (k + 1) % 3);
  }
  const around = Array.from({ length: at.size }, () => []);
  for (let c = 0; c < corners; c++) around[spots[c]].push(c);
  const length = (t) => Math.hypot(face[t], face[t + 1], face[t + 2]) || 1;
  const smooth = (a, b) => (face[a] * face[b] + face[a + 1] * face[b + 1] + face[a + 2] * face[b + 2]) / length(a) / length(b) > CREASE;
  for (const here of around) {
    const side = here.map((_, i) => i);
    const find = (i) => (side[i] === i ? i : (side[i] = find(side[i])));
    const byNext = new Map(); // the triangles here with the same edge
    here.forEach((c, i) => {
      const t = c - (c % 3);
      for (const next of [spots[t + ((c + 1) % 3)], spots[t + ((c + 2) % 3)]]) {
        const other = byNext.get(next);
        if (other === undefined) byNext.set(next, i);
        else if (smooth(t, here[other] - (here[other] % 3))) side[find(i)] = find(other);
      }
    });
    const sums = new Map();
    here.forEach((c, i) => {
      const t = c - (c % 3);
      const sum = sums.get(find(i)) || sums.set(find(i), [0, 0, 0]).get(find(i));
      for (let k = 0; k < 3; k++) sum[k] += face[t + k];
    });
    here.forEach((c, i) => {
      const sum = sums.get(find(i));
      const l = Math.hypot(...sum) || 1;
      for (let k = 0; k < 3; k++) data[c * SIZE + 3 + k] = sum[k] / l;
    });
  }
}

/**
 * parts: [{ corners: how many, 3 for each triangle, read(corner, data, at): writes its SIZE numbers there }], each with a material of its own.
 * normals: do they have them? Returns the corners to keep, for each part. Await `ready` first.
 */
export function fewer(parts, normals, { shape, shading }) {
  const total = parts.reduce((n, p) => n + p.corners, 0);
  if (!total) return parts.map(() => []);
  const data = new Float32Array(total * SIZE);
  let n = 0;
  for (const { corners, read } of parts) for (let c = 0; c < corners; c++) read(c, data, n++ * SIZE);
  if (!data.every(Number.isFinite)) throw new Error('some of its corners have no place');
  if (!normals) addNormals(data);

  // The same corner in the same material once. Exported normals differ by their rounding, and an edge between two of those would look like a sharp one.
  const slots = new Int32Array(2 ** Math.ceil(Math.log2(total * 2 + 1))).fill(-1);
  const index = new Uint32Array(total);
  const partOf = [];
  const cornerOf = []; // of the ones kept: the first that was like it
  let kept = 0;
  n = 0;
  parts.forEach(({ corners }, part) => {
    for (let c = 0; c < corners; c++, n++) {
      for (let k = 0; k < SIZE; k++) row[k] = data[n * SIZE + k] + 0; // -0 is 0
      let hash = part;
      for (let k = 0; k < 3; k++) hash = Math.imul(hash ^ words[k] ^ (hash >>> 15), 0x9e3779b1);
      let slot = (hash ^ (hash >>> 16)) & (slots.length - 1);
      const same = (i) => {
        if (partOf[i] !== part) return false;
        const at = i * SIZE;
        for (let k = 0; k < 3; k++) if (data[at + k] !== row[k]) return false;
        for (let k = 6; k < SIZE; k++) if (Math.abs(data[at + k] - row[k]) > 1e-5) return false;
        return data[at + 3] * row[3] + data[at + 4] * row[4] + data[at + 5] * row[5] > SAME;
      };
      while (slots[slot] >= 0 && !same(slots[slot])) slot = (slot + 1) & (slots.length - 1);
      if (slots[slot] < 0) {
        data.set(row, kept * SIZE); // never past the one being read
        partOf.push(part);
        cornerOf.push(c);
        slots[slot] = kept++;
      }
      index[n] = slots[slot];
    }
  });
  const unique = data.subarray(0, kept * SIZE);
  const weights = [0, 0, 0, ...Array(3).fill(shape / shading), ...Array(2).fill(shape / UV), ...Array(3).fill(shape / COLOR)];
  const [left] = MeshoptSimplifier.simplifyWithAttributes(index, unique, SIZE, unique, SIZE, weights, null, 0, shape);
  const out = parts.map(() => []);
  for (const i of left) out[partOf[i]].push(cornerOf[i]);
  return out;
}
