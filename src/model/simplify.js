// Fewer triangles for a 3D file that look the same: the 3D view shows the result, and holding a button the original, before anything is changed.
import { $ } from '../app/dom.js';
import { canCut } from '../app/mesh-faces.js';
import { LEVELS } from '../app/mesh-simplify.js';
import { changeMesh, moveBar } from '../app/mesh-work.js';
import { extOf } from '../app/package-files.js';
import { bytes } from './debug.js';

/** onHold(on): with the mouse, a finger, or the space bar or Enter. */
export function holdToCompare(button, onHold) {
  const hold = (on) => {
    if (button.classList.contains('active') === on) return;
    button.classList.toggle('active', on);
    button.textContent = on ? 'This is the original' : 'Hold to compare';
    onHold(on);
  };
  button.addEventListener('pointerdown', (e) => {
    button.setPointerCapture(e.pointerId);
    hold(true);
  });
  for (const type of ['pointerup', 'pointercancel', 'blur']) button.addEventListener(type, () => hold(false));
  button.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press on a touchscreen
  button.addEventListener('keydown', (e) => [' ', 'Enter'].includes(e.key) && (e.preventDefault(), hold(true)));
  button.addEventListener('keyup', () => hold(false));
}

/**
 * current(): { ms: how long it took to load, file: { path, file } or null } of the 3D file that's open. onPreview(content or null): draw it like this,
 * resolves when it's drawn. onCompare(on): draw the original meanwhile. onLook(): it starts or ends. onEdit(path, content): change the file.
 */
export function setupSimplify({ toast, current, onPreview, onCompare, onLook, onEdit }) {
  let running = null; // AbortController, from the start to the end of it
  let result = null; // { out, before, after }
  const level = $('simplifyLevel');
  const usual = level.value;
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
    $('simplifyNote').textContent = less ? `The file would be ${bytes(out.length)} instead of ${bytes(current().file.file.size)}. This is how it would look. Turn it and look closely, and hold Compare to see the original.` : 'Move the slider if it may look a little different.';
    $('simplifyApply').disabled = $('simplifyCompare').disabled = !less;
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
    level.value = usual;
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
  level.addEventListener('input', () => {
    $('simplifyLevelOut').textContent = LEVELS[level.value].name;
  });
  level.addEventListener('change', run);
  for (const id of ['simplifyStop', 'simplifyCancel']) $(id).addEventListener('click', stop);

  holdToCompare($('simplifyCompare'), (on) => running && onCompare(on));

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
