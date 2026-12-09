// Dot Robots viewer: starts the app. One 3D scene and one list of robots, seen two ways:
//   Model (model/): edit one robot's URDF, its joints on sliders.
//   Live (live/):   every robot in the world, moved by MQTT, with sensor displays.
// app/ is what both share (settings, theme, menus, adding robots, the server); viewer/, urdf/,
// scene/ and mqtt/ are the 3D scene, the URDF parser, the robots and MQTT.
import '@fontsource/manjari/400.css';
import '@fontsource/manjari/700.css';
import './styles/index.css';

import { Viewer } from './viewer/viewer.js';
import { jointLimits } from './viewer/robot.js';
import { setMarkerInk } from './viewer/markers.js';
import { $, esc } from './app/dom.js';
import { settings, saveSettings, STORE } from './app/settings.js';
import { Backend, EMPTY_CONFIG } from './app/backend.js';
import { Tooltip, describe } from './app/tooltip.js';
import { toast } from './app/toast.js';
import { setupMenus } from './app/menus.js';
import { setupTheme } from './app/theme.js';
import { setupViewSettings } from './app/view-settings.js';
import { setupAddRobots } from './app/add-robots.js';
import { SAMPLES } from './samples/index.js';
import { MqttHub } from './mqtt/hub.js';
import { RobotManager } from './scene/robots.js';
import { Frames } from './scene/frames.js';
import { DisplayManager } from './live/displays/index.js';
import { createModel } from './model/index.js';
import { createLive } from './live/index.js';

// ---- what both workspaces share ----------------------------------------------------------------------
const state = { workspace: 'model', hover: null, booted: false }; // hover: { pick, x, y }
const app = {
  settings,
  saveSettings,
  state,
  config: structuredClone(EMPTY_CONFIG), // the shared scene (server or localStorage)
  backend: new Backend(),
  hub: new MqttHub(),
  tooltip: new Tooltip($('tooltip')),
  toast,
  setWorkspace,
  editRobot,
  setTab,
  showTooltip,
  updateHint,
  scheduleConfigSave,
};
const { backend, hub, tooltip } = app;
const current = () => (state.workspace === 'live' ? app.live : app.model);

const viewer = (app.viewer = new Viewer($('viewport'), {
  onHover(pick, x, y) {
    state.hover = pick ? { pick, x, y } : null;
    showTooltip();
  },
  onClick: (pick) => current().view.onClick(pick),
  onDragJoint: (...a) => app.model.view.onDragJoint(...a),
  onDragStart: (...a) => app.model.view.onDragStart(...a),
  onDragEnd: () => app.model.view.onDragEnd(),
  canDrag: (robot) => !robots.isLive(robot.entry),
  onFrame: (now) => frameTick(now),
}));
viewer.manualMode = settings.manual;
viewer.setGrid(settings.grid);

const robots = (app.robots = new RobotManager({ viewer, backend, hub, settings }));
const frames = (app.frames = new Frames(viewer.world, robots));
robots.frames = frames; // pose messages can be given in any frame
const displays = (app.displays = new DisplayManager({
  world: viewer.world,
  hub,
  frames,
  overlay: $('overlays'),
  pixelRatio: () => viewer.renderer.getPixelRatio(),
  background: () => getComputedStyle(document.documentElement).getPropertyValue('--scene-bg').trim() || '#f4f4f4',
  dark: () => document.documentElement.dataset.theme === 'dark',
  robots,
  toast,
  assignTag: (id, robotId) => app.live.assignTag(id, robotId),
}));

const model = (app.model = createModel(app));
const live = (app.live = createLive(app));

const theme = setupTheme({
  settings,
  saveSettings,
  onChange(dark) {
    model.setDark(dark);
    viewer.setTheme(dark);
    setMarkerInk(dark);
    for (const e of robots.entries) e.view?.rebuildMarkers();
    displays.refresh();
    model.applyEditorTarget();
  },
});

// ---- per-frame and periodic work ---------------------------------------------------------------------
let lastSlow = 0;
function frameTick(now) {
  displays.tick(now);
  robots.followTags();
  if (now - lastSlow > 250) {
    lastSlow = now;
    robots.pollLive();
  }
}
setInterval(() => backend.server && robots.checkDisk(), 3000);

