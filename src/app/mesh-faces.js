// A 3D file without some of its triangles, or with fewer that look the same. Everything else in it stays as it was. STL, Collada and OBJ.
import { strFromU8, strToU8 } from 'fflate';
import { fewer } from './mesh-simplify.js';

const attr = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`))?.[2] ?? '';
const words = (text) => text.split(/\s+/).filter(Boolean);
const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';

/** A number for a triangle by its 9 coordinates as in the file, the same for the same triangle. */
const floats = new Float32Array(9);
const bits = new Uint32Array(floats.buffer);
export function triangleKey(coordinates) {
  let [a, b] = [0x1234567, 0x89abcde];
  for (let i = 0; i < 9; i++) {
    floats[i] = coordinates[i] + 0; // -0 is 0
    a = Math.imul(a ^ bits[i], 0x9e3779b1);
    a ^= a >>> 15;
    b = Math.imul(b ^ bits[i], 0x85ebca6b);
    b ^= b >>> 13;
  }
  return (a >>> 0) * 0x200000 + (b >>> 11);
}

/** edits: [{ from, to, text }] */
function replaced(source, edits) {
  const out = [];
  let at = 0;
  for (const { from, to, text } of edits.sort((a, b) => a.from - b.from)) {
    out.push(source.slice(at, from), text);
    at = to;
  }
  return out.join('') + source.slice(at);
}

function stl(data, gone, at) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = data.length >= 84 ? view.getUint32(80, true) : -1;
  if (data.length !== 84 + count * 50) {
    const vertex = new RegExp(`vertex\\s+(${NUMBER})\\s+(${NUMBER})\\s+(${NUMBER})`, 'g');
    return strToU8(strFromU8(data, true).replace(/[ \t]*facet\b[\s\S]*?endfacet[ \t]*\r?\n?/g, (facet) => (gone([...facet.matchAll(vertex)].flatMap((m) => m.slice(1, 4).map(Number))) ? '' : facet)), true);
  }
  const out = data.slice();
  const nine = new Array(9);
  let to = 84;
  for (let from = 84; from < data.length; from += 50) {
    for (let i = 0; i < 9; i++) nine[i] = view.getFloat32(from + 12 + i * 4, true);
    if (from % 500_000 === 84) at(from / data.length);
    if (gone(nine)) continue;
    out.copyWithin(to, from, from + 50);
    to += 50;
  }
  new DataView(out.buffer).setUint32(80, (to - 84) / 50, true);
  return out.slice(0, to);
}

/** shortcut: the corners nothing uses any more stay in it, number them anew if the size of OBJ files matters. */
function obj(source, gone, progress) {
  let n = 0;
  const at = []; // the corners so far, 3 numbers each
  return source.replace(/^([ \t]*)(v|f)[ \t]+(.*?)(\r?)$/gm, (line, space, kind, rest, cr, from) => {
    if (++n % 20_000 === 0) progress(from / source.length);
    const items = words(rest.replace(/#.*/, ''));
    if (kind === 'v') {
      at.push(...items.slice(0, 3).map(Number));
      return line;
    }
    const corner = (item) => {
      const i = parseInt(item, 10);
      return at.slice((i < 0 ? at.length / 3 + i : i - 1) * 3).slice(0, 3);
    };
    // One with more corners is drawn as a fan of triangles.
    const fan = items.slice(1, -1).map((_, i) => [items[0], items[i + 1], items[i + 2]]);
    const left = fan.filter((t) => !gone(t.flatMap(corner)));
    return left.length === fan.length ? line : left.map((t) => `${space}f ${t.join(' ')}${cr}`).join('\n');
  }).replace(/\n{3,}/g, '\n\n');
}

/** The corners of a face with n of them from c on, as three.js cuts it up. */
const cutUp = (c, n) => (n === 4 ? [[c, c + 1, c + 3], [c + 1, c + 2, c + 3]] : Array.from({ length: Math.max(0, n - 2) }, (_, i) => [c, c + i + 1, c + i + 2]));

/** choose(what's drawn: [{ counts: corners of each face, corner(c): [x, y, z], more(semantic): (c) => its numbers, or null }], progress): for each, { corners, counts } of the faces to keep. */
function collada(source, choose, at) {
  const edits = [];
  const skinned = /<controller\b/.test(source); // goes by the order of the corners
  for (const { 0: block, index: start } of source.matchAll(/<geometry\b[^>]*>[\s\S]*?<\/geometry>/g)) {
    const sources = new Map();
    for (const m of block.matchAll(/<source\b[^>]*>[\s\S]*?<\/source>/g)) {
      const list = m[0].match(/(<float_array\b[^>]*>)([^<]*)</);
      const accessor = m[0].match(/<accessor\b[^>]*>/);
      if (!list || !accessor) continue;
      const from = start + m.index + list.index;
      sources.set(attr(m[0], 'id'), {
        values: words(list[2]), stride: Number(attr(accessor[0], 'stride') || 1), whole: !Number(attr(accessor[0], 'offset') || 0),
        list: { from, text: list[1] }, numbers: { from: from + list[1].length, to: from + list[1].length + list[2].length },
        accessor: { from: start + m.index + accessor.index, text: accessor[0] },
      });
    }
    const inputs = (text) => [...text.matchAll(/<input\b[^>]*>/g)].map(([tag]) => ({ semantic: attr(tag, 'semantic'), source: attr(tag, 'source').slice(1), offset: Number(attr(tag, 'offset') || 0) }));
    const vertices = new Map([...block.matchAll(/<vertices\b[^>]*>[\s\S]*?<\/vertices>/g)].map(([v]) => [attr(v, 'id'), inputs(v)]));
    const drawn = [];
    for (const m of block.matchAll(/<(triangles|polylist)\b[^>]*>[\s\S]*?<\/\1>/g)) {
      const its = inputs(m[0]);
      const stride = Math.max(...its.map((i) => i.offset)) + 1;
      const vertex = its.find((i) => i.semantic === 'VERTEX');
      const position = sources.get(vertices.get(vertex?.source)?.find((i) => i.semantic === 'POSITION')?.source);
      const p = m[0].match(/(<p\b[^>]*>)([^<]*)</);
      if (!position || !p) continue;
      const numbers = words(p[2]).map(Number);
      const vcount = m[1] === 'polylist' && m[0].match(/(<vcount\b[^>]*>)([^<]*)</);
      const counts = vcount ? words(vcount[2]).map(Number) : new Array(Math.floor(numbers.length / stride / 3)).fill(3);
      const corner = (c) => {
        const i = numbers[c * stride + vertex.offset] * position.stride;
        return [Number(position.values[i]), Number(position.values[i + 1]), Number(position.values[i + 2])];
      };
      const more = (semantic) => {
        const input = its.find((i) => i.semantic === semantic);
        const values = sources.get((input || vertices.get(vertex.source).find((i) => i.semantic === semantic))?.source);
        return values && ((c) => {
          const i = numbers[c * stride + (input || vertex).offset] * values.stride;
          return values.values.slice(i, i + values.stride).map(Number);
        });
      };
      drawn.push({ from: start + m.index, tag: m[0].match(/^<[^>]*>/)[0], p, vcount, stride, its, numbers, counts, corner, more, length: m[0].length });
    }
    const chosen = choose(drawn, (share) => at(((start + block.length * share) / source.length) * 0.9));
    if (chosen.every(({ counts }, i) => counts.length === drawn[i].counts.length && counts.every((n, k) => n === drawn[i].counts[k]))) continue;
    drawn.forEach((d, i) => {
      d.keptCounts = chosen[i].counts;
      d.kept = [];
      for (const c of chosen[i].corners) for (let k = 0; k < d.stride; k++) d.kept.push(d.numbers[c * d.stride + k]);
    });

    // The corners, normals and so on that are still used, numbered anew.
    const spaces = new Map(); // what a number in <p> counts in -> { sources, now: Map(old -> new) }
    const others = /<(?:lines|linestrips|polygons|trifans|tristrips)\b/.test(block);
    if (!skinned && !others) {
      for (const { its, kept, stride } of drawn) {
        for (const { semantic, source: name, offset } of its) {
          if (!spaces.has(name)) spaces.set(name, { sources: semantic === 'VERTEX' ? (vertices.get(name) || []).map((i) => i.source) : [name], used: new Set() });
          const { used } = spaces.get(name);
          for (let i = offset; i < kept.length; i += stride) used.add(kept[i]);
        }
      }
      // Two inputs at one offset, or one list counted in two ways, would each need numbers of their own.
      const lists = [...spaces.values()].flatMap((s) => s.sources);
      const simple = new Set(lists).size === lists.length && lists.every((name) => sources.get(name)?.whole) && drawn.every(({ its }) => new Set(its.map((i) => i.offset)).size === its.length);
      if (!simple) spaces.clear();
    }
    for (const space of spaces.values()) {
      const used = [...space.used].sort((a, b) => a - b);
      space.now = new Map(used.map((old, i) => [old, i]));
      for (const name of space.sources) {
        const { values, stride, list, numbers, accessor } = sources.get(name);
        const recount = ({ from, text }, count) => edits.push({ from, to: from + text.length, text: text.replace(/(\scount\s*=\s*["'])\d+/, `$1${count}`) });
        recount(list, used.length * stride);
        recount(accessor, used.length);
        edits.push({ ...numbers, text: used.map((i) => values.slice(i * stride, (i + 1) * stride).join(' ')).join(' ') });
      }
    }
    for (const { from, tag, p, vcount, stride, its, kept, keptCounts, length } of drawn) {
      if (!kept.length) {
        edits.push({ from, to: from + length, text: '' });
        continue;
      }
      for (const { source: name, offset } of spaces.size ? its : []) {
        const { now } = spaces.get(name);
        for (let i = offset; i < kept.length; i += stride) kept[i] = now.get(kept[i]);
      }
      edits.push({ from, to: from + tag.length, text: tag.replace(/(\scount\s*=\s*["'])\d+/, `$1${keptCounts.length}`) });
      for (const [m, list] of [[vcount, keptCounts], [p, kept]]) {
        if (m) edits.push({ from: from + m.index + m[1].length, to: from + m.index + m[0].length - 1, text: list.join(' ') });
      }
    }
  }
  return replaced(source, edits);
}

/** choose() for collada: all but the triangles that are gone. */
const allBut = (gone) => (drawn, progress) => drawn.map(({ counts, corner }, part) => {
  const corners = [];
  const left = [];
  let c = 0;
  counts.forEach((n, i) => {
    if (i % 20_000 === 0) progress((part + i / counts.length) / drawn.length);
    const split = cutUp(c, n);
    const stay = split.filter((t) => !gone(t.flatMap(corner)));
    for (const face of stay.length === split.length ? [Array.from({ length: n }, (_, k) => c + k)] : stay) {
      corners.push(...face);
      left.push(face.length);
    }
    c += n;
  });
  return { corners, counts: left };
});

const WRITERS = { stl, dae: (source, gone, at) => collada(source, allBut(gone), at), obj };
export const canCut = (ext) => ext in WRITERS;

/**
 * The file without these triangles. ext: without the dot. data: Uint8Array. keys: Set of what triangleKey gives for them.
 * onProgress(0 to 1). Throws if they aren't all in the file, so it never does half of it.
 */
export function without(ext, data, keys, onProgress = () => {}) {
  const found = new Set();
  const gone = (nine) => {
    const key = triangleKey(nine);
    if (!keys.has(key)) return false;
    found.add(key);
    return true;
  };
  const out = ext === 'stl' ? stl(data, gone, onProgress) : strToU8(WRITERS[ext](strFromU8(data, true), gone, onProgress), true);
  if (found.size !== keys.size) throw new Error(`${(keys.size - found.size).toLocaleString('en')} of the triangles aren’t in the file as they are drawn`);
  return out;
}

// ---- fewer that look the same ----

const triangles = (parts) => parts.reduce((n, p) => n + (p.corners?.length ?? p.corners) / 3, 0);

function simplifyStl(data, level) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const binary = data.length >= 84 && data.length === 84 + view.getUint32(80, true) * 50;
  const groups = new Map(); // some programs keep a color with each triangle, and a text file can have several solids -> the corners
  if (binary) {
    for (let from = 84; from < data.length; from += 50) {
      const color = view.getUint16(from + 48, true);
      if (!groups.has(color)) groups.set(color, []);
      for (let i = 0; i < 9; i++) groups.get(color).push(view.getFloat32(from + 12 + i * 4, true));
    }
  } else {
    const line = new RegExp(`^[ \\t]*solid\\b[ \\t]*(.*?)[ \\t\\r]*$|\\bvertex\\s+(${NUMBER})\\s+(${NUMBER})\\s+(${NUMBER})`, 'gm');
    let solid = '';
    for (const [, name, x, y, z] of strFromU8(data, true).matchAll(line)) {
      if (x === undefined) solid = name;
      else {
        if (!groups.has(solid)) groups.set(solid, []);
        groups.get(solid).push(Number(x), Number(y), Number(z));
      }
    }
  }
  const parts = [...groups.values()].map((all) => ({
    corners: Math.floor(all.length / 9) * 3,
    read(c, to, at) {
      for (let k = 0; k < 3; k++) to[at + k] = all[c * 3 + k];
    },
  }));
  const kept = fewer(parts, false, level);
  const after = kept.reduce((n, k) => n + k.length / 3, 0);
  const each = (write) => [...groups].map(([group, all], i) => {
    const out = [];
    for (let c = 0; c < kept[i].length; c += 3) {
      const [p, q, r] = [0, 1, 2].map((k) => all.slice(kept[i][c + k] * 3, kept[i][c + k] * 3 + 3));
      const [u, v] = [q, r].map((o) => o.map((x, k) => x - p[k]));
      const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...normal) || 1;
      out.push(write(normal.map((x) => x / length), [p, q, r], group));
    }
    return [group, out];
  });
  let out;
  if (binary) {
    out = new Uint8Array(84 + after * 50);
    out.set(data.subarray(0, 80));
    const to = new DataView(out.buffer);
    to.setUint32(80, after, true);
    let at = 84;
    each((normal, corners, color) => {
      [normal, ...corners].flat().forEach((x, i) => to.setFloat32(at + i * 4, x, true));
      to.setUint16(at + 48, color, true);
      at += 50;
    });
  } else {
    const facet = (normal, corners) => `  facet normal ${normal.map((x) => +x.toPrecision(7)).join(' ')}\n    outer loop\n${corners.map((p) => `      vertex ${p.join(' ')}\n`).join('')}    endloop\n  endfacet\n`;
    out = strToU8(each(facet).map(([name, facets]) => `solid ${name}\n${facets.join('')}endsolid ${name}\n`).join(''), true);
  }
  return { out, before: triangles(parts), after };
}

function simplifyObj(source, level) {
  const lines = source.replace(/\\\r?\n/g, ' ').split('\n');
  const lists = { v: [], vt: [], vn: [] }; // [line, numbers]
  const kinds = ['v', 'vt', 'vn'];
  const runs = []; // faces with only corners between them have the same material: { line: of the last one, corners: [[v, vt, vn], …] }
  const others = []; // lines and points use corners too: { line, kind, items }
  let run = null;
  let curves = false; // they count corners in ways of their own
  const absolute = (item) => item.split('/').map((n, k) => (n === '' ? undefined : n < 0 ? lists[kinds[k]].length + Number(n) : n - 1));
  lines.forEach((text, line) => {
    const [kind, ...items] = words(text.replace(/#.*/, ''));
    if (!kind) return;
    if (kind === 'f') {
      if (!run) runs.push((run = { corners: [] }));
      run.line = line; // after all the corners they use
      const face = items.map(absolute);
      for (let i = 1; i < face.length - 1; i++) run.corners.push(face[0], face[i], face[i + 1]);
      lines[line] = null;
      return;
    }
    if (kind in lists) {
      lists[kind].push([line, items.map(Number)]);
      return;
    }
    run = null;
    if (kind === 'l' || kind === 'p') others.push({ line, kind, items: items.map(absolute) });
    else if (/^(vp|cstype|curv2?|surf|parm|deg)$/.test(kind)) curves = true;
  });
  const parts = runs.map(({ corners }) => ({
    corners: corners.length,
    read(c, to, at) {
      const [v, vt, vn] = corners[c];
      const spot = lists.v[v]?.[1] || [];
      for (let k = 0; k < 3; k++) {
        to[at + k] = spot[k];
        to[at + 3 + k] = lists.vn[vn]?.[1][k] ?? 0;
        to[at + 8 + k] = spot.length >= 6 ? spot[3 + k] : 0;
      }
      for (let k = 0; k < 2; k++) to[at + 6 + k] = lists.vt[vt]?.[1][k] ?? 0;
    },
  }));
  const kept = fewer(parts, runs.every(({ corners }) => corners.every((c) => lists.vn[c[2]])), level);
  const left = runs.map(({ corners }, i) => kept[i].map((c) => corners[c]));

  // Only the corners that are still used, numbered anew.
  const now = kinds.map((kind, k) => {
    const used = new Uint8Array(lists[kind].length).fill(curves ? 1 : 0);
    for (const items of [...left, ...others.map((o) => o.items)]) for (const item of items) if (item[k] !== undefined) used[item[k]] = 1;
    let n = 0;
    return Array.from(used, (u, i) => {
      if (u) return ++n;
      lines[lists[kind][i][0]] = null;
      return 0;
    });
  });
  const text = (item) => item.map((i, k) => (i === undefined ? '' : now[k][i])).join('/');
  for (const { line, kind, items } of others) lines[line] = `${kind} ${items.map(text).join(' ')}`;
  runs.forEach(({ line }, i) => {
    const faces = [];
    for (let c = 0; c < left[i].length; c += 3) faces.push(`f ${left[i].slice(c, c + 3).map(text).join(' ')}`);
    lines[line] = faces.length ? faces.join('\n') : null;
  });
  return { out: strToU8(lines.filter((l) => l !== null).join('\n'), true), before: triangles(parts), after: triangles(left.map((corners) => ({ corners }))) };
}

function simplifyDae(source, level, at) {
  let [before, after] = [0, 0];
  const out = collada(source, (drawn, progress) => {
    // shortcut: goes by the first picture on it only, add the others if files have several.
    const parts = drawn.map(({ counts, corner, more }) => {
      const corners = [];
      let from = 0;
      for (const n of counts) {
        for (const t of cutUp(from, n)) corners.push(...t);
        from += n;
      }
      const [normal, uv, color] = ['NORMAL', 'TEXCOORD', 'COLOR'].map(more);
      return {
        list: corners, corners: corners.length, normal,
        read(c, to, at) {
          to.set(corner(corners[c]), at);
          if (normal) to.set(normal(corners[c]), at + 3);
          if (uv) to.set(uv(corners[c]).slice(0, 2), at + 6);
          if (color) to.set(color(corners[c]).slice(0, 3), at + 8);
        },
      };
    });
    progress(0.3);
    const kept = fewer(parts, parts.every((p) => p.normal), level);
    before += triangles(parts);
    after += kept.reduce((n, k) => n + k.length / 3, 0);
    progress(1);
    return kept.map((k, i) => ({ corners: k.map((c) => parts[i].list[c]), counts: new Array(k.length / 3).fill(3) }));
  }, at);
  return { out: strToU8(out, true), before, after };
}

/** The file with fewer triangles that look the same: { out, before, after }, how many there were and are. level: one of LEVELS. Await `ready` of mesh-simplify.js first. */
export function simplified(ext, data, level, onProgress = () => {}) {
  if (ext === 'stl') return simplifyStl(data, level);
  return (ext === 'obj' ? simplifyObj : simplifyDae)(strFromU8(data, true), level, onProgress);
}
