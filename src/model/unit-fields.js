// The units in the code. Shown as it is in the file, every number has its unit after it. In other units there's a field over
// each value: the code under it stays standard URDF, and that is what's saved, downloaded, copied and undone.
// Without units in the code (units.inCode) it's plain text, as in the file.
import { isolateHistory } from '@codemirror/commands';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { Prec, StateEffect } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap } from '@codemirror/view';
import { URDF_UNITS, fromUnits, kindOf, retyped, shown, unitOf, units } from './units.js';

const refresh = StateEffect.define();
/** The units changed. */
export const redrawFields = (view) => view.dispatch({ effects: refresh.of(null) });

const inShown = (kind, raw) => raw.trim().split(/\s+/).map((n) => shown(kind, n)).join(' ');

class Field extends WidgetType {
  constructor(kind, raw, readOnly) {
    super();
    Object.assign(this, { kind, raw, readOnly, text: inShown(kind, raw), unit: unitOf(kind).name });
  }

  eq(o) {
    return o.kind === this.kind && o.raw === this.raw && o.unit === this.unit && o.readOnly === this.readOnly;
  }

  ignoreEvent() {
    return true; // the field's own
  }

  toDOM(view) {
    const el = document.createElement('span');
    el.className = 'cm-unit';
    el.title = this.raw ? `In the file: ${this.raw}` : '';
    const input = document.createElement('input');
    const fit = () => (input.style.width = `${Math.max(1, input.value.length)}ch`);
    Object.assign(input, { type: 'text', value: this.text, disabled: this.readOnly, spellcheck: false, autocomplete: 'off' });
    input.setAttribute('aria-label', `In ${this.unit === '°' ? 'degrees' : this.unit}`);
    fit();
    el.append(input, Object.assign(document.createElement('i'), { textContent: this.unit }));
    input.addEventListener('input', fit);
    // The cursor goes along, so the 3D view and the Edit tab show this part.
    input.addEventListener('focus', () => view.dispatch({ selection: { anchor: view.posAtDOM(el) } }));
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') input.value = this.text;
      view.focus(); // which is a change too, if it was
    });
    input.addEventListener('blur', () => {
      if (input.value === this.text || !el.isConnected) return;
      const value = retyped(this.kind, this.raw, input.value);
      if (value === null || value === this.raw) {
        const typed = input.value;
        input.value = this.text;
        fit();
        if (value === null) el.dispatchEvent(new CustomEvent('unit-problem', { bubbles: true, detail: `"${typed}" doesn't fit there. It takes as many numbers as there were, and units of the same kind.` }));
        return;
      }
      const from = view.posAtDOM(el);
      el.dispatchEvent(new CustomEvent('unit-change', { bubbles: true, detail: { from, to: from + this.raw.length, insert: value } }));
    });
    return el;
  }
}

class Unit extends WidgetType {
  constructor(name) {
    super();
    this.name = name;
  }

  eq(o) {
    return o.name === this.name;
  }

  toDOM() {
    return Object.assign(document.createElement('i'), { className: 'cm-unit-name', textContent: this.name });
  }
}

const tagName = (state, element) => {
  const name = (element.getChild('OpenTag') || element.getChild('SelfClosingTag'))?.getChild('TagName');
  return name ? state.sliceDoc(name.from, name.to) : '';
};
const attribute = (state, element, wanted) => {
  for (const a of (element.getChild('OpenTag') || element.getChild('SelfClosingTag')).getChildren('Attribute')) {
    const [name, value] = [a.getChild('AttributeName'), a.getChild('AttributeValue')];
    if (value && state.sliceDoc(name.from, name.to) === wanted) return state.sliceDoc(value.from + 1, value.to - 1);
  }
  return undefined;
};

/** What kind of number a value in the code is, or undefined. */
function kindAt(state, node) {
  const path = [];
  let joint;
  for (let el = node.parent.parent.parent; el; el = el.parent) {
    if (el.name !== 'Element') continue;
    path.push(tagName(state, el));
    if (path.at(-1) === 'joint') joint = attribute(state, el, 'type');
  }
  const attr = node.parent.getChild('AttributeName');
  return attr && kindOf(path, state.sliceDoc(attr.from, attr.to), joint);
}

