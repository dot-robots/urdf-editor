// A 3D file without some of its triangles. Everything else in it stays as it was. STL, Collada and OBJ.
import { strFromU8, strToU8 } from 'fflate';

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

function collada(source, gone, at) {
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
    let less = false;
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
      const kept = [];
      const keptCounts = [];
      const keep = (...corners) => {
        for (const c of corners) for (let k = 0; k < stride; k++) kept.push(numbers[c * stride + k]);
        keptCounts.push(corners.length);
      };
      let c = 0;
      for (const [i, n] of counts.entries()) {
        if (i % 20_000 === 0) at(((start + m.index + (m[0].length * i) / counts.length) / source.length) * 0.9);
        // shortcut: faces with more than 4 corners stay whole; without() then says it can't. Cut them up as three.js does if files have them.
        const split = n === 3 ? [[c, c + 1, c + 2]] : n === 4 ? [[c, c + 1, c + 3], [c + 1, c + 2, c + 3]] : [];
        const left = split.filter((t) => !gone(t.flatMap(corner)));
        if (left.length === split.length) keep(...Array.from({ length: n }, (_, i) => c + i));
        else for (const t of left) keep(...t);
        c += n;
      }
      if (kept.length !== numbers.length || keptCounts.length !== counts.length) less = true;
      drawn.push({ from: start + m.index, tag: m[0].match(/^<[^>]*>/)[0], p, vcount, stride, its, kept, keptCounts, length: m[0].length });
    }
    if (!less) continue;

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

const WRITERS = { stl, dae: collada, obj };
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
