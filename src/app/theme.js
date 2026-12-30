// Light and dark. By day it's what the user picked, here or in any other Dot tool on the same address (the portal,
// slides...): they all share localStorage 'theme'. From sunset it's dark; light picked then lasts until sunrise.
import { $ } from './dom.js';
import { has } from './features.js';
import { storage } from './storage.js';
import { isNight, sunriseAfter } from './sun.js';

const LIGHT_UNTIL = 'theme-light-until';
const followsSun = () => has('settings.dark mode') && has('settings.dark at sunset');
const wantsDark = () => {
  try {
    return storage.getItem('theme') === 'dark' || (followsSun() && isNight(Date.now()) && !(Number(storage.getItem(LIGHT_UNTIL)) > Date.now()));
  } catch {
    return false;
  }
};

/** onChange(dark) restyles what CSS can't reach (the 3D scene, the editor). */
export function setupTheme({ onChange }) {
  let dark = wantsDark();
  let wanted = dark;
  const apply = () => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('themeBtn').title = dark ? 'Light mode (D)' : 'Dark mode (D)';
    $('themeBtn').setAttribute('aria-pressed', dark);
    onChange(dark);
    try {
      storage.setItem('theme-shown', dark ? 'dark' : 'light'); // for index.html, before this is loaded
    } catch {
      // a flash of the other one next time
    }
  };
  const show = (value) => {
    if (value === dark) return;
    dark = value;
    apply();
  };
  const pick = (value) => {
    try {
      const night = followsSun() && isNight(Date.now());
      storage.setItem(LIGHT_UNTIL, night && !value ? sunriseAfter(Date.now()) : 0);
      if (!value || !night) storage.setItem('theme', value ? 'dark' : 'light'); // dark at night isn't a choice for the day
    } catch {
      // not remembered, nothing else lost
    }
    wanted = value;
    show(value);
  };
  /** The sun set or rose, or it was picked elsewhere. */
  const follow = () => {
    if (wantsDark() === wanted) return;
    wanted = !wanted;
    show(wanted);
  };
  const toggle = () => pick(!dark);
  $('themeBtn').addEventListener('click', toggle);
  addEventListener('storage', follow); // changed in another tab
  addEventListener('pageshow', (e) => e.persisted && follow()); // changed on another page, then Back
  setInterval(follow, 30000);
  document.addEventListener('visibilitychange', follow); // the timer is slow in a hidden tab, and stops with the computer
  return { apply, toggle, set: (theme) => show(theme === 'dark') };
}
