// Settings kept in this browser only (the shared scene is in the config: see backend.js).
import { DEFAULT_DISPLAY } from '../../vendor/3dview/engine.js';

export const STORE = { settings: 'dot-urdf-editor:settings', legacyUrdf: 'dot-viewer:urdf', history: 'dot-urdf-editor:history' };

const DEFAULTS = {
  display: { ...DEFAULT_DISPLAY },
  navigation: 'default', // whose mouse controls (NAVIGATION in 3dview)
  grid: true,
  originAxes: false, // the world frame, at its origin
  viewAxes: true, // the world's directions, in a corner
  viewAxesAt: [1, 1], // where: see setViewAxes in 3dview
  respectLimits: true,
  resistSoft: true, // sliders resist past the soft limits
  manual: true,
  collisions: { enabled: false, shapes: 'visual', joined: false }, // see CollisionCheck in 3dview
  degrees: true,
  editorWidth: 520,
  editorCollapsed: false,
  sideWidth: null, // px; null: the default for the screen
  editAll: false, // the Edit tab shows every part, not one
  tab: 'joints', // the open side-panel tab
  emptyHintClosed: false, // the "No robots yet" card was closed
};

export const settings = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(STORE.settings) || '{}');
    return { ...DEFAULTS, ...s, display: { ...DEFAULTS.display, ...(s.display || {}) } };
  } catch {
    return structuredClone(DEFAULTS);
  }
})();

export const saveSettings = () => localStorage.setItem(STORE.settings, JSON.stringify(settings));