// ---- tooltip -------------------------------------------------------------------------------------------
function showTooltip() {
  const robot = state.hover?.pick.robot;
  if (!state.hover || !robot || robot.disposed) {
    tooltip.hide();
    model.setHot(null);
    return;
  }
  const { pick, x, y } = state.hover;
  const exists = pick.kind === 'joint' ? robot.joints.has(pick.name) : robot.links.has(pick.name);
  if (!exists) return tooltip.hide();
  const e = robot.entry;
  const isLive = robots.isLive(e);
  const inModel = state.workspace === 'model';
  const dragJoint = pick.kind === 'link' ? robot.findDriveJoint(pick.name) : null;
  tooltip.show(
    describe(pick, robot, {
      degrees: settings.degrees,
      manual: inModel && settings.manual && !isLive,
      dragJoint,
      robotName: !inModel && robots.entries.length > 1 ? e.name : '',
      live: isLive,
      liveTopic: e.topics.joints,
      workspace: state.workspace,
    }),
    x,
    y,
  );
  if (e === robots.active && inModel) model.setHot(pick.kind === 'joint' ? pick.name : settings.manual ? dragJoint : null);
}

// ---- the robots changed (each workspace listens for its own part) ------------------------------------------
robots.addEventListener('list', () => updateEmptyScene());
robots.addEventListener('rebuilt', (ev) => {
  const e = ev.detail;
  if (e.frameOnLoad && e.view) {
    e.frameOnLoad = false;
    const view = e.view;
    viewer.frame(true);
    view.ready.then(() => !view.disposed && viewer.frame(true));
  }
  state.hover = null;
  tooltip.hide();
});
robots.addEventListener('meshes', () => viewer.updateGround());
robots.addEventListener('values', (ev) => {
  if (state.hover?.pick.robot?.entry === ev.detail) showTooltip();
});

// ---- saving the shared scene ----------------------------------------------------------------------------------
let configTimer = null;
function scheduleConfigSave() {
  if (!state.booted) return;
  clearTimeout(configTimer);
  configTimer = setTimeout(saveConfig, 400);
}
async function saveConfig() {
  app.config = { ...app.config, initialized: true, robots: robots.serialize(), displays: displays.serialize() };
  try {
    await backend.saveConfig(app.config);
  } catch (err) {
    toast(`Couldn't save the viewer config: ${err.message}`, true);
  }
}
robots.addEventListener('save', () => scheduleConfigSave());
displays.addEventListener('save', () => scheduleConfigSave());

// ---- side panel tabs (each workspace remembers its own) --------------------------------------------------------
function setTab(tab) {
  settings.tabs[state.workspace] = tab;
  for (const b of $('tabs').children) b.classList.toggle('active', b.dataset.tab === tab);
  for (const p of document.querySelectorAll('.tab-page')) p.hidden = p.dataset.page !== tab;
  saveSettings();
}
$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) setTab(b.dataset.tab);
});

// ---- workspaces --------------------------------------------------------------------------------------------
const WS_TABS = { model: ['joints', 'view'], live: ['robots', 'displays', 'view'] };
const cameraViews = {}; // each workspace keeps its own camera

function setWorkspace(ws, { initial = false } = {}) {
  ws = ws === 'live' ? 'live' : 'model';
  if (ws === state.workspace && !initial) return;
  if (!initial) cameraViews[state.workspace] = { ...viewer.cameraView, robot: robots.activeId };
  if (ws !== 'model') model.flushParse();
  state.workspace = ws;
  settings.workspace = ws;
  saveSettings();
  document.documentElement.dataset.ws = ws;
  if (location.hash !== `#${ws}`) history.replaceState(null, '', `#${ws}`);
  for (const b of $('wsSeg').children) b.classList.toggle('active', b.dataset.ws === ws);

  robots.setWorkspace(ws);
  displays.setPaused(ws !== 'live');
  live.updateWorldFrame();
  state.hover = null;
  tooltip.hide();
  setTab(WS_TABS[ws].includes(settings.tabs[ws]) ? settings.tabs[ws] : WS_TABS[ws][0]);
  updateHint();
  model.enter(ws);
  live.robotsPanel.render();
  if (initial) return;
  // Back to where the camera was in this workspace (in Model, only if it's the same robot).
  const v = cameraViews[ws];
  if (v && (ws === 'live' || v.robot === robots.activeId)) viewer.flyTo(v.position, v.target, true);
  else viewer.frame(true);
}

/** Open a robot in Model, optionally at the part that was double-clicked. */
function editRobot(e, pick = null) {
  if (!e) return;
  robots.setActive(e.id);
  setWorkspace('model');
  model.edit(e, pick);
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
  setWorkspace(fromHash() || settings.workspace, { initial: true });
}

