import '@fontsource/manjari/400.css';
import '@fontsource/manjari/700.css';
import './style.css';

import { MOVABLE_TYPES } from './urdf/parser.js';
import { Viewer } from './viewer/viewer.js';
import { DEFAULT_DISPLAY, jointLimits } from './viewer/robot.js';
import { setMarkerInk } from './viewer/markers.js';
import { MeshLibrary } from './viewer/meshes.js';
import { createEditor } from './ui/editor.js';
import { JointPanel, sliderRange } from './ui/joints.js';
import { Tooltip, describe } from './ui/tooltip.js';
import { RobotsPanel, DisplaysPanel } from './ui/panels.js';
import { filesFromInput, filesFromDataTransfer, isUrdf, isXacro, download } from './ui/files.js';
import { SAMPLES } from './samples/index.js';
import { Backend, EMPTY_CONFIG } from './backend.js';
import { MqttHub } from './mqtt/hub.js';
import { RobotManager } from './scene/robots.js';
import { Frames } from './scene/frames.js';
import { DisplayManager } from './displays/index.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const STORE = { settings: 'dot-viewer:settings', auth: 'dot-viewer:mqtt-auth', legacyUrdf: 'dot-viewer:urdf' };

// ---- settings (this browser only) --------------------------------------------------------
const DEFAULTS = {
  display: { ...DEFAULT_DISPLAY },
  grid: true,
  respectLimits: true,
  manual: true,
  degrees: true,
  editorWidth: 520,
  editorCollapsed: false,
  theme: null, // 'light' | 'dark' | null (follow the system)
  workspace: 'model', // 'model' (edit a URDF) | 'live' (the world, from MQTT)
  tabs: { model: 'joints', live: 'robots' }, // open side-panel tab per workspace
  emptyHintClosed: false, // the "No robots yet" card was closed
};
const settings = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(STORE.settings) || '{}');
    const tabs = { ...DEFAULTS.tabs, ...(s.tabs || {}) };
    if (s.tab && !s.tabs) tabs[['robots', 'displays'].includes(s.tab) ? 'live' : 'model'] = s.tab; // older versions had one tab
    delete s.tab;
    return { ...DEFAULTS, ...s, tabs, display: { ...DEFAULTS.display, ...(s.display || {}) } };
  } catch {
    return structuredClone(DEFAULTS);
  }
})();
const saveSettings = () => localStorage.setItem(STORE.settings, JSON.stringify(settings));

// ---- core objects -----------------------------------------------------------------------------
const backend = new Backend();
const hub = new MqttHub();
const tooltip = new Tooltip($('tooltip'));
let config = structuredClone(EMPTY_CONFIG); // the shared scene (server or localStorage)
let hover = null; // { pick, x, y }
let editorTarget = null; // what the editor cursor is on
let booted = false;
let workspace = 'model'; // 'model' | 'live': see setWorkspace()

const viewer = new Viewer($('viewport'), {
  onHover(pick, x, y) {
    hover = pick ? { pick, x, y } : null;
    showTooltip();
  },
  onClick(pick) {
    if (workspace === 'live') {
      // Live: clicking a robot selects it in the list (double-click edits it).
      const e = pick?.robot?.entry;
      if (e) {
        robots.setActive(e.id);
        robotsPanel.reveal(e.id);
      }
      return;
    }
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
  },
  onDragJoint: (robot, name, value) => setJoint(robot.entry, name, value),
  onDragStart(robot, name) {
    if (robot.entry !== robots.active) return;
    panel.setHot(name);
    panel.scrollTo(name);
  },
  onDragEnd: () => panel.setHot(null),
  canDrag: (robot) => !robots.isLive(robot.entry),
  onFrame: (now) => frameTick(now),
});
viewer.manualMode = settings.manual;
viewer.setGrid(settings.grid);

const robots = new RobotManager({ viewer, backend, hub, settings });
const frames = new Frames(viewer.world, robots);
robots.frames = frames; // pose messages can be given in any frame
const displays = new DisplayManager({
  world: viewer.world,
  hub,
  frames,
  overlay: $('overlays'),
  pixelRatio: () => viewer.renderer.getPixelRatio(),
  background: () => getComputedStyle(document.documentElement).getPropertyValue('--scene-bg').trim() || '#f4f4f4',
  dark: () => document.documentElement.dataset.theme === 'dark',
  robots,
  toast,
  // From an AprilTags display's tag row: this tag is on that robot (or on none).
  assignTag: (id, robotId) => {
    const before = robots.entries.filter((e) => e.tag.id === id).map((e) => e.id);
    robots.assignTag(id, robotId);
    for (const rid of new Set([...before, robotId].filter(Boolean))) robotsPanel.refreshBody(rid);
    const e = robotId && robots.byId(robotId);
    if (e) toast(`Tag ${id} is on ${e.name}. Set where it sits on the robot in its settings (Robots tab).`);
  },
});

// ---- per-frame work --------------------------------------------------------------------------------
let lastSlow = 0;
function frameTick(now) {
  displays.tick(now);
  robots.followTags();
  if (now - lastSlow > 250) {
    lastSlow = now;
    robots.pollLive();
  }
}
setInterval(() => {
  robotsPanel.tick();
  displaysPanel.tick();
  updateLiveBanner();
}, 1000);
setInterval(() => backend.server && robots.checkDisk(), 3000);

// ---- tooltip ---------------------------------------------------------------------------------------
function showTooltip() {
  const robot = hover?.pick.robot;
  if (!hover || !robot || robot.disposed) {
    tooltip.hide();
    panel.setHot(null);
    return;
  }
  const { pick, x, y } = hover;
  const exists = pick.kind === 'joint' ? robot.joints.has(pick.name) : robot.links.has(pick.name);
  if (!exists) return tooltip.hide();
  const e = robot.entry;
  const live = robots.isLive(e);
  const dragJoint = pick.kind === 'link' ? robot.findDriveJoint(pick.name) : null;
  tooltip.show(
    describe(pick, robot, {
      degrees: settings.degrees,
      manual: workspace === 'model' && settings.manual && !live,
      dragJoint,
      robotName: workspace === 'live' && robots.entries.length > 1 ? e.name : '',
      live,
      liveTopic: e.topics.joints,
      workspace,
    }),
    x,
    y,
  );
  if (e === robots.active && workspace === 'model') panel.setHot(pick.kind === 'joint' ? pick.name : settings.manual ? dragJoint : null);
}

