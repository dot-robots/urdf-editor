// The units in the code. Shown as it is in the file, every number has its unit after it. In other units there's a field over
// each value: the code under it stays standard URDF, and that is what's saved, downloaded, copied and undone.
import { syntaxTree } from '@codemirror/language';
import { Prec, StateEffect } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap } from '@codemirror/view';
import { URDF_UNITS, kindOf, retyped, shown, unitOf, units } from './units.js';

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
      if (value === null) {
        const typed = input.value;
        input.value = this.text;
        fit();
        return el.dispatchEvent(new CustomEvent('unit-problem', { bubbles: true, detail: typed }));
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

function fieldsIn(view) {
  const { state } = view;
  const fields = [];
  const marks = [];
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({ from, to, enter({ name, node }) {
      if (name !== 'AttributeValue' || node.parent.name !== 'Attribute') return;
      const quoted = state.sliceDoc(node.from, node.to);
      if (!/^(["'])[^"'\n]*\1$/.test(quoted)) return; // not closed yet
      const raw = quoted.slice(1, -1);
      if (raw.trim() && !raw.trim().split(/\s+/).every((n) => Number.isFinite(Number(n)))) return;
      const path = [];
      let joint;
      for (let el = node.parent.parent.parent; el; el = el.parent) {
        if (el.name !== 'Element') continue;
        path.push(tagName(state, el));
        if (path.at(-1) === 'joint') joint = attribute(state, el, 'type');
      }
      const attr = node.parent.getChild('AttributeName');
      const kind = kindOf(path, state.sliceDoc(attr.from, attr.to), joint);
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

export const unitFields = [
  plugin,
  Prec.highest(EditorView.inputHandler.of((view, from, to, typed) => from === to && !/["'<>\n]/.test(typed) && enter(view, { typed }))),
  Prec.highest(keymap.of([
    { key: 'Backspace', run: (view) => enter(view, { ahead: false }) },
    { key: 'Delete', run: (view) => enter(view, { back: false }) },
  ])),
];
