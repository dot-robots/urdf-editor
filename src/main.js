// Dot Robots URDF editor: starts the app. Edit one robot's URDF (model/), its joints on sliders.
// app/ is the shell (settings, theme, menus, opening robots, the server); viewer/, urdf/ and scene/
// are the 3D scene, the URDF parser and the open robots.
import '@fontsource/manjari/400.css';
import '@fontsource/manjari/700.css';
import './styles/index.css';

import { Viewer } from './viewer/viewer.js';
import { jointLimits } from './viewer/robot.js';
import { setMarkerInk } from './viewer/markers.js';
import { $ } from './app/dom.js';
import { settings, saveSettings, STORE } from './app/settings.js';
import { Backend, EMPTY_CONFIG } from './app/backend.js';
import { Tooltip, describe } from './app/tooltip.js';
import { toast } from './app/toast.js';
import { setupMenus } from './app/menus.js';
import { setupTheme } from './app/theme.js';
import { setupViewSettings } from './app/view-settings.js';
import { setupAddRobots } from './app/add-robots.js';
import { SAMPLES } from './samples/index.js';
import { RobotManager } from './scene/robots.js';
import { createModel } from './model/index.js';

const state = { hover: null, booted: false }; // hover: { pick, x, y }
const app = {
  settings,
  saveSettings,
  state,
  config: structuredClone(EMPTY_CONFIG), // the open robots (server or localStorage)
  backend: new Backend(),
  tooltip: new Tooltip($('tooltip')),
  toast,
  showTooltip,
  updateHint,
  scheduleConfigSave,
};
const { backend, tooltip } = app;

const viewer = (app.viewer = new Viewer($('viewport'), {
  onHover(pick, x, y) {
    state.hover = pick ? { pick, x, y } : null;
    showTooltip();
  },
  onClick: (pick) => model.view.onClick(pick),
  onDragJoint: (...a) => model.view.onDragJoint(...a),
  onDragStart: (...a) => model.view.onDragStart(...a),
  onDragEnd: () => model.view.onDragEnd(),
}));
viewer.manualMode = settings.manual;
viewer.setGrid(settings.grid);

const robots = (app.robots = new RobotManager({ viewer, backend, settings }));
const model = (app.model = createModel(app));

const theme = setupTheme({
  settings,
  saveSettings,
  onChange(dark) {
    model.setDark(dark);
    viewer.setTheme(dark);
    setMarkerInk(dark);
    for (const e of robots.entries) e.view?.rebuildMarkers();
    model.applyEditorTarget();
  },
});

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
  const dragJoint = pick.kind === 'link' ? robot.findDriveJoint(pick.name) : null;
  tooltip.show(describe(pick, robot, { degrees: settings.degrees, manual: settings.manual, dragJoint }), x, y);
  if (robot.entry === robots.active) model.setHot(pick.kind === 'joint' ? pick.name : settings.manual ? dragJoint : null);
}

// ---- the robots changed ----------------------------------------------------------------------------------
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

// ---- saving the list of open robots ------------------------------------------------------------------------
let configTimer = null;
function scheduleConfigSave() {
  if (!state.booted) return;
  clearTimeout(configTimer);
  configTimer = setTimeout(saveConfig, 400);
}
async function saveConfig() {
  app.config = { ...app.config, initialized: true, robots: robots.serialize() };
  try {
    await backend.saveConfig(app.config);
  } catch (err) {
    toast(`Couldn't save the editor config: ${err.message}`, true);
  }
}
robots.addEventListener('save', () => scheduleConfigSave());

// ---- side panel tabs -------------------------------------------------------------------------------------
const TABS = ['joints', 'view'];
function setTab(tab) {
  if (!TABS.includes(tab)) tab = TABS[0];
  settings.tab = tab;
  for (const b of $('tabs').children) b.classList.toggle('active', b.dataset.tab === tab);
  for (const p of document.querySelectorAll('.tab-page')) p.hidden = p.dataset.page !== tab;
  saveSettings();
  syncPhoneBar();
}
$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) setTab(b.dataset.tab);
});

