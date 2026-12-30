import { EditorView, basicSetup } from 'codemirror';
import { keymap, Decoration } from '@codemirror/view';
import { EditorState, StateEffect, StateField, Compartment } from '@codemirror/state';
import { historyField, indentWithTab, isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { xml, xmlLanguage } from '@codemirror/lang-xml';
import { HighlightStyle, syntaxHighlighting, indentUnit, syntaxTree, ensureSyntaxTree } from '@codemirror/language';
import { lintGutter, setDiagnostics, openLintPanel } from '@codemirror/lint';
import { tags as t } from '@lezer/highlight';
import { redrawFields, settleUnits, unitFields } from './unit-fields.js';
import { nameAt } from './file-names.js';

// URDF schema for tag/attribute autocompletion.
const originEl = { name: 'origin', attributes: ['xyz', 'rpy'] };
const geometryChildren = ['box', 'cylinder', 'sphere', 'mesh', 'capsule'];
const URDF_ELEMENTS = [
  { name: 'robot', top: true, attributes: ['name'], children: ['link', 'joint', 'material'] },
  { name: 'link', attributes: ['name'], children: ['visual', 'collision', 'inertial'] },
  { name: 'joint', attributes: [{ name: 'name' }, { name: 'type', values: ['revolute', 'continuous', 'prismatic', 'fixed', 'floating', 'planar'] }],
    children: ['origin', 'parent', 'child', 'axis', 'limit', 'dynamics', 'mimic', 'safety_controller', 'calibration'] },
  { name: 'visual', attributes: ['name'], children: ['origin', 'geometry', 'material'] },
  { name: 'collision', attributes: ['name'], children: ['origin', 'geometry'] },
  { name: 'inertial', children: ['origin', 'mass', 'inertia'] },
  originEl,
  { name: 'geometry', children: geometryChildren },
  { name: 'box', attributes: ['size'] },
  { name: 'cylinder', attributes: ['radius', 'length'] },
  { name: 'capsule', attributes: ['radius', 'length'] },
  { name: 'sphere', attributes: ['radius'] },
  { name: 'mesh', attributes: ['filename', 'scale'] },
  { name: 'material', attributes: ['name'], children: ['color', 'texture'] },
  { name: 'color', attributes: ['rgba'] },
  { name: 'texture', attributes: ['filename'] },
  { name: 'mass', attributes: ['value'] },
  { name: 'inertia', attributes: ['ixx', 'ixy', 'ixz', 'iyy', 'iyz', 'izz'] },
  { name: 'parent', attributes: ['link'] },
  { name: 'child', attributes: ['link'] },
  { name: 'axis', attributes: ['xyz'] },
  { name: 'limit', attributes: ['lower', 'upper', 'effort', 'velocity'] },
  { name: 'dynamics', attributes: ['damping', 'friction'] },
  { name: 'mimic', attributes: ['joint', 'multiplier', 'offset'] },
  { name: 'safety_controller', attributes: ['soft_lower_limit', 'soft_upper_limit', 'k_position', 'k_velocity'] },
  { name: 'calibration', attributes: ['rising', 'falling'] },
];

const MONO = 'ui-monospace, "JetBrains Mono", "Fira Code", "DejaVu Sans Mono", Menlo, monospace';

const lightHighlight = HighlightStyle.define([
  { tag: t.tagName, color: '#c73737', fontWeight: '600' },
  { tag: t.attributeName, color: '#1f1f1f' },
  { tag: t.attributeValue, color: '#2a6f97' },
  { tag: t.string, color: '#2a6f97' },
  { tag: [t.angleBracket, t.definitionOperator], color: '#9a9a9a' },
  { tag: t.comment, color: '#8a8a8a', fontStyle: 'italic' },
  { tag: t.processingInstruction, color: '#8a8a8a' },
  { tag: t.content, color: '#000' },
  // Not in a URDF, but in the other files (languages.js)
  { tag: [t.keyword, t.heading, t.typeName], color: '#c73737', fontWeight: '600' },
  { tag: [t.atom, t.propertyName, t.definition(t.variableName), t.standard(t.variableName)], color: '#7a3e9d' },
  { tag: [t.number, t.bool], color: '#2b7a4b' },
  { tag: [t.special(t.string), t.link], color: '#2a6f97' },
  { tag: t.meta, color: '#8a8a8a' },
  { tag: t.strong, fontWeight: '700' },
]);

const darkHighlight = HighlightStyle.define([
  { tag: t.tagName, color: '#ff7a7a', fontWeight: '600' },
  { tag: t.attributeName, color: '#e4e4e4' },
  { tag: t.attributeValue, color: '#7cc4ec' },
  { tag: t.string, color: '#7cc4ec' },
  { tag: [t.angleBracket, t.definitionOperator], color: '#7a7a7a' },
  { tag: t.comment, color: '#8a8a8a', fontStyle: 'italic' },
  { tag: t.processingInstruction, color: '#8a8a8a' },
  { tag: t.content, color: '#eee' },
  // Not in a URDF, but in the other files (languages.js)
  { tag: [t.keyword, t.heading, t.typeName], color: '#ff7a7a', fontWeight: '600' },
  { tag: [t.atom, t.propertyName, t.definition(t.variableName), t.standard(t.variableName)], color: '#cfa6f0' },
  { tag: [t.number, t.bool], color: '#86d3a2' },
  { tag: [t.special(t.string), t.link], color: '#7cc4ec' },
  { tag: t.meta, color: '#8a8a8a' },
  { tag: t.strong, fontWeight: '700' },
]);

const common = {
  '&': { height: '100%', fontSize: '13px' },
  '.cm-scroller': { fontFamily: MONO, lineHeight: '1.55' },
  '&.cm-focused .cm-cursor': { borderLeftColor: '#c73737', borderLeftWidth: '2px' },
  '.cm-tooltip': { borderRadius: '10px', overflow: 'hidden' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#c73737', color: '#fff' },
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #c73737' },
  '.cm-focus-element': { backgroundColor: 'rgba(199, 55, 55, 0.045)' },
  // An image, so the bands of the current line and element still show over it.
  '.cm-part': {
    boxShadow: 'inset 5px 0 var(--part)',
    backgroundImage: 'linear-gradient(color-mix(in srgb, var(--part) 20%, transparent) 0 0)',
  },
};

const lightTheme = EditorView.theme(
  {
    ...common,
    '&': { ...common['&'], backgroundColor: '#fff', color: '#000' },
    '.cm-gutters': { backgroundColor: '#fafafa', borderRight: '1px solid #e6e6e6', color: '#a0a0a0' },
    '.cm-activeLine': { backgroundColor: 'rgba(199, 55, 55, 0.045)' },
    '.cm-activeLineGutter': { backgroundColor: 'rgba(199, 55, 55, 0.08)', color: '#c73737' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(199, 55, 55, 0.18) !important' },
    '.cm-matchingBracket': { backgroundColor: 'rgba(199, 55, 55, 0.15)', outline: 'none' },
    '.cm-tooltip': { ...common['.cm-tooltip'], border: '1px solid #e6e6e6', boxShadow: '0 8px 24px rgba(0,0,0,.12)' },
    '.cm-panels': { backgroundColor: '#fff', borderTop: '1px solid #e6e6e6' },
    '.cm-flash-line': { backgroundColor: 'rgba(199, 55, 55, 0.22)', transition: 'background-color 1s' },
    '.cm-focus-gutter': { borderLeft: '3px solid #c73737' },
  },
  { dark: false },
);

const darkTheme = EditorView.theme(
  {
    ...common,
    '&': { ...common['&'], backgroundColor: '#161616', color: '#eee' },
    '.cm-content': { caretColor: '#ff7a7a' },
    '.cm-gutters': { backgroundColor: '#1b1b1b', borderRight: '1px solid #2c2c2c', color: '#6a6a6a' },
    '.cm-activeLine': { backgroundColor: 'rgba(255, 110, 110, 0.06)' },
    '.cm-activeLineGutter': { backgroundColor: 'rgba(255, 110, 110, 0.1)', color: '#ff7a7a' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(255, 110, 110, 0.25) !important' },
    '.cm-matchingBracket': { backgroundColor: 'rgba(255, 110, 110, 0.22)', outline: 'none' },
    '.cm-tooltip': { ...common['.cm-tooltip'], border: '1px solid #333', backgroundColor: '#202020', color: '#eee', boxShadow: '0 8px 24px rgba(0,0,0,.5)' },
    '.cm-panels': { backgroundColor: '#1b1b1b', color: '#eee', borderTop: '1px solid #2c2c2c' },
    '.cm-flash-line': { backgroundColor: 'rgba(255, 110, 110, 0.25)', transition: 'background-color 1s' },
    '.cm-focus-element': { backgroundColor: 'rgba(255, 110, 110, 0.06)' },
    '.cm-searchMatch': { backgroundColor: 'rgba(255, 200, 80, 0.25)' },
  },
  { dark: true },
);

export const themeFor = (dark) => [dark ? darkTheme : lightTheme, syntaxHighlighting(dark ? darkHighlight : lightHighlight)];

// Briefly highlight a line after "jump to definition".
const flashEffect = StateEffect.define();
const flashField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(flashEffect)) {
        deco = e.value === null ? Decoration.none : Decoration.set([Decoration.line({ class: 'cm-flash-line' }).range(e.value)]);
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// Faint band over the lines of the element the 3D view is outlining.
const focusEffect = StateEffect.define();
const focusField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(focusEffect)) continue;
      if (!e.value) deco = Decoration.none;
      else {
        const { from, to } = e.value;
        const doc = tr.state.doc;
        const ranges = [];
        const last = doc.lineAt(Math.min(to, doc.length)).number;
        for (let n = doc.lineAt(Math.min(from, doc.length)).number; n <= last && ranges.length < 2000; n++) {
          ranges.push(Decoration.line({ class: 'cm-focus-element' }).range(doc.line(n).from));
        }
        deco = Decoration.set(ranges);
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// Each link's block in the color its part has in 3D.
const partsEffect = StateEffect.define();
const partsField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(partsEffect)) deco = Decoration.set(e.value, true);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** @param colors Map of link name -> CSS color */
function partLines(state, colors) {
  const robot = fullTree(state).topNode.getChildren('Element').find((el) => elementInfo(state, el)?.tag === 'robot');
  const lines = [];
  for (const el of robot?.getChildren('Element') || []) {
    const info = elementInfo(state, el);
    const color = info?.tag === 'link' && colors.get(info.attrs.name);
    if (!color) continue;
    const deco = Decoration.line({ class: 'cm-part', attributes: { style: `--part: ${color}` } });
    const last = state.doc.lineAt(el.to).number;
    for (let n = state.doc.lineAt(el.from).number; n <= last; n++) lines.push(deco.range(state.doc.line(n).from));
  }
  return lines;
}

// ---- cursor -> URDF element ---------------------------------------------------------------

function elementInfo(state, el) {
  const tag = el.getChild('OpenTag') || el.getChild('SelfClosingTag');
  if (!tag) return null;
  const nameNode = tag.getChild('TagName');
  if (!nameNode) return null;
  const attrs = {};
  for (const a of tag.getChildren('Attribute')) {
    const an = a.getChild('AttributeName');
    const av = a.getChild('AttributeValue');
    if (an && av) attrs[state.sliceDoc(an.from, an.to)] = state.sliceDoc(av.from, av.to).replace(/^["']|["']$/g, '');
  }
  return { tag: state.sliceDoc(nameNode.from, nameNode.to), attrs, node: el };
}

/** Index of `el` among its parent's child elements with the same tag. */
function siblingIndex(state, parent, el, tagName) {
  let i = 0;
  for (let c = parent.firstChild; c; c = c.nextSibling) {
    if (c.name !== 'Element') continue;
    if (c.from === el.from) return i;
    if (elementInfo(state, c)?.tag === tagName) i++;
  }
  return i;
}

/**
 * What URDF element is the cursor in?
 * -> {kind: 'link'|'visual'|'collision'|'inertial'|'joint'|'material', name, link?, index?, from, to} | null
 */
export function targetAt(state, pos) {
  const tree = syntaxTree(state);
  let node = tree.resolveInner(pos, 1);
  if (node.name !== 'Element') node = tree.resolveInner(pos, -1);
  const path = [];
  for (let n = node; n; n = n.parent) {
    if (n.name !== 'Element') continue;
    const info = elementInfo(state, n);
    if (info) path.push(info);
  }
  // path[0] is the innermost element.
  for (let i = 0; i < path.length; i++) {
    const { tag, node: el, attrs } = path[i];
    const parent = path[i + 1];
    if ((tag === 'visual' || tag === 'collision' || tag === 'inertial') && parent?.tag === 'link') {
      return { kind: tag, link: parent.attrs.name, name: parent.attrs.name, index: siblingIndex(state, parent.node, el, tag), from: el.from, to: el.to };
    }
    if (tag === 'link' && attrs.name) return { kind: 'link', name: attrs.name, from: el.from, to: el.to };
    if (tag === 'joint' && attrs.name && parent?.tag === 'robot') return { kind: 'joint', name: attrs.name, from: el.from, to: el.to };
    if (tag === 'material' && attrs.name && parent?.tag === 'robot') return { kind: 'material', name: attrs.name, from: el.from, to: el.to };
  }
  return null;
}

const fullTree = (state) => ensureSyntaxTree(state, state.doc.length, 500) || syntaxTree(state);

let known = { tree: null, kids: null }; // the Edit tab looks up hundreds of elements in the same code
/** The elements right inside one, with their tags and attributes. */
function kidsOf(state, el) {
  const tree = fullTree(state);
  if (known.tree !== tree) known = { tree, kids: new Map() };
  const key = `${el.name} ${el.from}`;
  if (!known.kids.has(key)) known.kids.set(key, el.getChildren('Element').map((c) => elementInfo(state, c)).filter(Boolean));
  return known.kids.get(key);
}

const childElement = (el, tag, state, name) => el && kidsOf(state, el).find((c) => c.tag === tag && (!name || c.attrs.name === name))?.node;

/** The element at a path of { tag, name or index } from the robot down. */
const findElement = (state, path) => path.reduce((el, { tag, name, index = 0 }) => (
  name ? childElement(el, tag, state, name) : el && kidsOf(state, el).filter((c) => c.tag === tag)[index]?.node
), childElement(fullTree(state).topNode, 'robot', state));

/** Take out a range, and its line when nothing else is on it. */
function removal(state, from, to) {
  const line = state.doc.lineAt(from);
  const alone = to <= line.to && !(state.sliceDoc(line.from, from) + state.sliceDoc(to, line.to)).trim();
  return alone ? { from: line.from, to: Math.min(line.to + 1, state.doc.length) } : { from, to };
}

/** The edits that give an element these attributes (null: without it). It's added, with `children` as its lines inside, if it isn't there, and taken out if `attrs` is null or nothing is left of it. */
export function elementChanges(state, { path, attrs, children = [] }) {
  const el = findElement(state, path);
  const given = Object.entries(attrs || {}).filter(([, v]) => v !== null);
  if (!el) {
    const parent = findElement(state, path.slice(0, -1));
    const close = parent?.getChild('CloseTag');
    if (!parent || !(given.length || children.length)) return [];
    const { tag } = path.at(-1);
    const indent = `${indentAt(state, (close || parent).from)}  `;
    const start = `<${tag}${given.map(([k, v]) => ` ${k}="${v}"`).join('')}`;
    const xml = children.length ? `${start}>\n${children.map((c) => `${indent}  ${c}\n`).join('')}${indent}</${tag}>` : `${start}/>`;
    if (!close) { // <link name="a"/>: it gets an inside
      const open = parent.getChild('SelfClosingTag');
      const end = state.sliceDoc(open.from, open.to).match(/\s*\/>$/)[0].length;
      return [{ from: open.to - end, to: open.to, insert: `>\n${indent}${xml}\n${indent.slice(2)}</${elementInfo(state, parent).tag}>` }];
    }
    const line = state.doc.lineAt(close.from);
    if (state.sliceDoc(line.from, close.from).trim()) return [{ from: close.from, insert: xml }];
    return [{ from: line.from, insert: `${indent}${xml}\n` }];
  }
  const left = Object.keys({ ...elementInfo(state, el).attrs, ...attrs }).filter((k) => attrs?.[k] !== null);
  if (!attrs || (!left.length && !el.getChildren('Element').length)) return [removal(state, el.from, el.to)];
  const tag = el.getChild('OpenTag') || el.getChild('SelfClosingTag');
  const gone = tag.getChildren('Attribute').filter((a) => attrs[state.sliceDoc(a.from, a.to).split(/[\s=]/)[0]] === null);
  return [
    ...given.map(([k, v]) => attributeChange(state, el, k, v)),
    ...gone.map((a) => ({ from: a.prevSibling.to, to: a.to })),
  ];
}

const findJoint = (state, name) => childElement(childElement(fullTree(state).topNode, 'robot', state), 'joint', state, name);

const indentAt = (state, pos) => state.doc.lineAt(pos).text.match(/^\s*/)[0];

/** The edit that gives an element's attribute a value, adding the attribute if it isn't there. */
function attributeChange(state, el, name, value) {
  const tag = el.getChild('OpenTag') || el.getChild('SelfClosingTag');
  const attr = tag.getChildren('Attribute').find((a) => state.sliceDoc(a.from, a.to).split(/[\s=]/)[0] === name);
  const old = attr?.getChild('AttributeValue');
  if (old) return { from: old.from, to: old.to, insert: `"${value}"` };
  return { from: (tag.getChildren('Attribute').at(-1) || tag.getChild('TagName')).to, insert: ` ${name}="${value}"` };
}

const sameTarget = (a, b) => (!a && !b) || (a && b && a.kind === b.kind && a.name === b.name && a.link === b.link && a.index === b.index);

/** Clicking in the code calls onName with the file name there, or ''. */
export const clickedName = (onName) => EditorView.domEventHandlers({ click(e, view) {
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
  const line = pos !== null && view.state.doc.lineAt(pos);
  onName(line ? nameAt(line.text, pos - line.from) : '');
} });

/** Suggests files in <mesh filename=""> and <texture filename="">. names(tag, typed) gives them, as they'd be written. */
const suggestFiles = (names) => xmlLanguage.data.of({ async autocomplete(context) {
  const { state, pos } = context;
  const node = syntaxTree(state).resolveInner(pos, -1);
  if (node.name !== 'AttributeValue' || node.parent.name !== 'Attribute' || node.from === pos) return null;
  const quoted = state.sliceDoc(node.from, node.to);
  const closed = /^(["'])[^"'<>\n]*\1$/.test(quoted);
  if ((closed && pos === node.to) || !/^filename\s*=/.test(state.sliceDoc(node.parent.from, node.from))) return null;
  const tag = elementInfo(state, node.parent.parent.parent)?.tag;
  if (tag !== 'mesh' && tag !== 'texture') return null;
  const from = node.from + 1;
  const to = closed ? node.to - 1 : pos;
  const whole = state.sliceDoc(from, to);
  let list = await names(tag, state.sliceDoc(from, pos));
  if (list.length <= 1 && (!list.length || list[0] === whole)) { // it's there already: the others, if asked for
    if (!context.explicit) return null;
    list = await names(tag, '');
  }
  const options = list.map((name) => {
    const at = name.lastIndexOf('/') + 1;
    return { label: name.slice(at), detail: name.slice(0, at), apply: name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;') };
  });
  return { from, to, options, filter: false };
} });

/**
 * colors: what colorFields gives, for the colors in the code.
 * The URDF editor. One EditorView; each robot keeps its own EditorState (so undo history
 * survives switching between robots) created with `createState`.
 */
export function createEditor(parent, { doc = '', onChange, onCursor = () => {}, onProblem = () => {}, onName = () => {}, fileNames = () => [], colors = [], dark = false }) {
  let flashTimer = null;
  let cursorTimer = null;
  let silent = false; // swapping documents shouldn't count as an edit
  let lastTarget = null;
  const theme = new Compartment();
  const readOnly = new Compartment();
  let isDark = dark;

  const reportCursor = (state, force = false) => {
    const tgt = targetAt(state, state.selection.main.head);
    if (!force && sameTarget(tgt, lastTarget)) {
      // Same element; its range may have moved, keep the band in sync.
      if (tgt && lastTarget && (tgt.from !== lastTarget.from || tgt.to !== lastTarget.to)) {
        lastTarget = tgt;
        view.dispatch({ effects: focusEffect.of(tgt) });
      }
      return;
    }
    lastTarget = tgt;
    view.dispatch({ effects: focusEffect.of(tgt) });
    onCursor(tgt);
  };

  const extensions = () => [
    basicSetup,
    keymap.of([indentWithTab]),
    indentUnit.of('  '),
    xml({ elements: URDF_ELEMENTS }),
    suggestFiles(fileNames),
    theme.of(themeFor(isDark)),
    readOnly.of([]),
    lintGutter(),
    flashField,
    focusField,
    partsField,
    unitFields,
    clickedName(onName),
    colors,
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !silent) onChange(u.state.doc.toString());
      if (silent) return;
      if (u.selectionSet || u.docChanged) {
        // The syntax tree may still be parsing: settle for a moment before resolving.
        clearTimeout(cursorTimer);
        cursorTimer = setTimeout(() => reportCursor(view.state), u.docChanged ? 120 : 30);
      }
    }),
  ];

  const createState = (text) => EditorState.create({ doc: text, extensions: extensions() });
  /** A state saved with `saveState`, undo history included, but with `text` if that changed since: undoing goes back to it. */
  const restoreState = (saved, text) => {
    try {
      const state = EditorState.fromJSON(saved, { extensions: extensions() }, { history: historyField });
      if (state.doc.toString() === text) return state;
      return state.update({ changes: { from: 0, to: state.doc.length, insert: text }, annotations: isolateHistory.of('full') }).state;
    } catch {
      return createState(text); // saved by another version
    }
  };
  const saveState = (state) => state.toJSON({ history: historyField });
  const view = new EditorView({ parent, state: createState(doc) });

  /** An edit from outside the code: a step of its own to undo, whatever was typed just before. */
  const change = (changes) => view.dispatch({ changes, annotations: isolateHistory.of('full'), userEvent: 'input' });

  view.dom.addEventListener('unit-change', (e) => change([e.detail]));
  view.dom.addEventListener('unit-problem', (e) => onProblem(e.detail));

  /** Scroll to a line and light it up for a moment. */
  const flashLine = (pos, selection) => {
    view.dispatch({ ...(selection && { selection }), effects: [EditorView.scrollIntoView(pos, { y: 'center' }), flashEffect.of(view.state.doc.lineAt(pos).from)] });
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => view.dispatch({ effects: flashEffect.of(null) }), 1200);
  };

  const api = {
    view,
    createState,
    restoreState,
    saveState,
    getText: () => view.state.doc.toString(),
    /** A "3ft" that's still being typed becomes a number too. */
    settle: () => settleUnits(view),
    /** Swap in another robot's document (keeps its undo history). */
    setState(state, { readOnly: ro = false } = {}) {
      silent = true;
      view.setState(state);
      view.dispatch({ effects: [theme.reconfigure(themeFor(isDark)), readOnly.reconfigure(ro ? [EditorState.readOnly.of(true)] : [])] });
      silent = false;
      lastTarget = undefined;
      reportCursor(view.state, true);
    },
    setReadOnly(ro) {
      view.dispatch({ effects: readOnly.reconfigure(ro ? [EditorState.readOnly.of(true)] : []) });
    },
    /** Replace the whole document (e.g. reloaded from disk) without losing undo history. */
    setText(text, { silentChange = true } = {}) {
      if (text === view.state.doc.toString()) return;
      silent = silentChange;
      const head = Math.min(view.state.selection.main.head, text.length);
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: head } });
      silent = false;
    },
    setDark(on) {
      isDark = on;
      view.dispatch({ effects: theme.reconfigure(themeFor(on)) });
    },
    setDiagnostics(diags) {
      const len = view.state.doc.length;
      const clean = diags.map((d) => ({
        from: Math.min(d.from, len),
        to: Math.min(Math.max(d.to, d.from), len),
        severity: d.severity,
        message: d.message,
      }));
      view.dispatch(setDiagnostics(view.state, clean));
    },
    /** An element's attributes as written, or null. path: see findElement */
    attributes: (path) => {
      const el = findElement(view.state, path);
      return el ? elementInfo(view.state, el).attrs : null;
    },
    /** Every <material>, at the top or in a visual: { path, name, rgba?, texture?, link?, index?, from }. */
    materials() {
      const { state } = view;
      const kids = (el, tag) => (el?.getChildren('Element') || []).map((c) => elementInfo(state, c)).filter((c) => c?.tag === tag);
      const place = (m, path, more) => ({
        path, name: m.attrs.name, rgba: kids(m.node, 'color')[0]?.attrs.rgba, texture: kids(m.node, 'texture')[0]?.attrs.filename, from: m.node.from, ...more,
      });
      const robot = childElement(fullTree(state).topNode, 'robot', state);
      return [
        ...kids(robot, 'material').map((m, index) => place(m, [{ tag: 'material', index }])),
        ...kids(robot, 'link').flatMap((l) => kids(l.node, 'visual').flatMap((v, index) => kids(v.node, 'material').slice(0, 1)
          .map((m) => place(m, [{ tag: 'link', name: l.attrs.name }, { tag: 'visual', index }, { tag: 'material' }], { link: l.attrs.name, index })))),
      ];
    },
    /** Give a visual another material ('' for none). One that's defined there and used elsewhere stays, at the end of the robot. */
    setMaterial(link, index, name) {
      const all = api.materials();
      const old = all.find((m) => m.link === link && m.index === index);
      const path = [{ tag: 'link', name: link }, { tag: 'visual', index }, { tag: 'material' }];
      if (!old) return api.edit([{ path, attrs: { name } }]);
      const { state } = view;
      const el = findElement(state, path);
      const changes = [name ? { from: el.from, to: el.to, insert: `<material name="${name}"/>` } : removal(state, el.from, el.to)];
      const same = all.filter((m) => m !== old && m.name === old.name);
      if (old.name && (old.rgba ?? old.texture) !== undefined && same.length && same.every((m) => (m.rgba ?? m.texture) === undefined)) {
        const end = findElement(state, []).getChild('CloseTag');
        changes.push({ from: end.from, insert: `  ${state.sliceDoc(el.from, el.to)}\n` });
      }
      change(changes);
      flashLine(Math.min(changes[0].from, view.state.doc.length));
      return true;
    },
    /** Give all these places ([{ path, link? }], see materials) one material, defined once. groups: [{ name, rgba, places }]. One step to undo. */
    combineMaterials(groups) {
      const { state } = view;
      const changes = [];
      let added = '';
      for (const { name, rgba, places } of groups) {
        const own = places.find((p) => !p.link && p.name === name && p.rgba !== undefined);
        for (const p of places) {
          if (p === own) continue;
          const el = findElement(state, p.path);
          changes.push(p.link ? { from: el.from, to: el.to, insert: `<material name="${name}"/>` } : removal(state, el.from, el.to));
        }
        if (!own) added += `  <material name="${name}">\n    <color rgba="${rgba}"/>\n  </material>\n`;
      }
      if (added) changes.push({ from: findElement(state, []).getChild('CloseTag').from, insert: added });
      change(changes);
      return true;
    },
    /** Change elements' attributes ([{ path, attrs }], see elementChanges), as one step to undo, and show where. */
    edit(edits) {
      const changes = edits.flatMap((x) => elementChanges(view.state, x));
      if (!changes.length) return false;
      change(changes);
      flashLine(Math.min(changes[0].from, view.state.doc.length));
      return true;
    },
    /** Write a joint's lower or upper limit in the code. False if it has no <limit>. */
    setJointLimit(joint, side, value) {
      const limit = childElement(findJoint(view.state, joint), 'limit', view.state);
      if (limit) change([attributeChange(view.state, limit, side, value)]);
      return !!limit;
    },
    /** Put a joint on another parent link, at `origin` ({xyz, rpy}, as text) if that's given. One step to undo. */
    setJointParent(joint, parent, origin) {
      const { state } = view;
      const el = findJoint(state, joint);
      const parentEl = childElement(el, 'parent', state);
      if (!parentEl) return false;
      const changes = [attributeChange(state, parentEl, 'link', parent)];
      const originEl = childElement(el, 'origin', state);
      if (origin && originEl) changes.push(...['xyz', 'rpy'].map((name) => attributeChange(state, originEl, name, origin[name])));
      else if (origin) changes.push({ from: parentEl.from, insert: `<origin xyz="${origin.xyz}" rpy="${origin.rpy}"/>\n${indentAt(state, parentEl.from)}` });
      change(changes);
      return true;
    },
    /** Replace everything, as one step to undo. */
    replaceAll: (text) => change([{ from: 0, to: view.state.doc.length, insert: text }]),
    /** Add elements at the end of the robot. */
    append(xml) {
      const { state } = view;
      const end = fullTree(state).topNode.getChildren('Element').find((c) => elementInfo(state, c)?.tag === 'robot')?.getChild('CloseTag');
      if (!end) return false;
      const line = state.doc.lineAt(end.from);
      const alone = !state.sliceDoc(line.from, end.from).trim();
      change([{ from: alone ? line.from : end.from, insert: `${alone ? '' : '\n'}${xml}\n` }]);
      return true;
    },
    undo: () => undo(view),
    redo: () => redo(view),
    undoDepth: () => undoDepth(view.state),
    canRedo: () => redoDepth(view.state) > 0,
    /** Color each link's block (Map of link name -> CSS color), or null for none. */
    setPartColors(colors) {
      view.dispatch({ effects: partsEffect.of(colors ? partLines(view.state, colors) : []) });
    },
    /** Go to an element, or as far down `path` as there is, and to one of its attributes (`part`: which of its numbers). */
    revealAt(path, attr, part) {
      const { state } = view;
      const depth = path.map((_, i) => i + 1).findLast((n) => findElement(state, path.slice(0, n)));
      if (!depth) return;
      const el = findElement(state, path.slice(0, depth));
      const tag = el.getChild('OpenTag') || el.getChild('SelfClosingTag');
      const value = depth === path.length && tag.getChildren('Attribute').find((a) => state.sliceDoc(a.from, a.to).split(/[\s=]/)[0] === attr)?.getChild('AttributeValue');
      if (!value) return api.reveal(el.from + 1, tag.getChild('TagName').to);
      const text = state.sliceDoc(value.from + 1, value.to - 1);
      const word = part === undefined ? null : [...text.matchAll(/\S+/g)][part];
      const from = value.from + 1 + (word?.index ?? 0);
      api.reveal(from, from + (word?.[0] ?? text).length);
    },
    /** The units changed. */
    refreshUnits: () => redrawFields(view),
    openDiagnostics: () => openLintPanel(view),
    /** What the cursor is on right now. */
    target: () => targetAt(view.state, view.state.selection.main.head),
    clearFocus() {
      lastTarget = null;
      view.dispatch({ effects: focusEffect.of(null) });
    },
    /** Scroll to a place and flash its line. The cursor stays where it is. */
    show: (pos) => flashLine(Math.min(pos, view.state.doc.length)),
    /** Select a range, scroll it to the middle and flash its line. */
    reveal(from, to) {
      const len = view.state.doc.length;
      from = Math.min(from, len);
      to = Math.min(to, len);
      flashLine(from, { anchor: from, head: to });
    },
  };
  return api;
}