// ---- joints panel ----------------------------------------------------------------------------------
const panel = new JointPanel($('jointList'), $('jointCount'), {
  onInput: (name, value) => setJoint(robots.active, name, value),
  onHover(name) {
    const view = robots.active?.view;
    if (viewer.drag || !view) return;
    view.highlight(name ? { kind: 'joint', name } : null);
    view.setActiveJoint(name);
    panel.setHot(name);
  },
  onReveal: (name) => reveal('joint', name),
});
let panelSignature = null;

function setJoint(e, name, value) {
  if (!e?.view || !settings.manual || robots.isLive(e)) return;
  const v = e.view.setValue(name, value);
  e.remembered.set(name, v);
  robots.jointsChanged(e);
  if (e === robots.active) panel.refresh();
  if (hover) showTooltip();
}

function jointSignature(e) {
  if (!e?.model) return `none:${e?.id}`;
  return (
    e.id +
    JSON.stringify([...e.model.joints.values()].map((j) => [j.name, j.type, j.limit?.lower, j.limit?.upper, j.mimic?.joint, j.mimic?.multiplier, j.mimic?.offset]))
  );
}

function syncPanel(force = false) {
  const e = robots.active;
  const live = !!e && robots.isLive(e);
  panel.setSettings({ live, respectLimits: settings.respectLimits && !live });
  const sig = jointSignature(e);
  if (force || sig !== panelSignature) {
    const scroll = $('jointList').scrollTop;
    panel.build(e?.view || null);
    panelSignature = sig;
    $('jointList').scrollTop = scroll;
  } else {
    panel.robot = e?.view || null;
    panel.refresh();
  }
  $('jointsRobot').textContent = e ? e.name : 'Joints';
  $('jointsRobot').title = e ? `Joints of ${e.name}` : '';
  updateLiveBanner();
}

/** Model workspace: say so when live joint states are arriving but deliberately not shown. */
function updateLiveBanner() {
  const e = robots.active;
  const el = $('liveBanner');
  if (workspace !== 'model' || !e || !robots.streaming(e)) {
    el.hidden = true;
    el.dataset.html = '';
    return;
  }
  const hz = e.jointRate.hz;
  const html = `<span class="state-dot on"></span><span><b>${esc(e.topics.joints)}</b> is live${hz ? ` (${hz < 10 ? hz.toFixed(1) : Math.round(hz)} Hz)` : ''}. It's ignored while you edit, so the sliders are yours.</span><button class="btn small" data-live="open">Open Live</button>`;
  el.hidden = false;
  if (el.dataset.html !== html) {
    el.dataset.html = html;
    el.innerHTML = html;
  }
}
$('liveBanner').addEventListener('click', (ev) => {
  if (ev.target.closest('[data-live="open"]')) setWorkspace('live');
});

// ---- editor -----------------------------------------------------------------------------------------------
let parseTimer = null;
let pendingParse = null;
const editor = createEditor($('editorHost'), {
  dark: document.documentElement.dataset.theme === 'dark',
  onChange(text) {
    const e = robots.active;
    if (!e) return;
    pendingParse = { e, text };
    clearTimeout(parseTimer);
    parseTimer = setTimeout(flushParse, 220);
    // Dirty state shows immediately, not after the debounce.
    const dirty = e.source === 'path' && text !== e.savedText;
    if (dirty !== e.dirty) {
      e.dirty = dirty;
      updateEditorChrome();
      robotsPanel.render();
    }
  },
  onCursor(target) {
    editorTarget = target;
    applyEditorTarget();
  },
});

function flushParse() {
  clearTimeout(parseTimer);
  if (!pendingParse) return;
  const { e, text } = pendingParse;
  pendingParse = null;
  if (robots.entries.includes(e)) robots.setText(e, text);
}

/** Show the active robot's document in the editor. */
function showInEditor(e) {
  flushParse();
  if (!e) {
    editor.setState(editor.createState(''), { readOnly: true });
    updateEditorChrome();
    return;
  }
  if (!e.editorState) e.editorState = editor.createState(e.text);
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

function updateEditorChrome() {
  const e = robots.active;
  const sel = $('editorRobot');
  sel.innerHTML = robots.entries.map((x) => `<option value="${x.id}">${x.dirty ? '● ' : ''}${esc(x.name || x.path || 'robot')}</option>`).join('') || '<option>no robot</option>';
  sel.value = e?.id || '';
  sel.disabled = robots.entries.length < 2;
  $('robotName').textContent = e?.name || 'no robot';
  document.title = workspace === 'live' ? 'Live · Dot Robots Viewer' : e ? `${e.name} · Dot Robots Viewer` : 'Dot Robots · URDF Viewer';

  const canSave = e?.source === 'path' && backend.server && !e.readOnly;
  $('saveBtn').hidden = !canSave;
  $('saveBtn').disabled = !e?.dirty;
  $('saveBtn').textContent = e?.dirty ? 'Save' : 'Saved';
  $('roBadge').hidden = !(e?.readOnly && e.source === 'path');

  const banner = $('editorBanner');
  if (e?.diskChanged) {
    banner.hidden = false;
    banner.innerHTML = `<span>The file changed on disk, and you have unsaved edits.</span><button class="btn small" data-banner="reload">Load the file</button><button class="btn small" data-banner="keep">Keep mine</button>`;
  } else if (e?.loadError) {
    banner.hidden = false;
    banner.innerHTML = `<span><b>Couldn't read ${esc(e.path)}</b>: ${esc(e.loadError)}</span><button class="btn small" data-banner="retry">Retry</button>`;
  } else if (e?.local) {
    banner.hidden = false;
    banner.innerHTML = `<span>Opened from this computer: meshes have to be opened again after a reload.</span><button class="btn small" data-action="add-meshes">Add meshes</button>`;
  } else banner.hidden = true;

  updateStatus();
  updateFooter();
}

$('editorBanner').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-banner]');
  const e = robots.active;
  if (!b || !e) return;
  if (b.dataset.banner === 'reload' || b.dataset.banner === 'retry') {
    e.dirty = false;
    await robots.load(e, { force: true });
    syncEditorText(e);
  } else if (b.dataset.banner === 'keep') {
    e.diskChanged = false;
    e.mtime = Date.now() / 1000; // don't ask again for this change
  }
  updateEditorChrome();
});

