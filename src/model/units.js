// The units things are shown in. The URDF itself always stays in the standard ones (m, rad, kg, N·m), and so does
// everything the editor works with: only what's on the screen, and what's typed there, goes through here.

import { evaluate } from './expression.js';

const LENGTH = { m: [1, 4], cm: [0.01, 2], mm: [0.001, 1], in: [0.0254, 3], ft: [0.3048, 4] }; // in meters, and digits to show
const MASS = { kg: 1, g: 0.001, lb: 0.45359237, oz: 0.028349523125 };
const FORCE = { Nm: [1, 'N·m', 1, 'N'], kgfcm: [0.0980665, 'kgf·cm', 9.80665, 'kgf'], lbfin: [0.1129848290276167, 'lbf·in', 4.4482216152605, 'lbf'] };

/** auto: m, but mm for measurements; kg, but g for light parts. code: also in the code. inCode: units are shown there at all. zeros: 1.50 stays 1.50. */
export const DEFAULT_UNITS = { length: 'auto', angle: 'deg', mass: 'auto', force: 'Nm', code: false, inCode: true, decimals: 'auto', zeros: false };
export const PRESETS = {
  default: { length: 'auto', angle: 'deg', mass: 'auto', force: 'Nm', code: false },
  mm: { length: 'mm', angle: 'deg', mass: 'g', force: 'Nm', code: true },
  inch: { length: 'in', angle: 'deg', mass: 'lb', force: 'lbfin', code: true },
  urdf: { length: 'm', angle: 'rad', mass: 'kg', force: 'Nm', code: false },
};

export const units = { ...DEFAULT_UNITS };

let perKind = {}; // decimals in features.yaml, for each kind of number
export const setDecimals = (decimals) => (perKind = decimals);
/** How many decimals to read a number with, or `usual`. Where numbers are changed they're always shown whole. */
export function decimalsOf(kind, usual) {
  // For all of them at once isn't for inertias: those of small parts would all be 0.00.
  const all = units.decimals === 'auto' || kind === 'inertia' ? usual : Number(units.decimals);
  return perKind[kind === 'turning' ? 'speed' : kind] ?? all;
}
const listeners = [];
/** Call fn when the units change. */
export const onUnits = (fn) => listeners.push(fn);
export function setUnits(partial) {
  Object.assign(units, partial);
  for (const fn of listeners) fn();
}

const length = () => (units.length === 'auto' ? 'm' : units.length);
const mass = () => (units.mass === 'auto' ? 'kg' : units.mass);

/** How big the unit for a kind of number is in the standard one, and its name. Without a kind: as it is. */
export function unitOf(kind) {
  const [perLength] = LENGTH[length()];
  const angle = units.angle === 'deg' ? { size: Math.PI / 180, name: '°' } : { size: 1, name: 'rad' };
  switch (kind) {
    case 'length': return { size: perLength, name: length() };
    case 'angle': return angle;
    case 'mass': return { size: MASS[mass()], name: mass() };
    case 'inertia': return { size: MASS[mass()] * perLength ** 2, name: `${mass()}·${length()}²` };
    case 'torque': return { size: FORCE[units.force][0], name: FORCE[units.force][1] };
    case 'force': return { size: FORCE[units.force][2], name: FORCE[units.force][3] };
    case 'turning': return { size: angle.size, name: `${angle.name}/s` };
    case 'speed': return { size: perLength, name: `${length()}/s` };
  }
  return { size: 1, name: '' };
}

/** The units of the URDF itself. */
export const URDF_UNITS = { length: 'm', angle: 'rad', mass: 'kg', inertia: 'kg·m²', torque: 'N·m', force: 'N', turning: 'rad/s', speed: 'm/s' };

/** What a joint's position, effort and speed are. */
export const jointKinds = (type) => ({
  prismatic: { position: 'length', effort: 'force', speed: 'speed' },
  revolute: { position: 'angle', effort: 'torque', speed: 'turning' },
  continuous: { position: 'angle', effort: 'torque', speed: 'turning' },
}[type] || {});

const isNumber = (text) => text.trim() !== '' && Number.isFinite(Number(text));

/** A number as written in the URDF, as text in the unit it's shown in. */
export function shown(kind, raw) {
  const { size } = unitOf(kind);
  const text = String(raw);
  if (size === 1 || !isNumber(text)) return text;
  const v = Number(text) / size;
  return String(kind !== 'inertia' && Math.abs(v) < 1e-9 ? 0 : +v.toPrecision(6));
}

/** What was typed in a box for one number, in the URDF's units. It can be a sum, with units. Throws an Error that says what's wrong with it. */
export const parsed = (kind, typed) => evaluate(typed, kind, unitOf(kind).size)[0].value;
/** The same, as text for the URDF. A plain number without a unit stays as it was typed. */
export const standard = (kind, typed) => (kind || !isNumber(typed) ? String(+parsed(kind, typed).toPrecision(9)) : String(Number(typed)));

/** Numbers with units, or sums, typed in the code itself, as text for the URDF. One without a unit is in the URDF's. Throws like `parsed`. */
export const fromUnits = (kind, typed, several) => evaluate(typed, kind, 1, several).map(({ value }) => String(+value.toPrecision(9))).join(' ');

