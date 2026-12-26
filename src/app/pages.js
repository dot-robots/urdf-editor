// The two pages: #viewer, to look at a robot and move it, and #editor, to change its URDF. They're one app, so what's open
// stays as it is from one to the other. What's on only one of them has the class viewer-only or editor-only.
import { $ } from './dom.js';
import { has } from './features.js';

const ALL = ['viewer', 'editor'];
const listeners = [];

export const isViewer = () => document.documentElement.dataset.view === 'viewer';
/** Call fn when it's the other page. */
export const onPage = (fn) => listeners.push(fn);

export function setupPages({ settings, saveSettings }) {
  const PAGES = ALL.filter((p) => has(`pages.${p}`));
  if (!PAGES.length) PAGES.push('viewer');
  function show(wanted) {
    const page = PAGES.includes(wanted) ? wanted : PAGES[0];
    document.documentElement.dataset.view = settings.page = page;
    for (const a of $('pages').children) {
      if (a.hash === `#${page}`) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    for (const fn of listeners) fn();
    saveSettings();
  }
  const asked = () => PAGES.find((p) => location.hash === `#${p}`);
  addEventListener('hashchange', () => asked() && asked() !== settings.page && show(asked()));
  // A link to a part is about its code.
  const toPart = ['joint', 'link'].some((k) => new URLSearchParams(location.search).get(k));
  show(asked() || (toPart ? 'editor' : settings.page));
}
