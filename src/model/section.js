// The section view: any number of cuts through the robot, in a list on their card.
import { SectionView } from '../../vendor/3dview/engine.js';
import { $ } from '../app/dom.js';

export const nameOf = ({ axis }) => (typeof axis === 'string' ? `Across ${axis.toUpperCase()}` : 'Along a face');

/** format(meters): text. scale(): units in a meter, for the field. unitName(). parse(text): meters. onOpen(): before the card opens. onChange(): cuts were switched on or off */
export function setupSection({ viewer, robots, settings, saveSettings, toast, format, scale, unitName, parse, onOpen }) {
  const [card, button, list, field] = ['sectionCard', 'sectionBtn', 'sectionList', 'sectionAt'].map($);
  let cuts = []; // { id, axis, at, flip, on }
  let chosen = null; // the id of the one that's being changed
  let next = 1;
  const view = new SectionView(viewer, {
    format,
    onChange({ id, ...at }) {
      const cut = cuts.find((c) => c.id === id);
      if (!cut) return;
      Object.assign(cut, at);
      chosen = id;
      render();
    },
  });
  const current = () => cuts.find((c) => c.id === chosen);

  function render() {
    const cut = current();
    list.innerHTML = cuts.map((c) => `<div class="section-row ${c === cut ? 'current' : ''}" data-id="${c.id}"><label class="check"><input type="checkbox" ${c.on ? 'checked' : ''} aria-label="Cut ${c.id} on" /><span class="checkbox"></span></label>
      <button type="button" data-do="choose" aria-pressed="${c === cut}" title="Change this one">${nameOf(c)} <small>at ${format(c.at)}</small></button><button type="button" data-do="delete" title="Delete this cut" aria-label="Delete cut ${c.id}">✕</button></div>`).join('') || '<p>No cuts.</p>';
    $('sectionEdit').hidden = !cut;
    button.setAttribute('aria-pressed', cuts.some((c) => c.on)); // also while the card is closed
    if (!cut) return;
    for (const b of $('sectionAxis').children) b.classList.toggle('active', b.dataset.axis === cut.axis);
    if (document.activeElement !== field) field.value = +(cut.at * scale()).toFixed(scale() > 100 ? 2 : 5) || 0;
    $('sectionUnit').textContent = unitName();
  }
  function apply() {
    view.active = card.hidden || !current()?.on ? null : chosen; // its plane can be dragged only while the card is open
    view.setAll(cuts);
    viewer.redraw();
    render();
  }
  const middle = (axis) => {
    const [lo, hi] = view.range(axis);
    return (lo + hi) / 2;
  };
  function add() {
    const axis = ['x', 'y', 'z'].find((a) => !cuts.some((c) => c.axis === a)) || 'x';
    chosen = next++;
    cuts.push({ id: chosen, axis, at: middle(axis), flip: false, on: true });
    apply();
  }
  function open(on) {
    if (card.hidden !== on) return;
    if (on) onOpen();
    card.hidden = !on;
    button.setAttribute('aria-expanded', on);
    if (on && !cuts.length) add();
    else apply();
  }
  function off() {
    for (const c of cuts) c.on = false;
    card.hidden = true;
    button.setAttribute('aria-expanded', false);
    apply();
  }

  button.addEventListener('click', () => open(card.hidden));
  button.addEventListener('dblclick', off); // the two clicks opened and closed the card
  $('sectionAdd').addEventListener('click', add);
  $('sectionOff').addEventListener('click', off);
  list.addEventListener('click', ({ target }) => {
    const what = target.closest('[data-do]')?.dataset.do;
    if (!what) return;
    const id = Number(target.closest('[data-id]').dataset.id);
    if (what === 'delete') cuts = cuts.filter((c) => c.id !== id);
    if (what === 'choose') chosen = id;
    else if (chosen === id) chosen = cuts.at(-1)?.id ?? null;
    apply();
    list.querySelector('.current [data-do=choose]')?.focus(); // the list is new
  });
  list.addEventListener('change', ({ target }) => {
    const id = Number(target.closest('[data-id]').dataset.id);
    cuts.find((c) => c.id === id).on = target.checked;
    if (target.checked) chosen = id;
    apply();
    list.querySelector(`[data-id="${id}"] input`).focus();
  });
  $('sectionAxis').addEventListener('click', ({ target }) => {
    const { axis } = target.dataset;
    if (!axis) return;
    Object.assign(current(), { axis, at: middle(axis) });
    apply();
  });
  field.addEventListener('change', () => {
    try {
      if (field.value.trim()) current().at = parse(field.value);
    } catch (err) {
      toast(err.message, true);
    }
    field.blur(); // so that it's written as it was understood
    apply();
  });
  $('sectionFlip').addEventListener('click', () => {
    current().flip = !current().flip;
    apply();
  });
  for (const [id, key, prop] of [['sectionSolid', 'sectionSolid', 'solid'], ['sectionColors', 'sectionColors', 'partColors']]) {
    $(id).checked = view[prop] = settings[key];
    $(id).addEventListener('change', (e) => {
      settings[key] = view[prop] = e.target.checked;
      saveSettings();
      viewer.redraw();
    });
  }
  robots.addEventListener('meshes', () => view.refresh());
  robots.addEventListener('active', () => { // another robot, of another size
    cuts = [];
    chosen = null;
    open(false);
    apply();
  });

  return { view, open, off, render, get on() { return cuts.some((c) => c.on) || !card.hidden; } };
}
