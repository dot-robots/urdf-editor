// The colors in the code: each rgba="…" has the color it says behind it. With the cursor in one there's a button over it that
// opens a picker, which also lists the robot's materials to take a color from.
import { isolateHistory } from '@codemirror/commands';
import { StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, showTooltip } from '@codemirror/view';
import { colorPicker } from '../app/color-picker.js';
import { esc } from '../app/dom.js';
import { matches } from './file-names.js';
import { COMMON, fromHex, toHex } from './materials.js';

/** The colors in a line of code: [{ from, to, rgba: numbers }], from and to around what's between the quotes. Three or four numbers, as in a URDF. */
export function colorsIn(line) {
  return [...line.matchAll(/\brgba\s*=\s*(["'])([^"'<>]*)\1/g)].flatMap((m) => {
    const rgba = m[2].trim().split(/\s+/).map(Number);
    const to = m.index + m[0].length - 1;
    return m[2].trim() && [3, 4].includes(rgba.length) && rgba.every(Number.isFinite) ? [{ from: to - m[2].length, to, rgba }] : [];
  });
}
/** Another color, with the opacity it had if the new one has none. */
export const withOpacity = (rgb, was) => [...rgb, ...was.slice(rgb.length)].join(' ');

/** The color at a place in the code, or null. */
function colorAt(state, pos) {
  const line = state.doc.lineAt(Math.min(pos, state.doc.length));
  const found = colorsIn(line.text).find((c) => pos >= line.from + c.from && pos <= line.from + c.to);
  return found ? { from: line.from + found.from, to: line.from + found.to, rgba: found.rgba } : null;
}

function marksIn(view) {
  const { doc, selection } = view.state;
  const marks = [];
  for (const { from, to } of view.visibleRanges) {
    for (let line = doc.lineAt(from); ; line = doc.line(line.number + 1)) {
      for (const c of colorsIn(line.text)) {
        const [a, b] = [line.from + c.from, line.from + c.to];
        const [r, g, blue] = c.rgba.map((v) => Math.min(1, Math.max(0, v)));
        const ink = 0.299 * r + 0.587 * g + 0.114 * blue > 0.55 ? '#000' : '#fff';
        const selected = selection.ranges.some((s) => !s.empty && s.from < b && s.to > a); // the color is over the selection's own
        marks.push(Decoration.mark({ class: `cm-color${selected ? ' cm-color-selected' : ''}`, attributes: { style: `--color: ${toHex(c.rgba)}; --on: ${ink}` } }).range(a, b));
      }
      if (line.to >= to || line.number === doc.lines) break;
    }
  }
  return Decoration.set(marks, true);
}
const marks = ViewPlugin.fromClass(class {
  constructor(view) {
    this.shown = marksIn(view);
  }

  update(u) {
    if (u.docChanged || u.viewportChanged || u.selectionSet) this.shown = marksIn(u.view);
  }
}, { decorations: (p) => p.shown });

const ICON = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3.500l4.500 4.500M9.200 4.700L3 11v2h2l6.300-6.200M10 5.500l1.700-2.200a1.600 1.600 0 0 1 2.200 2.200L11.500 7.300"/></svg>';

/** materials(): [{ name, note, rgba }], those to take a color from. onPreview(pos, hex): while one is being chosen for the color at pos; hex null: it's the same again */
export function colorFields({ materials, onPreview = () => {} }) {
  let popup = null; // { el, view, from, hex, fill }

  function open(view) {
    const color = colorAt(view.state, view.state.selection.main.head);
    if (!color) return;
    popup?.el.remove();
    const el = document.createElement('div');
    el.className = 'color-popup';
    el.popover = 'auto'; // closes with Esc or a click beside it
    el.tabIndex = -1;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Color');
    el.innerHTML = `<div class="param picker-row"><div class="color-picker"></div></div>
      <input type="search" class="filter" placeholder="Search materials…" aria-label="Search materials" autocomplete="off" spellcheck="false" />
      <div class="color-materials"></div>`;
    const [search, list] = [el.querySelector('.filter'), el.querySelector('.color-materials')];
    let known = [];
    const now = () => colorAt(view.state, popup.from);

    const set = (text) => {
      const { from, to } = now();
      if (view.state.sliceDoc(from, to) === text) return onPreview(from, null);
      return view.dispatch({ changes: { from, to, insert: text }, annotations: isolateHistory.of('full'), userEvent: 'input' });
    };
    const rows = () => {
      const { rgba } = now();
      list.innerHTML = known.map((m, i) => (matches(`${m.name} ${m.note} ${toHex(m.rgba)}`, search.value.trim()) ? `<button type="button" data-material="${i}" aria-pressed="${withOpacity(m.rgba, rgba) === rgba.join(' ')}" title="Use this color">
        <i style="background: ${toHex(m.rgba)}"></i><span>${esc(m.name || 'No name')}<small>${esc(m.note)}</small></span></button>` : '')).join('') || `<p>${known.length ? 'No materials match.' : 'No materials with a color yet.'}</p>`;
    };
    const fill = () => {
      popup.hex = toHex(now().rgba);
      colorPicker(el.querySelector('.color-picker'), popup.hex, {
        swatches: COMMON.map((hex) => ({ hex })),
        onInput: (hex) => onPreview(popup.from, hex),
        onChange(hex) {
          const { rgba } = now();
          popup.hex = hex;
          if (hex === toHex(rgba)) onPreview(popup.from, null);
          else set(withOpacity(fromHex(hex), rgba));
        },
      });
    };
    search.addEventListener('input', rows);
    list.addEventListener('click', (e) => {
      const { material } = e.target.closest('[data-material]')?.dataset || {};
      if (material) set(withOpacity(known[material].rgba, now().rgba));
    });
    el.addEventListener('keydown', (e) => e.key === 'Escape' && e.stopPropagation()); // only closes this
    el.addEventListener('toggle', (e) => {
      if (e.newState === 'open') return;
      if (popup?.el === el) popup = null;
      el.remove();
    });

    popup = { el, view, from: color.from, fill, rows };
    known = materials();
    fill();
    rows();
    document.body.append(el);
    el.showPopover();
    const at = view.coordsAtPos(color.from) || view.dom.getBoundingClientRect();
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    const below = at.bottom + 6 + h <= innerHeight - 8; // or else beside it, so the color stays in view
    const left = below ? at.left : (view.coordsAtPos(color.to) || at).right + 16;
    el.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(at.bottom + 6, innerHeight - h - 8))}px`;
    el.focus();
  }

  const create = (view) => {
    const dom = document.createElement('button');
    dom.type = 'button';
    dom.className = 'cm-color-button';
    dom.innerHTML = ICON;
    dom.title = 'Pick a color, or take a material’s';
    dom.setAttribute('aria-label', 'Pick a color');
    dom.onmousedown = (e) => e.preventDefault(); // the cursor stays
    dom.onclick = () => open(view);
    return { dom };
  };
  const tooltipFor = (state) => {
    const color = !state.readOnly && colorAt(state, state.selection.main.head);
    return color ? { pos: color.from, above: true, create } : null;
  };
  const button = StateField.define({
    create: tooltipFor,
    update(old, tr) {
      if (!tr.docChanged && !tr.selection && !tr.reconfigured) return old;
      const next = tooltipFor(tr.state);
      return next && old?.pos === next.pos ? old : next;
    },
    provide: (f) => showTooltip.from(f),
  });

  /** The popup follows its color while the code changes, and goes with it. */
  const follow = ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
    }

    update(u) {
      if (popup?.view !== u.view || !u.docChanged) return;
      popup.from = u.changes.mapPos(popup.from, -1);
      const color = colorAt(u.state, popup.from);
      if (!color) return void popup.el.hidePopover();
      if (toHex(color.rgba) !== popup.hex) popup.fill();
      popup.rows();
    }

    destroy() {
      if (popup?.view === this.view) popup.el.hidePopover();
    }
  });
  return [marks, button, follow];
}
