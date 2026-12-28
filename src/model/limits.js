// Joint limits from collisions: how far each joint gets before parts touch, and that written as its limits.
import { CollisionCheck, jointLimits, softLimits } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';
import { ignorePair, isIgnored } from './collisions.js';
import { sliderRange } from './joints.js';
import { jointText, onUnits } from './units.js';

const TURN = 2 * Math.PI;
const SLICE = 12; // ms of work before the page gets a turn
const SHOW = 12; // s: about how long the robot moves for all joints together, at most 1 s for each

/** From `at` towards `end` until hit(value) gives something: { value: the last one without, by: what it gave }, or null. Yields between steps. */
export function* freeUntil(hit, at, end, step) {
  // shortcut: a collision over less than one step is missed; a swept test would find it.
  const steps = Math.ceil(Math.abs(end - at) / step);
  let free = at;
  for (let i = 1; i <= steps; i++) {
    let value = at + ((end - at) * i) / steps;
    let by = hit(value);
    if (by) {
      for (let n = 0; n < 14; n++) {
        const middle = (free + value) / 2;
        const there = hit(middle);
        if (there) [value, by] = [middle, there];
        else free = middle;
      }
      return { value: free, by };
    }
    free = value;
    yield;
  }
  return null;
}

/** The limits a joint gets: `found` ({ lower, upper }, each from freeUntil) where something is in the way, else what it has. null: there's nothing to set. */
export function newLimits(now, found) {
  // 4 decimals, on the side where the parts are apart
  const lower = found.lower ? Math.ceil(found.lower.value * 1e4) / 1e4 : now?.lower;
  const upper = found.upper ? Math.floor(found.upper.value * 1e4) / 1e4 : now?.upper;
  if (lower === undefined || upper === undefined || lower >= upper) return null;
  return lower === now?.lower && upper === now?.upper ? null : { lower, upper };
}

/** The edits (see editor.edit) for limits: Map of joint name -> { lower, upper }. Soft limits stay within them. */
export function limitEdits(model, limits) {
  return [...limits].flatMap(([name, { lower, upper }]) => {
    const path = [{ tag: 'joint', name }];
    const edits = [{ path: [...path, { tag: 'limit' }], attrs: { lower: String(lower), upper: String(upper) } }];
    const soft = softLimits(model.joints.get(name));
    const within = (v) => Math.min(upper, Math.max(lower, v));
    if (soft && (within(soft.lower) !== soft.lower || within(soft.upper) !== soft.upper)) {
      edits.push({ path: [...path, { tag: 'safety_controller' }], attrs: { soft_lower_limit: String(within(soft.lower)), soft_upper_limit: String(within(soft.upper)) } });
    }
    return edits;
  });
}

/** What was found holds as long as this stays the same: everything but limits, colors and names of materials. */
const formOf = (model) => JSON.stringify([
  [...model.joints.values()].map((j) => [j.name, j.type, j.parent, j.child, j.origin, j.axis, j.mimic]),
  [...model.links.values()].map((l) => [l.name, ...[...l.visuals, ...l.collisions].map((s) => [s.origin, s.geometry])]),
]);
const pairText = ({ a, b }) => `${a} ↔ ${b}`;

