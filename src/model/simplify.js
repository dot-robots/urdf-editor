// Fewer triangles for a 3D file that look the same: the 3D view shows the result, or the original with what goes in red, before anything is changed.
import { $ } from '../app/dom.js';
import { canCut } from '../app/mesh-faces.js';
import { LEVELS } from '../app/mesh-simplify.js';
import { changeMesh, moveBar } from '../app/mesh-work.js';
import { extOf } from '../app/package-files.js';
import { resettable } from '../app/range-reset.js';
import { setupCompare } from './compare.js';
import { bytes } from './debug.js';

/**
 * current(): { ms: how long it took to load, file: { path, file } or null } of the 3D file that's open. onPreview(content or null): draw it like this,
 * resolves when it's drawn. onCompare(on): draw the original instead. onLook(): it starts or ends. onEdit(path, content): change the file.
 */
export function setupSimplify({ toast, current, onPreview, onCompare, onLook, onEdit }) {
  let running = null; // AbortController, from the start to the end of it
  let result = null; // { out, before, after }
  const level = $('simplifyLevel');
  const normal = level.value;
  const compare = setupCompare($('simplifyCompare'), (before) => running && onCompare(before));
  const number = (n) => n.toLocaleString('en');
  const progress = (value, ms) => moveBar($('simplifyProgress'), value, ms);

  function render(busy = null) {
    $('simplifyStart').hidden = !!running;
    $('simplifyBusy').hidden = !busy;
    $('simplifyFound').hidden = !!busy || !running;
    if (busy) $('simplifyDoing').textContent = busy;
    $('simplifyLevelOut').textContent = LEVELS[level.value].name;
    level.setAttribute('aria-valuetext', LEVELS[level.value].name);
    if (!result) return;
    const { out, before, after } = result;
    const less = after < before;
    $('simplifyTitle').textContent = less ? `${number(after)} triangles instead of ${number(before)} (−${Math.round(100 - (100 * after) / before)}%)` : 'It has no triangles to spare';
    $('simplifyNote').textContent = less ? `The file would be ${bytes(out.length)} instead of ${bytes(current().file.file.size)}. This is how it would look. Turn it and look closely. In the original, the wires that go are red.` : 'Move the slider if it may look a little different.';
    $('simplifyApply').disabled = !less;
    $('simplifyCompare').hidden = !less;
  }

  async function run() {
    const { ms, file: { path, file } } = current();
    running?.abort();
    const mine = (running = new AbortController());
    progress(0);
    render('Finding triangles it can do without…');
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      progress(0.7, Math.max(300, data.length / 10_000)); // about 10 MB a second
      const done = await changeMesh({ ext: extOf(path), data, level: LEVELS[level.value] }, { signal: mine.signal, onProgress: () => {} });
      if (running !== mine) return;
      // The page stands still while the new file is read.
      render('Drawing it…');
      progress(0.97, Math.max(300, (ms * done.out.length) / file.size));
      await new Promise((resolve) => setTimeout(resolve, 100)); // so the bar is moving before that
      if (running !== mine) return;
      await onPreview(done.after < done.before ? done.out : null);
      if (running !== mine) return;
      result = done;
      compare('after');
      render();
    } catch (err) {
      if (running !== mine) return; // stopped
      stop();
      toast(`It can’t be simplified: ${err.message}.`, true);
    }
  }

  /** Ends it and shows the file as it is. Returns if there was something to end. */
  function stop() {
    if (!running) return false;
    running.abort();
    running = result = null;
    level.value = normal;
    showReset();
    render();
    onPreview(null);
    onLook();
    return true;
  }

  $('simplifyStart').addEventListener('click', () => {
    const { file } = current();
    if (!file) return toast('To simplify it, open the robot from its files or its folder.', true);
    if (!canCut(extOf(file.path))) return toast('STL, Collada (.dae) and OBJ files can be simplified, not this kind.', true);
    run();
    return onLook();
  });
  const showReset = resettable(level, normal, $('simplifyLevelOut'));
  level.addEventListener('input', () => {
    $('simplifyLevelOut').textContent = LEVELS[level.value].name;
  });
  level.addEventListener('change', run);
  for (const id of ['simplifyStop', 'simplifyCancel']) $(id).addEventListener('click', stop);

  $('simplifyApply').addEventListener('click', async () => {
    const { file: { path, file } } = current();
    const { out, before, after } = result;
    const size = file.size;
    stop();
    try {
      await onEdit(path, out);
      toast(`${number(before - after)} triangles fewer: ${bytes(size)} is ${bytes(out.length)} now. Undo brings them back.`);
    } catch (err) {
      toast(`Nothing was changed: ${err.message}.`, true);
    }
  });
  render();

  return {
    stop,
    get on() {
      return !!running;
    },
  };
}
