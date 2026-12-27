// The colors in a 3D file, and the same file with one of them changed. Everything else in the file stays as it was.
// Collada, OBJ's .mtl, glTF, GLB, STEP and 3MF. PLY and STL have no list of colors that could be changed.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { esc } from './dom.js';

const bytes = (text) => strToU8(text);
const text = (data) => strFromU8(data);
const num = (v) => String(+v.toFixed(4));
const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, c) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[c]));
const attr = (tag, name) => decode(tag.match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`))?.[2] ?? '');

// glTF keeps its colors linear; the others as they look on a screen.
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toScreen = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** Map of key(item) -> the items with it. (Map.groupBy isn't in every browser yet.) */
export function groupBy(items, key) {
  const groups = new Map();
  for (const x of items) {
    const k = key(x);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  return groups;
}

/** Colors that are there more than once: [[i, j, …], …]. extra(i): what else has to be the same. */
function sameColors(colors, extra) {
  const groups = groupBy(colors.map((_, i) => i).filter((i) => colors[i].rgba && !colors[i].picture), (i) => `${colors[i].rgba.map(num)} ${extra(i)}`);
  return [...groups.values()].filter((g) => g.length > 1);
}

/** Places in a text, each { name, rgba, at: [{ from, to, print(rgb) }], nameAt: { from, to, print(name) } }: writing one is replacing that stretch. */
function inText(source, places) {
  return {
    colors: places.map(({ name, rgba, picture }) => ({ name, rgba, picture })),
    write(i, rgb) {
      let out = source;
      for (const { from, to, print } of [...places[i].at].sort((a, b) => b.from - a.from)) out = out.slice(0, from) + print(rgb) + out.slice(to);
      return out;
    },
    canRename: places.some((p) => p.nameAt),
    rename(i, name) {
      const { from, to, print } = places[i].nameAt;
      return source.slice(0, from) + print(name) + source.slice(to);
    },
  };
}

/** Where the name in an XML tag goes. index: of the tag in the text */
function nameIn(tag, index) {
  const m = tag.match(/(\sname\s*=\s*)(["'])(.*?)\2/);
  if (m) return { from: index + m.index + m[1].length, to: index + m.index + m[0].length, print: (name) => `"${esc(name)}"` };
  const end = index + tag.match(/^<[\w:]+/)[0].length;
  return { from: end, to: end, print: (name) => ` name="${esc(name)}"` };
}

function collada(source) {
  const effects = new Map();
  for (const m of source.matchAll(/<effect\b[^>]*>[\s\S]*?<\/effect>/g)) {
    // What it looks like: diffuse, or for a <constant> its emission.
    const kind = /<constant\b/.test(m[0]) ? 'emission' : 'diffuse';
    const block = m[0].match(new RegExp(`<${kind}\\b[^>]*>[\\s\\S]*?</${kind}>`));
    if (!block) continue;
    const color = block[0].match(/(<color\b[^>]*>)([^<]*)</);
    const rgba = color?.[2].trim().split(/\s+/).map(Number);
    const from = color && m.index + block.index + color.index + color[1].length;
    effects.set(attr(m[0], 'id'), { clear: (m[0].match(/<transpar\w+\b[^>]*>[\s\S]*?<\/transpar\w+>/g) || []).join('').replace(/\s+/g, ' '), picture: /<texture\b/.test(block[0]), rgba, from, to: from + color?.[2].length });
  }
  const places = [];
  const blocks = []; // where each material is
  for (const { 0: block, index } of source.matchAll(/<material\b[^>]*>[\s\S]*?<\/material>/g)) {
    const effect = effects.get(attr(block.match(/<instance_effect\b[^>]*>/)?.[0] ?? '', 'url').slice(1));
    if (!effect) continue;
    const { rgba, picture, from, to, clear } = effect;
    const readable = rgba?.length >= 3 && rgba.every(Number.isFinite);
    if (!readable && !picture) continue;
    blocks.push({ id: attr(block, 'id'), from: index, to: index + block.length, clear });
    places.push({
      name: attr(block, 'name') || attr(block, 'id'),
      nameAt: nameIn(block.match(/^<material\b[^>]*>/)[0], index), // its id is what the file refers to: that stays
      rgba: readable ? [...rgba, 1].slice(0, 4) : null,
      picture,
      at: readable ? [{ from, to, print: (c) => [...c.map(num), ...rgba.slice(3)].join(' ') }] : [],
    });
  }
  const found = inText(source, places);
  const same = sameColors(found.colors, (i) => blocks[i].clear);
  return {
    ...found,
    same,
    combine(groups = same) {
      let out = source;
      for (const { from, to } of groups.flatMap((g) => g.slice(1).map((i) => blocks[i])).sort((a, b) => b.from - a.from)) out = out.slice(0, from) + out.slice(to);
      const now = new Map(groups.flatMap(([keep, ...rest]) => rest.map((i) => [blocks[i].id, blocks[keep].id])));
      return out.replace(/(<instance_material\b[^>]*?\starget\s*=\s*["']#)([^"']*)/g, (_, head, id) => head + (now.get(id) ?? id));
    },
  };
}

function mtl(source) {
  const places = [];
  for (const block of source.matchAll(/^[ \t]*newmtl[ \t]+(.+?)[ \t]*\r?$[\s\S]*?(?=^[ \t]*newmtl\b|(?![\s\S]))/gm)) {
    const kd = block[0].match(new RegExp(`(^[ \\t]*Kd[ \\t]+)(${NUMBER}(?:[ \\t]+${NUMBER}){2})`, 'm'));
    const picture = /^[ \t]*map_Kd\b/m.test(block[0]);
    if (!kd && !picture) continue;
    const from = kd && block.index + kd.index + kd[1].length;
    const named = block.index + block[0].indexOf(block[1], block[0].indexOf('newmtl') + 'newmtl'.length);
    places.push({ name: block[1], nameAt: { from: named, to: named + block[1].length, print: (name) => name }, rgba: kd ? [...kd[2].trim().split(/\s+/).map(Number), 1] : null, picture, at: kd ? [{ from, to: from + kd[2].length, print: (c) => c.map(num).join(' ') }] : [] });
  }
  return inText(source, places);
}

/** STEP has no names for colors: the same one in several places is one. */
function step(source) {
  const same = new Map();
  for (const m of source.matchAll(new RegExp(`(COLOUR_RGB\\s*\\(\\s*'[^']*'\\s*,\\s*)(${NUMBER})\\s*,\\s*(${NUMBER})\\s*,\\s*(${NUMBER})`, 'g'))) {
    const rgb = m.slice(2, 5).map(Number);
    const key = rgb.map(num).join();
    if (!same.has(key)) same.set(key, { name: '', rgba: [...rgb, 1], at: [] });
    const from = m.index + m[1].length;
    const real = (v) => (num(v).includes('.') ? num(v) : `${num(v)}.`); // STEP wants the point
    same.get(key).at.push({ from, to: m.index + m[0].length, print: (c) => c.map(real).join(',') });
  }
  return inText(source, [...same.values()]);
}

