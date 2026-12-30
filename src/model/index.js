// The URDF editor: one robot's URDF in the editor, its joints on sliders. The robot sits alone
// at the origin, so what you see is the file.
import { isViewer, onPage } from '../app/pages.js';
import { MOVABLE_TYPES, formatMass } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';
import { describeCollisions } from '../app/tooltip.js';
import { glideTo } from '../app/glide.js';
import { actions } from '../app/menus.js';
import { download, isXacro, packUpload } from '../app/files.js';
import { downloading } from '../app/keep.js';
import { STORE } from '../app/settings.js';
import { HOSTED, tabStorage } from '../app/storage.js';
import { setupPackageFiles } from '../app/package-files.js';
import { setupRobotList } from '../app/robot-list.js';
import { setupMeshColors } from './mesh-colors.js';
import { setupMeshFile } from './mesh-file.js';
import { setupHandle } from './handle.js';
import { setupMeshMenu } from './mesh-menu.js';
import { setupOutside } from './outside.js';
import { setupOptimize } from './optimize.js';
import { setupTextFile } from './text-file.js';
import { SAMPLES } from '../samples/index.js';
import { setupCollisions } from './collisions.js';
import { setupLimits } from './limits.js';
import { setupDebug } from './debug.js';
import { colorFields } from './color-fields.js';
import { createEditor } from './editor.js';
import { fileNames, nameAt } from './file-names.js';
import { JointPanel, sliderRange } from './joints.js';
import { setupGround } from './ground.js';
import { homeEdits } from './home.js';
import { setupInertias, setupMasses } from './masses.js';
import { setupMarked } from './marked.js';
import { setupIsolate } from './isolate.js';
import { setupMaterials } from './materials.js';
import { ParamsPanel } from './params.js';
import { PoseHistory } from './poses.js';
import { setupShapes } from './shapes.js';
import { setupTools } from './tools.js';
import { TfTree } from './tree.js';
import { has } from '../app/features.js';
import { onUnits, setUnits, units } from './units.js';
import { setupUnits } from './units-menu.js';

/**
 * app: the shared objects (settings, viewer, robots, backend, toast, state) plus app.showTooltip
 * and app.updateHint.
 */
const siteTitle = document.title;

