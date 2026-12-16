// Settings kept in this browser only (the shared scene is in the config: see backend.js).
import { DEFAULT_DISPLAY } from '../viewer/robot.js';

export const STORE = { settings: 'dot-urdf-editor:settings', legacyUrdf: 'dot-viewer:urdf' };

const DEFAULTS = {
  display: { ...DEFAULT_DISPLAY },
  grid: true,
  respectLimits: true,
  manual: true,
  degrees: true,
  editorWidth: 520,
  editorCollapsed: false,
  sideWidth: null, // px; null: the default for the screen
  theme: null, // 'light' | 'dark' | null (follow the system)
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
