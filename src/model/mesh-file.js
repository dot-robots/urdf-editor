// One 3D file in the 3D view instead of the robot, with the side panel about it: where its origin is, and what's in it.
import { DEFAULT_DISPLAY, MeshLibrary, RobotView, loadedColors, parseURDF, robotMeshes } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';
import { has } from '../app/features.js';
import { extOf } from '../app/package-files.js';
import { isViewer, onPage } from '../app/pages.js';
import { bytes, comparedTo, heatLegend, meshHints } from './debug.js';
import { redWires } from './compare.js';
import { setupPartner } from './partner.js';
import { setupHiddenFaces } from './hidden-faces.js';
import { setupSimplify } from './simplify.js';
import { angleText, lengthText, onUnits } from './units.js';

const KINDS = { stl: 'STL', dae: 'Collada', obj: 'OBJ', gltf: 'glTF', glb: 'glTF, binary', ply: 'PLY', '3mf': '3MF', step: 'STEP', stp: 'STEP', iges: 'IGES', igs: 'IGES', brep: 'BREP', brp: 'BREP' };

/** onCode({ link, kind, index }): show where it's used. onText(path). onShow(filename or null). onReady(): it's drawn. onPreview(on): it's shown simplified, or not any more. onEdit(path, content): change it */
export function setupMeshFile({ viewer, robots, settings, toast, onCode, onText, onShow, onReady, onEdit, onPreview }) {
  const group = viewer.addGroup('file');
  const marks = viewer.addGroup('file marks'); // what has its place in the world already
  let wire = 'off';
  let shown = null; // { filename, use, view, entry, scale, look, framed, preview: a MeshLibrary with it simplified, comparing }
  let before = null; // where the camera was
  let noTabs = false;

  const three = (v) => v.map((x) => lengthText(x, true).split(' ')[0]).join(' · ');
  const unit = () => lengthText(0, true).split(' ')[1];
  /** Every place the file is used in: { link, kind, index, origin, scale }. */
  function usesOf(filename) {
    const out = [];
    for (const [link, { visuals, collisions }] of robots.active.model?.links || []) {
      for (const [kind, shapes] of [['visual', visuals], ['collision', collisions]]) {
        shapes.forEach((s, index) => s.geometry?.type === 'mesh' && s.geometry.filename === filename && out.push({ link, kind, index, origin: s.origin, scale: s.geometry.scale, color: s.material?.color }));
      }
    }
    return out;
  }

  /** Its bounds as the file has them, also when it's shown where it is on the robot. */
  function inItsOwn(view) {
    const [position, quaternion] = [group.position.clone(), group.quaternion.clone()];
    group.position.setScalar(0);
    group.quaternion.identity();
    const box = view.visualBounds();
    group.position.copy(position);
    group.quaternion.copy(quaternion);
    group.updateMatrixWorld(true);
    return box;
  }
  function place() {
    group.position.setScalar(0);
    group.quaternion.identity();
    if (!robots.around) return;
    const o = robots.aroundPlace;
    o.updateWorldMatrix(true, false);
    o.matrixWorld.decompose(group.position, group.quaternion, group.scale.clone());
  }
  function details() {
    if (!shown) return;
    const { filename, view, scale } = shown;
    const entry = view.meshLib.get(filename);
    const rec = view.meshLib.fileOf(filename);
    $('meshName').textContent = filename.split('/').pop();
    $('meshPath').textContent = rec?.path || filename;
    $('meshText').hidden = !rec || !robots.active.upload;
    if (entry.state !== 'ok') {
      $('meshFacts').innerHTML = entry.state === 'error' ? `<p class="problem">${esc(entry.error)}</p>` : '<p>Loading…</p>';
      return;
    }
    heatLegend($('meshHeatLegend'), view);
    const [info] = robotMeshes(view);
    const file = opened();
    const { preview } = shown;
    if (file && !file.edited && !(preview && view.meshLib === preview)) file.originalTriangles ??= info.triangles; // kept with it, to compare with once it's changed
    const uses = usesOf(filename);
    const box = inItsOwn(view);
    const real = ['x', 'y', 'z'].map((k) => [box.min[k], box.max[k]]);
    const size = real.map(([a, b]) => b - a);
    const middle = real.map(([a, b]) => (a + b) / 2);
    const inside = real.every(([a, b]) => a <= 1e-9 && b >= -1e-9);
    const colors = loadedColors(entry.value);
    const listed = !isViewer() && has('tabs.materials') && (colors.length || entry.value.geometry?.hasColors); // under this, to change them
    const scaled = scale.some((s) => s !== 1);
    const rows = [
      ['Origin', `${inside ? 'Inside the box around the part' : 'Outside the part'}`, 'The file’s own 0, 0, 0: where the axes are. The URDF places the part by this point'],
      ['Middle of the part', `${three(middle)} ${unit()}`, 'From the origin: x · y · z'],
      ['From', `${three(real.map(([a]) => a))} ${unit()}`, 'The lowest x · y · z in it'],
      ['To', `${three(real.map(([, b]) => b))} ${unit()}`, 'The highest x · y · z in it'],
      ['Size', `${three(size)} ${unit()}`, 'x · y · z'],
      scaled && ['Numbers in the file', `${size.map((v, i) => +(v / Math.abs(scale[i] || 1)).toPrecision(5)).join(' · ')}`, 'Its size before the scale in the URDF'],
      scaled && ['Scale', scale.join(' · '), 'In the URDF'],
      entry.value.up && ['Up in the file', entry.value.up.toUpperCase(), 'As ROS does, it isn’t turned: what the file calls x, y and z are the part’s x, y and z'],
      ['Kind', KINDS[extOf(filename)] || extOf(filename)],
      info.bytes && ['File size', bytes(info.bytes) + comparedTo(file?.edited ? file.original.size : preview && file.file.size, info.bytes, bytes)],
      ['Triangles', info.triangles.toLocaleString('en') + comparedTo((file?.edited || preview) && file.originalTriangles, info.triangles, (n) => n.toLocaleString('en'))],
      ['Corners', info.corners.toLocaleString('en')],
      info.pieces > 1 && ['Pieces', info.pieces, 'Each is drawn separately'],
      info.textures.length && ['Pictures', info.textures.map((t) => `${t.width} × ${t.height}`).join(', ')],
      !listed && ['Colors', colors.length ? colors.slice(0, 12).map((c) => `<i style="background: ${c.hex}" title="${esc(c.name || c.hex)}"></i>`).join('') + (colors.length > 12 ? ` and ${colors.length - 12} more` : '') : entry.value.geometry?.hasColors ? 'On every corner' : 'None: the URDF gives it one'],
    ].filter(Boolean);
    $('meshFacts').innerHTML = `<dl>${rows.map(([k, v, why]) => `<dt${why ? ` title="${why}"` : ''}>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      ${meshHints(info.collision.length ? info : { ...info, collision: uses.filter((u) => u.kind === 'collision') }).map((h) => `<p class="hint">${h}</p>`).join('')}
      <h4>Used by</h4>${uses.length ? `<div class="mesh-uses">${uses.map((u, i) => `<button type="button" data-use="${i}" title="Go to this part"><b>${esc(u.link)}</b> <small>${u.kind}</small>
        <em>Placed at ${three(u.origin.xyz)} ${unit()}, turned ${u.origin.rpy.map((a) => angleText(a)).join(' · ')}</em></button>`).join('')}</div>` : '<p>No part uses it.</p>'}`;
  }

  /** The scale and color the URDF gives it, where it was opened from or else the first time it's used. */
  function given({ filename, use }) {
    const uses = usesOf(filename);
    const { value } = robots.active.meshLib.get(filename);
    const { scale = [1, 1, 1], color } = uses.find((u) => use && u.link === use.link && u.kind === use.kind && u.index === use.index) || uses[0] || {};
    return { scale, color: value && !value.ownMaterials && !value.geometry?.hasColors && color ? color : null };
  }
  /** Draws it, also again when it was changed. */
  function build(keep = false) { // keep: only another look at what's being decided about
    if (!keep) hidden.stop();
    partner.clear();
    shown.gone?.dispose();
    shown.gone = null;
    place();
    let drawn;
    shown.drawn = new Promise((resolve) => (drawn = resolve));
    const { filename, view: old } = shown;
    const meshLib = (!shown.comparing && shown.preview) || robots.active.meshLib;
    const look = given(shown);
    const { scale, color } = look;
    const name = esc(filename.split('/').pop());
    const { model } = parseURDF(`<robot name="${name}"><link name="${name}"><visual><geometry><mesh filename="${esc(filename)}" scale="${scale.join(' ')}"/></geometry>${color ? `<material name="given"><color rgba="${color.join(' ')}"/></material>` : ''}</visual></link></robot>`);
    const view = new RobotView(model, meshLib, { display: { ...DEFAULT_DISPLAY, opacity: settings.display.opacity, heatKeep: settings.display.heatKeep, heatCells: settings.display.heatCells, density: $('meshHeat').checked, wire, joints: false, limits: false, names: false, frames: false, connections: false } });
    Object.assign(shown, { view, scale, look: JSON.stringify(look), entry: robots.active.meshLib.get(filename) });
    group.add(view.root);
    robots.file = view;
    robots.syncViewer();
    old?.dispose();
    details();
    view.ready.then(() => {
      if (shown?.view !== view) return;
      if (JSON.stringify(given(shown)) !== shown.look) return build(); // now that it's known if it has colors itself
      viewer.updateGround();
      if (!shown.framed) viewer.frame(true);
      shown.framed = true;
      details();
      partner.render();
      onReady();
      drawn();
      if (!shown.comparing || !shown.preview) return undefined;
      const still = () => shown?.view === view;
      redWires(view, shown.preview, still).then((gone) => still() && (shown.gone = gone)).catch((err) => still() && toast(`What goes can’t be marked: ${err.message}.`, true));
    });
  }

  /** filename: as in the URDF. use: { link, kind, index }, the place it was opened from */
  function open(filename, use = null) {
    if (!shown) {
      before = viewer.cameraView;
      noTabs = $('sidePanel').classList.contains('no-features'); // features.yaml has none, but this is asked for
    }
    hidden.stop();
    simplify.stop();
    shown?.gone?.dispose();
    shown?.view.dispose();
    shown = { filename, use };
    document.documentElement.dataset.meshOpen = '';
    $('meshPage').hidden = false;
    $('sidePanel').classList.remove('no-features');
    $('layout').dataset.sheet = 'right'; // on a phone
    build();
    viewer.frame(true);
    changed();
    $('meshPage').scrollTop = 0;
    $('meshClose').focus({ preventScroll: true });
  }
  function close() {
    if (!shown) return;
    hidden.stop();
    simplify.stop();
    partner.clear();
    shown.gone?.dispose();
    shown.view.dispose();
    shown = robots.file = null;
    robots.syncViewer();
    delete document.documentElement.dataset.meshOpen;
    $('meshPage').hidden = true;
    $('sidePanel').classList.toggle('no-features', noTabs);
    viewer.flyTo(before.position, before.target, true);
    changed();
  }
  function changed() {
    onShow(shown?.filename ?? null);
    robots.emit('file');
    robots.emit('list'); // which file is marked there
  }
  robots.addEventListener('active', close); // it's the other robot's
  robots.addEventListener('rebuilt', ({ detail: e }) => {
    if (!shown || e !== robots.active) return;
    if (e.meshLib.get(shown.filename) !== shown.entry || JSON.stringify(given(shown)) !== shown.look) {
      if (!simplify.stop()) build(); // that draws it too
    } else details();
  });
  onPage(details);
  onUnits(details);

  function draw(next) {
    wire = next;
    for (const b of $('meshWire').children) {
      b.classList.toggle('active', b.dataset.wire === wire);
      b.setAttribute('aria-pressed', b.dataset.wire === wire);
    }
    // What's to be deleted is red: the rest has no other colors then, and is faint if asked for.
    const on = hidden.on && !hidden.without;
    $('hiddenTool').classList.toggle('off', simplify.on); // one at a time
    $('simplifyTool').classList.toggle('off', hidden.busy);
    hidden.wires = wire !== 'off';
    $('meshHeat').closest('.mesh-heat').classList.toggle('off', on);
    shown?.view.setDisplay({ wire, density: $('meshHeat').checked && !on, opacity: hidden.clear ? 0.15 : settings.display.opacity });
    heatLegend($('meshHeatLegend'), shown?.view);
  }
  const simplify = setupSimplify({
    toast, onEdit, current: () => ({ ms: shown.entry.ms || 0, file: opened() }),
    onLook() {
      onPreview(simplify.on);
      draw(wire);
    },
    onPreview: (content) => preview(content),
    onCompare(on) {
      shown.comparing = on;
      build();
    },
  });
  /** content: of the file as it could be, or null for as it is */
  function preview(content, keep) {
    if (!content && !shown?.preview) return undefined;
    if (content) {
      // With the robot's other files, as it may use an .mtl or pictures.
      const { files, packages, urdfPath } = robots.active.meshLib;
      shown.preview = Object.assign(new MeshLibrary(), { files: [...files], packages, urdfPath });
      const { path } = robots.active.meshLib.fileOf(shown.filename);
      shown.preview.addFiles([{ path, file: new File([content], path.split('/').pop()) }]);
    } else shown.preview = null;
    shown.comparing = false;
    build(keep);
    return shown.drawn;
  }
  const partner = setupPartner({ viewer, robots, group, use: () => shown.use || usesOf(shown.filename)[0] });
  const hidden = setupHiddenFaces({ group: marks, toast, onEdit, onPreview: (content) => preview(content, true), onLook() {
    onPreview(hidden.without);
    draw(wire);
  }, current: () => ({ view: shown.view, ms: shown.entry.ms || 0, file: opened() }) });
  $('meshWire').addEventListener('click', ({ target }) => target.dataset.wire && draw(target.dataset.wire));
  $('meshHeat').addEventListener('change', () => draw(wire));
  draw(wire);
  for (const id of ['meshClose', 'meshBack']) $(id).addEventListener('click', close);
  $('meshFacts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-use]');
    if (!b) return;
    const u = usesOf(shown.filename)[b.dataset.use];
    close();
    onCode(u);
  });
  $('meshText').addEventListener('click', () => {
    onText(path());
  });
  /** Which of the files it was opened with, if any. */
  function opened() {
    const file = shown && robots.active?.meshLib.fileOf(shown.filename)?.file;
    return file && robots.active?.upload?.entries.find((x) => x.file === file);
  }
  const path = () => opened()?.path;

  return {
    open,
    close,
    path,
    /** One step back. */
    escape: () => hidden.stop() || simplify.stop() || close(),
    /** One of the files it was opened with, by its path there. */
    openPath(path) {
      const { model, meshLib, upload } = robots.active;
      const { file } = upload.entries.find((x) => x.path === path);
      const names = [...(model?.links.values() || [])].flatMap((l) => [...l.visuals, ...l.collisions]).map((s) => s.geometry).filter((g) => g?.type === 'mesh').map((g) => g.filename);
      open(names.find((n) => meshLib.fileOf(n)?.file === file) || path);
    },
  };
}
