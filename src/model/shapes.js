// Show, hide or fade each visual and collision shape by itself. Only how the robot looks here: the URDF doesn't change.
import { $, esc } from '../app/dom.js';

const KINDS = { visual: 'visuals', collision: 'collisions' }; // in a link of the model
export const keyOf = ({ link, kind, index }) => `${link} ${kind} ${index}`;

/** Its opacity while it has none of its own: what the switches for the whole robot say. */
export const normalOf = (kind, display) => (kind === 'visual' ? (display.links ? display.opacity : 0) : display.collision ? 0.35 : 0);

/** The looks with other shapes shown (on) or hidden. looks: { key: opacity }, those that differ from the rest */
export function switched(looks, shapes, on, display) {
  const next = { ...looks };
  for (const shape of shapes) {
    const key = keyOf(shape);
    const normal = normalOf(shape.kind, display);
    if ((next[key] ?? normal) > 0 === on) continue;
    if (normal > 0 === on) delete next[key];
    else next[key] = on ? (shape.kind === 'visual' ? 1 : 0.35) : 0;
  }
  return next;
}

export function setupShapes({ robots, settings, viewer, onPick, onChange }) {
  const card = $('shapesCard');
  const list = $('shapeList');
  const all = () => [...(robots.active?.model?.links.values() || [])].flatMap((link) => Object.entries(KINDS).flatMap(([kind, those]) => link[those].map(({ geometry }, index, { length }) => ({
    link: link.name, kind, index, which: length > 1 ? `${kind} ${index + 1}` : kind, name: geometry?.type === 'mesh' ? geometry.filename.split('/').pop() : geometry?.type || 'nothing',
  }))));
  const opacityOf = (s) => robots.active.looks[keyOf(s)] ?? normalOf(s.kind, settings.display);
  let shown = []; // in the list
  let made = '';

  function values() {
    const n = shown.filter((s) => keyOf(s) in robots.active.looks).length;
    $('shapesCount').textContent = n ? `${n} changed` : 'show, hide or fade each one';
    $('shapesReset').disabled = !n;
    if (!card.open) return;
    [...list.querySelectorAll('.shape-row')].forEach((row, i) => {
      const v = opacityOf(shown[i]);
      const [box, slider] = row.querySelectorAll('input');
      box.checked = v > 0;
      slider.value = v;
      row.querySelector('output').textContent = v ? `${Math.round(v * 100)}%` : 'hidden';
    });
  }
  function render() {
    shown = all();
    const html = !card.open ? '' : shown.map((s, i) => `${s.link === shown[i - 1]?.link ? '' : `<button type="button" data-link="${esc(s.link)}" data-find="link" title="Click to select it"><strong>${esc(s.link)}</strong></button>`}
      <div class="shape-row" data-at="${i}"><label class="check"><input type="checkbox" aria-label="Show ${esc(s.name)}, ${s.which} of ${esc(s.link)}" /><span class="checkbox"></span><span title="${esc(s.name)}">${esc(s.name)}<small>${s.which}</small></span></label>
      <input type="range" class="dot-range" min="0" max="1" step="0.05" aria-label="Opacity of ${esc(s.name)}, ${s.which} of ${esc(s.link)}" /><output></output></div>`).join('') || '<p>No shapes in this robot.</p>';
    if (html !== made) list.innerHTML = made = html; // else a slider would be lost while it's dragged
    if (robots.active) values();
  }
  function set(looks) {
    const e = robots.active;
    e.looks = looks;
    e.view?.setShapeLooks(looks);
    viewer.hoverDirty = true;
    viewer.redraw();
    values();
    onChange();
  }
  const flip = (shapes, on) => set(switched(robots.active.looks, shapes, on, settings.display));

  card.addEventListener('toggle', render);
  list.addEventListener('input', ({ target }) => {
    const shape = shown[target.closest('[data-at]').dataset.at];
    if (target.type === 'checkbox') flip([shape], target.checked);
    else set({ ...robots.active.looks, [keyOf(shape)]: Number(target.value) });
  });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-link]');
    if (b) onPick(b.dataset.link);
  });
  card.addEventListener('click', ({ target }) => {
    const { kind, on } = target.dataset;
    if (kind) flip(shown.filter((s) => s.kind === kind), on === 'true');
  });
  $('shapesReset').addEventListener('click', () => set({}));
  // The switches for the whole robot.
  for (const id of ['showLinks', 'showCollision', 'opacity']) $(id).addEventListener('input', () => setTimeout(() => robots.active && values()));

  return { render, hide: (shape) => flip([shape], false) };
}
