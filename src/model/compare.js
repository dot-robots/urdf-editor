// Before and after of a 3D file or a whole robot: a switch to look at either for as long as you like, with what goes in red.
import { RobotView, goneWires } from '../../vendor/3dview/engine.js';

/** el: two buttons with data-which "before" and "after". onShow(before): one was chosen. @returns set(which): show it as chosen */
export function setupCompare(el, onShow) {
  const set = (which) => {
    for (const b of el.children) {
      b.classList.toggle('active', b.dataset.which === which);
      b.setAttribute('aria-pressed', b.dataset.which === which);
    }
  };
  el.addEventListener('click', ({ target }) => {
    const { which } = target.dataset;
    if (!which || target.classList.contains('active')) return;
    set(which);
    onShow(which === 'before');
  });
  return set;
}

/** The wires of `view` that aren't there any more with the files of another MeshLibrary, in red on it. still(): is this still wanted? @returns what to dispose() of, or null */
export async function redWires(view, meshLib, still) {
  const after = new RobotView(view.model, meshLib, { display: { ...view.display, density: false, wire: 'off' } });
  try {
    await Promise.all([view.ready, after.ready]);
    if (!still()) return null;
    for (const name of after.values.keys()) after.setValue(name, view.getValue(name));
    const gone = await goneWires(view, after);
    if (still()) return gone;
    gone.dispose();
    return null;
  } finally {
    after.dispose();
  }
}
