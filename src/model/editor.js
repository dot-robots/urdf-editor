import { EditorView, basicSetup } from 'codemirror';
import { keymap, Decoration } from '@codemirror/view';
import { EditorState, StateEffect, StateField, Compartment } from '@codemirror/state';
import { indentWithTab } from '@codemirror/commands';
import { xml } from '@codemirror/lang-xml';
import { HighlightStyle, syntaxHighlighting, indentUnit, syntaxTree } from '@codemirror/language';
import { lintGutter, setDiagnostics, openLintPanel } from '@codemirror/lint';
import { tags as t } from '@lezer/highlight';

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
]);

const common = {
  '&': { height: '100%', fontSize: '13px' },
  '.cm-scroller': { fontFamily: MONO, lineHeight: '1.55' },
  '&.cm-focused .cm-cursor': { borderLeftColor: '#c73737', borderLeftWidth: '2px' },
  '.cm-tooltip': { borderRadius: '10px', overflow: 'hidden' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#c73737', color: '#fff' },
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #c73737' },
  '.cm-focus-element': { backgroundColor: 'rgba(199, 55, 55, 0.045)' },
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

const themeFor = (dark) => [dark ? darkTheme : lightTheme, syntaxHighlighting(dark ? darkHighlight : lightHighlight)];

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

const sameTarget = (a, b) => (!a && !b) || (a && b && a.kind === b.kind && a.name === b.name && a.link === b.link && a.index === b.index);

/**
 * The URDF editor. One EditorView; each robot keeps its own EditorState (so undo history
 * survives switching between robots) created with `createState`.
 */
export function createEditor(parent, { doc = '', onChange, onCursor = () => {}, dark = false }) {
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
    theme.of(themeFor(isDark)),
    readOnly.of([]),
    lintGutter(),
    flashField,
    focusField,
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
  const view = new EditorView({ parent, state: createState(doc) });

  const api = {
    view,
    createState,
    getText: () => view.state.doc.toString(),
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
    openDiagnostics: () => openLintPanel(view),
    /** What the cursor is on right now. */
    target: () => targetAt(view.state, view.state.selection.main.head),
    clearFocus() {
      lastTarget = null;
      view.dispatch({ effects: focusEffect.of(null) });
    },
    /** Select a range, scroll it to the middle and flash its line. */
    reveal(from, to) {
      const len = view.state.doc.length;
      from = Math.min(from, len);
      to = Math.min(to, len);
      const line = view.state.doc.lineAt(from);
      view.dispatch({
        selection: { anchor: from, head: to },
        effects: [EditorView.scrollIntoView(from, { y: 'center' }), flashEffect.of(line.from)],
      });
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => view.dispatch({ effects: flashEffect.of(null) }), 1200);
    },
  };
  return api;
}
