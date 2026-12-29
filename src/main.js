// Dot Robots URDF editor: starts the app. Edit one robot's URDF (model/), its joints on sliders.
// app/ is the shell (settings, theme, menus, opening robots, the server); scene/ is the open robots.
// The 3D view and the URDF parser are 3dview's (vendor/3dview).
import '@fontsource/manjari/400.css';
import '@fontsource/manjari/700.css';
import './styles/index.css';

import { NAVIGATION, Viewer, jointLimits, setMarkerInk } from '../vendor/3dview/engine.js';
import { $ } from './app/dom.js';
import { onOtherTab, settings, saveSettings, STORE } from './app/settings.js';
import { setupHelp } from './app/help.js';
import { has, loadFeatures } from './app/features.js';
import { setDecimals, setUnits } from './model/units.js';
import { HOSTED, cleanUploads, storage } from './app/storage.js';
import { setupKeeping } from './app/keep.js';
import { Backend, EMPTY_CONFIG } from './app/backend.js';
import { Tooltip, describe } from './app/tooltip.js';
import { toast } from './app/toast.js';
import { setupBranch } from './app/branch.js';
import { setupMenus } from './app/menus.js';
import { setupDropdowns } from './app/dropdown.js';
import { isViewer, onPage, setupPages } from './app/pages.js';
import { setupTheme } from './app/theme.js';
import { setupSliderWheel } from './app/wheel.js';
import { setupViewSettings } from './app/view-settings.js';
import { setupAddRobots } from './app/add-robots.js';
import { SAMPLES } from './samples/index.js';
import { RobotManager } from './scene/robots.js';
import { createModel } from './model/index.js';

const features = await loadFeatures(settings); // before anything is made: it decides what there is
setDecimals(features.decimals);
if (features.problems.length) toast(`features.yaml: ${features.problems.slice(0, 3).join('; ')}.`, true);

const state = { hover: null, booted: false, notLoaded: false }; // hover: { pick, x, y }; notLoaded: the kept robots couldn't be read
const app = {
  settings,
  saveSettings,
  state,
  backend: new Backend(),
  tooltip: new Tooltip($('tooltip')),
  toast,
  showTooltip,
  updateHint,
};
const { backend, tooltip } = app;

let passedOver = false; // while turning the view: nothing is pointed at then
const viewer = (app.viewer = new Viewer($('viewport'), {
  onHover(pick, x, y) {
    if (viewer.down && !pick?.dragging) return void (passedOver = true);
    state.hover = pick ? { pick, x, y } : null;
    showTooltip();
  },
  onClick: (pick) => model.view.onClick(pick),
  onDragJoint: (...a) => model.view.onDragJoint(...a),
  onDragStart: (...a) => model.view.onDragStart(...a),
  onDragEnd: () => model.view.onDragEnd(),
  onFrame(now) {
    model.collisions.update(now);
    model.tools.update();
  },
}));
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => {
  if (!passedOver) return;
  passedOver = false;
  state.hover = null; // what's under the pointer now comes with the next frame
  showTooltip();
});
viewer.setGrid(settings.grid);
viewer.setNavigation(settings.navigation);

const robots = (app.robots = new RobotManager({ viewer, backend, settings }));
const model = (app.model = createModel(app));

const theme = setupTheme({
  onChange(dark) {
    model.setDark(dark);
    viewer.setTheme(dark);
    setMarkerInk(dark);
    for (const e of robots.entries) e.view?.rebuildMarkers();
    model.applyEditorTarget();
  },
});

setInterval(() => {
  if (!backend.server || !state.booted) return;
  robots.checkDisk();
  app.keeping.check();
}, 3000);
function rememberActive() {
  if (!state.booted || !robots.active) return;
  settings.activeRobot = robots.active.id;
  saveSettings();
}
robots.addEventListener('active', rememberActive);

