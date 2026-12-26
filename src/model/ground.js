// Lifting a robot until nothing is under the ground: a preview, that can then be written in the URDF.
import { $, esc } from '../app/dom.js';
import { lengthText, onUnits } from './units.js';

const round = (v) => Math.ceil(v * 1e5 - 0.01) / 1e5; // up, to 0.01 mm; the 3D view's numbers are off by less than that 0.01

/** The lowest point of what's in the 3D view of a robot: { z, link }. Links without a visual count with their collision shape. */
export function lowestPoint(view) {
  view.root.updateWorldMatrix(true, true);
  let lowest = { z: Infinity, link: null };
  for (const [link, l] of view.links) {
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

/** The edits (see editor.edit) that move everything on the root links up, so that the links' own frames stay at the ground. */
export function liftEdits(model, up) {
  const edits = [];
  const add = (path, [x, y, z]) => edits.push({ path: [...path, { tag: 'origin' }], attrs: { xyz: [x, y, +(z + up).toFixed(6)].join(' ') } });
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

/** onKeep(edits, message) => were they made? */
export function setupGround({ viewer, robots, toast, onKeep }) {
  const liftOf = (e) => e?.group.position.z || 0;

  function put(e, z) {
    e.group.position.z = z;
    viewer.updateGround();
    render();
  }

  function lift() {
    const e = robots.active;
    if (!e?.view) return;
    e.group.position.z = 0; // from where the URDF has it, also when it's lifted already
    const { z, link } = lowestPoint(e.view);
    const up = z < -1e-5 ? round(-z) : 0;
    e.lowest = link;
    e.liftLeft = false;
    put(e, up);
    if (!up) toast(link ? 'Nothing is under the ground, so it stays where it is.' : 'This robot has no shapes to lift.');
  }

  function keep() {
    const e = robots.active;
    const up = liftOf(e);
    const { roots } = e.model;
    e.group.position.z = 0; // the URDF has it from here on
    const done = onKeep(liftEdits(e.model, up), `${roots.join(', ')} is at the ground now, with the robot on top of it. Undo takes it back.`);
    put(e, done ? 0 : up);
  }

  function render() {
    const e = robots.active;
    const up = liftOf(e);
    $('groundCard').hidden = !up || e.liftLeft;
    $('groundLeft').hidden = !up || !e.liftLeft;
    if (!up) return;
    $('groundLeft').firstChild.textContent = `Shown ${lengthText(up, true)} higher than in the URDF.`;
    const root = esc(e.model.roots.join(', '));
    $('groundTitle').textContent = `Lifted ${lengthText(up, true)}`;
    $('groundNote').innerHTML = `Until the lowest part, <b>${esc(e.lowest)}</b>, was on the ground. Make this the new position of <b>${root}</b> in the URDF? Its frame will be at the ground, and everything on it moves up.`;
  }

  $('groundKeep').addEventListener('click', keep);
  for (const b of [$('groundBack'), $('groundLeft').lastElementChild]) b.addEventListener('click', () => put(robots.active, 0));
  $('groundClose').addEventListener('click', () => {
    robots.active.liftLeft = true;
    render();
  });
  robots.addEventListener('active', render);
  onUnits(render);
  return { lift };
}