$('editorRobot').addEventListener('change', (ev) => robots.setActive(ev.target.value));
$('robotChip').addEventListener('click', () => {
  if (settings.editorCollapsed) setCollapsed(false);
  $('editorRobot').focus();
});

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
  const errs = robot.meshErrors;
  if (errs.length) {
    const fix =
      e.source === 'path'
        ? `Check the paths, or add the folder that contains the package to <code>packagePaths</code> in the server config.`
        : `<button class="linkish" data-action="open-folder">Open the robot's package folder</button> or <button class="linkish" data-action="add-meshes">add mesh files</button>.`;
    html += `<div class="mesh-warn"><b>${errs.length} mesh${errs.length > 1 ? 'es' : ''} could not be loaded.</b> ${fix}
      <ul>${errs.map((x) => `<li title="${esc(x.error)}">${esc(x.filename)}</li>`).join('')}</ul></div>`;
  }
  foot.innerHTML = html;
}

/** Jump the editor to a link/joint definition. */
function reveal(kind, name) {
  const e = robots.active;
  const def = kind === 'joint' ? e?.model?.joints.get(name) : e?.model?.links.get(name);
  if (!def) return;
  if (settings.editorCollapsed) setCollapsed(false);
  const text = editor.getText();
  const quoted = text.indexOf(`"${name}"`, def.pos.from);
  if (quoted >= 0 && quoted - def.pos.from < 400) editor.reveal(quoted + 1, quoted + 1 + name.length);
  else editor.reveal(def.pos.from + 1, def.pos.to);
}

// ---- editor cursor -> model -------------------------------------------------------------------------------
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
      return `centre of mass · ${t.link}${link?.inertial ? ` · ${+link.inertial.mass.toFixed(3)} kg` : ''}`;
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
  if (!e?.view || !editorTarget || settings.editorCollapsed || workspace !== 'model') {
    e?.view?.setEditorTarget(null);
    viewer.setFocus([]);
    return;
  }
  const objects = e.view.setEditorTarget(editorTarget);
  viewer.setFocus(objects, targetLabel(editorTarget, e));
  viewer.hoverDirty = true;
}

// ---- robot manager events ---------------------------------------------------------------------------------
robots.addEventListener('list', () => {
  robotsPanel.render();
  updateEditorChrome();
  $('robotCount').textContent = robots.entries.length || '';
  updateEmptyScene();
  frameListDirty = true;
});
robots.addEventListener('active', () => {
  switchEditorTo(robots.active);
  syncPanel(true);
  robotsPanel.render();
  if (workspace === 'model' && booted && robots.active?.view) viewer.frame(true); // a different robot to edit
});
robots.addEventListener('rebuilt', (ev) => {
  const e = ev.detail;
  if (e === robots.active) {
    if (e === editorOwner) editor.setDiagnostics(e.diagnostics);
    syncPanel();
    applyEditorTarget();
    updateEditorChrome();
  }
  if (e.frameOnLoad && e.view) {
    e.frameOnLoad = false;
    const view = e.view;
    viewer.frame(true);
    view.ready.then(() => !view.disposed && viewer.frame(true));
  }
  hover = null;
  tooltip.hide();
});
robots.addEventListener('meshes', (ev) => {
  viewer.updateGround();
  if (ev.detail === robots.active) {
    updateFooter();
    applyEditorTarget();
  }
  robotsPanel.render();
});
robots.addEventListener('values', (ev) => {
  if (ev.detail === robots.active) panel.refresh();
  if (hover?.pick.robot?.entry === ev.detail) showTooltip();
});
robots.addEventListener('disk', (ev) => {
  const { entry: e, reloaded } = ev.detail;
  if (reloaded) {
    syncEditorText(e);
    toast(`Reloaded ${e.name}: the file changed on disk`);
  } else updateEditorChrome();
});
robots.addEventListener('save', () => scheduleConfigSave());

// ---- config persistence ---------------------------------------------------------------------------------------
let configTimer = null;
function scheduleConfigSave() {
  if (!booted) return;
  clearTimeout(configTimer);
  configTimer = setTimeout(saveConfig, 400);
}
async function saveConfig() {
  config = {
    ...config,
    initialized: true,
    robots: robots.serialize(),
    displays: displays.serialize(),
  };
  try {
    await backend.saveConfig(config);
  } catch (err) {
    toast(`Couldn't save the viewer config: ${err.message}`, true);
  }
}
displays.addEventListener('save', () => scheduleConfigSave());
displays.addEventListener('frames', () => (frameListDirty = true));
displays.addEventListener('list', () => {
  displaysPanel.render();
  $('displayCount').textContent = displays.items.length || '';
});

// ---- panels ----------------------------------------------------------------------------------------------------
const robotsPanel = new RobotsPanel($('robotList'), {
  robots,
  onActivate: (e) => robots.setActive(e.id),
  onFocus(e) {
    if (e.view) viewer.frame(true, [e.view]);
  },
  onEdit: (e) => editRobot(e),
  onHide: (e) => robots.setVisible(e, !e.visible),
  async onRemove(e) {
    if (e.dirty && !confirm(`${e.name} has unsaved changes. Remove it anyway?`)) return;
    if (!e.dirty && !confirm(`Remove ${e.name} from the viewer?${e.source === 'path' ? ' (The URDF file is not deleted.)' : ''}\n\nTo just stop showing it, use Hide (or the eye) instead.`)) return;
    if (editorOwner === e) editorOwner = null;
    robots.remove(e);
  },
  async onReload(e) {
    if (e.dirty && !confirm('Discard your unsaved edits and load the file from disk?')) return;
    e.dirty = false;
    await robots.load(e, { force: true });
    syncEditorText(e);
    toast(`Reloaded ${e.name}`);
  },
  onSave: (e) => saveRobot(e),
  onDownload: (e) => download(`${(e.name || 'robot').replace(/[^\w.-]+/g, '_')}.urdf`, e === editorOwner ? editor.getText() : e.text),
});
const displaysPanel = new DisplaysPanel($('displayList'), $('addDisplayMenu'), {
  displays,
  onAdd(type) {
    const cfg = {};
    if (type === 'trail' || type === 'axes') {
      const e = robots.active;
      const tip = e?.model && deepestLink(e.model);
      if (tip) cfg.frame = `${e.name}/${tip}`;
    }
    return displays.add(type, cfg);
  },
});

