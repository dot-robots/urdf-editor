// Measuring, aligning and the section view: their buttons and cards over the 3D view.
import { Align, FaceView, MaterialPick, Measure, SectionView } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';
import { onPage } from '../app/pages.js';
import { evaluate } from './expression.js';
import { angleText, decimalsOf, lengthText, onUnits, unitOf, units } from './units.js';

const NAMES = {
  face: () => 'Face',
  edge: (p, show) => `Edge, ${show(p.length)} long`,
  corner: () => 'Corner',
  circle: (p, show) => `Center of a circle, Ø ${show(p.radius * 2)}`,
  cylinder: (p, show) => `Axis of a cylinder, Ø ${show(p.radius * 2)}`,
  point: () => 'Point',
  frame: () => 'Frame',
  world: (p) => `World ${p.world.toUpperCase()} ${p.world.length > 1 ? 'plane' : 'axis'}`,
};

export function setupTools({ viewer, robots, settings, saveSettings, toast, onJoints, onHome, onEscape, onOpen, onMaterial }) {
  // ---- measuring ----
  const usual = () => units.length === 'auto'; // then the switch on the card says m or mm
  const show = (length) => {
    if (!usual()) return lengthText(length, true);
    const v = Math.abs(length) < 5e-6 ? 0 : length; // no "-0.00"
    return settings.measureMetres ? `${v.toFixed(decimalsOf('length', 4))} m` : `${(v * 1000).toFixed(decimalsOf('length', Math.abs(v) < 0.01 ? 2 : 1))} mm`;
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
  const degrees = (angle) => (units.angle === 'deg' ? angleText(angle) : `${angle.toFixed(decimalsOf('angle', 3))} rad`);

  function render() {
    const { picks, result } = last;
    const { angle, distance, clicked } = result || {};
    // At an angle there's no one distance between two faces: the angle is the answer.
    $('measureTitle').textContent = clicked ? degrees(angle) : result ? show(distance) : settings.picks.measure === 'frame' ? (picks.length ? 'Click the second frame' : 'Click two frames to measure') : picks.length ? 'Click the second thing' : 'Click two things to measure';
    const pickable = settings.picks.measure === 'frame' && viewer.robot;
    $('measureFrame').hidden = !pickable;
    if (pickable) $('measureFrame').innerHTML = `<option value="">or choose one…</option>${[...pickable.links.keys()].map((l) => `<option>${esc(l)}</option>`).join('')}`;
    $('measurePicks').innerHTML = listPicks(picks);
    $('measureResult').innerHTML = result ? `
      ${clicked && distance !== null ? '<p>They aren’t parallel. Between the points you clicked:</p>' : ''}
      ${distance === null ? '<p>The angle between them.</p>' : `<dl>${clicked ? `<dt>Distance</dt><dd>${show(distance)}</dd>` : ''}${result.xyz.map((v, i) => `<dt class="axis-${'xyz'[i]}">${'XYZ'[i]}</dt><dd>${show(v)}</dd>`).join('')}
      ${angle === null || clicked ? '' : `<dt>Angle</dt><dd>${degrees(angle)}</dd>`}</dl>`}` : '';
    $('measureClear').disabled = !picks.length;
    $('measureUnit').hidden = !usual();
    for (const b of $('measureUnit').children) b.classList.toggle('active', (b.dataset.unit === 'm') === !!settings.measureMetres);
  }

  // These all take the clicks, so one at a time.
  const tools = { measure: null, align: null, face: new FaceView(viewer, { onDone: () => open(null) }), material: new MaterialPick(viewer, { onPick: onMaterial }) };
  function open(name) {
    if (name) onOpen();
    if (name && !$('sectionCard').hidden) $('sectionBtn').click();
    for (const [n, tool] of Object.entries(tools)) if (n !== name) toggle(n, tool, false);
    if (name) toggle(name, tools[name], true);
  }
  function toggle(name, tool, on) {
    if ($(`${name}Card`).hidden === !on) return;
    $(`${name}Card`).hidden = !on;
    $(`${name}Btn`).setAttribute('aria-pressed', on);
    tool.setEnabled(on);
    if (name === 'material') onMaterial(null); // starts and leaves without an outline
  }
  for (const name of Object.keys(tools)) {
    $(`${name}Btn`).addEventListener('click', () => open($(`${name}Card`).hidden ? name : null));
    if (!$(`${name}World`)) continue;
    $(`${name}World`).addEventListener('click', (e) => {
      const b = e.target.closest('[data-world]');
      if (b) tools[name].pickWorld(b.dataset.world);
    });
    // Pointing at a button, or getting to it with Tab, lights its axis or plane up in 3D.
    for (const b of $(`${name}World`).querySelectorAll('[data-world]')) {
      for (const type of ['pointerenter', 'focus']) b.addEventListener(type, () => tools[name].pointWorld(b.dataset.world));
      for (const type of ['pointerleave', 'blur']) b.addEventListener(type, () => tools[name].pointWorld(null));
    }
  }
  window.addEventListener('keydown', (e) => {
    const name = Object.keys(tools).find((n) => !$(`${n}Card`).hidden);
    if (e.key !== 'Escape' || document.querySelector('.menu.open, dialog[open]')) return; // it closes that
    if (e.target.closest?.('.cm-editor, input:not([type=checkbox], [type=range], #sectionAt), select')) return;
    if (!name) {
      if (!$('sectionCard').hidden) $('sectionBtn').click();
      else onEscape();
      return;
    }
    if (tools[name].replacing !== null) tools[name].replace(null);
    else if (tools[name].picks.length) {
      tools[name].clear();
      if (name === 'material') onMaterial(null);
    }
    else open(null);
  }, true); // before the menus close
  tools.measure = measure;
  for (const b of document.querySelectorAll('.hud-cards .card-close')) {
    b.addEventListener('click', () => (b.parentElement.id === 'sectionCard' ? $('sectionBtn').click() : open(null)));
  }
  // ---- look from: under the corner axes, and it moves along with them ----
  const lookFrom = $('lookFrom'); // kept: it leaves the page with the axes when those are switched
  const lookOpen = (on) => {
    $('lookSides').hidden = !on;
    $('lookBtn').setAttribute('aria-expanded', on);
  };
  $('lookBtn').addEventListener('click', () => lookOpen($('lookSides').hidden));
  document.addEventListener('pointerdown', (e) => !e.target.closest?.('#lookFrom') && lookOpen(false), true);
  $('lookFrom').addEventListener('keydown', (e) => {
    e.stopPropagation(); // the arrow keys move the axes
    if (e.key !== 'Escape' || $('lookSides').hidden) return;
    lookOpen(false);
    $('lookBtn').focus();
  });
  for (const type of ['pointerdown', 'dblclick']) $('lookFrom').addEventListener(type, (e) => e.stopPropagation()); // that drags them
  function placeLook() {
    const { viewAxes } = viewer;
    const [x, y] = viewAxes ? settings.viewAxesAt : [1, 1];
    (viewAxes?.el || viewer.container).append(lookFrom);
    lookFrom.className = `look-from ${x > 0.5 ? 'to-left' : ''} ${y > 0.2 ? 'to-top' : ''} ${viewAxes ? '' : 'alone'}`;
  }
  $('lookFrom').addEventListener('click', (e) => {
    const { from } = e.target.closest('button')?.dataset || {};
    if (from) viewer.lookFrom(from.split(' ').map(Number));
  });

  $('measureClear').addEventListener('click', () => measure.clear());
  $('measureFrame').addEventListener('change', (e) => e.target.value && measure.pickFrame(e.target.value));
  $('measureUnit').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    settings.measureMetres = b.dataset.unit === 'm';
    saveSettings();
    showUnits();
  });
  const showUnits = () => {
    measure.key = align.key = null; // the labels too
    render();
    showSection();
  };
  onUnits(showUnits);

  // ---- aligning ----
  const align = new Align(viewer, { onMove: onJoints, onChange: renderAlign });
  tools.align = align;
  for (const [name, tool] of Object.entries(tools)) {
    const select = $(`${name}Pick`);
    if (!select) continue; // the Material tool always picks all the faces with it
    select.value = settings.picks[name];
    tool.setMode(settings.picks[name]);
    select.addEventListener('change', () => {
      settings.picks = { ...settings.picks, [name]: select.value };
      saveSettings();
      tool.setMode(select.value);
      tool.refresh();
      select.blur(); // so Escape is the tool's again
    });
  }
  const PROBLEMS = {
    same: 'Both are on the same part, so nothing can move between them.',
    fixed: 'No joint that moves is between them, so this can’t line them up.',
    limits: 'Only past the joint limits. Widen them, or turn off Respect joint limits.',
    no: 'The joints can’t do that, at least not with the ones already lined up.',
  };
  const attempt = (result) => ($('alignNote').textContent = PROBLEMS[result] || '');
  function renderAlign({ picks, replacing, world, options, constraints, moved }) {
    $('alignTitle').textContent = replacing !== null ? 'Click what to use instead' : [{ any: 'Click a face, edge, hole or point', face: 'Click a face', triangle: 'Click a triangle' }[settings.picks.align], 'Now what to line it up with', 'How?'][picks.length];
    const focused = $('alignPicks').contains(document.activeElement) && document.activeElement.dataset.replace;
    $('alignPicks').innerHTML = picks.map((p, i) => `<li><button type="button" data-replace="${i}" aria-pressed="${i === replacing}" title="Pick something else instead of this">${NAMES[p.type](p, show)} <small>${esc(p.link || '')}</small></button><button type="button" data-unpick="${i}" aria-label="Unselect this" title="Unselect this">×</button></li>`).join('');
    if (focused) $('alignPicks').querySelector(`[data-replace="${focused}"]`)?.focus();
    $('alignWorld').hidden = !world;
    if (picks.length < 2 || replacing !== null) $('alignNote').textContent = '';
    $('alignOptions').innerHTML = Object.entries(replacing === null ? options : {}).map(([id, name]) => `<button type="button" class="btn small" data-relation="${id}">${name}</button>`).join('');
    $('alignList').innerHTML = constraints.map((c, i) => `<div class="${c.met ? '' : 'unmet'}">
      <span><b>${c.name}</b><small>${[c.a, c.b].map((p) => `${NAMES[p.type](p, show)}${p.link ? ` · ${esc(p.link)}` : ''}`).join('<br>')}${c.met ? '' : '<br>Moved since'}</small></span>
      ${c.met ? '' : `<button type="button" class="btn small" data-again="${i}">Again</button>`}
      ${c.turnable ? `<button type="button" class="btn small" data-turn="${i}" title="The other way round">Flip</button>` : ''}
      <button type="button" class="btn small" data-remove="${i}" aria-label="Forget this one" title="Forget this one. The parts stay where they are.">×</button></div>`).join('');
    $('alignBack').disabled = !moved;
  }
  $('alignPicks').addEventListener('click', (e) => {
    const { replace, unpick } = e.target.closest('button')?.dataset || {};
    if (replace) align.replace(Number(replace));
    else if (unpick) align.unpick(Number(unpick));
  });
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
  const unit = () => (usual() ? (settings.measureMetres ? 1 : 1000) : 1 / unitOf('length').size);
  function showSection() {
    for (const b of $('sectionAxis').children) b.classList.toggle('active', b.dataset.axis === cut.axis);
    field.value = +(cut.at * unit()).toFixed(unit() > 100 ? 2 : 5) || 0;
    $('sectionUnit').textContent = !usual() ? unitOf('length').name : settings.measureMetres ? 'm' : 'mm';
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
    if (on) {
      onOpen();
      open(null);
    }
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
    try {
      if (field.value.trim()) cut.at = evaluate(field.value, 'length', 1 / unit())[0].value;
    } catch (err) {
      toast(err.message, true);
    }
    applySection();
  });
  $('sectionFlip').addEventListener('click', () => {
    cut.flip = !cut.flip;
    applySection();
  });
  const closeAll = () => {
    open(null);
    if (!$('sectionCard').hidden) $('sectionBtn').click();
  };
  onPage(closeAll); // not every tool is on both
  robots.addEventListener('file', closeAll);
  robots.addEventListener('meshes', () => section.refresh());
  robots.addEventListener('active', () => {
    if (!$('alignCard').hidden) open(null); // it's about the other robot
    if ($('sectionCard').hidden) return;
    middle();
    applySection();
  });

  return { update: () => section.update(), measure, align, section, placeLook, closeAll };
}
