import { MOVABLE_TYPES, jointLimits } from '../../vendor/3dview/engine.js';
import { fmtJoint, safetyText } from '../model/joints.js';
import { esc } from './dom.js';

const n = (v, d = 3) => {
  const s = Number(v).toFixed(d);
  return s === `-${(0).toFixed(d)}` ? (0).toFixed(d) : s;
};
const vec = (a, d = 3) => `(${a.map((v) => n(v, d)).join(', ')})`;
const deg = (r) => `${n((r * 180) / Math.PI, 1)}°`;
const rpyDeg = (a) => `(${a.map(deg).join(', ')})`;
const isZero = (a) => a.every((v) => Math.abs(v) < 1e-12);

function geomSummary(g) {
  if (!g) return 'none';
  switch (g.type) {
    case 'box':
      return `box ${g.size.map((v) => n(v, 3)).join(' × ')} m`;
    case 'cylinder':
      return `cylinder r ${n(g.radius)} × l ${n(g.length)} m`;
    case 'capsule':
      return `capsule r ${n(g.radius)} × l ${n(g.length)} m`;
    case 'sphere':
      return `sphere r ${n(g.radius)} m`;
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
const rows = (pairs) => `<dl class="tt-grid">${pairs.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;

/**
 * Tooltip HTML for a picked link / joint / frame.
 * @param {{kind, name, dragging?}} pick
 */
export function describe(pick, robot, { degrees, manual, dragJoint }) {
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
    const hint = manual && dragJoint ? `Drag to move <b>${esc(dragJoint)}</b> · Alt-drag to orbit · click to edit` : 'Click to show in the editor';
    return (
      head('link', pick.name, pick.collision ? 'link · collision' : 'link') +
      rows([
        ['Parent joint', pj ? `${esc(pj)} <small>(${model.joints.get(pj).type})</small>` : 'none (root link)'],
        kids.length && ['Child joints', kids.map(esc).join(', ')],
        ['Geometry', geom],
        mat && ['Material', `${swatch(mat.color)}${esc(mat.name || 'inline')} <small>${mat.color.map((c) => n(c, 2)).join(' ')}</small>`],
        inertial && ['Mass', `${n(inertial.mass, 3)} kg`],
        inertial && ['Centre of mass', `${vec(inertial.origin.xyz)} m`],
        inertial?.inertia && ['Inertia', [['ixx', 'iyy', 'izz'], ['ixy', 'ixz', 'iyz']].filter((of, i) => !i || of.some((k) => inertial.inertia[k]))
          .map((of) => of.map((k) => `<small>${k}</small> ${inertial.inertia[k]}`).join(' ')).join('<br>')],
        inertial && !isZero(inertial.origin.rpy) && ['Inertia axes', `${rpyDeg(inertial.origin.rpy)} <small>rpy</small>`],
        link.collisions.length && ['Collision', `${link.collisions.length} shape${link.collisions.length > 1 ? 's' : ''}`],
        ['Position', `${vec(pose.xyz)} m`],
        placed && ['In world', `${vec(worldOf(robot.links.get(pick.name).obj))} m`],
      ]) +
      `<div class="tt-hint">${hint}</div>`
    );
  }

  if (pick.kind === 'joint') {
    const j = model.joints.get(pick.name);
    const lim = jointLimits(j);
    const v = robot.getValue(pick.name);
    const out = robot.isOutOfLimits(pick.name);
    const movable = MOVABLE_TYPES.has(j.type);
    const f = fmtJoint(j, v, degrees);
    const valueText = j.type === 'prismatic' ? `${f.text} m` : degrees ? `${f.text}° <small>(${n(v, 3)} rad)</small>` : `${f.text} rad <small>(${deg(v)})</small>`;
    const limText = (x) => {
      const t = fmtJoint(j, x, degrees);
      return t.unit === '°' ? `${t.text}°` : `${t.text} ${t.unit}`;
    };
    const units = j.type === 'prismatic' ? ['N', 'm/s'] : ['N·m', 'rad/s'];
    const effortVel = j.limit && (j.limit.effort !== null || j.limit.velocity !== null)
      ? [j.limit.effort !== null && `${j.limit.effort} ${units[0]}`, j.limit.velocity !== null && `${j.limit.velocity} ${units[1]}`].filter(Boolean).join(' · ')
      : null;
    let hint = 'Click to show in the editor';
    if (movable && manual) hint = j.mimic ? `Drag or scroll to move (drives <b>${esc(j.mimic.joint)}</b>) · click to edit` : 'Drag or scroll to move (Shift: fine) · Alt-drag to orbit · click to edit';
    if (pick.dragging) hint = 'Dragging…';
    return (
      head('joint', pick.name, j.type) +
      rows([
        ['Connects', `${esc(j.parent)} → ${esc(j.child)}`],
        movable && ['Position', `<span class="tt-value">${valueText}</span>${out ? ' <span class="tt-out">outside limits</span>' : robot.isPastSoftLimits(pick.name) ? ' <span class="tt-out">past the soft limits</span>' : ''}`],
        movable && ['Limits', lim ? `${limText(lim.lower)} … ${limText(lim.upper)}` : j.type === 'continuous' ? 'none (continuous)' : 'missing <limit>'],
        effortVel && ['Max', effortVel],
        j.safety && robot.display.softLimits && ['Safety', safetyText(j, degrees)],
        movable && ['Axis', vec(j.axis, 3)],
        ['Origin xyz', `${vec(j.origin.xyz)} m`],
        !isZero(j.origin.rpy) && ['Origin rpy', `${vec(j.origin.rpy)} <small>${rpyDeg(j.origin.rpy)}</small>`],
        j.mimic && ['Mimics', `${esc(j.mimic.joint)} × ${j.mimic.multiplier}${j.mimic.offset ? ` + ${j.mimic.offset}` : ''}`],
        j.dynamics && ['Dynamics', `damping ${j.dynamics.damping} · friction ${j.dynamics.friction}`],
      ]) +
      `<div class="tt-hint">${hint}</div>`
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
    rows([
      ['Parent frame', parent ? esc(parent) : `none (root, <i>${esc(model.name)}</i>)`],
      ['Position', `${vec(pose.xyz)} m`],
      ['Orientation', `${rpyDeg(pose.rpy)} <small>rpy</small>`],
      placed && ['In world', `${vec(worldOf(link.obj))} m`],
      ['Root frame', esc(model.roots[0] || '')],
    ]) +
    `<div class="tt-hint">Axes: <b style="color:#d03b3b">x</b> <b style="color:#2fa84f">y</b> <b style="color:#2f6fd0">z</b> · ${scrolls ? `scroll to move <b>${esc(pj)}</b> · ` : ''}click to edit</div>`
  );
}

/** Tooltip HTML for a place on a joint's slider where parts collide. hits: [{ a, b, from, to }] */
export function describeCollisions(j, hits, degrees) {
  const show = (v) => {
    const t = fmtJoint(j, v, degrees);
    return `${t.text}${t.unit === '°' ? '°' : ` ${t.unit}`}`;
  };
  return head('joint', 'Collision', j.name) + rows(hits.map(({ a, b, from, to }) => [`${esc(a)} ↔ ${esc(b)}`, `${show(from)} … ${show(to)}`])) +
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