function deepestLink(model) {
  let best = model.roots[0];
  let bestDepth = -1;
  const walk = (link, depth) => {
    const kids = model.childJoints.get(link) || [];
    if (!kids.length && depth > bestDepth) {
      best = link;
      bestDepth = depth;
    }
    for (const jn of kids) walk(model.joints.get(jn).child, depth + 1);
  };
  if (best) walk(best, 0);
  return best;
}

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
  robotsPanel.render();
}
$('saveBtn').addEventListener('click', () => saveRobot(robots.active));

// ---- tabs ----------------------------------------------------------------------------------------------------------
function setTab(tab) {
  settings.tabs[workspace] = tab;
  for (const b of $('tabs').children) b.classList.toggle('active', b.dataset.tab === tab);
  for (const p of document.querySelectorAll('.tab-page')) p.hidden = p.dataset.page !== tab;
  saveSettings();
}
$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) setTab(b.dataset.tab);
});

// ---- MQTT ----------------------------------------------------------------------------------------------------------
function loadAuth() {
  try {
    return JSON.parse(localStorage.getItem(STORE.auth) || '{}');
  } catch {
    return {};
  }
}

function setupMqtt() {
  const auth = loadAuth();
  $('mqttUser').value = auth.username || '';
  $('mqttPass').value = auth.password || '';
  const url = () => $('mqttUrl').value.trim() || backend.defaultMqttUrl();

  hub.addEventListener('state', () => {
    const s = hub.state;
    $('mqttDot').className = `state-dot ${s === 'connected' ? 'on' : s === 'connecting' ? 'busy' : s === 'error' ? 'err' : ''}`;
    $('wsLiveDot').className = $('mqttDot').className;
    $('wsLiveDot').title = s === 'connected' ? 'MQTT connected' : '';
    let host = '';
    try {
      host = new URL(hub.url).host;
    } catch {
      /* invalid URL */
    }
    $('mqttLabel').textContent = s === 'connected' ? `MQTT · ${host}` : s === 'connecting' ? 'MQTT · connecting…' : 'MQTT';
    $('mqttStatus').textContent = { connected: `Connected to ${host}`, connecting: `Connecting to ${host}…`, error: `Error: ${hub.error}`, disconnected: 'Not connected' }[s];
    $('mqttStatus').className = `mqtt-status ${s}`;
    $('mqttConnect').textContent = s === 'disconnected' || s === 'error' ? 'Connect' : 'Disconnect';
    $('mqttScan').disabled = s !== 'connected';
  });

  $('mqttConnect').addEventListener('click', () => {
    if (hub.state === 'connected' || hub.state === 'connecting') {
      hub.disconnect();
      return;
    }
    connectMqtt();
  });
  $('mqttUrl').addEventListener('keydown', (e) => e.key === 'Enter' && connectMqtt());
  $('mqttAuto').addEventListener('change', (e) => {
    config.mqtt = { ...config.mqtt, autoConnect: e.target.checked };
    scheduleConfigSave();
  });

  function connectMqtt() {
    const u = url();
    const creds = { username: $('mqttUser').value.trim(), password: $('mqttPass').value };
    localStorage.setItem(STORE.auth, JSON.stringify(creds));
    config.mqtt = { ...config.mqtt, url: $('mqttUrl').value.trim() };
    scheduleConfigSave();
    hub.connect(u, creds);
  }

  let stopScan = null;
  $('mqttScan').addEventListener('click', () => {
    if (stopScan) return;
    stopScan = hub.discover();
    $('mqttScan').textContent = 'Scanning…';
    const timer = setInterval(renderTopics, 400);
    setTimeout(() => {
      stopScan();
      stopScan = null;
      clearInterval(timer);
      renderTopics();
      $('mqttScan').textContent = 'Scan';
    }, 4000);
  });
  $('mqttTopics').addEventListener('click', (e) => {
    const t = e.target.closest('[data-topic]');
    if (!t) return;
    navigator.clipboard?.writeText(t.dataset.topic).catch(() => {});
    toast(`Copied "${t.dataset.topic}"`);
  });

  return { connect: connectMqtt };
}