/** 3MF: the colors in the model inside its zip. */
function threeMf(source) {
  const places = [];
  const print = (old) => (c) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}${old.slice(7)}`;
  for (const m of source.matchAll(/<(?:\w+:)?(?:base|color)\b[^>]*?\s(?:displaycolor|color)\s*=\s*"(#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)"/g)) {
    const from = m.index + m[0].length - 1 - m[1].length;
    const v = [1, 3, 5, 7].map((i) => (m[1].length > i ? parseInt(m[1].slice(i, i + 2), 16) / 255 : 1));
    places.push({ name: attr(m[0], 'name'), nameAt: /^<(\w+:)?base\b/.test(m[0]) ? nameIn(m[0], m.index) : null, rgba: v, at: [{ from, to: from + m[1].length, print: print(m[1]) }] });
  }
  return inText(source, places);
}

function gltf(json) {
  const materials = json.materials || [];
  const colors = materials.map((m) => {
    const [r, g, b, a] = m.pbrMetallicRoughness?.baseColorFactor || [1, 1, 1, 1];
    return { name: m.name || '', rgba: [...[r, g, b].map(toScreen), a], picture: !!m.pbrMetallicRoughness?.baseColorTexture };
  });
  // Lights, glass and the like come as extensions.
  const same = sameColors(colors, (i) => JSON.stringify([materials[i].alphaMode, materials[i].emissiveFactor, materials[i].extensions]));
  return {
    colors,
    same,
    canRename: true,
    rename(i, name) {
      const next = structuredClone(json);
      next.materials[i].name = name;
      return next;
    },
    combine(groups = same) {
      const next = structuredClone(json);
      const gone = new Map(groups.flatMap(([keep, ...rest]) => rest.map((i) => [i, keep])));
      const kept = materials.map((_, i) => i).filter((i) => !gone.has(i));
      next.materials = kept.map((i) => next.materials[i]);
      const at = (i) => kept.indexOf(gone.get(i) ?? i);
      for (const p of (next.meshes || []).flatMap((m) => m.primitives)) {
        if (p.material !== undefined) p.material = at(p.material);
        for (const v of p.extensions?.KHR_materials_variants?.mappings || []) v.material = at(v.material);
      }
      return next;
    },
    write(i, rgb) {
      const next = structuredClone(json);
      const look = (next.materials[i].pbrMetallicRoughness ??= {});
      look.baseColorFactor = [...rgb.map((v) => +toLinear(v).toFixed(5)), look.baseColorFactor?.[3] ?? 1];
      return next;
    },
  };
}

const JSON_CHUNK = 0x4e4f534a;
/** GLB: a header, then the JSON and the rest, each with its length in front. */
function glb(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const length = view.getUint32(12, true);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(16, true) !== JSON_CHUNK) throw new Error('not a GLB 2 file');
  const inside = gltf(JSON.parse(text(data.subarray(20, 20 + length))));
  const pack = (next) => {
    const json = bytes(JSON.stringify(next));
    const size = Math.ceil(json.length / 4) * 4;
    const rest = data.subarray(20 + length);
    const out = new Uint8Array(20 + size + rest.length).fill(0x20, 20, 20 + size); // filled up with spaces
    out.set(data.subarray(0, 12));
    out.set(json, 20);
    out.set(rest, 20 + size);
    const head = new DataView(out.buffer);
    head.setUint32(8, out.length, true);
    head.setUint32(12, size, true);
    head.setUint32(16, JSON_CHUNK, true);
    return out;
  };
  return { ...inside, rename: (i, name) => pack(inside.rename(i, name)), write: (i, rgb) => pack(inside.write(i, rgb)), combine: (groups) => pack(inside.combine(groups)) };
}

/** An OBJ with a material of its .mtl called something else. */
export const renameInObj = (data, was, name) => strToU8(strFromU8(data, true).replace(/^([ \t]*usemtl[ \t]+)(.+?)([ \t]*\r?)$/gm, (all, head, used, end) => (used === latinOf(was) ? head + latinOf(name) + end : all)), true);

const TEXT = { dae: collada, mtl, step, stp: step };

/**
 * @param ext without the dot. data: Uint8Array
 * @returns {{colors: [{name, rgba: [r, g, b, a] | null, picture}], write(i, [r, g, b]): Uint8Array, same: [[i, j]], combine(groups): Uint8Array} | null}
 *   null: no list of colors in this kind. same: materials with the same color, which combine() makes one of, or of the groups it's given.
 *   canRename, rename(i, name): Uint8Array. Not in STEP, where colors have no names. An OBJ's own file needs renameInObj too.
 *   shortcut: only in Collada, glTF and GLB, add OBJ (two files at once) and 3MF when someone needs them.
 *   rgba is as on the screen, 0 to 1. picture: a texture is what's seen. write: the whole file with that color changed.
 */
export function readColors(ext, data) {
  // As latin1, so every byte that isn't changed comes out as it went in, whatever the encoding.
  const latin = () => strFromU8(data, true);
  if (TEXT[ext]) {
    const { colors, write, same = [], combine, canRename, rename } = TEXT[ext](latin());
    return { same, canRename, rename: (i, name) => strToU8(rename(i, latinOf(name)), true), combine: (groups) => strToU8(combine(groups), true), colors: colors.map((c) => ({ ...c, name: utf8(c.name) })), write: (i, rgb) => strToU8(write(i, rgb), true) };
  }
  if (ext === 'gltf') {
    const source = text(data);
    const { colors, write, same, combine, canRename, rename } = gltf(JSON.parse(source));
    const indent = source.match(/^\s*\{\r?\n([ \t]+)/)?.[1];
    const print = (json) => bytes(JSON.stringify(json, null, indent));
    return { colors, same, canRename, rename: (i, name) => print(rename(i, name)), write: (i, rgb) => print(write(i, rgb)), combine: (groups) => print(combine(groups)) };
  }
  if (ext === 'glb') return glb(data);
  if (ext === '3mf') {
    const files = unzipSync(data);
    const model = Object.keys(files).find((f) => /^\/?3D\/[^/]*\.model$/i.test(f));
    if (!model) return null;
    const { colors, write, canRename, rename } = threeMf(strFromU8(files[model], true));
    return { same: [], canRename, rename: (i, name) => zipSync({ ...files, [model]: strToU8(rename(i, latinOf(name)), true) }), colors: colors.map((c) => ({ ...c, name: utf8(c.name) })), write: (i, rgb) => zipSync({ ...files, [model]: strToU8(write(i, rgb), true) }) };
  }
  return null;
}
/** UTF-8 text as it is in a file that was read as latin1. */
const latinOf = (name) => strFromU8(strToU8(name), true);
const utf8 = (name) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(strToU8(name, true));
  } catch {
    return name;
  }
};
