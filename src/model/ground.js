// Lifting a part, with everything that hangs from it, until nothing of it is under the ground: a preview, that can then be
// written in the URDF. For the first part that's the whole robot.
import { $, esc } from '../app/dom.js';
import { lengthText, onUnits } from './units.js';

const round = (v) => Math.ceil(v * 1e5 - 0.01) / 1e5; // up, to 0.01 mm; the 3D view's numbers are off by less than that 0.01

/** A link and all that hang from it. */
export function partsFrom(model, link) {
  const out = new Set([link]);
  for (const l of out) for (const j of model.childJoints.get(l) || []) out.add(model.joints.get(j).child);
  return out;
}

/** The lowest point of what's in the 3D view of these links: { z, link }. Links without a visual count with their collision shape. */
export function lowestPoint(view, links = view.links) {
  view.root.updateWorldMatrix(true, true);
  let lowest = { z: Infinity, link: null };
  for (const [link, l] of view.links) {
    if (!links.has(link)) continue;
    (l.data.visuals.length ? l.visual : l.collision).traverse((o) => {
      const p = o.isMesh && o.geometry.attributes.position;
      if (!p) return;
      const m = o.matrixWorld.elements;
      for (let i = 0; i < p.count; i++) {
        const z = m[2] * p.getX(i) + m[6] * p.getY(i) + m[10] * p.getZ(i) + m[14];
        if (z < lowest.z) lowest = { z, link };
      }
    });
  }
  return lowest;
}

const moved = ([x, y, z], [a, b, c]) => [x + a, y + b, z + c].map((v, i) => ([a, b, c][i] ? +v.toFixed(6) : v)).join(' ');

/** The edits (see editor.edit) that move everything on the root links up, so that the links' own frames stay at the ground. */
export function liftEdits(model, up) {
  const edits = [];
  const add = (path, xyz) => edits.push({ path: [...path, { tag: 'origin' }], attrs: { xyz: moved(xyz, [0, 0, up]) } });
  for (const name of model.roots) {
    const link = model.links.get(name);
    const path = [{ tag: 'link', name }];
    link.visuals.forEach((v, index) => add([...path, { tag: 'visual', index }], v.origin.xyz));
    link.collisions.forEach((c, index) => add([...path, { tag: 'collision', index }], c.origin.xyz));
    if (link.inertial) add([...path, { tag: 'inertial' }], link.inertial.origin.xyz);
    for (const joint of model.childJoints.get(name) || []) add([{ tag: 'joint', name: joint }], model.joints.get(joint).origin.xyz);
  }
  return edits;
}

/** The edit that moves one joint's origin. by: [x, y, z] in the frame of the part it's on */
export const jointEdit = (model, joint, by) => ({ path: [{ tag: 'joint', name: joint }, { tag: 'origin' }], attrs: { xyz: moved(model.joints.get(joint).origin.xyz, by) } });

/** chosen(): the link to lift, or null for the whole robot. onKeep(edits, message) => were they made? */
export function setupGround({ viewer, robots, toast, chosen, onKeep }) {
  // e.lift: { up, lowest, joint: null for the whole robot, part, by: [x, y, z] in the frame the joint is in }

  /** Draws the robot with its lift, or without. */
  function place(e) {
    const { up = 0, joint, by } = e.lift || {};
    e.group.position.z = joint ? 0 : up;
    if (joint) e.view.joints.get(joint).origin.position.fromArray(e.model.joints.get(joint).origin.xyz.map((v, i) => v + by[i]));
    viewer.updateGround();
    viewer.redraw();
  }
  function drop(e) {
    if (!e.lift) return;
    const { joint } = e.lift;
    e.lift = null;
    e.group.position.z = 0;
    if (joint && e.view?.joints.has(joint)) e.view.joints.get(joint).origin.position.fromArray(e.model.joints.get(joint).origin.xyz);
    viewer.updateGround();
    viewer.redraw();
  }

  function lift() {
    const e = robots.active;
    if (!e?.view) return;
    drop(e); // from where the URDF has it, also when it's lifted already
    const link = chosen();
    const joint = (link && e.model.parentJoint.get(link)) || null;
    const { z, link: lowest } = lowestPoint(e.view, joint ? partsFrom(e.model, link) : undefined);
    const up = z < -1e-5 ? round(-z) : 0;
    render();
    if (!up) return void toast(!lowest ? `${joint ? link : 'This robot'} has no shapes to lift.` : `Nothing${joint ? ` of ${link}` : ''} is under the ground, so it stays where it is.`);
    // Up, as the frame has it that the joint is in.
    const m = joint && e.view.links.get(e.model.joints.get(joint).parent).obj.matrixWorld.elements;
    e.lift = { up, lowest, joint, part: link, by: joint && [m[2] * up, m[6] * up, m[10] * up] };
    place(e);
    render();
  }

  function keep() {
    const e = robots.active;
    const was = e.lift;
    const { up, joint, part, by } = was;
    drop(e); // the URDF has it from here on
    const done = joint ? onKeep([jointEdit(e.model, joint, by)], `${part} is ${lengthText(up, true)} higher now, with what’s on it. Undo takes it back.`)
      : onKeep(liftEdits(e.model, up), `${e.model.roots.join(', ')} is at the ground now, with the robot on top of it. Undo takes it back.`);
    if (!done) {
      e.lift = was;
      place(e);
    }
    render();
  }

  function render() {
    const e = robots.active;
    const link = chosen();
    const one = !!link && !!e?.model?.parentJoint.get(link);
    $('liftWhat').textContent = one ? `${link}, with what’s on it` : 'the whole robot';
    const l = e?.lift;
    $('groundCard').hidden = !l || !!l.left;
    $('groundLeft').hidden = !l || !l.left;
    if (!l) return;
    const height = lengthText(l.up, true);
    $('groundLeft').firstChild.textContent = `${l.joint ? l.part : 'The robot'} is shown ${height} higher than in the URDF.`;
    $('groundTitle').textContent = `Lifted ${height}`;
    const root = esc(e.model.roots.join(', '));
    $('groundNote').innerHTML = l.joint ? `Until the lowest part of it, <b>${esc(l.lowest)}</b>, was on the ground. Make this the new position of <b>${esc(l.part)}</b> in the URDF? What’s on it moves along, and the rest of the robot stays.`
      : `Until the lowest part, <b>${esc(l.lowest)}</b>, was on the ground. Make this the new position of <b>${root}</b> in the URDF? Its frame will be at the ground, and everything on it moves up.`;
  }

  $('groundKeep').addEventListener('click', keep);
  for (const b of [$('groundBack'), $('groundLeft').lastElementChild]) b.addEventListener('click', () => {
    drop(robots.active);
    render();
  });
  $('groundClose').addEventListener('click', () => {
    robots.active.lift.left = true;
    render();
  });
  robots.addEventListener('active', render);
  robots.addEventListener('rebuilt', ({ detail: e }) => { // it's drawn from the URDF again
    if (!e.lift?.joint) return;
    if (e.view?.joints.has(e.lift.joint)) place(e);
    else e.lift = null;
    render();
  });
  onUnits(render);
  return { lift, render };
}
