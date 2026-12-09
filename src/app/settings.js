// Settings kept in this browser only (the shared scene is in the config: see backend.js).
import { DEFAULT_DISPLAY } from '../viewer/robot.js';

export const STORE = { settings: 'dot-viewer:settings', auth: 'dot-viewer:mqtt-auth', legacyUrdf: 'dot-viewer:urdf' };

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

export const settings = (() => {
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

export const saveSettings = () => localStorage.setItem(STORE.settings, JSON.stringify(settings));