/** onEdit(edits, message) changes the code; onPick(joint) */
export function setupLimits({ viewer, robots, settings, saveSettings, onEdit, onPick }) {
  const options = settings.autoLimits;
  const list = $('limitList');
  const off = new Set(); // joints that aren't ticked
  let found = new Map(); // joint -> { lower, upper, already } or { error }
  let of = null; // what it was found for: { robot, form, pose }
  let running = null; // { stopped }
  let said = '';

  const poseOf = (view) => [...view.values].join();
  const jointsOf = (e) => [...(e?.view?.values.keys() || [])];
  const canHave = (j) => j.type !== 'continuous';
  const ticked = () => jointsOf(robots.active).filter((n) => !off.has(n) && canHave(robots.active.model.joints.get(n)));
  const limitsOf = (name) => {
    const r = found.get(name);
    return r && !r.error ? newLimits(jointLimits(robots.active.model.joints.get(name)), r) : null;
  };

  function about(j) {
    const now = jointLimits(j);
    const range = (l) => `${jointText(j, l.lower)} … ${jointText(j, l.upper)}`;
    const r = found.get(j.name);
    const lines = [canHave(j) ? (now ? range(now) : 'no limits yet') : 'continuous: it has no limits'];
    if (r?.error) lines.push(`<em class="odd">${esc(r.error)}</em>`);
    else if (r) {
      const next = limitsOf(j.name);
      if (next) lines[0] += ` <b>→ ${range(next)}</b>`;
      const by = [['lower', r.lower], ['upper', r.upper]].filter(([, f]) => f).map(([side, f]) => `${side}: ${esc(pairText(f.by))} <button type="button" class="limit-ignore" data-ignore="${esc(j.name)}" data-side="${side}" title="These two parts may overlap, wherever the joints are. Find again after that">Ignore</button>`);
      lines.push(by.length ? `<em>${by.join('<br>')}</em>` : '<em>nothing collides</em>');
      if (!next && !now) lines.push('<em class="odd">Nothing is in the way on at least one side, so there’s no range to set.</em>');
      if (r.already.length) lines.push(`<em class="odd">Left out, as they overlap already: ${esc(r.already.map(pairText).join(', '))}</em>`);
    }
    return lines.join('');
  }

  function render() {
    const e = robots.active;
    if (!$('limitTool').open) return;
    const names = jointsOf(e);
    list.innerHTML = names.map((name) => {
      const j = e.model.joints.get(name);
      const next = limitsOf(name);
      return `<div class="limit-row"><label class="check"><input type="checkbox" data-tick="${esc(name)}" aria-label="${esc(name)}" ${off.has(name) || !canHave(j) ? '' : 'checked'} ${canHave(j) ? '' : 'disabled'}><span class="checkbox"></span></label>
        <div><button type="button" class="limit-name" data-pick="${esc(name)}" title="Click to select it">${esc(name)}</button><small>${about(j)}</small></div>
        ${canHave(j) ? `<button type="button" class="btn small" data-${next ? 'set' : 'find'}="${esc(name)}" ${running ? 'disabled' : ''} title="Only this joint">${next ? 'Set' : 'Find'}</button>` : ''}</div>`;
    }).join('');
    const some = ticked();
    const ready = some.filter(limitsOf).length;
    const many = (n) => (n === 1 ? '1 joint' : `${n} joints`);
    $('limitFind').textContent = running ? 'Stop' : `Find for ${some.length > 1 && some.length === names.filter((n) => canHave(e.model.joints.get(n))).length ? `all ${many(some.length)}` : many(some.length)}`;
    $('limitFind').disabled = !running && !some.length;
    $('limitSet').hidden = !ready || !!running;
    $('limitSet').textContent = `Set limits of ${many(ready)}`;
    for (const b of $('limitShapes').children) {
      b.classList.toggle('active', b.dataset.shapes === options.shapes);
      b.setAttribute('aria-pressed', b.dataset.shapes === options.shapes);
    }
    $('limitJoined').checked = options.joined;
    $('limitPast').checked = options.past;
    note();
  }
  function note() {
    const moved = found.size && !running && poseOf(robots.active.view) !== of.pose;
    $('limitNote').textContent = running ? said : said || (moved ? 'Joints have moved since. Limits are for the pose they were found in: find them again if other joints should be where they are now.' : 'Each joint is moved by itself, with the others where they are now.');
  }

  function forget() {
    if (running) running.stopped = true;
    found = new Map();
    said = '';
  }
  /** The robot changed: is what was found still about it? */
  function changed() {
    const e = robots.active;
    if (of && (e !== of.robot || !e.model || formOf(e.model) !== of.form)) {
      if (e !== of.robot) off.clear();
      forget();
      of = null;
    }
    render();
  }

  async function find(names) {
    const e = robots.active;
    const { view } = e;
    if (!view || running) return;
    const mine = running = { stopped: false };
    said = 'Looking…';
    const pose = poseOf(view);
    const form = formOf(e.model);
    if (of?.pose !== pose) found = new Map(); // each set of limits is from one pose
    of = { robot: e, form, pose, ignored: e.ignored.length };
    for (const n of names) found.delete(n);
    render();
    $('limitProgress').hidden = false;
    $('limitProgress').max = names.length;
    $('limitProgress').value = 0;
    try {
      await view.ready;
      // Not one that's shown: only its shapes and pairs are used.
      const check = new CollisionCheck({ scene: { add() {} } });
      Object.assign(check.options, { shapes: options.shapes, joined: options.joined, ignores: (a, b) => isIgnored(e.ignored, a, b) });
      check.view = view;
      if (!mine.stopped) check.collect(view);
      if (!mine.stopped && check.shapes.size < 2) {
        said = `Fewer than two parts have a ${options.shapes} shape, so nothing can collide.`;
        return;
      }
      // The robot is seen moving, unless this computer is set to show less motion: then it's only moved out of sight.
      const show = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      const seconds = show ? Math.min(1, SHOW / names.length) : 0;
      for (const [i, name] of names.entries()) {
        said = `Looking… ${i + 1} of ${names.length}: ${name}`;
        note();
        const search = searchOf(check, view, e.model.joints.get(name), seconds);
        const at = view.values.get(name);
        let left = pose; // how the last bit left the robot
        let drawnAt = at;
        for (let step; !step?.done;) {
          const asked = performance.now();
          await new Promise((next) => (show && !document.hidden ? requestAnimationFrame(next) : setTimeout(next)));
          if (!mine.stopped && (robots.active !== e || e.view !== view || poseOf(view) !== left)) {
            mine.stopped = true;
            said = 'Stopped, as the robot was moved or changed.';
          }
          if (mine.stopped) {
            if (view.values.get(name) === drawnAt) view.setValue(name, at, { clamp: false }); // else it was just moved by hand
            viewer.redraw();
            return;
          }
          const until = performance.now() + Math.min(60, Math.max(SLICE, performance.now() - asked)); // as long as drawing takes
          try {
            do step = search.next(); while (!step.done && !step.value && performance.now() < until);
          } finally {
            if (!show || !step || step.done) view.setValue(name, at, { clamp: false });
            check.place();
            drawnAt = view.values.get(name);
            left = poseOf(view);
            viewer.redraw();
          }
          if (step.done) found.set(name, step.value);
        }
        $('limitProgress').value = i + 1;
        render();
      }
      said = '';
    } catch (err) {
      console.error(err);
      said = `That didn’t work: ${err.message}`;
    } finally {
      if (said.startsWith('Looking')) said = 'Stopped.';
      running = null;
      $('limitProgress').hidden = true;
      render();
    }
  }

  /** One joint, bit by bit: what goes in `found`. seconds: how long it's seen moving, about. It yields true when it's time to draw. */
  function* searchOf(check, view, j, seconds) {
    const at = view.values.get(j.name);
    const now = jointLimits(j);
    let [from, to] = [now?.lower, now?.upper];
    if (!now || options.past) [from, to] = j.type === 'prismatic' ? sliderRange(j, false) : [at - TURN, at + TURN];
    if (at < from || at > to) return { error: 'It’s outside of its limits now. Move it within them first.' };
    const touching = ({ as, bs }) => as.some((x) => bs.some((y) => x.overlaps(y)));
    check.place();
    const all = check.pairsMovedBy(j.name);
    const already = all.filter(touching);
    const pairs = all.filter((p) => !already.includes(p));
    const hit = (value) => {
      view.setValue(j.name, value, { clamp: false });
      check.place();
      return pairs.find(touching);
    };
    const step = j.type === 'prismatic' ? (to - from) / 200 : Math.PI / 180;
    // By the clock: where drawing is slow it takes bigger steps, not longer.
    let drawn = performance.now();
    const since = () => (performance.now() - drawn) / 1000 / seconds; // part of the time for this joint
    function* go(end) {
      const steps = freeUntil(hit, at, end, step);
      let s;
      for (let due = 0; !(s = steps.next()).done;) {
        if (--due > 0 || !seconds) yield false;
        else {
          drawn = performance.now();
          yield true;
          due = since() * ((to - from) / step);
        }
      }
      if (!seconds) return s.value;
      // It rests where it has to stop, then goes back.
      const stop = s.value?.value ?? end;
      drawn = performance.now();
      for (let part = 0; part < 1; part = since() / 0.4) {
        view.setValue(j.name, stop + (at - stop) * Math.max(0, part * 2 - 1), { clamp: false });
        yield true;
      }
      view.setValue(j.name, at, { clamp: false });
      return s.value;
    }
    return { lower: yield* go(from), upper: yield* go(to), already };
  }

  function set(names) {
    changed(); // the code may be newer than what was found
    const limits = new Map(names.map((n) => [n, limitsOf(n)]).filter(([, l]) => l));
    if (!limits.size) return;
    const { model } = robots.active;
    if (onEdit(limitEdits(model, limits), `${limits.size > 1 ? `The limits of ${limits.size} joints are` : `The limits of ${[...limits.keys()][0]} are`} where parts start to touch. Ctrl+Z undoes it.`)) for (const n of limits.keys()) found.delete(n);
    render();
  }

  $('limitTool').addEventListener('toggle', changed);
  robots.addEventListener('ignored', () => {
    if (running) running.stopped = true;
    // What was found without these two, or because of them, isn't right anymore.
    const { ignored } = robots.active;
    if (ignored.length < (of?.ignored ?? 0)) found = new Map();
    for (const [n, r] of found) if ([r.lower, r.upper].some((f) => f && isIgnored(ignored, f.by.a, f.by.b))) found.delete(n);
    if (of) of.ignored = ignored.length;
    render();
  });
  $('limitFind').addEventListener('click', () => {
    if (running) running.stopped = true;
    else find(ticked());
  });
  $('limitSet').addEventListener('click', () => set(ticked()));
  $('limitAll').addEventListener('click', () => (off.clear(), render()));
  $('limitNone').addEventListener('click', () => (jointsOf(robots.active).forEach((n) => off.add(n)), render()));
  list.addEventListener('change', (e) => {
    const name = e.target.dataset.tick;
    off[e.target.checked ? 'delete' : 'add'](name);
    render();
    list.querySelector(`[data-tick="${CSS.escape(name)}"]`)?.focus();
  });
  list.addEventListener('click', (e) => {
    const { pick, find: one, set: write, ignore, side } = e.target.closest('button')?.dataset || {};
    if (ignore) {
      const { a, b } = found.get(ignore)[side].by;
      ignorePair(robots, a, b, true);
    } else if (pick) onPick(pick);
    else if (one) find([one]);
    else if (write) set([write]);
  });
  const option = (key, value) => {
    options[key] = value;
    saveSettings();
    forget();
    render();
  };
  $('limitShapes').addEventListener('click', (e) => e.target.dataset.shapes && option('shapes', e.target.dataset.shapes));
  $('limitJoined').addEventListener('change', (e) => option('joined', e.target.checked));
  $('limitPast').addEventListener('change', (e) => option('past', e.target.checked));
  for (const name of ['active', 'rebuilt', 'meshes']) robots.addEventListener(name, changed);
  robots.addEventListener('save', () => $('limitTool').open && robots.active?.view && note());
  onUnits(render);
}
