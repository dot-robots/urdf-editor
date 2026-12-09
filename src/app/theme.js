// Light and dark: follows the system until the user picks one.
import { $ } from './dom.js';

/** onChange(dark) restyles what CSS can't reach (the 3D scene, the editor). */
export function setupTheme({ settings, saveSettings, onChange }) {
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (settings.theme ? settings.theme === 'dark' : systemDark.matches);
  const apply = () => {
    const dark = isDark();
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('darkToggle').checked = dark;
    $('themeBtn').title = dark ? 'Light mode (D)' : 'Dark mode (D)';
    onChange(dark);
  };
  const set = (theme) => {
    settings.theme = theme;
    saveSettings();
    apply();
  };
  const toggle = () => set(isDark() ? 'light' : 'dark');
  $('themeBtn').addEventListener('click', toggle);
  $('darkToggle').addEventListener('change', (e) => set(e.target.checked ? 'dark' : 'light'));
  systemDark.addEventListener('change', () => !settings.theme && apply());
  return { apply, toggle, set: (theme) => { settings.theme = theme; apply(); } };
}