export function createModel(app) {
  const { settings, saveSettings, viewer, robots, backend, toast, state } = app;
  setUnits(settings.units);
  let editorTarget = null; // what the editor cursor is on

  // ---- joints panel ---------------------------------------------------------------------------------
  const panel = new JointPanel($('jointList'), $('jointCount'), {
    onInput: (name, value) => setJoint(robots.active, name, value),
    onProblem: (message) => toast(message, true),
    onHover(name) {
      const view = robots.active?.view;
      if (viewer.drag || !view) return;
      view.highlight(name ? { kind: 'joint', name } : null);
      view.setActiveJoint(name);
      panel.setHot(name);
    },
    onReveal: (name) => reveal('joint', name),
    onCollisions(j, hits, x, y) {
      if (hits) app.tooltip.show(describeCollisions(j, hits), x, y);
      else app.tooltip.hide();
    },
  });
  let panelSignature = null;

  // ---- TF tree, and the temporary part colors ---------------------------------------------------------
  const tree = new TfTree($('tfTree'), {
    onHover(link) {
      const view = robots.active?.view;
      if (viewer.drag || !view) return;
      view.highlight(link ? { kind: 'link', name: link } : null);
      view.setActiveJoint(link ? view.model.parentJoint.get(link) ?? null : null);
    },
    onReveal: (kind, name) => reveal(kind, name),
    onAttach: attach,
    canDrag: () => !isViewer(),
  });

  /** Attach a link to another one, where it is now, in the code. */
  function attach(link, parent) {
    flushParse(); // whatever was typed last counts too
    const e = robots.active;
    const { model } = e;
    if (e.parseError || !model.links.has(link) || !model.links.has(parent)) return toast('Fix the error in the code first.', true);
    if (e.readOnly) return toast("This file is read-only here, so its tree can't be changed.", true);
    const vector = (v) => v.map((x) => (Math.abs(x) < 5e-6 ? 0 : +x.toFixed(6))).join(' ');
    const at = e.view.originIn(link, parent);
    const origin = { xyz: vector(at.xyz), rpy: vector(at.rpy) };
    const joint = model.joints.get(model.parentJoint.get(link));
    let done;
    if (joint) {
      const same = vector(joint.origin.xyz) === origin.xyz && vector(joint.origin.rpy) === origin.rpy;
      done = editor.setJointParent(joint.name, esc(parent), same ? null : origin);
    } else {
      let name = `${link}_joint`;
      for (let n = 2; model.joints.has(name); n++) name = `${link}_joint_${n}`;
      done = editor.append(`  <joint name="${esc(name)}" type="fixed">
    <parent link="${esc(parent)}"/>
    <child link="${esc(link)}"/>
    <origin xyz="${origin.xyz}" rpy="${origin.rpy}"/>
  </joint>`);
    }
    if (!done) return toast(`Couldn't find where ${link} is attached in the code.`, true);
    flushParse();
    toast(joint ? `${link} is on ${parent} now.` : `${link} is on ${parent} now, with a new fixed joint.`);
  }

  const poseStep = (what, e = robots.active) => e?.view && e.poses?.next(what, editor.undoDepth(), e.remembered);
  function takePose(what) {
    const e = robots.active;
    e.remembered = new Map(e.poses.take(what, e.remembered));
    robots.applyValues(e);
    jointsMoved();
  }
  const doneSoFar = () => ({ code: editor.undoDepth(), poses: robots.active?.poses?.undo.length ?? 0 });
  const fileStep = (what) => !isViewer() && files.next(robots.active, what, doneSoFar());
  const stepsOff = (what, off) => stepButtons(what).forEach((b) => (b.disabled = off));
  let previewing = null; // 3D files are shown as they could be: what undo does then, to take that away
  function updateSteps() {
    const code = robots.active && !robots.active.readOnly;
    if (previewing) {
      stepsOff('undo', false);
      return stepsOff('redo', true);
    }
    stepsOff('undo', !poseStep('undo') && !fileStep('undo') && !(code && editor.undoDepth()));
    stepsOff('redo', !poseStep('redo') && !fileStep('redo') && !(code && editor.canRedo()));
    return undefined;
  }
  /** Before joints move, so that can be undone. */
  function moving(e) {
    (e.poses ??= new PoseHistory()).moving(e.remembered, editor.undoDepth());
  }
  function jointsMoved() {
    robots.emit('save');
    panel.refresh();
    updateSteps();
    if (state.hover) app.showTooltip();
  }

  let stepping = false; // the code is changing because of undo or redo
  function stepCode(what) {
    if (robots.active?.readOnly) return;
    stepping = true;
    if (editor[what]()) parseNow();
    stepping = false;
  }
  /** Undo or redo the last thing done: a moved joint, a change in the code or a color in a 3D file. */
  function step(what) {
    if (previewing) return void (what === 'undo' && previewing());
    parseNow();
    textFile.flush();
    const pose = poseStep(what);
    if (fileStep(what)) {
      files.take(robots.active, what, doneSoFar());
      return updateSteps();
    }
    if (isViewer() && (!pose || pose.withCode)) return; // only joints move there
    if (pose) takePose(what);
    if (!pose || (what === 'redo' && pose.withCode)) stepCode(what);
    if (!pose && what === 'undo' && poseStep(what)?.withCode) takePose(what);
  }
  // On both the Edit and the TF tree tab.
  const stepButtons = (what) => document.querySelectorAll(`[data-step="${what}"]`);
  const onStep = (what, fn) => stepButtons(what).forEach((b) => b.addEventListener('click', fn));
  onStep('undo', () => step('undo'));
  onStep('redo', () => step('redo'));
  onStep('reset', reset);
  function reset() {
    const e = robots.active;
    editor.replaceAll(originalOf(e));
    flushParse();
    toast(`${e.name} is back to ${e.source === 'path' ? 'the saved file' : sampleOf(e) ? 'the example' : 'how it was opened'}. Undo brings your changes back.`);
  }

  /** Mark in the side panel what's pointed at in 3D: a link, and the joint that moves it. */
  let pointed = { rows: [] };
  const rowsOf = (link) => [...$('sidePanel').querySelectorAll(`[data-link="${CSS.escape(link)}"]:not(.tf-row)`), ...materials.rowsOf(link)];
  function pointAt(link, joint = null) {
    panel.setHot(joint);
    if (pointed.link === link && pointed.joint === joint && pointed.rows.every((r) => r.isConnected)) return;
    for (const r of pointed.rows) r.classList.remove('pointed');
    tree.setHot(link);
    const rows = link === null ? [] : rowsOf(link);
    for (const r of rows) r.classList.add('pointed');
    pointed = { link, joint, rows };
  }
  /** Scroll the side panel to a part that was clicked in 3D. */
  function bringUp(link, joint) {
    tree.scrollTo(link);
    if (joint) panel.scrollTo(joint);
    const row = rowsOf(link).find((r) => r.offsetParent);
    if (row) glideTo(row);
  }

  /** The tree, the form, and the colors of the parts in it and in the code. The URDF itself keeps its own colors. */
  function showParts() {
    const view = robots.active?.view;
    const colors = settings.display.partColors ? view?.partColors ?? null : null;
    params.show(robots.active, colors);
    panel.showColors(colors);
    materials.render();
    meshColors.render();
    masses.render();
    inertias.render();
    shapes.render();
    tree.build(view?.model, colors);
    editor.setPartColors(colors);
  }

  function setJoint(e, name, value) {
    if (!e?.view) return;
    if (e === robots.active) moving(e);
    e.remembered.set(name, e.view.setValue(name, value));
    collisions.moved(name);
    jointsMoved();
  }

  function jointSignature(e) {
    if (!e?.model) return `none:${e?.id}`;
    return (
      e.id +
      JSON.stringify([...e.model.joints.values()].map((j) => [j.name, j.type, j.limit?.lower, j.limit?.upper, j.safety, j.mimic?.joint, j.mimic?.multiplier, j.mimic?.offset]))
    );
  }

  function syncPanel(force = false) {
    const e = robots.active;
    panel.setSettings({ respectLimits: settings.respectLimits });
    const sig = jointSignature(e);
    if (force || sig !== panelSignature) {
      const scroll = $('jointList').scrollTop;
      panel.build(e?.view || null);
      $('resistRow').hidden = ![...(e?.model?.joints.values() || [])].some((j) => j.safety?.soft);
      panelSignature = sig;
      $('jointList').scrollTop = scroll;
    } else {
      panel.robot = e?.view || null;
      panel.refresh();
    }
    $('jointsRobot').textContent = e ? e.name : 'Joints';
    $('jointsRobot').title = e ? `Joints of ${e.name}` : '';
  }

  function setupJointControls() {
    const respect = $('respectLimits');
    respect.checked = settings.respectLimits;
    respect.addEventListener('change', () => {
      settings.respectLimits = respect.checked;
      robots.setRespectLimits(respect.checked);
      robots.emit('save');
      collisions.check.refresh();
      syncPanel(true);
      if (state.hover) app.showTooltip();
      saveSettings();
    });

    const resist = $('resistSoft');
    resist.checked = settings.resistSoft;
    panel.setSettings({ resistSoft: resist.checked });
    resist.addEventListener('change', () => {
      settings.resistSoft = resist.checked;
      panel.setSettings({ resistSoft: resist.checked });
      saveSettings();
    });

    const unitSeg = $('unitSeg');
    const applyUnits = () => {
      for (const b of unitSeg.children) b.classList.toggle('active', b.dataset.unit === units.angle);
      panel.setSettings({});
      params.refresh();
    };
    unitSeg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      setUnits({ angle: b.dataset.unit });
    });
    onUnits(applyUnits);
    applyUnits();

    const eachIndependent = (fn) => {
      const e = robots.active;
      if (!e?.view) return;
      moving(e);
      for (const name of e.view.values.keys()) fn(e, name, e.view.joints.get(name).data);
      jointsMoved();
    };
    $('zeroBtn').addEventListener('click', () => eachIndependent((e, name) => e.remembered.set(name, e.view.setValue(name, 0))));
    $('randomBtn').addEventListener('click', () =>
      eachIndependent((e, name, j) => {
        const [lo, hi] = sliderRange(j, true);
        e.remembered.set(name, e.view.setValue(name, lo + Math.random() * (hi - lo)));
      }),
    );
    $('homeBtn').addEventListener('click', homeAll);
    $('jointFilter').addEventListener('input', (e) => panel.setSettings({ filter: e.target.value }));
  }

  // ---- editor -----------------------------------------------------------------------------------------
  let parseTimer = null;
  let pendingParse = null;
  let onDisk = { at: 0 }; // the files next to a URDF on the server
  /** The files to suggest in the code. */
  async function namesFor(tag, typed) {
    const e = robots.active;
    const used = [...editor.getText().matchAll(/<(?:mesh|texture)\s[^>]*?filename\s*=\s*["']([^"'<>]+)["']/g)].map((m) => m[1]);
    let from = { files: e.meshLib.files.map((f) => f.path), packages: [...e.meshLib.packages], urdf: e.meshLib.urdfPath };
    if (onServer() && e.path) {
      if (onDisk.path !== e.path || Date.now() - onDisk.at > 10000) onDisk = { path: e.path, at: Date.now(), found: backend.robotFiles(e.path).catch(() => null) };
      from = await onDisk.found || from;
    }
    const typedNow = used.filter((n) => n !== typed); // not a name of its own yet
    return fileNames(tag, typed, { ...from, used: typedNow });
  }

  /** The colors in the code, with the materials there are to choose from. */
  const colorsWith = (onPreview) => (has('panels.color picker') ? colorFields({ materials: () => [...materials.colors(), ...meshColors.colors()], onPreview }) : []);
  const editor = createEditor($('editorHost'), {
    fileNames: namesFor,
    colors: colorsWith((pos, hex) => materials.previewAt(pos, hex)),
    onName: (name) => robots.emit('find-file', name),
    onProblem: (text) => toast(text, true),
    dark: document.documentElement.dataset.theme === 'dark',
    onChange(text) {
      const e = robots.active;
      if (!e) return;
      pendingParse = { e, text };
      if (!stepping && e.poses) e.poses.redo = []; // what was undone is no longer next
      if (!stepping && e.fileSteps) e.fileSteps.redo = [];
      clearTimeout(parseTimer);
      parseTimer = setTimeout(parseNow, 220);
      // Dirty state shows immediately, not after the debounce.
      const dirty = e.source === 'path' && text !== e.savedText;
      if (dirty !== e.dirty) {
        e.dirty = dirty;
        updateEditorChrome();
      }
    },
    onCursor(target) {
      editorTarget = target;
      params.follow(target);
      materials.follow(target);
      if (target?.kind === 'material') marked.mark(materials, target.name);
      else marked.clear();
      applyEditorTarget();
    },
  });

  // ---- the other files it was opened with ----------------------------------------------------------------
  const files = setupPackageFiles({ robots, onChange: (upload, path) => textFile.changed(upload, path) });
  const textFile = setupTextFile({ robots, files, toast, colors: colorsWith(), onShow: () => robots.emit('list') });
  /** Another file than the code is changed, as a step to undo. */
  const editFile = (path, content) => editFiles([{ path, content }]);
  function editFiles(changes) {
    flushParse();
    textFile.flush();
    const drawn = files.edit(robots.active, changes, doneSoFar());
    updateSteps();
    return drawn;
  }
  const meshFile = setupMeshFile({
    viewer,
    robots,
    settings,
    toast,
    onEdit: editFile,
    onPreview(on) {
      previewing = on ? meshFile.escape : null;
      updateSteps();
    },
    onCode({ link, kind, index }) {
      if (isViewer()) return reveal('link', link);
      textFile.close();
      if (settings.editorCollapsed) setCollapsed(false);
      return editor.revealAt([{ tag: 'link', name: link }, { tag: kind, index }, { tag: 'geometry' }, { tag: 'mesh' }], 'filename');
    },
    onText: (path) => openText(path),
    onShow(filename) {
      if (!filename) isolate.end();
      meshColors.show(filename, $('meshColorsHere'));
      collisions.pause(!!filename);
      applyEditorTarget();
    },
    onReady() {
      meshColors.render();
      tools.section.refresh();
    },
  });
  const isolate = setupIsolate({ viewer, robots, onOpen: ({ filename, ...use }) => meshFile.open(filename, use), onClose: () => meshFile.close() });
  setupMeshMenu({
    viewer,
    robots,
    onIsolate(shape, view) {
      if (view.entry && view.entry !== robots.active) robots.setActive(view.entry.id);
      isolate.start(shape);
      if (!shape.filename) editPart(shape.link); // it has no file: the link's numbers are what can be changed
    },
    onHide(shape, view) {
      if (view.entry !== robots.active) robots.setActive(view.entry.id);
      shapes.hide(shape);
      toast(`Hidden. Bring it back under Shapes, in the Check tab.`);
    },
    onOpen({ filename, ...use }, view) {
      if (view.entry && view.entry !== robots.active) robots.setActive(view.entry.id);
      meshFile.open(filename, use);
    },
  });
  function openText(path) {
    flushParse();
    if (settings.editorCollapsed) setCollapsed(false);
    return textFile.show(path);
  }

  // ---- the Edit tab ---------------------------------------------------------------------------------------
  const params = new ParamsPanel($('paramsForm'), $('paramsPart'), {
    editor,
    settings,
    toast,
    onPick(link) {
      params.choose(link);
      saveSettings();
      if (link) reveal('link', link);
    },
    onReveal(path, attr, part) {
      textFile.close();
      if (settings.editorCollapsed) setCollapsed(false);
      flushParse();
      editor.revealAt(path, attr, part);
      robots.emit('find-file', attr === 'filename' ? nameAt(`"${editor.attributes(path)?.filename ?? ''}"`, 1) : '');
    },
    onAttach: (link, parent) => {
      attach(link, parent);
      params.refresh();
    },
    onEdit: applyEdits,
    onMaterial: (link, index, name) => write(() => editor.setMaterial(link, index, name)),
    onHome: (joint) => setHome([joint]),
    onMesh: meshFile.open,
    onHandle(row) {
      flushParse();
      handle.toggle(row);
    },
  });
  const handle = setupHandle({ viewer, robots, settings, saveSettings, toast, params, onOpen: () => tools.closeAll(), onEdit: applyEdits });

  /** Change the code with `fn`, which says if it did. */
  function write(fn, message) {
    flushParse();
    const e = robots.active;
    let done = false;
    if (e?.readOnly) toast("This file is read-only here, so it can't be changed.", true);
    else if (!e || e.parseError || !fn()) toast("Couldn't change that in the code.", true);
    else done = true;
    if (done && message) toast(message);
    flushParse();
    showParts();
    return done;
  }
  function applyEdits(edits, message) {
    return write(() => editor.edit(edits), message);
  }

  const homeAll = () => setHome([...(robots.active?.view?.joints.keys() || [])]);
  /** Where these joints are now becomes their 0. */
  function setHome(names) {
    flushParse();
    const e = robots.active;
    if (!e?.view) return;
    const shifts = new Map(names.map((n) => [n, e.view.getValue(n)]).filter(([, v]) => Math.abs(v) > 1e-9));
    if (!shifts.size) return toast(names.length > 1 ? 'Every joint is at 0 already. Move them to the new home position first.' : `${names[0]} is at 0 already. Move it first.`);
    const before = new Map(e.remembered);
    const depth = editor.undoDepth();
    const edits = homeEdits(e.model, shifts, (n) => e.view.originNow(n));
    for (const n of shifts.keys()) e.remembered.set(n, 0); // so it looks the same after
    const done = applyEdits(edits, `${shifts.size > 1 ? `${shifts.size} joints are` : `${[...shifts.keys()][0]} is`} at 0 here now, and the limits moved along. A real robot's motors need the same new zero.`);
    if (done) (e.poses ??= new PoseHistory()).moving(before, depth, true);
    else e.remembered = before;
    syncPanel(true);
  }

  const materials = setupMaterials({
    editor,
    robots,
    toast,
    onEdit: applyEdits,
    onCombine(groups) {
      const n = groups.reduce((sum, g) => sum + g.count, 0);
      write(() => editor.combineMaterials(groups), `${n} materials are ${groups.length} now.`);
    },
    onAdd: (xml) => write(() => editor.append(xml)),
    onReveal(place) {
      textFile.close();
      editor.reveal(place.from + 1, place.from + 1 + 'material'.length);
    },
    onMark: (key) => marked.mark(materials, key),
    preview(uses, hex) {
      if (settings.display.partColors || settings.display.masses) return;
      for (const { link, index } of uses) {
        robots.active.view?.links.get(link)?.visual.children[index]?.traverse((o) => o.isMesh && [o.material].flat().forEach((m) => !m.map && !m.vertexColors && m.color.set(hex)));
      }
    },
  });
  const meshColors = setupMeshColors({
    robots,
    settings,
    toast,
    onEdit: editFiles,
    onMesh: meshFile.open,
    onPick: (link) => reveal('link', link),
    onFileColors: (uses) => write(() => uses.map((u) => editor.setMaterial(u.link, u.index, null)).every(Boolean)),
    onMark: (key) => marked.mark(meshColors, key),
  });
  const marked = setupMarked({ viewer, robots, materials, meshColors, onOpen: () => !isViewer() && !robots.file && app.setTab('materials') });
  const editPart = (link) => {
    if (!isViewer()) {
      app.setTab('edit');
      params.follow({ kind: 'link', name: link });
    }
    reveal('link', link);
  };
  const ground = setupGround({
    viewer,
    robots,
    toast,
    chosen: () => (settings.editAll ? null : params.link),
    onKeep: applyEdits,
  });
  actions.lift = ground.lift;
  params.onShow = ground.render;
  const masses = setupMasses({ robots, settings, toast, onPick: editPart, onMass: (link, kg) => params.setMass(link, kg) });
  const shapes = setupShapes({ robots, settings, viewer, onPick: editPart, onChange: () => robots.emit('save') });
  const inertias = setupInertias({ robots, settings, onPick: editPart });
  setupUnits({ settings, saveSettings });
  onUnits(() => {
    masses.render();
    inertias.render();
    collisions.show();
    editor.refreshUnits();
    if (settings.display.masses) for (const masses of [false, true]) robots.setDisplay({ masses }); // its labels
    if (state.hover) app.showTooltip();
  });
  const optimize = setupOptimize({
    robots,
    toast,
    onEdit: editFiles,
    onPreview(on) {
      previewing = on ? optimize.stop : null;
      updateSteps();
    },
  });
  const debug = setupDebug({ viewer, robots, settings, saveSettings, onMesh: meshFile.open });
  const tools = setupTools({
    viewer,
    robots,
    settings,
    saveSettings,
    toast,
    onHome: homeAll,
    onOpen: () => handle.hide(),
    onMaterial: marked.onPick,
    onEscape: () => handle.hide() || marked.clear() || optimize.stop() || (!robots.file && isolate.end()) || meshFile.escape(),
    onJoints(values) {
      const e = robots.active;
      moving(e);
      for (const [name, v] of values) {
        e.remembered.set(name, e.view.setValue(name, v));
        collisions.moved(name);
      }
      jointsMoved();
    },
  });

  /** Take over what was typed last. The code is about to be used or changed, so a "3ft" that isn't finished counts too. */
  function flushParse() {
    if (editorOwner === robots.active) editor.settle();
    parseNow();
  }
  function parseNow() {
    clearTimeout(parseTimer);
    if (!pendingParse) return;
    const { e, text } = pendingParse;
    pendingParse = null;
    if (robots.entries.includes(e)) robots.setText(e, text);
  }

  // Undo history survives a reload. shortcut: only in this tab, use IndexedDB if undo has to outlive the tab.
  let savedStates = {}; // robot id -> its editor state from before the reload
  try {
    savedStates = JSON.parse(tabStorage.getItem(STORE.history)) || {};
  } catch { /* start without */ }
  window.addEventListener('pagehide', () => {
    const states = {};
    for (const e of robots.entries) {
      const s = e === editorOwner ? editor.view.state : e.editorState;
      states[e.id] = s ? editor.saveState(s) : savedStates[e.id];
    }
    try {
      tabStorage.setItem(STORE.history, JSON.stringify(states));
    } catch {
      tabStorage.removeItem(STORE.history); // too big: better none than an old one
    }
  });

  /** Show the active robot's document in the editor. */
  function showInEditor(e) {
    parseNow();
    if (!e) {
      editor.setState(editor.createState(''), { readOnly: true });
      updateEditorChrome();
      return;
    }
    if (!e.editorState) e.editorState = savedStates[e.id] ? editor.restoreState(savedStates[e.id], e.text) : editor.createState(e.text);
    editor.setState(e.editorState, { readOnly: e.readOnly });
    editor.setDiagnostics(e.diagnostics);
    updateEditorChrome();
  }

  // Remember each robot's editor state (undo history, cursor) when switching away.
  let editorOwner = null;
  function switchEditorTo(e) {
    if (editorOwner && robots.entries.includes(editorOwner)) editorOwner.editorState = editor.view.state;
    editorOwner = e;
    showInEditor(e);
  }

  /** Text changed outside the editor (reloaded from disk). */
  function syncEditorText(e) {
    if (e === editorOwner) {
      if (editor.getText() !== e.text) editor.setText(e.text);
      editor.setReadOnly(e.readOnly);
    } else if (e.editorState && e.editorState.doc.toString() !== e.text) {
      e.editorState = e.editorState.update({ changes: { from: 0, to: e.editorState.doc.length, insert: e.text } }).state;
    }
  }

  const lines = (text) => text.replace(/\r\n?/g, '\n'); // the editor's line ends
  /** The example a robot is a copy of. */
  const sampleOf = (e) => (e.source === 'inline' ? SAMPLES.find((s) => [`example · ${s.title}`, `sample · ${s.title}`].includes(e.label)) : null);
  /** What Reset goes back to: the file on disk, the example, or the text as it was opened. */
  const originalOf = (e) => lines(e.source === 'path' ? e.savedText : sampleOf(e)?.text ?? e.openedText);

  /** The robot's URDF as it is now, edits included. */
  const textOf = (e) => (e === editorOwner ? editor.getText() : e.text);

  function updateEditorChrome() {
    const e = robots.active;
    const sel = $('editorRobot');
    sel.innerHTML = robots.entries.map((x) => `<option value="${x.id}">${x.dirty ? '● ' : ''}${esc(x.name || x.path || 'robot')}</option>`).join('') || '<option>no robot</option>';
    sel.value = e?.id || '';
    sel.disabled = robots.entries.length < 2;
    renderRobots();
    document.title = e && !sampleOf(e) ? `${e.name} · URDF ${isViewer() ? 'Viewer' : 'Editor'}` : siteTitle; // what search engines see

    const canSave = e?.source === 'path' && backend.server && !e.readOnly;
    $('saveAsBtn').disabled = !e || e.loading || !textOf(e);
    $('saveBtn').hidden = !canSave;
    $('saveBtn').disabled = !e?.dirty;
    $('saveBtn').textContent = e?.dirty ? 'Save' : 'Saved';
    $('roBadge').hidden = !(e?.readOnly && e.source === 'path');

    const banner = $('editorBanner');
    if (state.notLoaded) {
      banner.hidden = false;
      banner.innerHTML = '<span><b>Your robots couldn\'t be loaded.</b> They are still kept, but nothing you do now is.</span><button class="btn small" data-banner="again">Try again</button>';
    } else if (e?.elsewhere) {
      banner.hidden = false;
      banner.innerHTML = '<span>This robot was also changed in another browser.</span><button class="btn small" data-banner="theirs">Load that one</button><button class="btn small" data-banner="mine">Keep mine</button>';
    } else if (e?.diskChanged) {
      banner.hidden = false;
      banner.innerHTML = `<span>The file changed on disk, and you have unsaved edits.</span><button class="btn small" data-banner="reload">Load the file</button><button class="btn small" data-banner="keep">Keep mine</button>`;
    } else if (e?.loadError) {
      banner.hidden = false;
      banner.innerHTML = `<span><b>Couldn't read ${esc(e.path)}</b>: ${esc(e.loadError)}</span><button class="btn small" data-banner="retry">Retry</button>`;
    } else if (e?.local) {
      banner.hidden = false;
      const files = HOSTED ? 'Robots are not kept on this website: download it before you reload or close the page.'
        : e.upload?.kept ? 'Its files are kept in this browser.'
          : e.upload ? "Its files couldn't be kept in this browser: download it before you reload the page. After that only the URDF is kept."
            : 'Its other files are in the browser it was opened in.';
      banner.innerHTML = `<span>Opened from this computer. ${files}</span><button class="btn small" data-action="add-meshes">Add meshes</button>`;
    } else if (e && sampleOf(e) && textOf(e) !== originalOf(e)) {
      banner.hidden = false;
      banner.innerHTML = `<span>This is your copy of the ${esc(sampleOf(e).title)} example, with changes. ${HOSTED ? 'Robots are not kept on this website: download it before you reload or close the page.' : 'The example itself stays as it was.'}</span><button class="btn small" data-banner="reset">Back to the example</button>`;
    } else banner.hidden = true;

    updateSteps();
    stepsOff('reset', !e || e.readOnly || e.loading || !!e.loadError || textOf(e) === originalOf(e));

    updateStatus();
    updateFooter();
    updateViewerNote();
  }

  $('editorBanner').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-banner]');
    const e = robots.active;
    if (!b || (!e && b.dataset.banner !== 'again')) return;
    if (b.dataset.banner === 'reload' || b.dataset.banner === 'retry') {
      if (b.dataset.banner === 'reload') e.dirty = false;
      await robots.load(e, { force: true });
      syncEditorText(e);
      robots.emit('save');
    } else if (b.dataset.banner === 'reset') reset();
    else if (b.dataset.banner === 'keep') {
      e.diskChanged = false;
      e.mtime = e.diskMtime; // don't ask again for this change
      robots.emit('save');
    } else if (b.dataset.banner === 'again') location.reload();
    else await app.keeping.settle(e, b.dataset.banner === 'theirs');
    updateEditorChrome();
  });

  $('editorRobot').addEventListener('change', (ev) => robots.setActive(ev.target.value));
  const renderRobots = setupRobotList({ robots, onShow() {
    meshFile.close(); // also of the one that was shown: one of its files may be open
    textFile.close();
  }, onClose(e) {
    const ask = e.dirty ? `${e.name} has unsaved changes. Close it anyway?` : `Close ${e.name}?${e.source === 'path' ? ' (The URDF file is not deleted.)' : ''}`;
    if (!confirm(ask)) return;
    if (editorOwner === e) editorOwner = null;
    textFile.flush();
    robots.remove(e);
  } });
  function updateStatus() {
    const e = robots.active;
    const el = $('status');
    const set = (kind, text, detail = '') => {
      el.className = `status ${kind}`;
      el.textContent = text;
      el.title = [text, detail, 'Click to list problems'].filter(Boolean).join('\n');
    };
    if (!e) return set('', '');
    if (e.loading) return set('', 'Loading…');
    if (e.loadError && !e.view) return set('error', 'File error', e.loadError);
    if (e.parseError) {
      const doc = editor.view.state.doc;
      const line = doc.lineAt(Math.min(e.parseError.from, doc.length)).number;
      return set('error', `Line ${line}: ${e.parseError.message}`, e.view ? 'Showing the last valid robot.' : '');
    }
    const errors = e.diagnostics.filter((d) => d.severity === 'error').length;
    const warnings = e.diagnostics.filter((d) => d.severity === 'warning').length;
    if (errors) set('error', `${errors} problem${errors > 1 ? 's' : ''} · click to view`);
    else if (warnings) set('warn', `${warnings} warning${warnings > 1 ? 's' : ''}`);
    else set('ok', 'Valid URDF');
  }
  $('status').addEventListener('click', () => editor.openDiagnostics());

  function meshWarning(e) {
    const errs = e.view?.meshErrors || [];
    if (!errs.length) return '';
    const fix =
      e.source === 'path'
        ? `Check the paths, or add the folder that contains the package to <code>packagePaths</code> in the server config.`
        : `<button class="linkish" data-action="open-folder">Open the robot's package folder</button> or <button class="linkish" data-action="add-meshes">add mesh files</button>.`;
    return `<div class="mesh-warn"><b>${errs.length} mesh${errs.length > 1 ? 'es' : ''} could not be loaded.</b> ${fix}
      <ul>${errs.map((x) => `<li title="${esc(x.error)}">${esc(x.filename)}</li>`).join('')}</ul></div>`;
  }

  /** What's wrong, on the page without the code. */
  function updateViewerNote() {
    const e = robots.active;
    const [what, why] = state.notLoaded ? ["Your robots couldn't be loaded.", 'They are still kept, but nothing you do now is.']
      : e?.loadError ? ["Couldn't read the file.", esc(e.loadError)]
        : e?.parseError ? ['There is an error in the URDF.', e.view ? 'This is the last version that worked.' : esc(e.parseError.message)]
          : e?.elsewhere || e?.diskChanged ? ['This robot was also changed somewhere else.', 'Choose which one to keep.'] : [];
    const meshes = e ? meshWarning(e) : '';
    $('viewerNote').hidden = !what && !meshes;
    $('viewerNote').innerHTML = (what ? `<strong>${what}</strong><p>${why} <a class="linkish" href="#editor">Open the editor</a></p>` : '') + meshes;
  }

  function updateFooter() {
    const foot = $('editorFoot');
    const e = robots.active;
    const robot = e?.view;
    if (!robot) {
      foot.textContent = '';
      return;
    }
    const m = robot.model;
    const movable = [...m.joints.values()].filter((j) => MOVABLE_TYPES.has(j.type)).length;
    const meshCount = [...m.links.values()].reduce((n, l) => n + l.visuals.filter((v) => v.geometry?.type === 'mesh').length, 0);
    let html =
      `<span class="stat"><b>${m.links.size}</b> links</span>` +
      `<span class="stat"><b>${m.joints.size}</b> joints (${movable} movable)</span>` +
      `<span class="stat"><b>${m.materials.size}</b> materials</span>` +
      (meshCount ? `<span class="stat"><b>${meshCount}</b> mesh visuals</span>` : '');
    html += meshWarning(e);
    foot.innerHTML = html;
  }

  /** Jump the editor to a link/joint definition. */
  function reveal(kind, name) {
    const e = robots.active;
    const def = kind === 'joint' ? e?.model?.joints.get(name) : e?.model?.links.get(name);
    if (!def) return;
    meshFile.close();
    if (!isViewer()) textFile.close();
    if (settings.editorCollapsed && !isViewer()) setCollapsed(false);
    editor.reveal(...placeOf(def, name));
  }
  /** Where a link's or joint's name is in the code, or else its whole element. */
  function placeOf(def, name) {
    const quoted = editor.getText().indexOf(`"${name}"`, def.pos.from);
    return quoted >= 0 && quoted - def.pos.from < 400 ? [quoted + 1, quoted + 1 + name.length] : [def.pos.from + 1, def.pos.to];
  }

  // ---- pointing at a name in a list finds it: in 3D, and in the code when the pointer stays on it --------------------
  let staying = null;
  const nameIn = (e) => e.target.closest?.('[data-find]');
  function find(el) {
    clearTimeout(staying);
    const { find: kind, name = el.dataset.link } = el.dataset;
    const e = robots.active;
    const def = (kind === 'joint' ? e?.model?.joints : e?.model?.links)?.get(name);
    if (!def || !e.view || viewer.drag) return;
    if (el.closest('#massList, #inertiaList')) e.view.highlight({ kind, name }); // the others do that themselves
    staying = setTimeout(() => {
      // The cursor stays where it is, and nothing opens or closes for this.
      if (el.isConnected && e === robots.active && !isViewer() && !settings.editorCollapsed && !textFile.path()) editor.show(placeOf(def, name)[0]);
    }, 200);
  }
  function leave(e) {
    const el = nameIn(e);
    if (!el || el.contains(e.relatedTarget)) return;
    clearTimeout(staying);
    if (el.closest('#massList, #inertiaList')) robots.active?.view?.highlight(null);
  }
  const lists = $('sidePanel');
  lists.addEventListener('pointerover', (e) => nameIn(e) && !e.buttons && e.pointerType !== 'touch' && !nameIn(e).contains(e.relatedTarget) && find(nameIn(e)));
  lists.addEventListener('focusin', (e) => nameIn(e)?.matches(':focus-visible') && find(nameIn(e)));
  for (const type of ['pointerout', 'focusout']) lists.addEventListener(type, leave);
  // Room for a sum while it's typed.
  lists.addEventListener('input', ({ target: t }) => t.matches('.param input, .joint-value') && t.classList.toggle('wide', t.value.length > 7));
  lists.addEventListener('focusout', (e) => e.target.classList.remove('wide'));

  // ---- editor cursor -> the part in 3D ------------------------------------------------------------------
  function targetLabel(t, e) {
    const link = e.model?.links.get(t.link);
    switch (t.kind) {
      case 'link':
        return `link · ${t.name}`;
      case 'visual':
        return `visual${link?.visuals.length > 1 ? ` ${t.index + 1}/${link.visuals.length}` : ''} · ${t.link}`;
      case 'collision':
        return `collision${link?.collisions.length > 1 ? ` ${t.index + 1}/${link.collisions.length}` : ''} · ${t.link}`;
      case 'inertial':
        return `center of mass · ${t.link}${link?.inertial ? ` · ${formatMass(link.inertial.mass)}` : ''}`;
      case 'joint': {
        const j = e.model?.joints.get(t.name);
        return j ? `joint · ${t.name} → moves ${j.child}` : `joint · ${t.name}`;
      }
      case 'material':
        return `material · ${t.name}`;
    }
    return '';
  }

  function applyEditorTarget() {
    const e = robots.active;
    for (const x of robots.entries) if (x !== e) x.view?.setEditorTarget(null);
    // A material has an outline of its own: see marked.js.
    if (!e?.view || !editorTarget || editorTarget.kind === 'material' || robots.file || (settings.editorCollapsed && !isViewer())) {
      e?.view?.setEditorTarget(null);
      viewer.setFocus([]);
      return;
    }
    const objects = e.view.setEditorTarget(editorTarget);
    viewer.setFocus(objects, targetLabel(editorTarget, e));
    viewer.hoverDirty = true;
  }

  // ---- collisions ---------------------------------------------------------------------------------------
  setupOutside({ viewer, robots, toast, onPick: (link) => reveal('link', link) });
  const collisions = setupCollisions({
    viewer,
    robots,
    settings,
    saveSettings,
    onRanges: (ranges) => panel.setCollisions(ranges),
    onSetLimit(joint, side, value) {
      const e = robots.active;
      if (e.readOnly) return toast("This file is read-only here, so its limits can't be changed.", true);
      const was = e.model.joints.get(joint).limit[side];
      if (!editor.setJointLimit(joint, side, value)) return toast(`Couldn't find the <limit> of ${joint} in the code.`, true);
      flushParse();
      reveal('joint', joint);
      toast(`${joint}: ${side} limit ${was} → ${value}. Undo in the code with Ctrl+Z.`);
    },
  });

  setupLimits({ viewer, robots, settings, saveSettings, onEdit: applyEdits, onPick: (joint) => reveal('joint', joint) });

  // ---- saving -------------------------------------------------------------------------------------------
  async function saveRobot(e) {
    if (!e || e.source !== 'path' || e.readOnly) return;
    if (e === robots.active) flushParse();
    if (e === editorOwner) e.text = editor.getText();
    try {
      await robots.saveToDisk(e);
      toast(`Saved ${e.path.split('/').pop()}`);
    } catch (err) {
      toast(`Couldn't save: ${err.message}`, true);
    }
    updateEditorChrome();
  }
  $('saveBtn').addEventListener('click', () => saveRobot(robots.active));

  // ---- save under another name ----
  let savingAs = null;
  const onServer = () => backend.server && !backend.info.readOnly;
  /** The name in its URDF, for files. */
  const fileName = (e) => (e.model?.name || e.name || 'robot').trim().replace(/[^\p{L}\p{N}_.-]+/gu, '_').replace(/^\.+/, '') || 'robot';
  /** Opened with its meshes from this computer: those aren't on the server, so the new URDF goes in the download. */
  const inPackage = (e) => !!e.upload && !!e.meshLib.urdfPath && (e.upload.entries.length > 1 || e.upload.zips.length > 0);
  function openSaveAs() {
    const e = robots.active;
    if (!e || $('saveAsBtn').disabled || $('saveAsDialog').open) return;
    flushParse();
    savingAs = e;
    const toServer = onServer() && !inPackage(e);
    $('saveAsName').value = `${fileName(e)}_copy`;
    $('saveAsFolderRow').hidden = !toServer;
    $('saveAsHost').textContent = backend.info?.hostname || '';
    $('saveAsFolder').value = e.path ? e.path.split('/').slice(0, -1).join('/') || '/' : `${backend.info?.home || ''}/urdf`;
    $('saveAsHelp').textContent = inPackage(e)
      ? 'Downloads the package you opened, with the new URDF next to the original.'
      : !toServer ? 'Downloads the URDF under this name.'
        : `The original stays as it was${e.source === 'path' ? ' last saved' : ''}, and you go on editing the new file.${/<mesh\b/.test(textOf(e)) ? ' In another folder, its meshes may not be found.' : ''}`;
    $('saveAsConfirm').textContent = toServer ? 'Save' : 'Download';
    $('saveAsError').textContent = '';
    $('saveAsDialog').showModal();
    $('saveAsName').select();
  }
  $('saveAsBtn').addEventListener('click', openSaveAs);
  $('saveAsCancel').addEventListener('click', () => $('saveAsDialog').close());
  $('saveAsForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const e = savingAs;
    const name = `${$('saveAsName').value.trim().replace(/\.urdf$/i, '')}.urdf`;
    const fail = (message) => ($('saveAsError').textContent = message);
    if (/^\.|[/\\]/.test(name)) return fail('Enter a name without slashes, and not starting with a dot.');
    if (e === robots.active) flushParse();
    if (e === editorOwner) e.text = editor.getText();
    $('saveAsConfirm').disabled = true;
    try {
      if (inPackage(e)) {
        const path = [...e.meshLib.urdfPath.split('/').slice(0, -1), name].join('/');
        if (e.upload.entries.some((x) => x.path.toLowerCase() === path.toLowerCase())) return fail(`${name} is already in the package. Choose another name.`);
        const done = downloading([e]);
        const pack = await packUpload(e.upload, new Map([[path, e.text]]), fileName(e));
        download(pack.name, pack.content);
        done();
      } else if (onServer()) {
        await robots.saveAs(e, `${$('saveAsFolder').value.trim().replace(/\/+$/, '')}/${name}`);
        toast(`Saved ${e.path}`);
      } else {
        download(name, e.text);
        e.downloadedText = e.text;
      }
      $('saveAsDialog').close();
    } catch (err) {
      fail(err.message);
    } finally {
      $('saveAsConfirm').disabled = false;
    }
    updateEditorChrome();
  });

  /** What was opened, with the edits in it: a URDF, or a zip of the folder, package or zip it's from. */
  async function downloadRobot(e) {
    const { upload } = e;
    flushParse(); // the name may have just been typed
    textFile.flush();
    if (e === editorOwner) e.text = editor.getText();
    const alone = `${fileName(e)}.urdf`;
    const withFiles = upload?.entries.some((x) => x.edited); // meshes that were added to it, and changed
    const onlyMeshes = e.alone && lines(textOf(e)) === lines(e.openedText); // the URDF was made here, and nobody asked for it
    if (!upload || (!e.meshLib.urdfPath && !withFiles && !onlyMeshes)) {
      e.downloadedText = e.text;
      return download(alone, textOf(e));
    }
    const done = downloading(robots.entries.filter((x) => x.upload === upload));
    const edits = new Map(e.meshLib.urdfPath || onlyMeshes ? [] : [[alone, textOf(e)]]);
    for (const x of robots.entries) {
      if (x.upload !== upload || !x.meshLib.urdfPath) continue;
      const path = x.meshLib.urdfPath;
      const text = lines(textOf(x));
      if (text === lines(x.openedText)) continue;
      edits.set(isXacro(path) ? urdfBeside(path, upload) : path, x.openedText.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text);
      if (isXacro(path)) toast(`The edited ${x.name} is in ${urdfBeside(path, upload).split('/').pop()}, next to its xacro.`);
    }
    try {
      const { name, content } = await packUpload(upload, edits, fileName(e));
      download(name, content);
      done();
    } catch (err) {
      toast(`Couldn't make the download: ${err.message}`, true);
    }
  }

  /** arm.urdf for arm.urdf.xacro or arm.xacro, without replacing one that's there. */
  function urdfBeside(path, { entries }) {
    const base = path.replace(/(\.urdf)?\.xacro$/i, '');
    return entries.some((x) => x.path === `${base}.urdf`) ? `${base}_edited.urdf` : `${base}.urdf`;
  }
  $('downloadBtn').addEventListener('click', () => robots.active && downloadRobot(robots.active));

  // ---- the editor pane: resizable, collapsible ----------------------------------------------------------
  function setCollapsed(wanted) {
    const c = wanted || !has('panels.code');
    settings.editorCollapsed = c;
    $('layout').classList.toggle('editor-collapsed', c);
    saveSettings();
    applyEditorTarget();
  }

  function setupLayout() {
    const layout = $('layout');
    const applyWidth = () => {
      layout.style.setProperty('--editor-w', `${settings.editorWidth}px`);
    };
    applyWidth();
    layout.classList.toggle('editor-collapsed', settings.editorCollapsed);

    const splitter = $('splitter');
    splitter.addEventListener('pointerdown', (e) => {
      splitter.setPointerCapture(e.pointerId);
      splitter.classList.add('dragging');
      const move = (ev) => {
        const max = window.innerWidth - 320 - 280;
        const w = Math.round(Math.min(Math.max(ev.clientX, 240), Math.max(max, 240)));
        settings.editorWidth = w;
        applyWidth();
      };
      const up = () => {
        splitter.classList.remove('dragging');
        splitter.removeEventListener('pointermove', move);
        saveSettings();
      };
      splitter.addEventListener('pointermove', move);
      splitter.addEventListener('pointerup', up, { once: true });
    });
    $('collapseEditor').addEventListener('click', () => setCollapsed(true));
    $('expandEditor').addEventListener('click', () => setCollapsed(false));

    // Undo from anywhere, also in the code: it's one history. Other text fields have their own.
    window.addEventListener('keydown', (e) => {
      const key = (e.ctrlKey || e.metaKey) && !e.altKey ? e.key.toLowerCase() : '';
      const field = e.target.closest?.('input:not([type=range], [type=checkbox]), textarea, dialog');
      // In the Materials tab a field with nothing half-typed has nothing of its own to undo.
      if (e.target.closest?.('#fileHost')) return; // it has its own
      if ((key !== 'z' && key !== 'y') || (field && !(field.closest('[data-page="materials"]') && field.value === field.defaultValue))) return;
      const what = key === 'y' || e.shiftKey ? 'redo' : 'undo';
      e.preventDefault();
      e.stopPropagation();
      step(what);
    }, true);
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        const a = robots.active;
        if (isViewer()) toast('Save it on the Editor page.');
        else if (!has('panels.save')) return;
        else if (e.shiftKey) openSaveAs();
        else if (a?.source === 'path') saveRobot(a);
        else if (a) downloadRobot(a);
      }
    });
  }

  onPage(() => {
    updateEditorChrome();
    masses.render(); // can be typed in or not
    if (isViewer()) view.onClick(null); // no outline of what was being edited
    else editor.view.dispatch({ scrollIntoView: true }); // to what was clicked in the viewer
  });

  // ---- the robots changed ---------------------------------------------------------------------------------
  robots.addEventListener('list', () => updateEditorChrome());
  robots.addEventListener('active', () => {
    switchEditorTo(robots.active);
    syncPanel(true);
    showParts();
    if (state.booted && robots.active?.view) viewer.frame(true); // a different robot to edit
  });
  robots.addEventListener('rebuilt', (ev) => {
    const e = ev.detail;
    if (e !== robots.active) return;
    if (e === editorOwner) editor.setDiagnostics(e.diagnostics);
    syncPanel();
    showParts();
    applyEditorTarget();
    updateEditorChrome();
  });
  robots.addEventListener('meshes', (ev) => {
    if (ev.detail !== robots.active) return;
    updateFooter();
    updateViewerNote();
    applyEditorTarget();
    materials.render(); // which meshes have their own colors
    meshColors.render();
    masses.render();
    inertias.render();
  });
  robots.addEventListener('adopted', (ev) => {
    syncEditorText(ev.detail);
    if (ev.detail === robots.active) syncPanel();
  });
  robots.addEventListener('disk', (ev) => {
    const { entry: e, reloaded } = ev.detail;
    if (reloaded) {
      syncEditorText(e);
      toast(`Reloaded ${e.name}: the file changed on disk`);
    } else updateEditorChrome();
  });

  // ---- the 3D view -------------------------------------------------------------------------------------------
  const view = {
    onClick(pick) {
      if (robots.file) return;
      if (!pick) {
        // Click on empty space: drop the editor outline.
        viewer.setFocus([]);
        robots.active?.view?.setEditorTarget(null);
        editor.clearFocus();
        editorTarget = null;
        return;
      }
      const e = pick.robot?.entry;
      if (e && e !== robots.active) robots.setActive(e.id);
      reveal(pick.kind === 'joint' ? 'joint' : 'link', pick.name);
      const joint = pick.kind === 'joint' ? pick.name : pick.robot.findDriveJoint(pick.name);
      const link = pick.kind === 'joint' ? pick.robot.joints.get(joint).data.child : pick.name;
      setTimeout(() => bringUp(link, joint), 50); // once the panel has followed the code
    },
    onDragJoint: (robot, name, value) => setJoint(robot.entry, name, value),
    onDragStart(robot, name) {
      if (robot.entry !== robots.active) return;
      panel.setHot(name);
      panel.scrollTo(name);
    },
    onDragEnd: () => panel.setHot(null),
  };

  return {
    editor,
    view,
    collisions,
    masses,
    tools,
    debug,
    setup() {
      setupJointControls();
      setupLayout();
    },
    /** Jump the editor to a link or joint (the viewer's double-click opens the editor at a part). */
    reveal,
    pointAt,
    showParts,
    refreshJoints: () => syncPanel(true),
    booted() {
      switchEditorTo(robots.active);
      syncPanel(true);
      showParts();
    },
    applyEditorTarget,
    setDark(dark) {
      editor.setDark(dark);
      textFile.setDark(dark);
    },
    /** For the file list (app/explorer.js). */
    files: {
      onUrdf() {
        textFile.close();
        meshFile.close();
      },
      onText: openText,
      onMesh: meshFile.openPath,
      openPath: () => textFile.path() || meshFile.path(),
    },
    updateEditorChrome,
    flush: parseNow, // while someone's typing
  };
}
