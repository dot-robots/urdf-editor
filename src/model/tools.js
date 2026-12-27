// Measuring, aligning and the section view: their buttons and cards over the 3D view.
import { Align, Measure, SectionView } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';

const NAMES = {
  face: () => 'Face',
  edge: (p, show) => `Edge, ${show(p.length)} long`,
  corner: () => 'Corner',
  circle: (p, show) => `Centre of a circle, Ø ${show(p.radius * 2)}`,
  cylinder: (p, show) => `Axis of a cylinder, Ø ${show(p.radius * 2)}`,
  point: () => 'Point',
  frame: () => 'Frame',
  world: (p) => `World ${p.world.toUpperCase()} ${p.world.length > 1 ? 'plane' : 'axis'}`,
};

export function setupTools({ viewer, robots, settings, saveSettings, onJoints, onHome }) {
  // ---- measuring ----
  const show = (length) => {
    const v = Math.abs(length) < 5e-6 ? 0 : length; // no "-0.00"
    return settings.measureMetres ? `${v.toFixed(4)} m` : `${(v * 1000).toFixed(Math.abs(v) < 0.01 ? 2 : 1)} mm`;
  };
  let last = { picks: [], result: null };
  const measure = new Measure(viewer, {
    format: show,
    onChange(found) {
      last = found;
      render();
    },
  });

  const listPicks = (picks) => picks.map((p) => `<li>${NAMES[p.type](p, show)} <small>${esc(p.link || '')}</small></li>`).join('');
  const degrees = (angle) => `${((angle * 180) / Math.PI).toFixed(1)}°`;

  function render() {
    const { picks, result } = last;
    const { angle, distance, clicked } = result || {};
    // At an angle there's no one distance between two faces: the angle is the answer.
    $('measureTitle').textContent = clicked ? degrees(angle) : result ? show(distance) : picks.length ? 'Click the second thing' : 'Click two things to measure';
    $('measurePicks').innerHTML = listPicks(picks);
    $('measureResult').innerHTML = result ? `
      ${clicked && distance !== null ? '<p>They aren’t parallel. Between the points you clicked:</p>' : ''}
      ${distance === null ? '<p>The angle between them.</p>' : `<dl>${clicked ? `<dt>Distance</dt><dd>${show(distance)}</dd>` : ''}${result.xyz.map((v, i) => `<dt class="axis-${'xyz'[i]}">${'XYZ'[i]}</dt><dd>${show(v)}</dd>`).join('')}
      ${angle === null || clicked ? '' : `<dt>Angle</dt><dd>${degrees(angle)}</dd>`}</dl>`}` : '';
    $('measureClear').disabled = !picks.length;
    for (const b of $('measureUnit').children) b.classList.toggle('active', (b.dataset.unit === 'm') === !!settings.measureMetres);
  }

  // Measuring and aligning both take the clicks, so one at a time.
  const tools = { measure: null, align: null };
  function open(name) {
    for (const [n, tool] of Object.entries(tools)) if (n !== name) toggle(n, tool, false);
    if (name) toggle(name, tools[name], true);
  }
  function toggle(name, tool, on) {
    if ($(`${name}Card`).hidden === !on) return;
    $(`${name}Card`).hidden = !on;
    $(`${name}Btn`).setAttribute('aria-pressed', on);
    tool.setEnabled(on);
  }
  for (const name of Object.keys(tools)) {
    $(`${name}Btn`).addEventListener('click', () => open($(`${name}Card`).hidden ? name : null));
    $(`${name}World`).addEventListener('click', (e) => {
      const b = e.target.closest('[data-world]');
      if (b) tools[name].pickWorld(b.dataset.world);
    });
  }
  window.addEventListener('keydown', (e) => {
    const name = Object.keys(tools).find((n) => !$(`${n}Card`).hidden);
    if (e.key !== 'Escape' || e.target.closest?.('.cm-editor, input, select') || document.querySelector('.menu.open, dialog[open]')) return;
    if (!name) {
      if (!$('sectionCard').hidden) $('sectionBtn').click();
      return;
    }
    if (tools[name].picks.length) tools[name].clear();
    else open(null);
  });
  tools.measure = measure;

  $('measureClear').addEventListener('click', () => measure.clear());
  $('measureSnap').addEventListener('change', (e) => (measure.snap = e.target.checked));
  $('measureUnit').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    settings.measureMetres = b.dataset.unit === 'm';
    saveSettings();
    measure.key = null; // the labels too
    render();
    showSection();
  });

  // ---- aligning ----
  const align = new Align(viewer, { onMove: onJoints, onChange: renderAlign });
  tools.align = align;
  const PROBLEMS = {
    same: 'Both are on the same part, so nothing can move between them.',
    fixed: 'No joint that moves is between them, so this can’t line them up.',
    limits: 'Only past the joint limits. Widen them, or turn off Respect joint limits.',
    no: 'The joints can’t do that, at least not with the ones already lined up.',
  };
  const attempt = (result) => ($('alignNote').textContent = PROBLEMS[result] || '');
  function renderAlign({ picks, options, constraints, moved }) {
    $('alignTitle').textContent = ['Click a face, edge, hole or point', 'Now what to line it up with', 'How?'][picks.length];
    $('alignPicks').innerHTML = listPicks(picks);
    $('alignWorld').hidden = picks.length !== 1;
    if (picks.length < 2) $('alignNote').textContent = '';
    $('alignOptions').innerHTML = Object.entries(options).map(([id, name]) => `<button type="button" class="btn small" data-relation="${id}">${name}</button>`).join('');
    $('alignList').innerHTML = constraints.map((c, i) => `<div class="${c.met ? '' : 'unmet'}">
      <span><b>${c.name}</b><small>${[c.a, c.b].map((p) => `${NAMES[p.type](p, show)}${p.link ? ` · ${esc(p.link)}` : ''}`).join('<br>')}${c.met ? '' : '<br>Moved since'}</small></span>
      ${c.met ? '' : `<button type="button" class="btn small" data-again="${i}">Again</button>`}
      ${c.turnable ? `<button type="button" class="btn small" data-turn="${i}" title="The other way round">Flip</button>` : ''}
      <button type="button" class="btn small" data-remove="${i}" aria-label="Forget this one" title="Forget this one. The parts stay where they are.">×</button></div>`).join('');
    $('alignBack').disabled = !moved;
  }
  $('alignOptions').addEventListener('click', (e) => {
    const b = e.target.closest('[data-relation]');
    if (b) attempt(align.apply(b.dataset.relation));
  });
  $('alignList').addEventListener('click', (e) => {
    const { again, turn, remove } = e.target.closest('button')?.dataset || {};
    if (again) attempt(align.meet(align.constraints));
    else if (turn) attempt(align.turn(Number(turn)));
    else if (remove) align.remove(Number(remove));
  });
  $('alignBack').addEventListener('click', () => align.putBack());
  $('alignHome').addEventListener('click', onHome);

  // ---- section view ----
  const section = new SectionView(viewer, {
    format: show,
    onChange(at) {
      Object.assign(cut, at);
      showSection();
    },
  });
  const cut = { axis: 'x', at: 0, flip: false };
  const field = $('sectionAt');
  const unit = () => (settings.measureMetres ? 1 : 1000);
  function showSection() {
    for (const b of $('sectionAxis').children) b.classList.toggle('active', b.dataset.axis === cut.axis);
    field.value = +(cut.at * unit()).toFixed(settings.measureMetres ? 5 : 2) || 0;
    $('sectionUnit').textContent = settings.measureMetres ? 'm' : 'mm';
  }
  function applySection() {
    showSection();
    section.set($('sectionCard').hidden ? null : cut);
  }
  function middle() {
    const [lo, hi] = section.range(cut.axis);
    cut.at = (lo + hi) / 2;
  }
  $('sectionBtn').addEventListener('click', () => {
    const on = $('sectionCard').hidden;
    $('sectionCard').hidden = !on;
    $('sectionBtn').setAttribute('aria-pressed', on);
    if (on) middle();
    applySection();
  });
  $('sectionAxis').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    cut.axis = b.dataset.axis;
    middle();
    applySection();
  });
  field.addEventListener('change', () => {
    const at = Number(field.value.replace(',', '.'));
    if (field.value.trim() && Number.isFinite(at)) cut.at = at / unit();
    applySection();
  });
  $('sectionFlip').addEventListener('click', () => {
    cut.flip = !cut.flip;
    applySection();
  });
  robots.addEventListener('meshes', () => section.refresh());
  robots.addEventListener('active', () => {
    if (!$('alignCard').hidden) open(null); // it's about the other robot
    if ($('sectionCard').hidden) return;
    middle();
    applySection();
  });

  return { update: () => section.update(), measure, align, section };
}
