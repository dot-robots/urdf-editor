// 3D files and Performance in the Check tab: what the mesh files weigh, and how quickly it all draws.
import { DEFAULT_DISPLAY, HEAT_COLORS, robotMeshes } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';
import { isViewer, onPage } from '../app/pages.js';
import { resettable } from '../app/range-reset.js';

export const count = (n) => (n < 1000 ? String(n) : n < 999_950 ? `${+(n / 1000).toFixed(n < 9_995 ? 2 : 1)}k` : `${+(n / 1e6).toFixed(2)}M`);
export const bytes = (n) => (n < 1000 ? `${n} B` : n < 999_500 ? `${+(n / 1000).toPrecision(3)} kB` : `${+(n / 1e6).toPrecision(3)} MB`);

/** How a number was in the original file, to go after what it is now. Empty if it's the same or not known. */
export function comparedTo(was, now, text) {
  if (!was || was === now) return '';
  const percent = Math.round((now / was - 1) * 100);
  return ` <small>was ${text(was)}${percent ? ` (${percent > 0 ? '+' : '−'}${Math.abs(percent)}%)` : ''}</small>`;
}

/** What makes a mesh file slow, most important first. shortcut: rough limits for a small computer, measure on yours if it matters. */
export function meshHints(f) {
  const big = f.textures.find((t) => Math.max(t.width, t.height) > 2048);
  return [
    f.triangles > 100_000 && 'A lot of triangles: simplify it if it’s slow',
    f.pieces > 20 && `Drawn in ${f.pieces} pieces: join them if it’s slow`,
    big && `A very large texture (${big.width} × ${big.height})`,
    f.bytes > 20e6 && 'A big file: slow to load',
    f.collision.length && f.triangles > 5000 && 'Very detailed for a collision shape: a simpler one is much quicker to check',
  ].filter(Boolean);
}

const rate = (v) => (v < 10 ? +v.toPrecision(2) : count(Math.round(v)));
/** What the colors of a heat map mean, and which are drawn. view: the RobotView it's on */
export function heatLegend(el, view) {
  const { heat } = view || {};
  el.hidden = !view?.display.density;
  if (el.hidden) return;
  const [scale, sliders] = el.children;
  scale.hidden = sliders.hidden = !heat;
  if (!heat) return;
  const { low, high } = heat;
  const { from, to, rest } = view.display.heatKeep;
  const at = (v) => rate(low * (high / low) ** v);
  scale.style.setProperty('--from', `${from * 100}%`);
  scale.style.setProperty('--to', `${to * 100}%`);
  const texts = { from: `${at(from)} per cm²`, to: `${at(to)} per cm²`, rest: rest ? `${Math.round(rest * 100)}%` : 'hidden' };
  for (const input of el.querySelectorAll('[data-keep]')) {
    const { keep } = input.dataset;
    input.value = view.display.heatKeep[keep];
    input.showReset?.();
    input.setAttribute('aria-valuetext', texts[keep]);
  }
  scale.classList.toggle('from-over', from + to > 1); // together at the right end, that's the one that can still move
  el.querySelector('.heat-ends').innerHTML = `<span>${from ? at(from) : `${at(0)} or fewer`}</span><span>${at(to)} triangles per cm²</span>`;
  const others = sliders.querySelector('label');
  others.classList.toggle('off', !from && to === 1);
  others.querySelector('input').disabled = !from && to === 1;
  others.querySelector('output').textContent = texts.rest;
  const fine = sliders.querySelector('[data-cells]');
  const { heatCells } = view.display;
  fine.value = heatCells;
  fine.showReset();
  fine.nextElementSibling.textContent = heat.cells < heatCells ? `${Math.round(heat.cells)}, the most here` : heatCells;
}