// ---- tooltip -------------------------------------------------------------------------------------------
function showTooltip() {
  const robot = state.hover?.pick.robot;
  if (!state.hover || !robot || robot.disposed || robot === robots.file) {
    tooltip.hide();
    model.pointAt(null);
    return;
  }
  const { pick, x, y } = state.hover;
  const exists = pick.kind === 'joint' ? robot.joints.has(pick.name) : robot.links.has(pick.name);
  if (!exists) return tooltip.hide();
  const dragJoint = pick.kind === 'link' ? robot.findDriveJoint(pick.name) : null;
  if (settings.hoverCard && has('hover card.show')) tooltip.show(describe(pick, robot, { dragJoint }), x, y);
  else tooltip.hide();
  if (robot.entry !== robots.active) return;
  if (pick.kind === 'joint') model.pointAt(robot.joints.get(pick.name).data.child, pick.name);
  else model.pointAt(pick.name, dragJoint);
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

// ---- side panel tabs -------------------------------------------------------------------------------------
const TAB_NAMES = { tree: 'tf tree' }; // in features.yaml
const hasTab = (tab) => has(`tabs.${TAB_NAMES[tab] || tab}`);
const TABS = { editor: ['joints', 'edit', 'tree', 'materials', 'check'].filter(hasTab), viewer: ['joints', 'tree', 'check'].filter(hasTab) };
app.setTab = (tab) => { // something asked for it, so it has to be seen
  setSideCollapsed(false);
  setTab(tab);
};
function setTab(tab) {
  const tabs = TABS[isViewer() ? 'viewer' : 'editor'];
  if (!tabs.includes(tab)) [tab] = tabs;
  if (tab) settings[isViewer() ? 'viewerTab' : 'tab'] = tab;
  for (const b of $('tabs').children) b.classList.toggle('active', b.dataset.tab === tab);
  for (const p of document.querySelectorAll('.tab-page[data-page]')) p.hidden = p.dataset.page !== tab;
  saveSettings();
  syncPhoneBar();
}
$('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) setTab(b.dataset.tab);
});
onPage(() => {
  if (isViewer() && $('layout').dataset.sheet === 'left') delete $('layout').dataset.sheet; // the code
  setTab(isViewer() ? settings.viewerTab : settings.tab);
  updateHint();
  showTooltip();
});

// ---- phones: a bar at the bottom opens the panels as sheets (see base.css) --------------------------------------
const PHONE_TABS = [
  ['left', 'urdf', 'URDF'],
  ['right', 'joints', 'Joints'],
  ['right', 'edit', 'Edit'],
  ['right', 'tree', 'TF tree'],
  ['right', 'materials', 'Materials'],
  ['right', 'check', 'Check'],
  ['right', 'file', '3D file'], // while one is open
];
for (const [panel, tab, label] of PHONE_TABS) {
  if (tab === 'urdf' ? !has('panels.code') : tab !== 'file' && !hasTab(tab)) continue;
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  Object.assign(b.dataset, { panel, tab });
  if (tab === 'urdf' || (tab !== 'file' && !TABS.viewer.includes(tab))) b.className = 'editor-only';
  $('phoneBar').appendChild(b);
}
function syncPhoneBar() {
  const sheet = $('layout').dataset.sheet;
  for (const b of $('phoneBar').children) b.classList.toggle('active', b.dataset.panel === sheet && (sheet === 'left' || b.dataset.tab === 'file' || settings[isViewer() ? 'viewerTab' : 'tab'] === b.dataset.tab));
}
$('phoneBar').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const layout = $('layout');
  if (b.classList.contains('active')) delete layout.dataset.sheet; // its button again: close it
  else {
    layout.dataset.sheet = b.dataset.panel;
    if (b.dataset.panel === 'right' && b.dataset.tab !== 'file') setTab(b.dataset.tab);
  }
  syncPhoneBar();
});

robots.addEventListener('file', syncPhoneBar);

// ---- hiding the right panel ---------------------------------------------------------------------------------
function setSideCollapsed(c) {
  settings.sideCollapsed = c;
  $('layout').classList.toggle('side-collapsed', c);
  $('sideToggle').setAttribute('aria-expanded', !c);
  $('sideToggle').title = `${c ? 'Show' : 'Hide'} the right panel`;
}
$('sideToggle').addEventListener('click', () => {
  setSideCollapsed(!settings.sideCollapsed);
  saveSettings();
});
setSideCollapsed(settings.sideCollapsed);
let had3dFile = false;
robots.addEventListener('file', () => { // opening a 3D file shows its panel
  if (robots.file && !had3dFile && settings.sideCollapsed) setSideCollapsed(false);
  had3dFile = !!robots.file;
});

