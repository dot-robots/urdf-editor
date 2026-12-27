// Move or turn an origin of the URDF by hand: a button in the Edit tab puts a handle on it in the 3D view, with a card for its steps.
import { OriginHandle } from '../../vendor/3dview/engine.js';
import { $ } from '../app/dom.js';
import { onPage } from '../app/pages.js';
import { evaluate } from './expression.js';
import { onUnits, shown, unitOf } from './units.js';

const KIND = { move: 'length', turn: 'angle' };
const PRESETS = { move: ['1 mm', '1 cm', '10 cm'], turn: ['15°', '45°', '90°'] };
const NAMES = { visual: 'visual shape', collision: 'collision shape', inertial: 'mass' };

/** What the engine calls the owner of the origin at this path in the code. */
export function targetOf([{ tag, name }, part]) {
  return tag === 'joint' ? { kind: 'joint', name } : { kind: part.tag, link: name, index: part.index ?? 0 };
}

/** A vector for the code. Numbers that weren't changed stay as they were written. */
export const written = (values, before) => values.map((v, i) => (Math.abs(v - Number(before[i])) < 1e-9 ? before[i] : String(+v.toFixed(6) || 0))).join(' ');

/** params: the Edit tab. onOpen(): other tools close. onEdit(edits): as for editor.edit */
export function setupHandle({ viewer, robots, settings, saveSettings, toast, params, onOpen, onEdit }) {
  const card = $('handleCard');
  const step = $('handleStep');
  let on = null; // { path, attr, mode }
  const handle = new OriginHandle(viewer, {
    onChange: (origin) => params.preview(on, origin[on.attr]),
    onDone(origin) {
      const { path, attr } = on;
      if (!onEdit([{ path, attrs: { [attr]: written(origin[attr], params.parts(on)) } }])) hide();
    },
    onGone: () => hide(),
  });

  function render() {
    if (!on) return;
    const { snap } = settings;
    const { mode, path } = on;
    const { kind, name, link, index } = targetOf(path);
    $('handleTitle').textContent = `${mode === 'move' ? 'Move' : 'Turn'} ${kind === 'joint' ? name : `${NAMES[kind]}${kind !== 'inertial' && index ? ` ${index + 1}` : ''} of ${link}`}`;
    $('handleSnap').checked = snap.on;
    step.value = shown(KIND[mode], snap[mode]);
    $('handleUnit').textContent = unitOf(KIND[mode]).name;
    $('handlePresets').innerHTML = PRESETS[mode].map((p) => {
      const active = snap.on && Math.abs(valueOf(p) - snap[mode]) < 1e-9;
      return `<button type="button" data-step="${p}" class="${active ? 'active' : ''}" aria-pressed="${active}">${p}</button>`;
    }).join('');
    handle.snap = snap.on ? { move: snap.move, turn: snap.turn } : { move: 0, turn: 0 };
  }
  const valueOf = (text) => evaluate(text, KIND[on.mode], unitOf(KIND[on.mode]).size)[0].value;
  function setStep(text) {
    try {
      const value = valueOf(text);
      if (!(value > 0)) throw new Error('A step has to be above 0.');
      Object.assign(settings.snap, { on: true, [on.mode]: value });
      saveSettings();
    } catch (err) {
      toast(err.message, true);
    }
    render();
  }

  /** @returns whether it was there */
  function hide() {
    if (!on) return false;
    on = null;
    handle.hide();
    card.hidden = true;
    params.markHandle(null);
    return true;
  }
  /** row: of the Edit tab. The same one again takes the handle away. */
  function toggle({ path, attr }) {
    const same = on && on.attr === attr && JSON.stringify(on.path) === JSON.stringify(path);
    hide();
    if (same) return;
    onOpen();
    on = { path, attr, mode: attr === 'xyz' ? 'move' : 'turn' };
    card.hidden = false;
    params.markHandle(on);
    render();
    handle.show(targetOf(path), on.mode);
  }

  card.querySelector('.card-close').addEventListener('click', hide);
  $('handleSnap').addEventListener('change', (e) => {
    settings.snap.on = e.target.checked;
    saveSettings();
    render();
  });
  step.addEventListener('change', () => setStep(step.value));
  $('handlePresets').addEventListener('click', ({ target }) => target.dataset.step && setStep(target.dataset.step));
  onUnits(render);
  onPage(hide);
  for (const type of ['active', 'file']) robots.addEventListener(type, hide);
  return { toggle, hide };
}
