// How many points a 3D file has: the places where its triangles have their corners, each once however many meet there.

/** position: a BufferAttribute (or something with count, getX, getY and getZ). index: another, or null. Only corners a triangle uses count. */
export function countPoints(position, index = null) {
  const total = index?.count ?? position.count;
  const places = new Float32Array(Math.max(1, Math.min(total, position.count)) * 3);
  const slots = new Int32Array(2 ** Math.ceil(Math.log2(total * 2 + 2))).fill(-1);
  const row = new Float32Array(3);
  const bits = new Uint32Array(row.buffer);
  let n = 0;
  for (let c = 0; c < total; c++) {
    const i = index ? index.getX(c) : c;
    row[0] = position.getX(i) + 0; // -0 is 0
    row[1] = position.getY(i) + 0;
    row[2] = position.getZ(i) + 0;
    let hash = 0;
    for (let k = 0; k < 3; k++) hash = Math.imul(hash ^ bits[k] ^ (hash >>> 15), 0x9e3779b1);
    let slot = (hash ^ (hash >>> 16)) & (slots.length - 1);
    while (slots[slot] >= 0) {
      const at = slots[slot] * 3;
      if (places[at] === row[0] && places[at + 1] === row[1] && places[at + 2] === row[2]) break;
      slot = (slot + 1) & (slots.length - 1);
    }
    if (slots[slot] >= 0) continue;
    places.set(row, n * 3);
    slots[slot] = n++;
  }
  return n;
}

/** { triangles, points } of a loaded 3D file (MeshLibrary's entry.value). The points of its separate shapes are added up. */
export function countsIn({ geometry, object }) {
  const counts = { triangles: 0, points: 0 };
  const add = ({ index, attributes: { position } }) => {
    counts.triangles += Math.floor((index || position).count / 3);
    counts.points += countPoints(position, index);
  };
  if (geometry) add(geometry);
  else object.traverse((o) => o.isMesh && add(o.geometry));
  return counts;
}
