// Deleting the triangles of a 3D file that nobody can see from outside, after showing which: they're red in the 3D view.
import { BARELY, HiddenFaces } from '../../vendor/3dview/engine.js';
import { $ } from '../app/dom.js';
import { canCut, triangleKey } from '../app/mesh-faces.js';
import { changeMesh, moveBar } from '../app/mesh-work.js';
import { extOf } from '../app/package-files.js';
import { resettable } from '../app/range-reset.js';
import { setupCompare } from './compare.js';
import { bytes } from './debug.js';

/**
 * current(): { view, ms: how long it took to load, file: { path, file } or null } of the 3D file that's open. onLook(): it starts or ends, or `clear` changes: draw the
 * part faint or not. onPreview(content or null): draw it like this, resolves when it's drawn. onEdit(path, content): change the file, resolves when it's drawn.
 */
export function setupHiddenFaces({ group, toast, current, onLook, onPreview, onEdit }) {
  let faces = null; // what was found
  let finding = null; // AbortController
  let wires = false;
  let without = null; // the file without them: { count, out }
  let shown = false; // is that what's drawn?
  const compare = setupCompare($('hiddenCompare'), (before) => look(!before));
  /** Draw it without them, or with them in red. */
  async function look(on) {
    const mine = faces;
    shown = on;
    if (on) {
      try {
        if (without?.count !== faces.count) {
          $('hiddenNote').textContent = 'Taking them out…';
          const { path, file } = current().file;
          const { out } = await changeMesh({ ext: extOf(path), data: new Uint8Array(await file.arrayBuffer()), keys: faces.keys }, { signal: new AbortController().signal, onProgress: () => {} });
          if (faces !== mine) return;
          without = { count: mine.count, out };
        }
      } catch (err) {
        if (faces !== mine) return;
        shown = false;
        compare('before');
        toast(`That didn’t work: ${err.message}.`, true);
      }
      if (!shown) return render(); // the switch was put back meanwhile
    }
    faces.group.visible = !shown;
    await onPreview(shown ? without.out : null);
    if (faces !== mine) return;
    render();
    onLook();
  }
  $('hiddenBarely').max = BARELY * 100;
  const number = (n) => n.toLocaleString('en');

  const progress = (value, ms) => moveBar($('hiddenProgress'), value, ms);

  function render(busy = null) {
    $('hiddenFind').hidden = !!busy || !!faces;
    $('hiddenBusy').hidden = !busy;
    $('hiddenStop').hidden = false;
    $('hiddenFound').hidden = !!busy || !faces;
    if (busy) $('hiddenDoing').textContent = busy;
    if (!faces) return;
    const { count, total } = faces;
    const share = (100 * count) / total;
    $('hiddenTitle').textContent = count ? `${number(count)} of ${number(total)} triangles (${share < 1 ? 'under 1' : Math.round(share)}%)` : 'Everything can be seen from outside';
    const { file } = current();
    const why = !file ? 'To delete them, open the robot from its files or its folder.'
      : !canCut(extOf(file.path)) ? 'They can be deleted in STL, Collada (.dae) and OBJ files, not in this kind.'
        : count === total ? 'That is all of it, so there would be nothing left.' : '';
    $('hiddenCompare').hidden = !count || !!why;
    $('hiddenClear').closest('label').hidden = shown;
    $('hiddenNote').textContent = shown ? 'This is how it looks without them. Nothing is deleted yet.' : !count ? 'There’s nothing to delete, unless you add what can barely be seen.' : why || `The red ones can’t be seen from any side. ${$('hiddenClear').checked ? 'Turn the part and look' : 'Turn on “See through the rest” to look at them'} before you delete them.`;
    $('hiddenBarelyOut').textContent = Number($('hiddenBarely').value) ? `up to ${$('hiddenBarely').value}%` : 'no';
    $('hiddenDelete').disabled = !count || !!why;
    $('hiddenDelete').textContent = count ? `Delete ${number(count)}` : 'Delete';
  }

  /** Ends it, also while it's still looking. Returns if there was something to end. */
  function stop() {
    const was = faces || finding;
    const drawn = shown;
    shown = false;
    without = null;
    finding?.abort();
    finding = null;
    faces?.dispose();
    faces = null;
    render();
    if (drawn) onPreview(null);
    if (was) onLook();
    return !!was;
  }

  $('hiddenFind').addEventListener('click', async () => {
    const mine = (finding = new AbortController());
    onLook();
    progress(0);
    $('hiddenBarely').value = 0;
    render('Looking from all sides…');
    try {
      const found = await HiddenFaces.find(current().view, triangleKey, { signal: mine.signal, onProgress: (v) => progress(v) });
      if (finding !== mine) return found.dispose();
      faces = found;
      faces.wires = wires;
      compare('before');
      showReset();
      group.add(faces.group);
    } catch (err) {
      if (finding !== mine) return undefined; // stopped
      toast(`That didn’t work: ${err.message}`, true);
    }
    finding = null;
    render();
    return onLook();
  });
  const showReset = resettable($('hiddenBarely'), 0, $('hiddenBarelyOut'));
  $('hiddenBarely').addEventListener('input', () => {
    faces.set(Number($('hiddenBarely').value) / 100);
    if (shown) { // others now: look at those first
      compare('before');
      look(false);
    }
    render();
  });
  $('hiddenClear').addEventListener('change', () => {
    render();
    onLook();
  });
  for (const id of ['hiddenStop', 'hiddenCancel']) $(id).addEventListener('click', stop);
  $('hiddenDelete').addEventListener('click', async () => {
    const { ms, file: { path, file } } = current();
    const { keys, count } = faces;
    const mine = (finding = new AbortController());
    progress(0);
    render(`Deleting ${number(count)} triangles…`);
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const size = data.length;
      const { out: less } = without?.count === count ? without : await changeMesh({ ext: extOf(path), data, keys }, { signal: mine.signal, onProgress: (v) => progress(0.05 + v * 0.55) });
      if (finding !== mine) return;
      // The page stands still while the new file is read, for about as long as the old one took. The bar goes on.
      render('Loading the smaller file…');
      $('hiddenStop').hidden = true;
      progress(0.97, Math.max(300, (ms * less.length) / size));
      await new Promise((resolve) => setTimeout(resolve, 100)); // so it's moving before that
      await onEdit(path, less);
      if (finding === mine) stop(); // otherwise drawing the new one did that
      toast(`Deleted ${number(count)} triangles: ${bytes(size)} is ${bytes(less.length)} now. Undo brings them back.`);
    } catch (err) {
      if (finding !== mine) return; // stopped
      finding = null;
      render();
      toast(`Nothing was deleted: ${err.message}.`, true);
    }
  });
  render();

  return {
    stop,
    get on() {
      return !!faces;
    },
    /** Draw the rest faint, to see the red ones inside? */
    get clear() {
      return !!faces && !shown && $('hiddenClear').checked;
    },
    /** Is it drawn without them? */
    get without() {
      return shown;
    },
    /** Also while it's still looking. */
    get busy() {
      return !!(faces || finding);
    },
    set wires(on) {
      wires = on;
      if (faces) faces.wires = on;
    },
  };
}