function renderTopics() {
  const topics = [...hub.seen.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  $('mqttTopics').innerHTML = topics.length
    ? topics
        .map(([t, s]) => {
          const rate = hub.topicRate(t);
          const size = s.bytes > 1024 ? `${(s.bytes / 1024).toFixed(1)} kB` : `${s.bytes} B`;
          return `<button class="topic-row" data-topic="${esc(t)}" title="Click to copy"><span>${esc(t)}</span><small>${rate ? `${rate.toFixed(1)} Hz · ` : ''}${size}</small></button>`;
        })
        .join('')
    : '<small>No messages seen yet.</small>';
  $('topicList').innerHTML = topics.map(([t]) => `<option value="${esc(t)}"></option>`).join('');
}

// Which frame ids mean "the world" (RViz's fixed frame); shared with everyone via the config.
$('fixedFrames').addEventListener('change', (ev) => {
  const list = ev.target.value.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  frames.setFixedFrames(list);
  ev.target.value = frames.fixed.join(', ');
  config.fixedFrames = frames.fixed;
  for (const e of robots.entries) robots.applyPose(e);
  frameListDirty = true;
  updateWorldFrame();
  scheduleConfigSave();
});

/** Live with Frames on: axes at the world origin, labelled with the fixed frame names. */
function updateWorldFrame() {
  viewer.setWorldFrame({ visible: workspace === 'live' && settings.display.frames, names: frames.fixed, markerScale: settings.display.markerScale });
}

function updateEmptyScene() {
  $('emptyScene').hidden = robots.entries.length > 0 || !booted || settings.emptyHintClosed;
}


// Frame names for the frame inputs (robot/link).
let frameListDirty = true;
setInterval(() => {
  if (!frameListDirty) return;
  frameListDirty = false;
  $('frameList').innerHTML = frames.list().map((f) => `<option value="${esc(f)}"></option>`).join('');
}, 1500);

// ---- adding robots --------------------------------------------------------------------------------------------------
async function addRobot(def, opts = {}) {
  const e = await robots.add({ ...def }, opts);
  if (!e.view) e.frameOnLoad = true; // frame it once it first builds
  else {
    const view = e.view;
    viewer.frame(true);
    view.ready.then(() => !view.disposed && viewer.frame(true));
  }
  robotsPanel.render();
  updateEditorChrome();
  return e;
}

function setupAddDialog() {
  const dlg = $('addDialog');
  const open = async () => {
    $('addError').textContent = '';
    $('addServer').hidden = !backend.server;
    $('addNoServer').hidden = backend.server;
    $('addConfirm').hidden = !backend.server;
    $('hostName').textContent = backend.info?.hostname || 'the robot';
    dlg.showModal();
    if (backend.server) $('addPath').focus();
  };
  $('findBtn').addEventListener('click', async () => {
    const list = $('foundList');
    list.innerHTML = '<small>Searching…</small>';
    try {
      const paths = await backend.findUrdfs();
      list.innerHTML = paths.length ? '' : '<small>No .urdf files found under the home folder.</small>';
      for (const p of paths) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = p;
        b.addEventListener('click', () => {
          $('addPath').value = p;
          $('addPath').focus();
        });
        list.appendChild(b);
      }
    } catch (err) {
      list.innerHTML = `<small>${esc(err.message)}</small>`;
    }
  });
  $('addPath').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    $('addConfirm').click();
  });
  $('addForm').addEventListener('submit', async (ev) => {
    if (ev.submitter?.value !== 'add') return;
    ev.preventDefault();
    const path = $('addPath').value.trim();
    if (!path) {
      $('addError').textContent = 'Enter the full path of a .urdf file.';
      return;
    }
    if (robots.entries.some((e) => e.path === path)) {
      $('addError').textContent = 'That robot is already in the scene.';
      return;
    }
    $('addConfirm').disabled = true;
    try {
      await backend.statUrdf(path);
      dlg.close();
      $('addPath').value = '';
      const e = await addRobot({ path });
      if (e.loadError) toast(`Couldn't read ${path}: ${e.loadError}`, true);
      else toast(`Added ${e.name}. It will open every time the viewer opens.`);
    } catch (err) {
      $('addError').textContent = err.message;
    } finally {
      $('addConfirm').disabled = false;
    }
  });
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-action]')) dlg.close();
  });
  return open;
}

async function openEntries(entries, { meshesOnly = false } = {}) {
  if (!entries.length) return;
  let urdfs = meshesOnly ? [] : entries.filter((e) => isUrdf(e.path));
  if (!urdfs.length && !meshesOnly) {
    // Some packages ship the description as robot.xml.
    for (const e of entries.filter((x) => /\.xml$/i.test(x.path) && x.file.size < 5e6)) {
      if (/<robot[\s>]/.test(await e.file.text())) urdfs.push(e);
    }
  }
  const xacros = entries.filter((e) => isXacro(e.path));

  if (urdfs.length) {
    const chosen = urdfs.length === 1 ? urdfs[0] : await pickUrdf(urdfs);
    if (!chosen) return;
    const meshLib = new MeshLibrary();
    meshLib.addFiles(entries);
    meshLib.urdfPath = chosen.path;
    const name = chosen.path.split('/').pop();
    await addRobot({ text: await chosen.file.text(), label: `${name} (local files)`, local: true }, { meshLib });
    const extra = entries.length - 1;
    toast(`Opened ${name}${extra ? ` (+${extra} files)` : ''}`);
    return;
  }
  const e = robots.active;
  if (!e) return toast('Add a robot first, then its meshes.', true);
  e.meshLib.addFiles(entries);
  if (xacros.length) {
    toast('Xacro needs expanding first: run "xacro robot.urdf.xacro > robot.urdf", or add it by path so the server expands it', true);
  } else {
    toast(`Added ${entries.length} file${entries.length > 1 ? 's' : ''} to ${e.name}`);
  }
  robots.rebuild(e);
}

function pickUrdf(urdfs) {
  const dlg = $('pickDialog');
  const list = $('pickList');
  list.textContent = '';
  return new Promise((resolve) => {
    let chosen = null;
    for (const u of urdfs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = u.path;
      b.addEventListener('click', () => {
        chosen = u;
        dlg.close();
      });
      list.appendChild(b);
    }
    dlg.addEventListener('close', () => resolve(chosen), { once: true });
    dlg.showModal();
  });
}

function toast(message, error = false, action = null) {
  const el = document.createElement('div');
  el.className = `toast${error ? ' error' : ''}`;
  el.textContent = message;
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-action';
    b.textContent = action.label;
    b.addEventListener('click', () => {
      action.run();
      el.remove();
    });
    el.appendChild(b);
  }
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), error ? 6000 : action ? 5000 : 2800);
}

// ---- top bar --------------------------------------------------------------------------------------------------------
// Popovers in scrolling panels (Add display) are placed against the window: below the button if
// they fit, else on whichever side has more room, scrolling inside if they're still too tall.
function placeFloating(m) {
  const pop = m.querySelector('.menu-pop.float');
  if (!pop) return;
  const r = m.querySelector('.btn').getBoundingClientRect();
  const gap = 8, edge = 8;
  const below = innerHeight - r.bottom - gap - edge, above = r.top - gap - edge;
  pop.style.maxHeight = 'none';
  const down = pop.scrollHeight <= below || below >= above;
  Object.assign(pop.style, {
    left: `${r.left}px`,
    width: `${r.width}px`,
    maxHeight: `${Math.max(160, down ? below : above)}px`,
    top: down ? `${r.bottom + gap}px` : 'auto',
    bottom: down ? 'auto' : `${innerHeight - r.top + gap}px`,
  });
}