/** What's between the quotes of an attribute, or null: it isn't closed yet. */
function rawIn(state, { name, node }) {
  if (name !== 'AttributeValue' || node.parent.name !== 'Attribute') return null;
  const quoted = state.sliceDoc(node.from, node.to);
  return /^(["'])[^"'\n]*\1$/.test(quoted) ? quoted.slice(1, -1) : null;
}
const isNumbers = (raw) => raw.trim().split(/\s+/).every((n) => Number.isFinite(Number(n)));

function fieldsIn(view) {
  const { state } = view;
  const fields = [];
  const marks = [];
  if (!units.inCode) return { fields: Decoration.none, shown: Decoration.none };
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({ from, to, enter(ref) {
      const { node } = ref;
      const raw = rawIn(state, ref);
      if (raw === null || !isNumbers(raw)) return;
      const kind = kindAt(state, node);
      if (!kind) return;
      if (!units.code || unitOf(kind).size === 1) {
        if (raw) marks.push(Decoration.mark({ class: 'cm-unit' }).range(node.from + 1, node.to - 1));
        marks.push(Decoration.widget({ widget: new Unit(URDF_UNITS[kind]), side: 1 }).range(node.to - 1));
        return;
      }
      const widget = new Field(kind, raw, state.readOnly);
      fields.push(raw ? Decoration.replace({ widget }).range(node.from + 1, node.to - 1) : Decoration.widget({ widget, side: 1 }).range(node.from + 1));
    } });
  }
  return { fields: Decoration.set(fields, true), shown: Decoration.set([...fields, ...marks], true) };
}

const plugin = ViewPlugin.fromClass(class {
  constructor(view) {
    Object.assign(this, fieldsIn(view));
  }

  update(u) {
    if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state) || u.startState.readOnly !== u.state.readOnly
      || u.transactions.some((t) => t.effects.some((e) => e.is(refresh)))) Object.assign(this, fieldsIn(u.view));
  }
}, {
  decorations: (p) => p.shown,
  provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.fields || Decoration.none),
});

/** Goes to the field that starts or ends at the cursor, if there is one: under it are other numbers than the ones shown. */
function enter(view, { typed = '', back = true, ahead = true } = {}) {
  const { from, to, head } = view.state.selection.main;
  if (from !== to) return false;
  let at = null;
  view.plugin(plugin)?.fields.between(head, head, (a, b) => {
    if (a === b || (back && b === head) || (ahead && a === head)) at = a;
  });
  const el = at !== null && [...view.contentDOM.querySelectorAll('.cm-unit')].find((o) => view.posAtDOM(o) === at);
  if (!el || el.firstChild.disabled) return false;
  const input = el.firstChild;
  const end = head > at || !input.value;
  input.focus();
  input.setSelectionRange(end ? input.value.length : 0, end ? input.value.length : 0);
  if (typed) {
    input.setRangeText(typed, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input'));
  }
  return true;
}

/** "3ft", or a sum, typed or pasted right in the code becomes a number in the URDF's units as soon as the cursor is out of it. */
const typedUnits = ViewPlugin.fromClass(class {
  constructor(view) {
    Object.assign(this, { view, edited: null }); // edited: { from, to }, where was typed since
  }

  update(u) {
    for (const tr of u.transactions) {
      if (!tr.docChanged) continue;
      if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) this.edited = null; // that brings back what was typed
      else if (this.edited) this.edited = { from: tr.changes.mapPos(this.edited.from, -1), to: tr.changes.mapPos(this.edited.to, 1) };
      if (!['input', 'delete'].some((e) => tr.isUserEvent(e))) continue;
      tr.changes.iterChangedRanges((_, __, from, to) => {
        this.edited = { from: Math.min(from, this.edited?.from ?? from), to: Math.max(to, this.edited?.to ?? to) };
      });
    }
    if (this.edited && (u.docChanged || u.selectionSet || u.focusChanged)) queueMicrotask(() => this.convert()); // not during an update
  }

  /** all: also where the cursor is. Says if anything changed. */
  convert(all = !this.view.hasFocus) {
    const { view, edited } = this;
    if (!edited || view.plugin(typedUnits) !== this || view.state.readOnly) return false;
    const { state } = view;
    const { head } = state.selection.main;
    const changes = [];
    const wrong = [];
    this.edited = null;
    ensureSyntaxTree(state, Math.min(edited.to + 1, state.doc.length), 100)?.iterate({ from: edited.from, to: edited.to, enter: (ref) => {
      const { node } = ref;
      const raw = rawIn(state, ref);
      if (raw === null || isNumbers(raw) || raw.includes('$')) return; // $: xacro
      const kind = kindAt(state, node);
      if (!kind) return;
      if (!all && head > node.from && head < node.to) return void (this.edited = { from: node.from + 1, to: node.to - 1 });
      try {
        changes.push({ from: node.from + 1, to: node.to - 1, insert: fromUnits(kind, raw, /^(xyz|rpy|size)\b/.test(state.sliceDoc(node.parent.from, node.from))) });
      } catch (err) {
        wrong.push(err.message);
      }
    } });
    if (wrong.length) view.dom.dispatchEvent(new CustomEvent('unit-problem', { detail: wrong[0] }));
    if (!changes.length) return false;
    view.dispatch({ changes, annotations: isolateHistory.of('full'), userEvent: 'units' });
    return true;
  }
});
/** Convert what's being typed now too, before the code is used. */
export const settleUnits = (view) => view.plugin(typedUnits)?.convert(true);

export const unitFields = [
  plugin,
  typedUnits,
  Prec.highest(EditorView.inputHandler.of((view, from, to, typed) => from === to && !/["'<>\n]/.test(typed) && enter(view, { typed }))),
  Prec.highest(keymap.of([
    { key: 'Enter', run: (view) => !!settleUnits(view) },
    { key: 'Backspace', run: (view) => enter(view, { ahead: false }) },
    { key: 'Delete', run: (view) => enter(view, { back: false }) },
  ])),
];
