// Settings kept in this browser only (the open robots are in the config: see keep.js).
import { DEFAULT_DISPLAY } from '../../vendor/3dview/engine.js';
import { DEFAULT_UNITS } from '../model/units.js';
import { withOwn } from './features.js';
import { HOSTED, SETTINGS, storage } from './storage.js';

export const STORE = { settings: SETTINGS, legacyUrdf: 'dot-viewer:urdf', history: 'dot-urdf-editor:history' };

const DEFAULTS = {
  display: { ...DEFAULT_DISPLAY, joints: false, limits: false },
  navigation: 'default', // whose mouse controls (NAVIGATION in 3dview)
  movingDetail: 3, // of a model that's too slow to draw: MOVING in view-settings.js
  movingAuto: true, // that follows how quickly this computer draws; off once it's set by hand
  sectionSolid: true, // cut parts are filled, as in a mechanical drawing
  sectionColors: false,
  grid: true,
  shadows: true,
  perspective: true,
  showBranch: false, // the branch's name in the top bar, also on main
  hoverCard: false, // what's known of a part, beside the pointer
  originAxes: false, // the world frame, at its origin
  meshInfo: false, // the Mesh files card
  performance: false, // the Performance card
  viewAxes: true, // the world's directions, in a corner
  viewAxesAt: [1, 1], // where: see setViewAxes in 3dview
  respectLimits: true,
  resistSoft: true, // sliders resist past the soft limits
  collisions: { enabled: false, shapes: 'visual', joined: false }, // see CollisionCheck in 3dview
  autoLimits: { shapes: 'visual', joined: false, past: false }, // model/limits.js
  snap: { on: false, move: 0.01, turn: Math.PI / 2 }, // the steps of the handle for an origin (model/handle.js): meters, radians
  csvTable: false, // a CSV opens as a table
  picks: { measure: 'any', align: 'face', face: 'face' }, // what a click picks with each tool: PICK_MODES in 3dview
  units: DEFAULT_UNITS, // what things are shown in (model/units.js)
  editorWidth: 520,
  editorCollapsed: false,
  sideWidth: null, // px; null: the default for the screen
  sideCollapsed: false, // the right panel is hidden
  editAll: false, // the Edit tab shows every part, not one
  activeRobot: null, // the id of the one being edited
  page: 'editor', // or 'viewer' (pages.js)
  tab: 'joints', // the open side-panel tab
  viewerTab: 'joints', // and the one on the viewer page
  emptyHintClosed: false, // the "No robots yet" card was closed
};

export const settings = (() => {
  try {
    const s = JSON.parse(storage.getItem(STORE.settings) || '{}');
    return { ...DEFAULTS, ...s, display: { ...DEFAULTS.display, ...(s.display || {}) }, units: { ...DEFAULT_UNITS, ...(s.degrees === false && { angle: 'rad' }), ...s.units } }; // degrees: from before there were units
  } catch {
    return structuredClone(DEFAULTS);
  }
})();

/** The ones the website keeps too. */
const PREFERENCES = ['navigation', 'units', 'showBranch'];
export const saveSettings = () => storage.setItem(STORE.settings, JSON.stringify(withOwn(settings), HOSTED ? [...PREFERENCES, ...Object.keys(DEFAULT_UNITS)] : undefined));

/** Another tab changed them: call fn with what it has. Without this, the next save here would put the old ones back. */
export const onOtherTab = (fn) => addEventListener('storage', (e) => {
  if (e.key !== STORE.settings || !e.newValue) return;
  const theirs = JSON.parse(e.newValue);
  if (PREFERENCES.some((k) => theirs[k] && JSON.stringify(theirs[k]) !== JSON.stringify(settings[k]))) fn(theirs);
});