function setupMenus(openAddDialog) {
  const menus = [...document.querySelectorAll('.menu')];
  for (const m of menus) {
    m.querySelector('.btn').addEventListener('click', (e) => {
      e.stopPropagation();
      const open = !m.classList.contains('open');
      menus.forEach((x) => x.classList.remove('open'));
      m.classList.toggle('open', open);
      if (open) placeFloating(m);
    });
    // Clicks inside a popover (forms) shouldn't close it; menu items do.
    m.querySelector('.menu-pop').addEventListener('click', (e) => {
      if (!e.target.closest('button[role="menuitem"], #samplesMenu button, #addDisplayMenu button')) e.stopPropagation();
    });
  }
  const closeAll = () => menus.forEach((x) => x.classList.remove('open'));
  document.addEventListener('click', closeAll);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeAll());
  // A floating popover stays where it was put, so close it when what's under it scrolls away.
  document.addEventListener('scroll', (e) => {
    if (!e.target.closest?.('.menu-pop')) menus.filter((m) => m.querySelector('.menu-pop.float')).forEach((m) => m.classList.remove('open'));
  }, true);
  addEventListener('resize', () => menus.filter((m) => m.classList.contains('open')).forEach(placeFloating));

  const samples = $('samplesMenu');
  for (const s of SAMPLES) {
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitem');
    b.innerHTML = `<strong>${s.title}</strong><small>${s.blurb}</small>`;
    b.addEventListener('click', () => addRobot({ text: s.text, label: `sample · ${s.title}` }));
    samples.appendChild(b);
  }

  const actions = {
    'add-path': () => openAddDialog(),
    'add-robot': () => openAddDialog(),
    'open-files': () => $('fileInput').click(),
    'open-folder': () => $('folderInput').click(),
    'add-meshes': () => $('meshInput').click(),
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (a && actions[a.dataset.action]) actions[a.dataset.action]();
  });
  for (const id of ['fileInput', 'folderInput', 'meshInput']) {
    $(id).addEventListener('change', (e) => {
      const entries = filesFromInput(e.target);
      e.target.value = '';
      openEntries(entries, { meshesOnly: id === 'meshInput' });
    });
  }

  $('downloadBtn').addEventListener('click', () => {
    const e = robots.active;
    if (!e) return;
    download(`${(e.name || 'robot').replace(/[^\w.-]+/g, '_')}.urdf`, editor.getText());
  });
}

// ---- drag & drop files ------------------------------------------------------------------------------------------------
function setupDrop() {
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    depth++;
    document.body.classList.add('dragging-files');
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    if (--depth <= 0) {
      depth = 0;
      document.body.classList.remove('dragging-files');
    }
  });
  window.addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault());
  // Capture phase so CodeMirror doesn't paste dropped files into the document.
  window.addEventListener(
    'drop',
    async (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      document.body.classList.remove('dragging-files');
      openEntries(await filesFromDataTransfer(e.dataTransfer));
    },
    true,
  );
}

// ---- view settings ---------------------------------------------------------------------------------------------------------
function setupDisplayControls() {
  const toggles = {
    showLinks: 'links',
    showJoints: 'joints',
    showFrames: 'frames',
    showLimits: 'limits',
    showCollision: 'collision',
    showNames: 'names',
  };
  for (const [id, key] of Object.entries(toggles)) {
    const el = $(id);
    el.checked = settings.display[key];
    el.addEventListener('change', () => {
      settings.display[key] = el.checked;
      robots.setDisplay({ [key]: el.checked });
      viewer.hoverDirty = true;
      if (key === 'frames') updateWorldFrame();
      saveSettings();
    });
  }
  $('showGrid').checked = settings.grid;
  $('showGrid').addEventListener('change', (e) => {
    settings.grid = e.target.checked;
    viewer.setGrid(settings.grid);
    saveSettings();
  });

  const opacity = $('opacity');
  const showOpacity = () => ($('opacityOut').textContent = `${Math.round(settings.display.opacity * 100)}%`);
  opacity.value = settings.display.opacity;
  showOpacity();
  opacity.addEventListener('input', () => {
    settings.display.opacity = Number(opacity.value);
    robots.setDisplay({ opacity: settings.display.opacity });
    showOpacity();
    saveSettings();
  });

  const marker = $('markerScale');
  const showMarker = () => ($('markerOut').textContent = `${settings.display.markerScale.toFixed(2)}×`);
  marker.value = Math.log2(settings.display.markerScale);
  showMarker();
  marker.addEventListener('input', () => {
    settings.display.markerScale = 2 ** Number(marker.value);
    robots.setDisplay({ markerScale: settings.display.markerScale });
    showMarker();
    updateWorldFrame();
    applyEditorTarget();
    saveSettings();
  });
}

function setupJointControls() {
  const modeSeg = $('modeSeg');
  const applyMode = () => {
    for (const b of modeSeg.children) b.classList.toggle('active', (b.dataset.mode === 'manual') === settings.manual);
    viewer.manualMode = workspace === 'model' && settings.manual;
    panel.setSettings({ manual: settings.manual });
    $('zeroBtn').disabled = $('randomBtn').disabled = !settings.manual;
    updateHint();
  };
  modeSeg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    settings.manual = b.dataset.mode === 'manual';
    applyMode();
    saveSettings();
  });
  applyMode();

  const respect = $('respectLimits');
  respect.checked = settings.respectLimits;
  respect.addEventListener('change', () => {
    settings.respectLimits = respect.checked;
    robots.setRespectLimits(respect.checked);
    syncPanel(true);
    if (hover) showTooltip();
    saveSettings();
  });

  const unitSeg = $('unitSeg');
  const applyUnits = () => {
    for (const b of unitSeg.children) b.classList.toggle('active', (b.dataset.unit === 'deg') === settings.degrees);
    panel.setSettings({ degrees: settings.degrees });
  };
  unitSeg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    settings.degrees = b.dataset.unit === 'deg';
    applyUnits();
    saveSettings();
  });
  applyUnits();

  const eachIndependent = (fn) => {
    const e = robots.active;
    if (!e?.view || robots.isLive(e)) return;
    for (const name of e.view.values.keys()) fn(e, name, e.view.joints.get(name).data);
    robots.jointsChanged(e);
    panel.refresh();
    if (hover) showTooltip();
  };
  $('zeroBtn').addEventListener('click', () => eachIndependent((e, name) => e.remembered.set(name, e.view.setValue(name, 0))));
  $('randomBtn').addEventListener('click', () =>
    eachIndependent((e, name, j) => {
      const [lo, hi] = sliderRange(j, true);
      e.remembered.set(name, e.view.setValue(name, lo + Math.random() * (hi - lo)));
    }),
  );
  $('jointFilter').addEventListener('input', (e) => panel.setSettings({ filter: e.target.value }));
}

