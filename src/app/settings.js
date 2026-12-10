// Settings kept in this browser only (the shared scene is in the config: see backend.js).
import { DEFAULT_DISPLAY } from '../viewer/robot.js';

export const STORE = { settings: 'dot-viewer:settings', auth: 'dot-viewer:mqtt-auth', legacyUrdf: 'dot-viewer:urdf' };

const DEFAULTS = {
  display: { ...DEFAULT_DISPLAY },
  grid: true,
  tags: true, // AprilTags drawn (the View tab's switch)
  respectLimits: true,
  manual: true,
  degrees: true,
  editorWidth: 520,
  editorCollapsed: false,
  sideWidth: null, // px; null: the default for the screen
  theme: null, // 'light' | 'dark' | null (follow the system)
  workspace: 'model', // 'model' (edit a URDF) | 'live' (the world, from MQTT)
  tabs: { model: 'joints', live: 'displays' }, // open side-panel tab per workspace
  leftTabs: { model: 'urdf', live: 'robots' }, // open left-panel tab per workspace
  leftLiveWidth: 320, // the left panel in Live (the URDF editor wants more: editorWidth)
  emptyHintClosed: false, // the "No robots yet" card was closed
};

export const settings = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(STORE.settings) || '{}');
    const tabs = { ...DEFAULTS.tabs, ...(s.tabs || {}) };
    if (s.tab && !s.tabs) tabs[['robots', 'displays'].includes(s.tab) ? 'live' : 'model'] = s.tab; // older versions had one tab
    delete s.tab;
    return { ...DEFAULTS, ...s, tabs, leftTabs: { ...DEFAULTS.leftTabs, ...(s.leftTabs || {}) }, display: { ...DEFAULTS.display, ...(s.display || {}) } };
  } catch {
    return structuredClone(DEFAULTS);
  }
})();

export const saveSettings = () => localStorage.setItem(STORE.settings, JSON.stringify(settings));
