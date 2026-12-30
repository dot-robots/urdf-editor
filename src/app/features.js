// What's switched off in features.yaml. In the page, data-feature="group.name" is what a line of it hides, and data-group
// is hidden when everything in it is (or everything from the group it names). The rest asks has().
import { parseYAML } from '../../vendor/3dview/engine.js';

/** What can be drawn: its name in the file -> where it is in the settings, and what it is there without a switch. */
const SHOWN = {
  joints: ['display.joints'], frames: ['display.frames'], names: ['display.names'], lines: ['display.connections'],
  'collision shapes': ['display.collision'], links: ['display.links'], 'part colors': ['display.partColors'], limits: ['display.limits'],
  'safety limits': ['display.softLimits'], grid: ['grid'], shadows: ['shadows'], 'world frame': ['originAxes'], 'view axes': ['viewAxes'],
  'mesh opacity': ['display.opacity', 1], 'marker size': ['display.markerScale', 1],
  'detail while moving': ['movingDetail', 3],
};
/** Settings that are like this when all of these features aren't there. */
const FORCED = [
  ...Object.entries(SHOWN).map(([name, [key, value = false]]) => [key, value, `shown in 3d.${name}`]),
  ['collisions.enabled', false, 'tabs.check', 'check tab.collisions'],
  ['display.masses', false, 'tabs.check', 'check tab.masses'],
  ['display.inertias', false, 'tabs.check', 'check tab.inertia'],
  ['meshInfo', false, 'tabs.check', 'check tab.3d files'],
  ['display.density', false, 'tabs.check', 'check tab.3d files', 'check tab.triangle heat map'],
  ['display.wire', 'off', 'tabs.check', 'check tab.3d files', 'check tab.wires'],
  ['performance', false, 'tabs.check', 'check tab.performance'],
  ['respectLimits', true, 'joints tab.respect limits'],
  ['resistSoft', true, 'joints tab.resist safety limits'],
  ['editorCollapsed', true, 'panels.code'],
];
/** Every name there is, by group. */
export const NAMES = {
  pages: ['viewer', 'editor'],
  'top bar': ['robot list', 'branch', 'open', 'settings', 'download'],
  settings: ['units', 'decimals', 'mouse controls', 'dark mode', 'dark at sunset', 'perspective'],
  panels: ['code', 'files', 'file search', 'csv table', 'color picker', 'save'],
  tabs: ['joints', 'edit', 'tf tree', 'materials', 'check'],
  'joints tab': ['respect limits', 'resist safety limits', 'angle units', 'zero', 'random', 'set as home', 'filter'],
  'edit tab': ['handles', 'joint', 'safety controller', 'mimic', 'mass and inertia', 'visual shapes', 'collision shapes', 'lift onto the ground'],
  'check tab': ['shapes', 'collisions', 'limits from collisions', 'visual and collision', 'masses', 'inertia', '3d files', 'wires', 'triangle heat map', 'simplify', 'hidden faces', 'performance'],
  tools: ['measure', 'align', 'section', 'look at a face', 'material', 'fit', 'look from', 'shortcuts'],
  'shown in 3d': Object.keys(SHOWN),
  'hover card': ['show', 'hint'],
  'hover card.link': ['parent joint', 'child joints', 'geometry', 'material', 'mass', 'center of mass', 'inertia', 'inertia axes', 'collision', 'position', 'in world'],
  'hover card.joint': ['connects', 'position', 'limits', 'max', 'safety', 'axis', 'origin xyz', 'origin rpy', 'mimics', 'dynamics'],
  'hover card.frame': ['parent frame', 'position', 'orientation', 'in world', 'root frame'],
  decimals: ['length', 'angle', 'mass', 'inertia', 'torque', 'force', 'speed'],
};
const GONE = new Set(['joints tab.control mode']); // in files made before, without a problem
const WORDS = { on: true, yes: true, true: true, off: false, no: false, false: false };

let values = new Map(); // 'group.name' -> what's in the file

/** Is it there? path: 'group.name' */
export const has = (path) => values.get(path) !== false;