/** The numbers someone typed over `raw` (as in the URDF), for the URDF. The ones they left as they were stay exactly so. null: that's not it. */
export function retyped(kind, raw, typed) {
  const was = raw.trim().split(/\s+/).filter(Boolean);
  let now;
  try {
    now = evaluate(typed, kind, unitOf(kind).size, was.length !== 1);
  } catch {
    return null;
  }
  if (was.length && now.length !== was.length) return null;
  return now.map(({ text, value }, i) => (was[i] !== undefined && text === shown(kind, was[i]) ? was[i] : String(+value.toPrecision(9)))).join(' ');
}

const withUnit = (text, name) => `${text}${name === '°' ? '' : ' '}${name}`;
/** With so many decimals, and without zeros at the end unless they were asked for. */
export function fixed(v, digits) {
  const text = (Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toFixed(digits); // no "-0.00"
  return units.zeros || !digits ? text : text.replace(/\.?0+$/, '');
}

/** A length to read. small: a measurement, in mm if nothing was chosen. */
export function lengthText(meters, small = false) {
  const name = units.length === 'auto' && small ? 'mm' : length();
  const [size, digits] = LENGTH[name];
  const v = meters / size;
  return `${fixed(v, decimalsOf('length', name === 'mm' && Math.abs(v) < 10 ? 2 : digits))} ${name}`;
}
export const angleText = (rad) => `${fixed((rad * 180) / Math.PI, decimalsOf('angle', 1))}°`;
/** Any other number, to read. */
export function numberText(kind, v) {
  const digits = decimalsOf(kind);
  return digits === undefined || !isNumber(String(v)) ? shown(kind, v) : fixed(v / unitOf(kind).size, digits);
}
export const valueText = (kind, v) => (kind ? withUnit(numberText(kind, v), unitOf(kind).name) : String(v));

/** A joint's position: { text, unit } */
export function fmtJoint(j, v) {
  if (j.type === 'prismatic') return { text: fixed(v / LENGTH[length()][0], decimalsOf('length', LENGTH[length()][1])), unit: length() };
  if (units.angle === 'deg') return { text: fixed((v * 180) / Math.PI, decimalsOf('angle', 1)), unit: '°' };
  return { text: fixed(v, decimalsOf('angle', 3)), unit: 'rad' };
}
export const jointText = (j, v) => {
  const { text, unit } = fmtJoint(j, v);
  return withUnit(text, unit);
};

export function densityText(v) {
  if (!['lb', 'oz'].includes(units.mass)) return `${Math.round(v).toLocaleString('en')} kg/m³`;
  return `${+(v / (MASS.lb / LENGTH.in[0] ** 3)).toPrecision(3)} lb/in³`;
}

// ---- masses, which always have their unit with them ----
const massUnit = (kg) => (units.mass !== 'auto' ? units.mass : kg < 0.1 ? 'g' : 'kg');
/** digits: 3 to read, 8 to edit. */
export function massText(kg, digits = 8) {
  if (!(kg > 0)) return '';
  const v = kg / MASS[massUnit(kg)];
  const decimals = digits < 8 ? decimalsOf('mass') : undefined;
  return `${decimals === undefined ? +v.toPrecision(digits) : fixed(v, decimals)} ${massUnit(kg)}`;
}
/** What was typed, in kg, or null if it isn't a mass above 0. Without a unit it's in the one that was there (`before`), or else the one that's shown. */
export function parseMass(text, before = '') {
  try {
    const [{ value }] = evaluate(text, 'mass', MASS[before.match(/[a-z]+$/)?.[0] || mass()]);
    return value > 0 ? +value.toPrecision(8) : null;
  } catch {
    return null;
  }
}

// ---- in the code ----
const SHAPES = { box: ['size'], cylinder: ['radius', 'length'], capsule: ['radius', 'length'], sphere: ['radius'] };
/** What kind of number an attribute holds, or undefined. path: the tags from its element up to the robot. joint: the type of the joint it's in. */
export function kindOf(path, attr, joint) {
  const [tag, parent] = path;
  const where = path.slice(1).join(' ');
  if (tag === 'origin' && /^(visual|collision|inertial) link robot$|^joint robot$/.test(where)) return { xyz: 'length', rpy: 'angle' }[attr];
  if (SHAPES[tag]?.includes(attr) && /^geometry (visual|collision) link robot$/.test(where)) return 'length';
  if (where === 'inertial link robot') return tag === 'mass' && attr === 'value' ? 'mass' : tag === 'inertia' && /^i[xyz]{2}$/.test(attr) ? 'inertia' : undefined;
  if (parent !== 'joint' || where !== 'joint robot') return undefined;
  const { position, effort, speed } = jointKinds(joint);
  return { limit: { lower: position, upper: position, effort, velocity: speed }, safety_controller: { soft_lower_limit: position, soft_upper_limit: position },
    dynamics: { friction: effort }, mimic: { offset: position }, calibration: { rising: position, falling: position } }[tag]?.[attr];
}
