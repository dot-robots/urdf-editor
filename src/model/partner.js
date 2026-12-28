// The collision shapes with an open visual 3D file, or the visual ones with a collision file, and where the visual is outside.
import { DEFAULT_DISPLAY, OutsideCheck, RobotView } from '../../vendor/3dview/engine.js';
import { $ } from '../app/dom.js';
import { outsideText } from './outside.js';

/** The link by itself, as a model for a RobotView. */
export const onlyLink = (model, link) => ({ ...model, links: new Map([[link, model.links.get(link)]]), joints: new Map(), roots: [link], childJoints: new Map(), parentJoint: new Map() });

/** group: what the open file is in. use(): { link, kind, index } it's looked at as, or undefined */
export function setupPartner({ viewer, robots, group, use }) {
  const [box, note] = ['meshPartner', 'meshPartnerNote'].map($);
  let view = null;
  let running = null;
  let found = null;

  function clear() {
    running?.abort();
    found?.dispose();
    view?.dispose();
    running = found = view = null;
    note.textContent = '';
  }
  async function render() {
    clear();
    const u = robots.file && use();
    const other = u?.kind === 'visual' ? 'collision' : 'visual';
    const link = u && robots.active.model.links.get(u.link);
    const there = !!link?.[`${other}s`].length;
    box.closest('.mesh-partner').hidden = !u;
    if (!u) return;
    box.disabled = !there;
    $('meshPartnerName').textContent = there ? `Show the ${other} shape of ${u.link} with it` : `${u.link} has no ${other} shape`;
    if (!there || !box.checked) return viewer.redraw();
    const mine = running = new AbortController();
    const drawn = view = new RobotView(onlyLink(robots.active.model, u.link), robots.active.meshLib, { display: { ...DEFAULT_DISPLAY, joints: false, limits: false, names: false, frames: false, connections: false, collision: true } });
    // The open file is drawn already, in its own frame: the link goes around that.
    const looks = {};
    link[`${u.kind}s`].forEach((_, i) => (looks[`${u.link} ${u.kind} ${i}`] = i === u.index ? 0 : 0.35));
    link[`${other}s`].forEach((_, i) => (looks[`${u.link} ${other} ${i}`] = 0.35));
    drawn.setShapeLooks(looks);
    const place = drawn.links.get(u.link)[u.kind].children[u.index];
    drawn.root.updateMatrixWorld(true);
    drawn.root.applyMatrix4(place.matrixWorld.clone().invert());
    group.add(drawn.root);
    note.textContent = 'Comparing…';
    try {
      await drawn.ready;
      if (mine.signal.aborted) return;
      const result = await OutsideCheck.find(drawn, { tolerance: 0.001, signal: mine.signal });
      if (mine.signal.aborted) return void result.dispose();
      found = result;
      drawn.root.parent.parent.add(found.group); // it has its places in the world already
      const [of] = found.links;
      note.textContent = of?.share ? `Red: the visual shape comes out of the collision shape there. ${outsideText(of)}.` : 'The visual shape is all inside of the collision shape.';
    } catch (err) {
      if (!mine.signal.aborted) note.textContent = `They couldn’t be compared: ${err.message}.`;
    }
    viewer.redraw();
  }
  box.addEventListener('change', render);
  return { render, clear };
}