/** Both legends have the same sliders: one for the robot, one for a 3D file. */
function setupHeat({ viewer, robots, settings, saveSettings }) {
  const { display } = settings;
  display.heatKeep = { from: 0, to: 1, rest: 0 }; // all of it at every start: nothing is missing without a reason
  const legends = [[$('heatLegend'), () => robots.active?.view], [$('meshHeatLegend'), () => robots.file]];
  for (const [el] of legends) {
    const range = (key, name) => `<input type="range" data-keep="${key}" min="0" max="1" step="0.005" aria-label="${name}" title="${name}" />`;
    el.innerHTML = `<div class="heat-scale"><i style="background: linear-gradient(to right, ${HEAT_COLORS.join(', ')})"></i>${range('from', 'Hide what has fewer triangles')}${range('to', 'Hide what has more triangles')}</div>
      <div><div class="heat-ends"></div><label><span>The rest</span><input type="range" class="dot-range" data-keep="rest" min="0" max="1" step="0.01" /><output></output></label>
        <label title="How many squares the map has along the longest side. More shows smaller details, and takes longer"><span>Resolution</span><input type="range" class="dot-range" data-cells min="64" max="384" step="32" /><output></output></label></div>`;
    for (const [input, normal] of [[el.querySelector('[data-keep=rest]'), 0], [el.querySelector('[data-cells]'), DEFAULT_DISPLAY.heatCells]]) input.showReset = resettable(input, normal, input.nextElementSibling);
    el.addEventListener('change', ({ target }) => { // once it's let go: it's counted again
      if (!('cells' in target.dataset)) return;
      display.heatCells = Number(target.value);
      robots.setDisplay({ heatCells: display.heatCells });
      saveSettings();
      for (const [legend, view] of legends) heatLegend(legend, view());
    });
    el.addEventListener('input', ({ target }) => {
      if ('cells' in target.dataset) return void (target.nextElementSibling.textContent = target.value);
      const keep = { ...display.heatKeep, [target.dataset.keep]: Number(target.value) };
      if (keep.from > keep.to) keep.from = keep.to = Number(target.value); // one pushes the other along
      display.heatKeep = keep;
      robots.setDisplay({ heatKeep: keep });
      viewer.redraw(); // it can't see this change by itself
      for (const [legend, view] of legends) heatLegend(legend, view());
    });
  }
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

export function setupDebug({ viewer, robots, settings, saveSettings, onMesh }) {
  setupHeat({ viewer, robots, settings, saveSettings });
  // ---- mesh files ----
  function renderMeshes() {
    const on = settings.meshInfo;
    $('meshCard').hidden = !on;
    heatLegend($('heatLegend'), robots.active?.view);
    if (!on) return;
    const view = robots.active?.view;
    const files = view ? robotMeshes(view) : [];
    const drawn = (f) => (f.triangles || 0) * f.visual.length;
    files.sort((a, b) => (b.state === 'error') - (a.state === 'error') || drawn(b) - drawn(a) || (b.triangles || 0) - (a.triangles || 0));
    const sum = (of) => files.reduce((n, f) => n + (of(f) || 0), 0);
    const loading = files.filter((f) => f.state === 'loading').length;
    $('meshTotal').textContent = files.length ? `${count(sum(drawn))} triangles` : 'No mesh files';
    $('meshNote').textContent = files.length
      ? `${files.length} file${files.length > 1 ? 's' : ''}, ${bytes(sum((f) => f.bytes))}. ${bytes(sum((f) => f.memory))} of graphics memory.${loading ? ` ${loading} still loading.` : ''}`
      : 'This robot is made of simple shapes, which are quick to draw.';
    $('meshList').innerHTML = files.map((f) => {
      const name = f.filename.split('/').pop();
      const links = [...new Set([...f.visual, ...f.collision])];
      const head = `<button type="button" data-file="${esc(f.filename)}" title="${esc(f.filename)}&#10;Used by ${esc(links.join(', '))}. Click to look at it"`;
      if (f.state !== 'ok') return `${head} class="${f.state === 'error' ? 'missing' : ''}"><span>${esc(name)}<small title="${esc(f.error || '')}">${f.state === 'error' ? 'Could not be loaded' : 'Loading…'}</small></span></button>`;
      const hints = meshHints(f);
      const uses = [[f.visual, 'visual'], [f.collision, 'collision']].filter(([l]) => l.length).map(([l, kind]) => (l.length > 1 ? `${l.length} × ${kind}` : kind));
      const facts = [f.bytes !== null && bytes(f.bytes), `${count(f.corners)} corners`, f.pieces > 1 && `${f.pieces} pieces`, `${bytes(f.memory)} memory`,
        ...f.textures.map((t) => `${t.width} × ${t.height} texture`), `loaded in ${Math.round(f.ms)} ms`, uses.join(', ')].filter(Boolean);
      return `${head} class="${hints.length ? 'heavy' : ''}"><span>${esc(name)}<em>${facts.join(' · ')}</em>${hints.map((h) => `<small>${h}</small>`).join('')}</span><b title="${f.triangles.toLocaleString('en')} triangles">${count(f.triangles)} △</b></button>`;
    }).join('');
  }
  $('meshList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-file]');
    if (b) onMesh(b.dataset.file);
  });
  for (const type of ['meshes', 'rebuilt', 'active', 'removed']) robots.addEventListener(type, renderMeshes);

  // ---- performance ----
  let timer = null;
  function renderFrames() {
    const { fps, slowest, ms, last, gaps, still } = viewer.frameLog.read(performance.now());
    const { geometries, textures } = viewer.renderer.info.memory;
    const canvas = viewer.renderer.domElement;
    const heap = performance.memory?.usedJSHeapSize; // only Chrome and the like
    $('fpsNow').textContent = still || fps === null ? 'Nothing is moving' : `${Math.round(fps)} frames per second`;
    const rows = [
      ['Slowest frame', slowest !== null && `${Math.round(slowest)} ms`, 'In the last second of drawing. Above about 50 ms you see it stutter'],
      ['Processor', ms !== null && `${ms.toFixed(1)} ms per frame`, 'What the processor does for each frame. If this is low and the frame rate too, it’s the graphics card that is slow'],
      ['Triangles', last && count(last.triangles), 'Drawn in the last frame, with the shadows if those changed'],
      ['Draw calls', last && last.calls, 'Separate things drawn in the last frame. Thousands are slow'],
      ['Detail', last && (last.coarse ? 'simpler while moving' : 'full'), 'Detailed meshes are drawn simpler while they move, if it’s too slow'],
      ['Picture', `${canvas.width} × ${canvas.height}`, 'In pixels. A smaller window is quicker'],
      ['Loaded', `${geometries} shapes, ${textures} textures`, 'On the graphics card'],
      ['Memory', heap && bytes(heap), 'Of this whole page, without the graphics card’s'],
    ];
    $('perfFacts').innerHTML = rows.filter(([, v]) => v || v === 0).map(([k, v, why]) => `<dt title="${why}">${k}</dt><dd>${v}</dd>`).join('');
    // The last frames, the full height being 100 ms.
    const bars = gaps.slice(-60);
    $('perfBars').innerHTML = bars.map((g, i) => {
      const h = Math.max(1, Math.min(40, g * 0.4));
      return `<rect x="${(60 - bars.length + i) * 4}" y="${40 - h}" width="3" height="${h}" class="${g > 50 ? 'slow' : ''}"/>`;
    }).join('');
  }
  function showPerformance() {
    const on = settings.performance && isViewer();
    $('perfCard').hidden = !on;
    clearInterval(timer);
    viewer.measureFrames(on);
    viewer.nonStop = on && $('perfNonStop').checked;
    if (!on) return;
    const name = viewer.graphics;
    const software = SOFTWARE.test(name);
    $('perfGraphics').textContent = software ? `No graphics card is used, so drawing is slow. Turn on hardware acceleration in the browser if there is one. (${name})` : name;
    $('perfCard').classList.toggle('has-problems', software);
    timer = setInterval(renderFrames, 250);
    renderFrames();
  }
  $('perfNonStop').addEventListener('change', showPerformance);

  for (const [id, key, show] of [['showMeshInfo', 'meshInfo', renderMeshes], ['showPerformance', 'performance', showPerformance]]) {
    $(id).checked = settings[key];
    $(id).addEventListener('change', (e) => {
      settings[key] = e.target.checked;
      saveSettings();
      show();
    });
    onPage(show);
  }
  return { render: renderMeshes };
}
