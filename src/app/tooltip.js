import { has } from './features.js';
import { isViewer } from './pages.js';
import { MOVABLE_TYPES, jointLimits } from '../../vendor/3dview/engine.js';
import { safetyText } from '../model/joints.js';
import { angleText, jointKinds, jointText, lengthText, massText, numberText, unitOf, units, valueText } from '../model/units.js';
import { esc } from './dom.js';

const n = (v, d = 3) => {
  const s = Number(v).toFixed(d);
  return s === `-${(0).toFixed(d)}` ? (0).toFixed(d) : s;
};
const vec = (a, d = 3) => `(${a.map((v) => n(v, d)).join(', ')})`;
/** Lengths with one unit after them. */
const lengths = (a, between = ', ') => {
  const texts = a.map((v) => lengthText(v).split(' '));
  return `${texts.map(([v]) => v).join(between)} ${texts[0][1]}`;
};
const place = (a) => { const [, all, unit] = lengths(a).match(/^(.*) (\S+)$/); return `(${all}) ${unit}`; };
const turned = (a) => `(${a.map(angleText).join(', ')})`;
const isZero = (a) => a.every((v) => Math.abs(v) < 1e-12);

function geomSummary(g) {
  if (!g) return 'none';
  switch (g.type) {
    case 'box':
      return `box ${lengths(g.size, ' × ')}`;
    case 'cylinder':
      return `cylinder r ${lengthText(g.radius)} × l ${lengthText(g.length)}`;
    case 'capsule':
      return `capsule r ${lengthText(g.radius)} × l ${lengthText(g.length)}`;
    case 'sphere':
      return `sphere r ${lengthText(g.radius)}`;
    case 'mesh': {
      const file = g.filename.split('/').pop();
      const scaled = g.scale.some((s) => s !== 1) ? ` × ${g.scale.join(' ')}` : '';
      return `mesh <code>${esc(file)}</code>${scaled}`;
    }
  }
  return g.type;
}

function swatch(rgba) {
  const [r, g, b] = rgba.map((v) => Math.round(v * 255));
  return `<span class="tt-swatch" style="background: rgb(${r} ${g} ${b})"></span>`;
}

const head = (kind, name, label) =>
  `<div class="tt-head"><span class="tt-dot ${kind}"></span><span class="tt-name">${esc(name)}</span><span class="tt-kind">${esc(label)}</span></div>`;