// ---- theme ----------------------------------------------------------------------------------------------------------------------
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (settings.theme ? settings.theme === 'dark' : systemDark.matches);
function applyTheme() {
  const dark = isDark();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('darkToggle').checked = dark;
  $('themeBtn').title = dark ? 'Light mode (D)' : 'Dark mode (D)';
  editor.setDark(dark);
  viewer.setTheme(dark);
  setMarkerInk(dark);
  for (const e of robots.entries) e.view?.rebuildMarkers();
  displays.refresh();
  applyEditorTarget();
}
function toggleTheme() {
  settings.theme = isDark() ? 'light' : 'dark';
  saveSettings();
  applyTheme();
}
$('themeBtn').addEventListener('click', toggleTheme);
$('darkToggle').addEventListener('change', (e) => {
  settings.theme = e.target.checked ? 'dark' : 'light';
  saveSettings();
  applyTheme();
});
systemDark.addEventListener('change', () => !settings.theme && applyTheme());

// ---- layout: splitter + collapsible editor ------------------------------------------------------------------------------------------
function setCollapsed(c) {
  settings.editorCollapsed = c;
  $('layout').classList.toggle('editor-collapsed', c);
  saveSettings();
  applyEditorTarget();
}

function setupLayout() {
  const layout = $('layout');
  const applyWidth = () => layout.style.setProperty('--editor-w', `${settings.editorWidth}px`);
  applyWidth();
  layout.classList.toggle('editor-collapsed', settings.editorCollapsed);

  const splitter = $('splitter');
  splitter.addEventListener('pointerdown', (e) => {
    splitter.setPointerCapture(e.pointerId);
    splitter.classList.add('dragging');
    const move = (ev) => {
      const max = window.innerWidth - 320 - 280;
      settings.editorWidth = Math.round(Math.min(Math.max(ev.clientX, 260), Math.max(max, 260)));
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
  $('fitBtn').addEventListener('click', () => viewer.frame(true));

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      const a = robots.active;
      if (a?.source === 'path') saveRobot(a);
      else if (a) download(`${(a.name || 'robot').replace(/[^\w.-]+/g, '_')}.urdf`, editor.getText());
      return;
    }
    const t = e.target;
    if (t.closest?.('.cm-editor') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'f') viewer.frame(true);
    else if (k === 'd') toggleTheme();
    else if (k === 'm') setWorkspace('model');
    else if (k === 'l') setWorkspace('live');
    else if (k === 't' && workspace === 'live' && hover?.pick.robot && hover.pick.kind !== 'joint') {
      // Trail for the hovered link/frame.
      const e2 = hover.pick.robot.entry;
      const frame = `${e2.name}/${hover.pick.name}`;
      if (displays.items.some((d) => d.constructor.type === 'trail' && d.cfg.frame === frame)) return toast(`${frame} already has a trail`);
      displays.add('trail', { frame });
      setTab('displays');
      toast(`Added a trail for ${frame}`);
    } else if (k === 'h' && workspace === 'live') {
      // Hide the robot under the mouse, else the selected one.
      const target = hover?.pick.robot?.entry || robots.active;
      if (!target?.visible) return;
      robots.setVisible(target, false);
      hover = null;
      tooltip.hide();
      toast(`Hid ${target.name}. Show it again with its eye in the Robots tab`, false, { label: 'Undo', run: () => robots.setVisible(target, true) });
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (robots.entries.some((x) => x.dirty)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

// ---- workspaces ---------------------------------------------------------------------------------------------------------------------
// Model: one robot's URDF. Editor, joint sliders; the robot sits alone at the origin and MQTT is ignored.
// Live:  every robot at its place in the world, live joints and poses, sensor displays. No editing.
const WS_TABS = { model: ['joints', 'view'], live: ['robots', 'displays', 'view'] };
const cameraViews = {}; // each workspace keeps its own camera

function setWorkspace(ws, { initial = false } = {}) {
  ws = ws === 'live' ? 'live' : 'model';
  if (ws === workspace && !initial) return;
  if (!initial) cameraViews[workspace] = { ...viewer.cameraView, robot: robots.activeId };
  if (ws !== 'model') flushParse();
  workspace = ws;
  settings.workspace = ws;
  saveSettings();
  document.documentElement.dataset.ws = ws;
  if (location.hash !== `#${ws}`) history.replaceState(null, '', `#${ws}`);
  for (const b of $('wsSeg').children) b.classList.toggle('active', b.dataset.ws === ws);

  robots.setWorkspace(ws);
  displays.setPaused(ws !== 'live');
  updateWorldFrame();
  viewer.manualMode = ws === 'model' && settings.manual;
  hover = null;
  tooltip.hide();
  panel.setHot(null);
  setTab(WS_TABS[ws].includes(settings.tabs[ws]) ? settings.tabs[ws] : WS_TABS[ws][0]);
  updateHint();
  applyEditorTarget();
  syncPanel(true);
  updateEditorChrome();
  robotsPanel.render();
  if (initial) return;
  // Back to where the camera was in this workspace (in Model, only if it's the same robot).
  const v = cameraViews[ws];
  if (v && (ws === 'live' || v.robot === robots.activeId)) viewer.flyTo(v.position, v.target, true);
  else viewer.frame(true);
}

/** Open a robot in the Model workspace, optionally at the part that was double-clicked. */
function editRobot(e, pick = null) {
  if (!e) return;
  robots.setActive(e.id);
  setWorkspace('model');
  if (pick) reveal(pick.kind === 'joint' ? 'joint' : 'link', pick.name);
  else if (settings.editorCollapsed) setCollapsed(false);
}

function updateHint() {
  const parts =
    workspace === 'live'
      ? ['<b>Drag</b> to orbit', '<b>Right-drag</b> pan', '<b>Scroll</b> zoom', '<b>Click</b> to select', '<b>Double-click</b> to edit the URDF']
      : settings.manual
        ? ['<b>Drag the robot</b> to move a joint', '<b>Drag</b> background to orbit', '<b>Right-drag</b> pan', '<b>Scroll</b> zoom', '<b>Click</b> to find in code']
        : ['<b>Drag</b> to orbit', '<b>Right-drag</b> pan', '<b>Scroll</b> zoom', '<b>Hover</b> for info', '<b>Click</b> to find in code'];
  $('hudHint').innerHTML = parts.join('<span class="sep">|</span>');
}

function setupEmptyScene() {
  $('emptyClose').addEventListener('click', () => {
    settings.emptyHintClosed = true;
    saveSettings();
    updateEmptyScene();
  });
}

function setupWorkspaces() {
  const fromHash = () => {
    const h = location.hash.slice(1);
    return h === 'live' || h === 'model' ? h : null;
  };
  $('wsSeg').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-ws]');
    if (b) setWorkspace(b.dataset.ws);
  });
  window.addEventListener('hashchange', () => fromHash() && setWorkspace(fromHash()));
  viewer.renderer.domElement.addEventListener('dblclick', (ev) => {
    if (workspace !== 'live') return;
    const pick = viewer.pick(ev.clientX, ev.clientY);
    if (pick?.robot?.entry) editRobot(pick.robot.entry, pick);
  });
  setWorkspace(fromHash() || settings.workspace, { initial: true });
}

// ---- boot --------------------------------------------------------------------------------------------------------------------------------
async function boot() {
  const openAddDialog = setupAddDialog();
  setupMenus(openAddDialog);
  setupDrop();
  setupDisplayControls();
  setupJointControls();
  setupLayout();
  const mqttUi = setupMqtt();
  setupEmptyScene();
  setupWorkspaces();
  applyTheme();
  hub.dispatchEvent(new CustomEvent('state'));

  await backend.detect();
  if (backend.server) {
    $('serverNote').innerHTML = `Robots and displays are saved on <b>${esc(backend.info.hostname || 'the server')}</b>${backend.info.readOnly ? ' (read-only)' : ''}, so everyone opening the viewer sees the same scene.`;
    $('addPathSmall').textContent = 'opens every time the viewer opens';
  } else {
    $('serverNote').innerHTML = 'Scene saved in this browser. Run <code>server/dot_viewer_server.py</code> on the robot to add robots by file path and share the scene.';
    $('addPathSmall').textContent = 'needs the viewer server';
  }
  $('mqttUrlHelp').textContent = backend.server
    ? `Leave empty to use the viewer's built-in bridge to the broker at ${backend.info.broker}.`
    : 'Your broker needs a WebSocket listener (Mosquitto: "listener 9001" + "protocol websockets").';
  $('mqttUrl').placeholder = backend.defaultMqttUrl();

  try {
    config = await backend.loadConfig();
  } catch (err) {
    toast(`Couldn't load the viewer config: ${err.message}`, true);
  }
  $('mqttUrl').value = config.mqtt?.url || '';
  frames.setFixedFrames(config.fixedFrames);
  $('fixedFrames').value = frames.fixed.join(', ');
  updateWorldFrame();
  $('mqttAuto').checked = config.mqtt?.autoConnect !== false;

  // Robots from the config (in order), then anything asked for in the URL.
  const loads = (config.robots || []).map((r) => robots.add(r, { activate: false, save: false }));
  await Promise.all(loads);
  const params = new URLSearchParams(location.search);
  if (params.get('urdf')) {
    const url = params.get('urdf');
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const meshLib = new MeshLibrary();
      meshLib.baseUrl = res.url || url;
      await addRobot({ text: await res.text(), label: url, transient: true }, { meshLib, save: false });
    } catch (err) {
      toast(`Couldn't load ${url}: ${err.message}`, true);
    }
  }
  if (params.get('sample')) {
    const s = SAMPLES.find((x) => x.id === params.get('sample')) || SAMPLES[0];
    await addRobot({ text: s.text, label: `sample · ${s.title}`, transient: true }, { save: false });
  }
  if (!config.initialized && !robots.entries.length) {
    // First run: carry over the robot from the single-robot version, or start with a sample.
    const legacy = localStorage.getItem(STORE.legacyUrdf);
    await robots.add({ text: legacy?.trim() ? legacy : SAMPLES[0].text, label: legacy?.trim() ? 'from the editor' : `sample · ${SAMPLES[0].title}` }, { save: false });
  }
  displays.load(config.displays || []);

  booted = true;
  if (!robots.active && robots.entries.length) robots.setActive(robots.entries[0].id);
  switchEditorTo(robots.active);
  syncPanel(true);
  robotsPanel.render();
  displaysPanel.render();
  $('displayCount').textContent = displays.items.length || '';
  updateEmptyScene();
  viewer.updateGround();
  viewer.frame();
  Promise.all(robots.entries.map((e) => e.view?.ready)).then(() => {
    viewer.updateGround();
    viewer.frame(true);
  });
  if (!config.initialized) scheduleConfigSave();

  if (config.mqtt?.autoConnect !== false && (config.mqtt?.url || backend.server)) mqttUi.connect();
}

boot();

// Handy for debugging from the console (and used by the tests).
window.dotViewer = {
  viewer,
  editor,
  robots,
  displays,
  hub,
  frames,
  backend,
  get robot() {
    return robots.active?.view || null;
  },
  jointLimits,
  get workspace() {
    return workspace;
  },
  setWorkspace,
  setTheme: (t) => {
    settings.theme = t;
    applyTheme();
  },
};
