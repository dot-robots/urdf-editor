// All 3D files of a robot at once: without the triangles nobody can see, or simplified, one step at a time. The whole robot shows the result before anything is changed.
import { HiddenFaces, MeshLibrary, RobotView, parseURDF } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';
import { canCut, triangleKey } from '../app/mesh-faces.js';
import { LEVELS } from '../app/mesh-simplify.js';
import { changeMesh, moveBar } from '../app/mesh-work.js';
import { extOf, meshNames } from '../app/package-files.js';
import { isViewer, onPage } from '../app/pages.js';
import { glideTo } from '../app/glide.js';
import { bytes } from './debug.js';
import { countsOf, savedTable, setupSaved } from './saved.js';
import { resettable } from '../app/range-reset.js';
import { redWires, setupCompare } from './compare.js';

/** onPreview(on): the robot is shown with other files, or not any more. onEdit([{ path, content }]): change them, resolves when they're drawn. */
export function setupOptimize({ robots, toast, onPreview, onEdit }) {
  const NONE = { step: null, asked: false, e: null, own: null, results: null, running: null };
  let now = { ...NONE }; // step: 'hidden' or 'simplify'. asked: the choices are open. original: that's what is shown. gone: the red wires on it. e: the robot. own: its MeshLibrary. results: [{ path, names, file, before, after: what countsOf gives, use }]. running: AbortController
  const number = (n) => n.toLocaleString('en');
  const level = $('optimizeLevel');

  function render(busy = null) {
    const { asked, results } = now;
    $('optimizeStart').hidden = asked || !!busy || !!results;
    $('optimizeAsk').hidden = !asked || !!busy || !!results;
    $('optimizeBusy').hidden = !busy;
    $('optimizeFound').hidden = !!busy || !results;
    if (busy) $('optimizeDoing').textContent = busy;
    $('optimizeLevelOut').textContent = LEVELS[level.value].name;
    level.setAttribute('aria-valuetext', LEVELS[level.value].name);
    if (results) totals();
  }
  function totals() {
    const used = now.results.filter((r) => r.use);
    $('optimizeTitle').textContent = used.length ? `${used.length} file${used.length > 1 ? 's' : ''} can be smaller` : 'Nothing is chosen';
    $('optimizeSaved').innerHTML = used.length ? savedTable(used) : '';
    $('optimizeNote').textContent = used.length ? `This is how the robot would look. In the original, the wires that go are red. Untick what should stay.` : 'Tick the files to change.';
    $('optimizeUse').disabled = !used.length;
  }

  /** Draws the robot with the results that are ticked (all: with none). Files that stay aren't read again. */
  function draw(original = false) {
    const mine = now;
    const { e, own, results, made } = now;
    const used = results.filter((r) => r.use);
    now.original = original;
    now.gone?.dispose();
    now.gone = null;
    let changed = null;
    if (used.length) {
      const paths = new Map(used.map((r) => [r.lower, r.file]));
      changed = Object.assign(new MeshLibrary(), {
        packages: own.packages, urdfPath: own.urdfPath,
        files: own.files.map((f) => (paths.has(f.lower) ? { ...f, file: paths.get(f.lower) } : f)),
        cache: new Map([...own.cache].map(([key, entry]) => [key, paths.has(key.slice(5)) ? made.cache.get(key) : entry])),
      });
    }
    e.meshLib = (!original && changed) || own;
    robots.rebuild(e);
    if (!original || !changed) return;
    const { view } = e;
    const still = () => now === mine && mine.original && e.view === view;
    redWires(view, changed, still).then((gone) => (mine.gone = gone)).catch((err) => still() && toast(`What goes can’t be marked: ${err.message}.`, true));
  }

  /** What's hidden in one file: the keys of its triangles. */
  async function hiddenIn(name, lib, options) {
    const { model } = parseURDF(`<robot name="file"><link name="file"><visual><geometry><mesh filename="${esc(name)}"/></geometry></visual></link></robot>`);
    const view = new RobotView(model, lib);
    try {
      await view.ready;
      const found = await HiddenFaces.find(view, triangleKey, options);
      const { keys, count, total } = found;
      found.dispose();
      return count < total ? keys : new Set();
    } finally {
      view.dispose();
    }
  }

  async function run() {
    const e = robots.active;
    const { step } = now;
    const mine = { step, asked: true, e, own: e.meshLib, results: null, running: new AbortController(), made: new MeshLibrary() };
    now = mine;
    const { signal } = mine.running;
    const settings = LEVELS[level.value];
    const files = new Map(); // path -> { path, lower, file, names }
    for (const name of meshNames(e.model)) {
      const rec = mine.own.fileOf(name);
      if (!rec || !canCut(extOf(rec.path)) || mine.own.get(name).state !== 'ok') continue;
      const entry = e.upload.entries.find((x) => x.file === rec.file);
      if (!entry) continue;
      if (!files.has(entry.path)) files.set(entry.path, { path: entry.path, lower: rec.lower, old: rec.file, names: [] });
      files.get(entry.path).names.push(name);
    }
    const all = [...files.values()];
    const size = all.reduce((n, f) => n + f.old.size, 0);
    const problems = [];
    let done = 0;
    moveBar($('optimizeProgress'), 0);
    render('Starting…');
    $('optimizeFiles').innerHTML = all.map((f) => `<div><span>${esc(f.path.split('/').pop())}</span><small>waiting</small><div class="progress" role="progressbar" aria-label="${esc(f.path.split('/').pop())}" aria-valuemin="0" aria-valuemax="100"><i></i></div></div>`).join('');
    onPreview(true);
    try {
      for (const [i, f] of all.entries()) {
        const [, state, own] = $('optimizeFiles').children[i].children;
        const say = (what) => {
          state.textContent = `${what}…`;
          $('optimizeDoing').textContent = `All files: ${i} of ${all.length} done`;
        };
        const bar = (part, ms) => {
          moveBar(own, part, ms);
          moveBar($('optimizeProgress'), (0.95 * (done + part * f.old.size)) / size, ms);
        };
        glideTo(own);
        const ext = extOf(f.path);
        let out = null;
        let problem = false;
        try {
          if (step === 'hidden') {
            say('looking for hidden faces');
            const keys = await hiddenIn(f.names[0], mine.own, { signal, onProgress: (v) => bar(v * 0.8) });
            signal.throwIfAborted();
            if (keys.size) ({ out } = await changeMesh({ ext, data: new Uint8Array(await f.old.arrayBuffer()), keys }, { signal, onProgress: (v) => bar(0.8 + v * 0.2) }));
          } else {
            say('simplifying');
            bar(0.95, Math.max(300, f.old.size / 10_000)); // about 10 MB a second
            const less = await changeMesh({ ext, data: new Uint8Array(await f.old.arrayBuffer()), level: settings }, { signal, onProgress: () => {} });
            if (less.after < less.before) ({ out } = less);
          }
        } catch (err) {
          signal.throwIfAborted();
          problem = true;
          problems.push(`${f.path.split('/').pop()}: ${err.message}`); // the others go on; what was done to this one before that is fine
        }
        if (out) f.file = new File([out], f.path.split('/').pop());
        bar(1);
        state.textContent = problem ? 'not changed: it didn’t work' : out ? `${bytes(f.old.size)} → ${bytes(out.length)}` : 'nothing to gain';
        done += f.old.size;
      }
      signal.throwIfAborted();
      const changed = all.filter((f) => f.file);
      if (problems.length) toast(`Not everything could be done. ${problems.join('. ')}.`, true);
      if (!changed.length) {
        stop();
        return problems.length ? undefined : toast(step === 'hidden' ? 'No faces are hidden: everything can be seen from outside.' : 'Nothing to gain: no faces to spare.');
      }
      // The page stands still while each is read.
      render(`All ${all.length} files done. Drawing the robot…`);
      moveBar($('optimizeProgress'), 1, 1000);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const { files: others, packages, urdfPath } = mine.own;
      Object.assign(mine.made, { files: others.map((o) => ({ ...o, file: changed.find((c) => c.lower === o.lower)?.file || o.file })), packages, urdfPath });
      for (const f of changed) await Promise.all(f.names.map((n) => mine.made.get(n).promise));
      signal.throwIfAborted();
      for (const f of changed) {
        f.before = await countsOf(f.old, f.names[0], mine.own);
        f.after = await countsOf(f.file, f.names[0], mine.made);
        await new Promise((resolve) => setTimeout(resolve)); // the page goes on between two
        signal.throwIfAborted();
      }
      const gain = (f) => f.before.triangles - f.after.triangles;
      mine.results = changed.filter((f) => f.before && f.after).map((f) => ({ ...f, use: true })).sort((a, b) => gain(b) - gain(a));
      if (!mine.results.length) throw new Error('the new files can’t be read');
      const kinds = meshNames(e.model).length - all.reduce((n, f) => n + f.names.length, 0);
      const same = all.length - mine.results.length;
      $('optimizeRest').textContent = [same && `${same} with nothing to gain`, kinds && `${kinds} of another kind, or not loaded`].filter(Boolean).join(', ').replace(/^(.)/, 'Not in the list: $1');
      $('optimizeList').innerHTML = mine.results.map((r) => `<label class="check"><input type="checkbox" checked /><span class="checkbox"></span><span>${esc(r.path.split('/').pop())}<small>${number(r.after.triangles)} faces, was ${number(r.before.triangles)} (−${Math.round((100 * gain(r)) / r.before.triangles)}%) · ${number(r.after.points)} points, was ${number(r.before.points)} · ${bytes(r.after.size)}, was ${bytes(r.before.size)}</small></span></label>`).join('');
      compare('after');
      draw();
      render();
    } catch (err) {
      if (now !== mine) return undefined; // stopped
      stop();
      toast(`That didn’t work: ${err.message}.`, true);
    }
    return undefined;
  }

  /** Ends it, with the robot as it was. Returns if there was something to end. */
  function stop() {
    const { asked, e, own, results, running, gone } = now;
    if (!asked) return false;
    gone?.dispose();
    now = { ...NONE };
    running?.abort();
    render();
    if (!running) return true;
    onPreview(false);
    if (!results) return true;
    e.meshLib = own;
    if (robots.entries.includes(e)) robots.rebuild(e);
    return true;
  }

  $('optimizeStart').addEventListener('click', ({ target }) => {
    const step = target.dataset.stepOf;
    if (!step) return undefined;
    const e = robots.active;
    if (!e?.model || !meshNames(e.model).length) return toast('This robot has no 3D files.', true);
    if (!e.upload) return toast('To change its 3D files, open the robot from its files or its folder.', true);
    if (!meshNames(e.model).some((n) => canCut(extOf(e.meshLib.fileOf(n)?.path || '')))) return toast('Only STL, Collada (.dae) and OBJ files can be made smaller, and this robot has none that are opened.', true);
    now = { ...NONE, step, asked: true };
    return step === 'hidden' ? run() : render(); // nothing to choose
  });
  resettable(level, level.value, $('optimizeLevelOut'));
  level.addEventListener('input', () => render());
  $('optimizeGo').addEventListener('click', run);
  for (const id of ['optimizeNo', 'optimizeStop', 'optimizeCancel']) $(id).addEventListener('click', stop);
  $('optimizeList').addEventListener('change', () => {
    [...$('optimizeList').querySelectorAll('input')].forEach((input, i) => (now.results[i].use = input.checked));
    totals();
    draw(now.original);
  });
  const compare = setupCompare($('optimizeCompare'), (before) => now.results && draw(before));
  $('optimizeUse').addEventListener('click', async () => {
    const { e, own, results, gone } = now;
    gone?.dispose();
    const used = results.filter((r) => r.use);
    now = { ...NONE };
    e.meshLib = own; // drawn as it is until the new files are read
    onPreview(false);
    $('optimizeFiles').innerHTML = '';
    render('Changing the files…');
    $('optimizeStop').hidden = true;
    try {
      await onEdit(used.map((r) => ({ path: r.path, content: r.file })));
      toast(`${used.length} file${used.length > 1 ? 's' : ''} changed. Undo brings ${used.length > 1 ? 'them all' : 'it'} back.`);
    } catch (err) {
      toast(`Something went wrong while drawing them: ${err.message}. Undo brings them back.`, true);
    }
    $('optimizeStop').hidden = false;
    render();
  });
  for (const type of ['active', 'files', 'file']) robots.addEventListener(type, stop); // another robot, or its files change, or one is opened
  onPage(() => isViewer() && stop());
  setupSaved({ robots });
  render();

  return { stop };
}
