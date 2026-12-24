import { MOVABLE_TYPES, jointLimits, softLimits } from '../../vendor/3dview/engine.js';
import { pulledTo, resisted } from './resist.js';

const TAU = Math.PI * 2;
const TYPE_SHORT = { revolute: 'rev', continuous: 'cont', prismatic: 'prism', floating: 'float', planar: 'planar' };

/** Slider range for a joint: its limits when respected, otherwise room to go past them. */
export function sliderRange(j, respect) {
  const lim = jointLimits(j);
  if (j.type === 'prismatic') {
    if (lim && respect) return [lim.lower, lim.upper];
    const lo = lim?.lower ?? -0.25;
    const hi = lim?.upper ?? 0.25;
    const span = Math.max(hi - lo, 0.05);
    return [lo - span * 0.5, hi + span * 0.5];
  }
  if (lim && respect) return [lim.lower, lim.upper];
  if (j.type === 'continuous' && respect) return [-Math.PI, Math.PI];
  return [Math.min(-TAU, lim?.lower ?? 0), Math.max(TAU, lim?.upper ?? 0)];
}

/** Value formatting shared with tooltips. */
export function fmtJoint(j, v, degrees) {
  if (j.type === 'prismatic') return { text: v.toFixed(4), unit: 'm' };
  if (degrees) return { text: ((v * 180) / Math.PI).toFixed(1), unit: '°' };
  return { text: v.toFixed(3), unit: 'rad' };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The safety controller's limits and gains, as text. */
export function safetyText(j, degrees) {
  if (!j.safety) return '';
  const soft = softLimits(j);
  const show = (x) => {
    const t = fmtJoint(j, x, degrees);
    return `${t.text}${t.unit === '°' ? '°' : ` ${t.unit}`}`;
  };
  return [soft && `soft limits ${show(soft.lower)} … ${show(soft.upper)}`, `k_position ${j.safety.kPosition}`, `k_velocity ${j.safety.kVelocity ?? 'missing'}`].filter(Boolean).join(' · ');
}

/** The slider's track: amber between the soft and hard limits, reddish outside the hard ones. Null if it's all the same. */
function trackColors(j, lo, hi, showSoft) {
  const lim = jointLimits(j);
  const soft = showSoft ? softLimits(j) : null;
  if (!(hi > lo) || !(lim || soft)) return null;
  const at = (v) => `${Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100))}%`;
  const [a, d] = lim ? [lim.lower, lim.upper] : [lo, hi];
  const [b, c] = soft ? [Math.max(a, soft.lower), Math.min(d, soft.upper)] : [a, d];
  if (a <= lo && d >= hi && b <= lo && c >= hi) return null;
  const out = 'rgba(199,55,55,.22)';
  return `linear-gradient(to right, ${out} 0 ${at(a)}, var(--amber) ${at(a)} ${at(b)}, #c9c9c9 ${at(b)} ${at(c)}, var(--amber) ${at(c)} ${at(d)}, ${out} ${at(d)} 100%)`;
}

const THUMB = 16; // px, in base.css

export class JointPanel {
  constructor(listEl, countEl, { onInput, onHover, onReveal }) {
    this.listEl = listEl;
    this.countEl = countEl;
    this.onInput = onInput;
    this.onHover = onHover;
    this.onReveal = onReveal;
    this.rows = new Map();
    this.robot = null;
    this.settings = { respectLimits: true, degrees: true, manual: true, live: false, resistSoft: true, filter: '' };
    this.hot = null;
    this.pull = null; // the slider being dragged against its soft limits
    window.addEventListener('pointermove', (e) => {
      if (!this.pull) return;
      this.pull.x = e.clientX;
      if (this.pull.moved) this.pullSlider(); // past the end of the track the slider itself says nothing
    });
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => (this.pull = null));
  }

  setSettings(partial) {
    Object.assign(this.settings, partial);
    this.listEl.closest('.joints-card')?.classList.toggle('inspect-mode', !this.settings.manual || !!this.settings.live);
    if ('filter' in partial) this.applyFilter();
    for (const name of this.rows.keys()) this.updateRow(name, true);
  }

  startPull(e, j, slider) {
    const soft = softLimits(j);
    this.pull = null;
    if (!this.settings.resistSoft || !soft || slider.disabled) return;
    const [lo, hi] = sliderRange(j, this.settings.respectLimits);
    const box = slider.getBoundingClientRect();
    const perPx = (hi - lo) / (box.width - THUMB);
    const p = { name: j.name, slider, x: e.clientX, zone: { lo, hi, soft, extra: 60 * perPx }, at: (x) => lo + (x - box.left - THUMB / 2) * perPx, offset: 0 };
    // Taking hold of the thumb doesn't move it, also when it's past a soft limit already.
    const value = Number(slider.value);
    if (Math.abs(value - p.at(p.x)) < THUMB * 0.6 * perPx) p.offset = pulledTo(value, p.zone) - p.at(p.x);
    this.pull = p;
  }

  pullSlider() {
    const { name, slider, x, at, offset, zone } = this.pull;
    const value = resisted(at(x) + offset, zone);
    slider.value = value;
    this.onInput(name, value);
  }

  build(robot) {
    this.robot = robot;
    this.rows.clear();
    this.listEl.textContent = '';
    if (!robot) {
      this.countEl.textContent = '';
      return;
    }
    const all = [...robot.joints.values()].map((j) => j.data);
    const movable = all.filter((j) => j.type !== 'fixed');
    const fixed = all.length - movable.length;
    const independent = movable.filter((j) => MOVABLE_TYPES.has(j.type) && !j.mimic).length;
    this.countEl.textContent = `${independent} controllable · ${all.length} total`;

    if (!movable.length) {
      const empty = document.createElement('div');
      empty.className = 'joint-empty';
      empty.textContent = all.length ? 'All joints are fixed, so there is nothing to move.' : 'This robot has no joints yet.';
      this.listEl.appendChild(empty);
    }

    for (const j of movable) {
      const row = document.createElement('div');
      row.className = 'joint-row';
      row.dataset.name = j.name;
      const controllable = MOVABLE_TYPES.has(j.type) && !j.mimic;
      row.innerHTML = `
        <div class="joint-row-head">
          <button class="joint-name" title="${esc(j.name)}: click to show in the editor">${esc(j.name)}</button>
          <span class="joint-type ${j.type}" title="${j.type}">${TYPE_SHORT[j.type] || j.type}</span>
          <span class="warn-badge" title="Outside the joint limits">!</span>
          <input class="joint-value" type="number" step="any" aria-label="${esc(j.name)} value" />
          <span class="joint-unit"></span>
        </div>
        ${MOVABLE_TYPES.has(j.type) ? '<input type="range" class="dot-range" step="any" />' : ''}
        <div class="joint-limits"><span class="lo"></span><span class="mid"></span><span class="hi"></span></div>
        ${j.safety ? '<div class="joint-note safety" title="Its safety_controller"></div>' : ''}
        ${j.mimic ? `<div class="joint-note">mimics <b>${esc(j.mimic.joint)}</b> × ${j.mimic.multiplier}${j.mimic.offset ? ` + ${j.mimic.offset}` : ''}</div>` : ''}
        ${!MOVABLE_TYPES.has(j.type) ? `<div class="joint-note">${j.type} joints can't be driven with a single slider</div>` : ''}
      `;
      const slider = row.querySelector('.dot-range');
      const input = row.querySelector('.joint-value');
      const fromDisplay = (val) => (j.type !== 'prismatic' && this.settings.degrees ? (val * Math.PI) / 180 : val);

      if (slider && controllable) {
        slider.addEventListener('pointerdown', (e) => this.startPull(e, j, slider));
        slider.addEventListener('input', () => {
          if (this.pull?.slider !== slider) return this.onInput(j.name, Number(slider.value)); // the keyboard isn't resisted
          this.pull.moved = true;
          this.pullSlider();
        });
      }
      if (controllable) {
        input.addEventListener('change', () => {
          const v = Number(input.value);
          if (Number.isFinite(v)) this.onInput(j.name, fromDisplay(v));
          else this.updateRow(j.name);
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') input.blur();
        });
      }
      row.querySelector('.joint-name').addEventListener('click', () => this.onReveal(j.name));
      row.addEventListener('pointerenter', () => this.onHover(j.name));
      row.addEventListener('pointerleave', () => this.onHover(null));
      this.listEl.appendChild(row);
      this.rows.set(j.name, { row, slider, input, joint: j, controllable });
      this.updateRow(j.name, true);
    }

    if (fixed) {
      const note = document.createElement('div');
      note.className = 'joint-fixed-note';
      note.textContent = `+ ${fixed} fixed joint${fixed === 1 ? '' : 's'}`;
      this.listEl.appendChild(note);
    }
    this.applyFilter();
  }

  applyFilter() {
    const f = this.settings.filter.trim().toLowerCase();
    for (const [name, r] of this.rows) r.row.hidden = !!f && !name.toLowerCase().includes(f);
  }

  /** Refresh every row's value (after drags, zero/random, rebuilds). */
  refresh() {
    for (const name of this.rows.keys()) this.updateRow(name);
  }

  updateRow(name, rerange = false) {
    const r = this.rows.get(name);
    if (!r || !this.robot) return;
    const { joint: j, slider, input, row } = r;
    const { degrees, respectLimits } = this.settings;
    const manual = this.settings.manual && !this.settings.live;
    const raw = this.robot.getValue(name);
    // Continuous joints (wheels) can spin forever: show the angle within ±180°.
    const v = j.type === 'continuous' ? Math.atan2(Math.sin(raw), Math.cos(raw)) : raw;
    const out = this.robot.isOutOfLimits(name);
    row.classList.toggle('out', out);
    row.classList.toggle('soft', this.robot.isPastSoftLimits(name));
    if (rerange && j.safety) {
      const note = row.querySelector('.safety');
      note.hidden = !this.robot.display.softLimits;
      note.textContent = safetyText(j, degrees);
    }

    const f = fmtJoint(j, v, degrees);
    if (document.activeElement !== input) input.value = f.text;
    row.querySelector('.joint-unit').textContent = f.unit;
    input.disabled = !manual || !r.controllable;

    if (slider) {
      const [lo, hi] = sliderRange(j, respectLimits);
      if (rerange) {
        slider.min = lo;
        slider.max = hi;
        slider.disabled = !manual || !r.controllable || hi - lo < 1e-12;
        r.span = hi - lo;
        const lim = jointLimits(j);
        const track = trackColors(j, lo, hi, this.robot.display.softLimits);
        if (track) slider.style.setProperty('--track', track);
        else slider.style.removeProperty('--track');
        const fl = (x) => {
          const t = fmtJoint(j, x, degrees);
          return `${t.text}${t.unit === '°' ? '°' : ` ${t.unit}`}`;
        };
        row.querySelector('.lo').textContent = fl(lo);
        row.querySelector('.hi').textContent = fl(hi);
        let mid = '';
        if (!lim && j.type === 'continuous') mid = 'continuous';
        else if (!lim) mid = 'no <limit> defined';
        else if (!respectLimits) mid = `limits ${fl(lim.lower)} … ${fl(lim.upper)}`;
        row.querySelector('.mid').textContent = mid;
      }
      slider.value = v;
      if (!rerange) slider.disabled = !manual || !r.controllable || !(r.span > 1e-12);
    }
  }

  setHot(name) {
    if (this.hot === name) return;
    if (this.hot) this.rows.get(this.hot)?.row.classList.remove('hot');
    this.hot = name;
    if (name) this.rows.get(name)?.row.classList.add('hot');
  }

  scrollTo(name) {
    this.rows.get(name)?.row.scrollIntoView({ block: 'nearest' });
  }
}
