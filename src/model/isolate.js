// One shape by itself, where it is on the robot, with the rest hidden or faint. A 3D file then has the side panel to itself, so
// what's done there (simplifying it, say) is about this one.
import { $ } from '../app/dom.js';
import { resettable } from '../app/range-reset.js';
import { keyOf } from './shapes.js';

/** onOpen(shape), onClose(): a 3D file is opened in its place, or put away */
export function setupIsolate({ viewer, robots, onOpen, onClose }) {
  const slider = $('isolateRest');
  let shape = null;

  function show() {
    $('isolateCard').hidden = !shape;
    if (!shape) return;
    $('isolateTitle').textContent = `Only ${shape.filename?.split('/').pop() || `the ${shape.kind} shape`} of ${shape.link}`;
    const { rest } = robots.around;
    slider.value = rest;
    showReset();
    $('isolateRestOut').textContent = rest ? `${Math.round(rest * 100)}%` : 'hidden';
  }
  /** Ends it. The camera stays. Returns if there was something to end. */
  function end() {
    if (!shape) return false;
    const { filename } = shape;
    shape = robots.around = null;
    show();
    robots.syncViewer();
    viewer.redraw();
    if (filename) onClose();
    return true;
  }
  const showReset = resettable(slider, 0, $('isolateRestOut'));
  slider.addEventListener('input', () => {
    robots.around.rest = Number(slider.value);
    robots.syncViewer();
    viewer.redraw();
    show();
  });
  for (const id of ['isolateAll', 'isolateClose']) $(id).addEventListener('click', end);
  robots.addEventListener('active', end);
  robots.addEventListener('rebuilt', ({ detail: e }) => { // it may be gone from the URDF
    if (shape && e === robots.active && !e.model?.links.get(shape.link)?.[`${shape.kind}s`][shape.index]) end();
  });

  return {
    end,
    start(next) {
      end();
      shape = next;
      robots.around = { key: keyOf(next), shape: next, rest: 0 };
      if (next.filename) onOpen(next);
      else robots.syncViewer();
      show();
    },
    get on() {
      return !!shape;
    },
  };
}