// ---- phones: a bar at the bottom opens the panels as sheets (see base.css) --------------------------------------
const PHONE_TABS = [
  ['left', 'urdf', 'URDF'],
  ['right', 'joints', 'Joints'],
  ['right', 'view', 'View'],
];
for (const [panel, tab, label] of PHONE_TABS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  Object.assign(b.dataset, { panel, tab });
  $('phoneBar').appendChild(b);
}
function syncPhoneBar() {
  const sheet = $('layout').dataset.sheet;
  for (const b of $('phoneBar').children) b.classList.toggle('active', b.dataset.panel === sheet && (sheet === 'left' || settings.tab === b.dataset.tab));
}
$('phoneBar').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const layout = $('layout');
  if (b.classList.contains('active')) delete layout.dataset.sheet; // its button again: close it
  else {
    layout.dataset.sheet = b.dataset.panel;
    if (b.dataset.panel === 'right') setTab(b.dataset.tab);
  }
  syncPhoneBar();
});

function updateHint() {
  const parts = settings.manual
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

// ---- keys (Ctrl+S is the editor's: see model/) ---------------------------------------------------------------
function setupKeys() {
  $('fitBtn').addEventListener('click', () => viewer.frame(true));
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.closest?.('.cm-editor') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'f') viewer.frame(true);
    else if (k === 'd') theme.toggle();
  });
}

// ---- boot ------------------------------------------------------------------------------------------------
async function boot() {
  const adding = setupAddRobots({ robots, viewer, backend, toast, onAdded: () => model.updateEditorChrome() });
  setupMenus();
  setupViewSettings({ settings, saveSettings, robots, viewer, onMarkerScale: () => model.applyEditorTarget() });
  model.setup();
  setupSideWidth();
  setupKeys();
  setTab(settings.tab);
  updateHint();
  theme.apply();

  await backend.detect();
  $('addPathSmall').textContent = backend.server ? 'stays in the list until you close it' : 'needs the editor server';

  try {
    app.config = await backend.loadConfig();
  } catch (err) {
    toast(`Couldn't load the editor config: ${err.message}`, true);
  }
  const config = app.config;

  // Robots from the config (in order), then anything asked for in the link.
  const params = new URLSearchParams(location.search);
  await Promise.all((config.robots || []).map((r) => robots.add(r, { activate: false, save: false })));
  await adding.openFromLink(params);
  if (!config.initialized && !robots.entries.length) {
    // First run: carry over the robot from the single-robot version, or start with a sample.
    const legacy = localStorage.getItem(STORE.legacyUrdf);
    await robots.add({ text: legacy?.trim() ? legacy : SAMPLES[0].text, label: legacy?.trim() ? 'from the editor' : `sample · ${SAMPLES[0].title}` }, { save: false });
  }

  state.booted = true;
  if (!robots.active && robots.entries.length) robots.setActive(robots.entries[0].id);
  model.booted();
  // From the viewer's Edit URDF: the part that was double-clicked.
  if (params.get('joint')) model.reveal('joint', params.get('joint'));
  else if (params.get('link')) model.reveal('link', params.get('link'));
  updateEmptyScene();
  viewer.updateGround();
  viewer.frame();
  Promise.all(robots.entries.map((e) => e.view?.ready)).then(() => {
    viewer.updateGround();
    viewer.frame(true);
  });
  if (!config.initialized || params.get('path')) scheduleConfigSave();
}

boot();

// Handy for debugging from the console (and used by the tests).
window.dotEditor = {
  viewer,
  editor: model.editor,
  robots,
  backend,
  get robot() {
    return robots.active?.view || null;
  },
  jointLimits,
  setTheme: theme.set,
};

/** The side panel's left edge drags to make it wider or narrower (kept in this browser). */
function setupSideWidth() {
  const layout = $('layout');
  const grip = $('sideGrip');
  const apply = () => {
    if (settings.sideWidth) layout.style.setProperty('--side-w', `${settings.sideWidth}px`);
    else layout.style.removeProperty('--side-w');
  };
  apply();
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('dragging');
    const right = layout.getBoundingClientRect().right;
    const move = (ev) => {
      // Leave the 3D view and the URDF editor some room.
      const editor = $('editorPane')?.getBoundingClientRect().width || 0;
      const max = Math.max(260, layout.clientWidth - editor - 320);
      settings.sideWidth = Math.round(Math.min(Math.max(right - ev.clientX, 260), max));
      apply();
    };
    const up = () => {
      grip.classList.remove('dragging');
      grip.removeEventListener('pointermove', move);
      saveSettings();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
  });
  grip.addEventListener('dblclick', () => {
    settings.sideWidth = null;
    apply();
    saveSettings();
  });
}