// ---- mouse controls ----------------------------------------------------------------------------------------
$('navigation').innerHTML = Object.entries(NAVIGATION).map(([id, n]) => `<option value="${id}">${n.name}</option>`).join('');
function updateHint() {
  $('navigation').value = Object.keys(NAVIGATION).find((id) => NAVIGATION[id] === viewer.nav);
  $('navHint').textContent = viewer.nav.hint.map((h) => h.join(' ')).join(' · ');
}
const help = setupHelp({ viewer, settings });
function setNavigation(id) {
  settings.navigation = id;
  viewer.setNavigation(id);
  updateHint();
}
onOtherTab(({ navigation, units }) => {
  if (navigation) setNavigation(navigation);
  if (units) setUnits(units);
});
$('navigation').addEventListener('change', (e) => {
  setNavigation(e.target.value);
  saveSettings();
});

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
    if (t.closest?.('.cm-editor, input:not([type=range], [type=checkbox]), textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'h' || k === '?') return has('tools.shortcuts') && help.toggle();
    if (document.querySelector('dialog[open]')) return;
    if (k === 'f' && has('tools.fit')) viewer.frame(true);
    else if (k === 'm' && has('tools.measure')) $('measureBtn').click();
    else if (k === 'u' && has('top bar.settings')) $('settingsBtn').click();
    else if (k === 'd' && has('settings.dark mode')) theme.toggle();
  });
}

// ---- boot ------------------------------------------------------------------------------------------------
async function boot() {
  const adding = setupAddRobots({ robots, viewer, backend, toast, onAdded: () => model.updateEditorChrome(), files: model.files });
  app.keeping = setupKeeping({ backend, robots, toast, restore: adding.restore, flush: model.flush });
  setupMenus();
  setupBranch({ settings, saveSettings });
  setupDropdowns(document.querySelector('[data-page="edit"]'));
  setupSliderWheel();
  setupViewSettings({ settings, saveSettings, robots, viewer, onViewAxes: () => model.tools.placeLook(), onMarkerScale: () => model.applyEditorTarget(), onPartColors: () => {
    model.showParts();
    model.debug.render();
  }, onSoftLimits: () => model.refreshJoints() });
  model.setup();
  setupSideWidth();
  setupKeys();
  setupPages({ settings, saveSettings });
  theme.apply();

  // The robots that were kept. The server may only just be starting too, so a few tries.
  let config = EMPTY_CONFIG;
  for (let tries = 1; ; tries++) {
    try {
      await backend.detect();
      config = { ...EMPTY_CONFIG, ...(await backend.loadConfig()) };
      break;
    } catch (err) {
      console.warn(err);
      if (tries === 3) {
        state.notLoaded = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  $('addPathSmall').textContent = backend.server ? 'stays in the list until you close it' : 'needs the editor server';

  // Those (in order), then anything asked for in the link.
  const params = new URLSearchParams(location.search);
  if (!state.notLoaded) {
    await app.keeping.start(config);
    if (robots.byId(settings.activeRobot)) robots.setActive(settings.activeRobot);
    if (!HOSTED) cleanUploads(new Set(config.robots.map((r) => r.files)));
  }
  await adding.openFromLink(params);
  if (!state.notLoaded && !config.initialized && !robots.entries.length) {
    // First run: carry over the robot from the single-robot version, or start with a sample.
    const legacy = storage.getItem(STORE.legacyUrdf);
    await robots.add({ text: legacy?.trim() ? legacy : SAMPLES[0].text, label: legacy?.trim() ? 'from the editor' : `sample · ${SAMPLES[0].title}` }, { save: false });
  }

  state.booted = true;
  if (!robots.active && robots.entries.length) robots.setActive(robots.entries[0].id);
  model.booted();
  rememberActive();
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
  app.keeping.schedule();
}

boot();

// Handy for debugging from the console (and used by the tests).
window.dotEditor = {
  viewer,
  editor: model.editor,
  tools: model.tools,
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
