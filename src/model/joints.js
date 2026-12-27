import { MOVABLE_TYPES, jointLimits, softLimits } from '../../vendor/3dview/engine.js';
import { esc } from '../app/dom.js';
import { has } from '../app/features.js';
import { fmtJoint, jointKinds, jointText, parsed, unitOf } from './units.js';
import { pulledTo, resisted } from './resist.js';
import { behind, rollFade, rolled, spinRate, wrapped } from './roll.js';

const TAU = Math.PI * 2;
const THUMB = 16; // px, in base.css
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
  if (j.type === 'continuous') return [-Math.PI, Math.PI];
  return [Math.min(-TAU, lim?.lower ?? 0), Math.max(TAU, lim?.upper ?? 0)];
}

/** The safety controller's limits and gains, as text. */
export function safetyText(j) {
  if (!j.safety) return '';
  const soft = softLimits(j);
  return [soft && `soft limits ${jointText(j, soft.lower)} … ${jointText(j, soft.upper)}`, `k_position ${j.safety.kPosition}`, `k_velocity ${j.safety.kVelocity ?? 'missing'}`].filter(Boolean).join(' · ');
}

/** Where the middle of the thumb is on the track for a value, in CSS. */
function placeOn(lo, hi, v) {
  const f = (v - lo) / (hi - lo);
  return f <= 0 ? '0%' : f >= 1 ? '100%' : `calc(${THUMB / 2}px + (100% - ${THUMB}px) * ${f.toFixed(5)})`;
}

/** Red where parts collide, to go over the track. hits: [{ from, to }] */
function collisionColors(lo, hi, hits) {
  return hits.map(({ from, to }) => {
    const [a, b] = [placeOn(lo, hi, from), placeOn(lo, hi, to)];
    return `linear-gradient(to right, transparent ${a}, var(--red) ${a} max(${b}, ${a} + 3px), transparent 0)`;
  });
}

/** The slider's track: amber between the soft and hard limits, reddish outside the hard ones. Null if it's all the same. */
function trackColors(j, lo, hi, showSoft) {
  const lim = jointLimits(j);
  const soft = showSoft ? softLimits(j) : null;
  if (!(hi > lo) || !(lim || soft)) return null;
  const at = (v) => placeOn(lo, hi, v);
  const [a, d] = lim ? [lim.lower, lim.upper] : [lo, hi];
  const [b, c] = soft ? [Math.max(a, soft.lower), Math.min(d, soft.upper)] : [a, d];
  if (a <= lo && d >= hi && b <= lo && c >= hi) return null;
  const out = 'rgba(199,55,55,.22)';
  return `linear-gradient(to right, ${out} 0 ${at(a)}, var(--amber) ${at(a)} ${at(b)}, #c9c9c9 ${at(b)} ${at(c)}, var(--amber) ${at(c)} ${at(d)}, ${out} ${at(d)} 100%)`;
}

export class JointPanel {
  /** onCollisions(joint, hits, x, y): the pointer is where parts collide on its slider; hits is null when it no longer is. */
  constructor(listEl, countEl, { onInput, onHover, onReveal, onCollisions, onProblem }) {
    this.listEl = listEl;
    this.countEl = countEl;
    this.onInput = onInput;
    this.onHover = onHover;
    this.onProblem = onProblem;
    this.onReveal = onReveal;
    this.onCollisions = onCollisions;
    this.collisions = new Map(); // joint name -> [{ a, b, from, to }]: see CollisionCheck in 3dview
    this.rows = new Map();
    this.robot = null;
    this.settings = { respectLimits: true, manual: true, resistSoft: true, filter: '' };
    this.hot = null;
    this.pull = null; // the slider being dragged against its soft limits
    window.addEventListener('pointermove', (e) => {
      if (!this.pull) return;
      this.pull.x = e.clientX;
      if (this.pull.roll) this.spin();
      else if (this.pull.moved) this.pullSlider(); // past the end of the track the slider itself says nothing
    });
    window.addEventListener('pointerup', () => {
      const p = this.pull;
      if (p?.away && !spinRate(p)) this.rollSlider(behind(p, THUMB)); // let go while it was still catching up
      this.pull = null;
    }, true); // before the move is kept for undo
    window.addEventListener('pointercancel', () => (this.pull = null));
  }

  setSettings(partial) {
    Object.assign(this.settings, partial);
    this.listEl.closest('.joints-card')?.classList.toggle('inspect-mode', !this.settings.manual);
    if ('filter' in partial) this.applyFilter();
    for (const name of this.rows.keys()) this.updateRow(name, true);
  }

  setCollisions(ranges) {
    this.collisions = ranges;
    for (const name of this.rows.keys()) this.updateRow(name, true);
  }

  /** What collides where the pointer is on the slider, or where it's being dragged to. */
  pointAt(e, j, slider) {
    const [lo, hi] = sliderRange(j, this.settings.respectLimits);
    const box = slider.getBoundingClientRect();
    const perPx = (hi - lo) / (box.width - THUMB);
    const at = e.buttons ? Number(slider.value) : lo + (e.clientX - box.left - THUMB / 2) * perPx;
    const hits = (this.collisions.get(j.name) || []).filter(({ from, to }) => at > from - 4 * perPx && at < to + 4 * perPx);
    this.onCollisions(j, hits.length ? hits : null, e.clientX, e.clientY);
  }

