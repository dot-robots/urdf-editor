// Collisions in the Check tab: which parts overlap, and the joint limits that would keep them apart.
import { CollisionCheck, jointLimits } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';
import { sliderRange } from './joints.js';
import { jointText } from './units.js';

/** Is this pair of links in the list, in either order? */
export const isIgnored = (list, a, b) => list.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
/** Let two links overlap from now on, wherever they are, or not anymore. Kept with the robot; the URDF has no place for it. */
export function ignorePair(robots, a, b, on) {
  const e = robots.active;
  e.ignored = [...e.ignored.filter((p) => !isIgnored([p], a, b)), ...(on ? [[a, b]] : [])];
  robots.emit('ignored');
  robots.emit('save');
}

/** onSetLimit(joint, 'lower'|'upper', value); onRanges(ranges): where each joint makes parts collide (see CollisionCheck in 3dview) */
export function setupCollisions({ viewer, robots, settings, saveSettings, onSetLimit, onRanges }) {
  const options = settings.collisions;
  let selected = null; // 'link|link'
  let lastJoint = null; // the one that was moved last
  let chosenJoint = null; // picked in the card, until another one is moved

  const check = new CollisionCheck(viewer, {
    onChange: () => render(false),
    onSettled: () => render(true),
    rangeOf: (joint) => sliderRange(viewer.robot.joints.get(joint).data, settings.respectLimits),
    onRanges: () => onRanges(check.ranges),
  });
  check.set({ ignores: (a, b) => isIgnored(robots.active?.ignored || [], a, b) });
  const keyOf = (p) => `${p.a}|${p.b}`;
  const current = () => check.pairs.find((p) => keyOf(p) === selected) || check.pairs[0];

  /** still: the robot isn't moving, so there's time to work out limits. */
  function render(still) {
    const { pairs } = check;
    const n = pairs.length;
    $('collisionCount').textContent = n ? `${n} collision${n > 1 ? 's' : ''}` : still && !check.shapes?.size ? `No ${options.shapes === 'visual' ? 'visual' : 'collision'} shapes to check` : 'No collisions';
    $('collisionCard').classList.toggle('has-collisions', n > 0);
    $('clashCount').textContent = n;
    $('clashCount').hidden = !n || !options.enabled;
    const pair = current();
    $('collisionList').innerHTML = pairs.map((p) => `<div><button type="button" class="${p === pair ? 'current' : ''}" data-pair="${esc(keyOf(p))}" title="Look at it">${esc(p.a)} <span>↔</span> ${esc(p.b)}</button><button type="button" class="btn small" data-ignore="${esc(keyOf(p))}" title="These two parts may overlap, wherever the joints are">Ignore</button></div>`).join('');
    renderIgnored();
    $('collisionFix').hidden = !pair || !still;
    if (pair && still) renderFix(pair);
  }

  function renderIgnored() {
    const ignored = robots.active?.ignored || [];
    $('ignoredPairs').hidden = !ignored.length;
    $('ignoredCount').textContent = ignored.length;
    $('ignoredList').innerHTML = ignored.map(([a, b], i) => `<div><span>${esc(a)} ↔ ${esc(b)}</span><button type="button" class="btn small" data-at="${i}" title="Check these two again">Check again</button></div>`).join('');
  }

  function renderFix(pair) {
    const view = robots.active.view;
    const joints = check.jointsBetween(pair.a, pair.b);
    if (!joints.length) {
      $('collisionFix').innerHTML = '<p>No joint moves these two apart.</p>';
      return;
    }
    const joint = [chosenJoint, lastJoint, joints[0]].find((j) => joints.includes(j));
    const data = view.joints.get(joint).data;
    const found = check.limitsFor(pair, joint);
    const buttons = ['lower', 'upper'].filter((side) => found[side] !== null).map((side) => {
      const value = roundInwards(side, found[side]);
      return `<button type="button" class="btn small" data-side="${side}" data-value="${value}">Set ${side} limit to ${jointText(data, value)}</button>`;
    });
    let note = 'They start to touch there with the other joints as they are now.';
    if (!jointLimits(data)) note = data.type === 'continuous' ? 'This joint is continuous, so it has no limits.' : 'This joint has no <code>&lt;limit&gt;</code> yet.';
    else if (!buttons.length) note = 'No single limit on this joint keeps them apart.';
    $('collisionFix').innerHTML = `
      <label>Joint <select id="collisionJoint">${joints.map((j) => `<option ${j === joint ? 'selected' : ''}>${esc(j)}</option>`).join('')}</select></label>
      <div class="collision-buttons">${buttons.join('')}</div>
      <p>${note}</p>`;
  }

  $('collisionList').addEventListener('click', (e) => {
    const off = e.target.closest('[data-ignore]');
    const pair = off && check.pairs.find((p) => keyOf(p) === off.dataset.ignore);
    if (pair) return ignorePair(robots, pair.a, pair.b, true);
    const b = e.target.closest('[data-pair]');
    if (!b) return;
    selected = b.dataset.pair;
    render(true);
    check.focus(current());
  });
  $('collisionFix').addEventListener('change', (e) => {
    chosenJoint = e.target.value;
    render(true);
  });
  $('collisionFix').addEventListener('click', (e) => {
    const b = e.target.closest('[data-side]');
    if (b) onSetLimit($('collisionJoint').value, b.dataset.side, Number(b.dataset.value));
  });

  function apply() {
    $('collisionCard').hidden = !options.enabled;
    if (!options.enabled) $('clashCount').hidden = true;
    $('checkCollisions').checked = options.enabled;
    $('collisionJoined').checked = options.joined;
    for (const b of $('collisionShapes').children) b.classList.toggle('active', b.dataset.shapes === options.shapes);
    check.set(options);
    saveSettings();
  }
  $('checkCollisions').addEventListener('change', (e) => {
    options.enabled = e.target.checked;
    apply();
  });
  $('collisionJoined').addEventListener('change', (e) => {
    options.joined = e.target.checked;
    apply();
  });
  $('collisionShapes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-shapes]');
    if (!b) return;
    options.shapes = b.dataset.shapes;
    apply();
  });
  $('ignoredList').addEventListener('click', (e) => {
    const pair = robots.active?.ignored[e.target.dataset.at];
    if (pair) ignorePair(robots, ...pair, false);
  });
  for (const name of ['meshes', 'ignored']) robots.addEventListener(name, () => check.refresh());
  for (const name of ['active', 'ignored']) robots.addEventListener(name, renderIgnored);
  apply();

  return {
    check,
    show: () => render(true),
    /** While something else than the robot is in the 3D view. */
    pause: (on) => check.set({ ...options, enabled: options.enabled && !on }),
    update: (now) => check.update(now),
    moved(joint) {
      if (joint !== lastJoint) chosenJoint = null;
      lastJoint = joint;
    },
  };
}

/** 4 decimals, on the side where the parts are apart. */
const roundInwards = (side, v) => (side === 'upper' ? Math.floor(v * 1e4) : Math.ceil(v * 1e4)) / 1e4;
