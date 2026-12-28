// Where the visual shape of a part comes out of its collision shape: in red on the robot, with a list of the parts.
import { OutsideCheck } from '../../vendor/3dview/engine.js';
import { resettable } from '../app/range-reset.js';
import { $, esc } from '../app/dom.js';
import { lengthText, onUnits } from './units.js';

const TOLERANCE = 1; // mm

/** "12% is outside, up to 3.1 mm", or what there is to say instead. of: one of OutsideCheck's links */
export function outsideText({ share, most, missing }) {
  if (missing) return `no ${missing} shape`;
  if (!share) return 'all inside';
  return `${share < 0.01 ? 'under 1' : Math.round(share * 100)}% outside, up to ${lengthText(most, true)}`;
}

/** onPick(link) */
export function setupOutside({ viewer, robots, toast, onPick }) {
  const [box, slider, list, note] = ['checkOutside', 'outsideTolerance', 'outsideList', 'outsideNote'].map($);
  const group = viewer.addGroup('outside');
  let found = null;
  let running = null; // an AbortController
  const tolerance = () => Number(slider.value) / 1000;

  function render() {
    $('outsideCard').hidden = !box.checked;
    $('outsideToleranceOut').textContent = lengthText(tolerance(), true);
    if (!found) return;
    const links = [...found.links].sort((a, b) => (b.most || 0) - (a.most || 0) || !!a.missing - !!b.missing);
    const out = links.filter((l) => l.share).length;
    note.textContent = out ? `Red: where the visual shape of ${out === 1 ? 'a part is' : `${out} parts is`} outside of the collision shape. The darker, the farther.` : 'No visual shape comes out of its collision shape.';
    list.innerHTML = links.map((l) => `<button type="button" data-link="${esc(l.link)}" data-find="link" title="Click to select it"><span>${esc(l.link)}</span><small>${outsideText(l)}</small></button>`).join('');
  }
  function clear() {
    running?.abort();
    running = null;
    found?.dispose();
    found = null;
    viewer.redraw();
  }
  async function run() {
    clear();
    list.innerHTML = '';
    render();
    const view = robots.active?.view;
    if (!box.checked || !view || robots.file) return;
    const mine = running = new AbortController();
    note.textContent = 'Comparing…';
    try {
      await view.ready;
      if (mine.signal.aborted) return;
      const result = await OutsideCheck.find(view, { tolerance: tolerance(), signal: mine.signal, onProgress: (v) => (note.textContent = `Comparing… ${Math.round(v * 100)}%`) });
      if (mine.signal.aborted) return void result.dispose();
      found = result;
      group.add(found.group);
      viewer.redraw();
      render();
    } catch (err) {
      if (mine.signal.aborted) return;
      note.textContent = '';
      toast(`The shapes couldn’t be compared: ${err.message}.`, true);
    }
  }
  box.addEventListener('change', run);
  resettable(slider, TOLERANCE, $('outsideToleranceOut'));
  slider.addEventListener('input', () => {
    if (found) found.tolerance = tolerance();
    viewer.redraw();
    render();
  });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-link]');
    if (b) onPick(b.dataset.link);
  });
  let soon = 0;
  for (const type of ['active', 'rebuilt', 'file']) robots.addEventListener(type, () => {
    clear(); // it's about shapes that may be gone
    clearTimeout(soon);
    if (box.checked) soon = setTimeout(run, 300); // typing changes the URDF at every key
  });
  onUnits(render);
}