  startPull(e, j, slider) {
    const soft = softLimits(j);
    this.pull = null;
    const continuous = j.type === 'continuous';
    if ((!continuous && (!this.settings.resistSoft || !soft)) || slider.disabled) return;
    const [lo, hi] = sliderRange(j, this.settings.respectLimits);
    const box = slider.getBoundingClientRect();
    const perPx = (hi - lo) / (box.width - THUMB);
    if (continuous) {
      const value = this.robot.getValue(j.name);
      const at = lo + (e.clientX - box.left - THUMB / 2) * perPx;
      const off = wrapped(at - value); // a click beside the thumb goes there, the short way
      this.pull = { name: j.name, slider, x: e.clientX, lastX: e.clientX, left: box.left, right: box.right, perPx, lo, hi, roll: true, value: Math.abs(off) < THUMB * 0.6 * perPx ? value : value + off };
      return;
    }
    const p = { name: j.name, slider, x: e.clientX, zone: { lo, hi, soft, stick: 30 * perPx }, at: (x) => lo + (x - box.left - THUMB / 2) * perPx, offset: 0 };
    // Taking hold of the thumb doesn't move it, also when it's past a soft limit already.
    const value = Number(slider.value);
    if (Math.abs(value - p.at(p.x)) < THUMB * 0.6 * perPx) p.offset = pulledTo(value, p.zone) - p.at(p.x);
    this.pull = p;
  }

  /** A continuous joint goes on past the end of its slider, and keeps turning while the pointer is held there. */
  rollSlider(turned = 0) {
    const p = this.pull;
    const x = Math.min(p.right, Math.max(p.left, p.x));
    p.value += (x - p.lastX) * p.perPx + turned;
    p.lastX = x;
    this.onInput(p.name, p.value);
  }

  /** Turns while the pointer is past an end, and brings the thumb back under it when it returns. */
  spin() {
    const p = this.pull;
    this.rollSlider();
    if (spinRate(p)) p.away = true;
    if (p.spinning || !p.away) return;
    p.spinning = true;
    let last = performance.now();
    const turn = (now) => {
      p.spinning = this.pull === p && p.away;
      if (!p.spinning) return;
      const ms = Math.max(0, now - last);
      last = now;
      const rate = spinRate(p);
      const off = behind(p, THUMB);
      if (rate) this.rollSlider((rate * ms) / 1000);
      else if (Math.abs(off) > p.perPx / 4) this.rollSlider(off * (1 - Math.exp(-ms / 40)));
      else {
        this.rollSlider(off);
        // On the last bit of the track the thumb can't be right under the pointer: not done until it is.
        p.away = p.x < p.left + THUMB / 2 || p.x > p.right - THUMB / 2;
      }
      requestAnimationFrame(turn);
    };
    requestAnimationFrame(turn);
  }

  pullSlider() {
    if (this.pull.roll) return this.rollSlider();
    const { name, slider, x, at, offset, zone } = this.pull;
    const value = resisted(at(x) + offset, zone);
    slider.value = value;
    this.onInput(name, value);
  }