const listed = (pairs) => `<dl class="tt-grid">${pairs.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;

/** Without what features.yaml leaves out. */
const rows = (kind, pairs) => listed(pairs.filter((p) => p && has(`hover card.${kind}.${p[0].toLowerCase()}`)));
const hintLine = (html) => (has('hover card.hint') ? `<div class="tt-hint">${html}</div>` : '');

/**
 * Tooltip HTML for a picked link / joint / frame.
 * @param {{kind, name, dragging?}} pick
 */
export function describe(pick, robot, { manual, dragJoint }) {
  const { model } = robot;
  const worldOf = (obj) => {
    obj.updateWorldMatrix(true, false);
    const p = obj.getWorldPosition(obj.position.clone());
    return [p.x, p.y, p.z];
  };
  const placed = robot.root.parent && (robot.root.parent.position.lengthSq() > 1e-12 || robot.root.parent.quaternion.w < 1 - 1e-9);
  if (pick.kind === 'link') {
    const link = model.links.get(pick.name);
    const pj = model.parentJoint.get(pick.name);
    const kids = model.childJoints.get(pick.name) || [];
    const vis = link.visuals;
    const mat = vis.find((v) => v.material?.color)?.material;
    const pose = robot.poseOf(robot.links.get(pick.name).obj);
    let geom = 'no visual geometry';
    if (vis.length === 1) geom = geomSummary(vis[0].geometry);
    else if (vis.length > 1) geom = `${vis.length} visuals<br>${vis.slice(0, 4).map((v) => geomSummary(v.geometry)).join('<br>')}${vis.length > 4 ? '<br>…' : ''}`;
    const inertial = link.inertial;
    const hint = manual && dragJoint ? `Drag to move <b>${esc(dragJoint)}</b> · Alt-drag to orbit · click to ${isViewer() ? 'select' : 'edit'}` : isViewer() ? 'Click to select' : 'Click to show in the editor';
    return (
      head('link', pick.name, pick.collision ? 'link · collision' : 'link') +
      rows('link', [
        ['Parent joint', pj ? `${esc(pj)} <small>(${model.joints.get(pj).type})</small>` : 'none (root link)'],
        kids.length && ['Child joints', kids.map(esc).join(', ')],
        ['Geometry', geom],
        mat && ['Material', `${swatch(mat.color)}${esc(mat.name || 'inline')} <small>${mat.color.map((c) => n(c, 2)).join(' ')}</small>`],
        inertial && ['Mass', massText(inertial.mass, 4) || valueText('mass', inertial.mass)],
        inertial && ['Center of mass', place(inertial.origin.xyz)],
        inertial?.inertia && ['Inertia', [['ixx', 'iyy', 'izz'], ['ixy', 'ixz', 'iyz']].filter((of, i) => !i || of.some((k) => inertial.inertia[k]))
          .map((of) => of.map((k) => `<small>${k}</small> ${numberText('inertia', inertial.inertia[k])}`).join(' ')).join('<br>') + ` ${unitOf('inertia').name}`],
        inertial && !isZero(inertial.origin.rpy) && ['Inertia axes', `${turned(inertial.origin.rpy)} <small>rpy</small>`],
        link.collisions.length && ['Collision', `${link.collisions.length} shape${link.collisions.length > 1 ? 's' : ''}`],
        ['Position', place(pose.xyz)],
        placed && ['In world', place(worldOf(robot.links.get(pick.name).obj))],
      ]) +
      hintLine(hint)
    );
  }

  if (pick.kind === 'joint') {
    const j = model.joints.get(pick.name);
    const lim = jointLimits(j);
    const v = robot.getValue(pick.name);
    const out = robot.isOutOfLimits(pick.name);
    const movable = MOVABLE_TYPES.has(j.type);
    const kinds = jointKinds(j.type);
    const other = units.angle === 'deg' ? `${n(v, 3)} rad` : angleText(v);
    const now = `${jointText(j, v)}${j.type === 'prismatic' ? '' : ` <small>(${other})</small>`}`;
    const effortVel = j.limit && (j.limit.effort !== null || j.limit.velocity !== null)
      ? [j.limit.effort !== null && valueText(kinds.effort, j.limit.effort), j.limit.velocity !== null && valueText(kinds.speed, j.limit.velocity)].filter(Boolean).join(' · ')
      : null;
    let hint = isViewer() ? 'Click to select' : 'Click to show in the editor';
    if (movable && manual) hint = j.mimic ? `Drag or scroll to move (drives <b>${esc(j.mimic.joint)}</b>) · click to ${isViewer() ? 'select' : 'edit'}` : `Drag or scroll to move (Shift: fine) · Alt-drag to orbit · click to ${isViewer() ? 'select' : 'edit'}`;
    if (pick.dragging) hint = 'Dragging…';
    return (
      head('joint', pick.name, j.type) +
      rows('joint', [
        ['Connects', `${esc(j.parent)} → ${esc(j.child)}`],
        movable && ['Position', `<span class="tt-value">${now}</span>${out ? ' <span class="tt-out">outside limits</span>' : robot.isPastSoftLimits(pick.name) ? ' <span class="tt-out">past the soft limits</span>' : ''}`],
        movable && ['Limits', lim ? `${jointText(j, lim.lower)} … ${jointText(j, lim.upper)}` : j.type === 'continuous' ? 'none (continuous)' : 'missing <limit>'],
        effortVel && ['Max', effortVel],
        j.safety && robot.display.softLimits && ['Safety', safetyText(j)],
        movable && ['Axis', vec(j.axis, 3)],
        ['Origin xyz', place(j.origin.xyz)],
        !isZero(j.origin.rpy) && ['Origin rpy', units.angle === 'deg' ? turned(j.origin.rpy) : `${vec(j.origin.rpy)} rad`],
        j.mimic && ['Mimics', `${esc(j.mimic.joint)} × ${j.mimic.multiplier}${j.mimic.offset ? ` + ${jointText(j, j.mimic.offset)}` : ''}`],
        j.dynamics && ['Dynamics', `damping ${j.dynamics.damping} · friction ${valueText(kinds.effort, j.dynamics.friction)}`],
      ]) +
      hintLine(hint)
    );
  }

  // frame
  const link = robot.links.get(pick.name);
  const pose = robot.poseOf(link.obj);
  const pj = model.parentJoint.get(pick.name);
  const parent = pj ? model.joints.get(pj).parent : null;
  const scrolls = manual && pj && MOVABLE_TYPES.has(model.joints.get(pj).type);
  return (
    head('frame', pick.name, 'frame') +
    rows('frame', [
      ['Parent frame', parent ? esc(parent) : `none (root, <i>${esc(model.name)}</i>)`],
      ['Position', place(pose.xyz)],
      ['Orientation', `${turned(pose.rpy)} <small>rpy</small>`],
      placed && ['In world', place(worldOf(link.obj))],
      ['Root frame', esc(model.roots[0] || '')],
    ]) +
    hintLine(`Axes: <b style="color:#d03b3b">x</b> <b style="color:#2fa84f">y</b> <b style="color:#2f6fd0">z</b> · ${scrolls ? `scroll to move <b>${esc(pj)}</b> · ` : ''}click to edit`)
  );
}

/** Tooltip HTML for a place on a joint's slider where parts collide. hits: [{ a, b, from, to }] */
export function describeCollisions(j, hits) {
  return head('joint', 'Collision', j.name) + listed(hits.map(({ a, b, from, to }) => [`${esc(a)} ↔ ${esc(b)}`, `${jointText(j, from)} … ${jointText(j, to)}`])) +
    '<div class="tt-hint">With the other joints as they are now</div>';
}

export class Tooltip {
  constructor(el) {
    this.el = el;
    this.visible = false;
  }

  show(html, x, y) {
    if (this.html !== html) {
      this.el.innerHTML = html;
      this.html = html;
    }
    this.el.classList.add('show');
    this.visible = true;
    this.move(x, y);
  }

  move(x, y) {
    if (!this.visible || x === undefined) return;
    const pad = 16;
    const { offsetWidth: w, offsetHeight: h } = this.el;
    let left = x + pad;
    let top = y + pad;
    if (left + w > window.innerWidth - 8) left = x - w - pad;
    if (top + h > window.innerHeight - 8) top = Math.max(8, y - h - pad);
    this.el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  hide() {
    this.visible = false;
    this.html = null;
    this.el.classList.remove('show');
  }
}