/** @returns {{ values: Map, decimals: object, problems: string[] }} Throws if it isn't YAML. */
export function readFeatures(text) {
  const found = new Map();
  const decimals = {};
  const problems = [];
  const known = new Set(Object.entries(NAMES).flatMap(([group, names]) => names.map((n) => `${group}.${n}`)));
  const under = (path) => [...known].filter((k) => k.startsWith(`${path}.`));
  const read = (node, at) => {
    for (const [key, raw] of Object.entries(node)) {
      const path = [...at, key.trim().toLowerCase().replace(/[\s_-]+/g, ' ').replace('colour', 'color').replace('centre', 'center')].join('.'); // British in files made before
      const value = typeof raw === 'string' ? WORDS[raw.trim().toLowerCase()] ?? raw.trim().toLowerCase() : raw;
      const inside = under(path);
      if (GONE.has(path)) continue;
      if (!inside.length && !known.has(path)) problems.push(`there is nothing called “${path.replaceAll('.', ' → ')}”`);
      else if (raw === null) continue; // nothing after the colon
      else if (inside.length && typeof raw === 'object' && !Array.isArray(raw)) read(raw, path.split('.'));
      else if (path.startsWith('decimals.')) {
        if (Number.isInteger(value) && value >= 0 && value <= 8) decimals[key.trim().toLowerCase()] = value;
        else if (value !== 'auto') problems.push(`“${path.replaceAll('.', ' → ')}” has to be 0 to 8, or auto`);
      } else if (typeof value === 'boolean' && path !== 'decimals') for (const p of inside.length ? inside : [path]) found.set(p, value); // a whole group too
      else if (value === 'always' && path.startsWith('shown in 3d.')) found.set(path, value);
      else problems.push(`“${path.replaceAll('.', ' → ')}” has to be on or off`);
    }
  };
  const all = parseYAML(text) ?? {};
  if (typeof all !== 'object' || Array.isArray(all)) throw new Error('it has to be a list of names, each with on or off');
  read(all, []);
  return { values: found, decimals, problems };
}

const own = new Map(); // setting -> what it was, for the ones features.yaml decides about
const place = (settings, key) => {
  const [a, b] = key.split('.');
  return b ? [settings[a], b] : [settings, a];
};

/** The settings as they are to be kept: with someone's own choices, for when those features are back. */
export function withOwn(settings) {
  if (!own.size) return settings;
  const copy = { ...settings, display: { ...settings.display }, collisions: { ...settings.collisions } };
  for (const [key, value] of own) {
    const [o, k] = place(copy, key);
    o[k] = value;
  }
  return copy;
}

/** Reads the file and applies it to the page and the settings. @returns {Promise<{decimals, problems}>} */
export async function loadFeatures(settings) {
  let read = { values: new Map(), decimals: {}, problems: [] };
  try {
    const res = await fetch(new URL('features.yaml', document.baseURI), { cache: 'no-store' });
    if (res.ok) read = readFeatures(await res.text());
  } catch (err) {
    read.problems.push(err.message.split('\n')[0]);
  }
  values = read.values;
  for (const [key, value, ...needs] of FORCED) {
    const always = needs.some((n) => values.get(n) === 'always');
    if (needs.every(has) && !always) continue;
    const [o, k] = place(settings, key);
    own.set(key, o[k]);
    o[k] = always ? value || true : value;
  }
  const gone = [...values].filter(([, v]) => v !== true).map(([path]) => `[data-feature="${path}"]`);
  const there = (el) => values.get(el.dataset.feature) !== false && values.get(el.dataset.feature) !== 'always';
  for (const el of document.querySelectorAll('[data-group]')) if (![...el.querySelectorAll(el.dataset.group ? `[data-feature^="${el.dataset.group}."]` : '[data-feature]')].some(there)) el.classList.add('no-features');
  gone.push('.no-features');
  if (!has('pages.viewer') || !has('pages.editor')) gone.push('#pages');
  document.head.append(Object.assign(document.createElement('style'), { textContent: `${gone.join(', ')} { display: none !important; }
    #layout:has(> .side-panel.no-features) { --side-w: 0px !important; }` }));
  return read;
}