  /** The colors of the two links on each card. colors: Map of link name -> CSS color, or null */
  showColors(colors) {
    for (const { joint, row } of this.rows.values()) {
      row.classList.toggle('two-colors', !!colors);
      for (const end of ['parent', 'child']) row.style.setProperty(`--${end}`, colors ? colors.get(joint[end]) || '#9a9a9a' : '');
    }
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
          <button class="joint-name" data-name="${esc(j.name)}" data-find="joint" title="${esc(j.name)}: click to select it">${esc(j.name)}</button>
          <span class="joint-type ${j.type}" title="${j.type}">${TYPE_SHORT[j.type] || j.type}</span>
          <span class="warn-badge" title="Outside the joint limits">!</span>
          ${controllable && has('joints tab.zero') ? `<button type="button" class="joint-zero" title="Back to 0" aria-label="Zero ${esc(j.name)}">↺</button>` : ''}
          <input class="joint-value" type="text" spellcheck="false" autocomplete="off" aria-label="${esc(j.name)} value" />
          <span class="joint-unit"></span>
        </div>
        ${MOVABLE_TYPES.has(j.type) ? '<input type="range" class="dot-range" step="any" />' : ''}
        <div class="joint-limits"><span class="lo"></span><span class="mid"></span><span class="hi"></span></div>
        ${j.safety ? '<div class="joint-note safety" title="Its safety_controller"></div>' : ''}
        ${j.mimic ? `<div class="joint-note">mimics <b>${esc(j.mimic.joint)}</b> × ${j.mimic.multiplier}<span class="mimic-offset"></span></div>` : ''}
        ${!MOVABLE_TYPES.has(j.type) ? `<div class="joint-note">${j.type} joints can't be driven with a single slider</div>` : ''}
      `;
      const slider = row.querySelector('.dot-range');
      const input = row.querySelector('.joint-value');

      if (slider && controllable) {
        slider.addEventListener('pointerdown', (e) => this.startPull(e, j, slider));
        slider.addEventListener('pointermove', (e) => this.pointAt(e, j, slider));
        for (const type of ['pointerleave', 'pointercancel']) slider.addEventListener(type, () => this.onCollisions(j, null));
        slider.addEventListener('input', () => {
          if (this.pull?.slider !== slider) return this.onInput(j.name, Number(slider.value)); // the keyboard isn't resisted
          this.pull.moved = true;
          this.pullSlider();
        });
      }
      if (slider && controllable) {
        // The same steps as scrolling over the joint in 3D.
        slider.addEventListener('slide', (e) => {
          e.preventDefault();
          const step = j.type === 'prismatic' ? (slider.max - slider.min) / 50 : Math.PI / 90;
          this.onInput(j.name, this.robot.getValue(j.name) + e.detail * step);
          this.onCollisions(j, null);
        });
      }
      if (slider && controllable && j.type === 'continuous') {
        slider.addEventListener('keydown', (e) => {
          const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
          if (!way) return;
          e.preventDefault(); // it would stop at the end
          this.onInput(j.name, this.robot.getValue(j.name) + (way * Math.PI) / 90);
        });
      }
      if (controllable) {
        input.addEventListener('change', () => {
          try {
            if (input.value.trim()) this.onInput(j.name, parsed(jointKinds(j.type).position, input.value));
          } catch (err) {
            this.onProblem(err.message);
          }
          this.showValue(j.name);
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') return input.blur();
          const way = { ArrowUp: 1, ArrowDown: -1 }[e.key];
          if (!way) return;
          e.preventDefault();
          this.onInput(j.name, this.robot.getValue(j.name) + way * unitOf(jointKinds(j.type).position).size);
          this.showValue(j.name);
        });
      }
      row.querySelector('.joint-zero')?.addEventListener('click', () => {
        slider.focus({ preventScroll: true }); // the button goes away
        this.onInput(j.name, 0);
      });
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

  /** Its value in its box, also while the cursor is there. */
  showValue(name) {
    const { joint: j, input } = this.rows.get(name);
    const v = this.robot.getValue(name);
    input.value = fmtJoint(j, j.type === 'continuous' ? wrapped(v) : v).text;
  }

  updateRow(name, rerange = false) {
    const r = this.rows.get(name);
    if (!r || !this.robot) return;
    const { joint: j, slider, input, row } = r;
    const { respectLimits } = this.settings;
    const { manual } = this.settings;
    const raw = this.robot.getValue(name);
    // Continuous joints (wheels) can spin forever: show the angle within ±180°.
    const v = j.type === 'continuous' ? wrapped(raw) : raw;
    const way = j.type === 'continuous' && slider ? rolled(r.raw, raw) : 0;
    if (way) rollFade(slider, way, THUMB);
    r.raw = raw;
    const out = this.robot.isOutOfLimits(name);
    row.classList.toggle('out', out);
    row.classList.toggle('soft', this.robot.isPastSoftLimits(name));
    if (rerange && j.mimic?.offset) row.querySelector('.mimic-offset').textContent = ` + ${jointText(j, j.mimic.offset)}`;
    if (rerange && j.safety) {
      const note = row.querySelector('.safety');
      note.hidden = !this.robot.display.softLimits;
      note.textContent = safetyText(j);
    }

    const f = fmtJoint(j, v);
    if (document.activeElement !== input) input.value = f.text;
    row.querySelector('.joint-unit').textContent = f.unit;
    input.disabled = !manual || !r.controllable;
    const zero = row.querySelector('.joint-zero');
    if (zero) {
      const [lo, hi] = sliderRange(j, respectLimits); // 0 may be outside: then it's as near as it gets
      zero.classList.toggle('away', manual && Math.abs(v - Math.min(hi, Math.max(lo, 0))) > 1e-6);
    }

    if (slider) {
      const [lo, hi] = sliderRange(j, respectLimits);
      if (rerange) {
        slider.min = lo;
        slider.max = hi;
        slider.disabled = !manual || !r.controllable || hi - lo < 1e-12;
        r.span = hi - lo;
        const lim = jointLimits(j);
        const hits = this.collisions.get(name) || [];
        const track = [...collisionColors(lo, hi, hits), trackColors(j, lo, hi, this.robot.display.softLimits) || (hits.length ? 'var(--gray)' : '')].filter(Boolean).join(', ');
        if (track) slider.style.setProperty('--track', track);
        else slider.style.removeProperty('--track');
        const fl = (x) => jointText(j, x);
        slider.setAttribute('aria-description', hits.map(({ a, b, from, to }) => `${a} and ${b} collide from ${fl(from)} to ${fl(to)}`).join('; '));
        row.querySelector('.lo').textContent = fl(lo);
        row.querySelector('.hi').textContent = fl(hi);
        let mid = '';
        if (!lim && j.type === 'continuous') mid = '↻ rolls over';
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