function updateHint() {
  const parts =
    state.workspace === 'live'
      ? ['<b>Drag</b> to orbit', '<b>Right-drag</b> pan', '<b>Scroll</b> zoom', '<b>Click</b> to select', '<b>Double-click</b> to edit the URDF']
      : settings.manual
        ? ['<b>Drag the robot</b> to move a joint', '<b>Drag</b> background to orbit', '<b>Right-drag</b> pan', '<b>Scroll</b> zoom', '<b>Click</b> to find in code']
        : ['<b>Drag</b> to orbit', '<b>Right-drag</b> pan', '<b>Scroll</b> zoom', '<b>Hover</b> for info', '<b>Click</b> to find in code'];
  $('hudHint').innerHTML = parts.join('<span class="sep">|</span>');
}

// ---- the empty scene card ----------------------------------------------------------------------------------
function updateEmptyScene() {
  $('emptyScene').hidden = robots.entries.length > 0 || !state.booted || settings.emptyHintClosed;
}
$('emptyClose').addEventListener('click', () => {
  settings.emptyHintClosed = true;
  saveSettings();
  updateEmptyScene();
});

// ---- keys (Ctrl+S is the Model's, T and H are Live's) ----------------------------------------------------------
function setupKeys() {
  $('fitBtn').addEventListener('click', () => viewer.frame(true));
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.closest?.('.cm-editor') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'f') viewer.frame(true);
    else if (k === 'd') theme.toggle();
    else if (k === 'm') setWorkspace('model');
    else if (k === 'l') setWorkspace('live');
    else if (state.workspace === 'live') live.key(k);
  });
}

// ---- boot ------------------------------------------------------------------------------------------------
async function boot() {
  const adding = setupAddRobots({
    robots,
    viewer,
    backend,
    toast,
    onAdded() {
      live.robotsPanel.render();
      model.updateEditorChrome();
    },
  });
  setupMenus();
  setupViewSettings({
    settings,
    saveSettings,
    robots,
    viewer,
    onFrames: () => live.updateWorldFrame(),
    onMarkerScale() {
      live.updateWorldFrame();
      model.applyEditorTarget();
    },
  });
  model.setup();
  setupKeys();
  live.setup();
  setupWorkspaces();
  theme.apply();
  hub.dispatchEvent(new CustomEvent('state'));

  await backend.detect();
  if (backend.server) {
    $('serverNote').innerHTML = `Robots and displays are saved on <b>${esc(backend.info.hostname || 'the server')}</b>${backend.info.readOnly ? ' (read-only)' : ''}, so everyone opening the viewer sees the same scene.`;
    $('addPathSmall').textContent = 'opens every time the viewer opens';
  } else {
    $('serverNote').innerHTML = 'Scene saved in this browser. Run <code>server/dot_viewer_server.py</code> on the robot to add robots by file path and share the scene.';
    $('addPathSmall').textContent = 'needs the viewer server';
  }

  try {
    app.config = await backend.loadConfig();
  } catch (err) {
    toast(`Couldn't load the viewer config: ${err.message}`, true);
  }
  const config = app.config;
  live.load(config);

  // Robots from the config (in order), then anything asked for in the link.
  await Promise.all((config.robots || []).map((r) => robots.add(r, { activate: false, save: false })));
  await adding.openFromLink(new URLSearchParams(location.search));
  if (!config.initialized && !robots.entries.length) {
    // First run: carry over the robot from the single-robot version, or start with a sample.
    const legacy = localStorage.getItem(STORE.legacyUrdf);
    await robots.add({ text: legacy?.trim() ? legacy : SAMPLES[0].text, label: legacy?.trim() ? 'from the editor' : `sample · ${SAMPLES[0].title}` }, { save: false });
  }
  displays.load(config.displays || []);

  state.booted = true;
  if (!robots.active && robots.entries.length) robots.setActive(robots.entries[0].id);
  model.booted();
  live.booted();
  updateEmptyScene();
  viewer.updateGround();
  viewer.frame();
  Promise.all(robots.entries.map((e) => e.view?.ready)).then(() => {
    viewer.updateGround();
    viewer.frame(true);
  });
  if (!config.initialized) scheduleConfigSave();
  live.connectIfWanted(config);
}

boot();

// Handy for debugging from the console (and used by the tests).
window.dotViewer = {
  viewer,
  editor: model.editor,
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
    return state.workspace;
  },
  setWorkspace,
  setTheme: theme.set,
};
