// Light and dark: light until the user picks dark, here or in any other Dot tool on the same address (the
// portal, slides...): they all share localStorage 'theme'.
import { $ } from './dom.js';

const savedDark = () => {
  try {
    return localStorage.getItem('theme') === 'dark';
  } catch {
    return false;
  }
};

/** onChange(dark) restyles what CSS can't reach (the 3D scene, the editor). */
export function setupTheme({ onChange }) {
  let dark = savedDark();
  const apply = () => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('darkToggle').checked = dark;
    $('themeBtn').title = dark ? 'Light mode (D)' : 'Dark mode (D)';
    onChange(dark);
  };
  const show = (value) => {
    if (value === dark) return;
    dark = value;
    apply();
  };
  const pick = (value) => {
    try {
      localStorage.setItem('theme', value ? 'dark' : 'light');
    } catch {
      // not remembered, nothing else lost
    }
    show(value);
  };
  const toggle = () => pick(!dark);
  $('themeBtn').addEventListener('click', toggle);
  $('darkToggle').addEventListener('change', (e) => pick(e.target.checked));
  addEventListener('storage', () => show(savedDark())); // changed in another tab
  addEventListener('pageshow', (e) => e.persisted && show(savedDark())); // changed on another page, then Back
  return { apply, toggle, set: (theme) => show(theme === 'dark') };
}
