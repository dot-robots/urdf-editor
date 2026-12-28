// The name of the branch this page was built from, when it isn't main, and a list to go to another one. The website has them
// all: main at its root and the others beside it (see .github/workflows/pages.yml).
import { $, esc } from './dom.js';
import { HOSTED } from './storage.js';

const SITE = 'https://urdf.dot-robots.com/';
const LIST = 'https://api.github.com/repos/dot-robots/urdf-editor/branches?per_page=100';

/** Where a page of the website is from: /dev/ is the branch dev. */
export const branchAt = (pathname) => pathname.replace(/index\.html$/, '').replace(/^\/+|\/+$/g, '') || 'main';

/** Is it shown? On main only if that was asked for, or it was got to from the list: that adds ?branches to the address, so it's still there after a reload. */
export const branchShown = (branch, { showBranch }, search) => !!branch && (branch !== 'main' || showBranch || new URLSearchParams(search).has('branches'));

export function setupBranch({ settings, saveSettings }) {
  const branch = HOSTED ? branchAt(location.pathname) : import.meta.env.VITE_BRANCH; // empty: not from a git folder
  const show = () => ($('branchMenu').hidden = !branchShown(branch, settings, location.search));
  $('branchName').textContent = branch;
  $('showBranch').checked = settings.showBranch;
  $('showBranch').closest('label').hidden = !branch;
  $('showBranch').addEventListener('change', (e) => {
    settings.showBranch = e.target.checked;
    saveSettings();
    show();
  });
  show();

  let asked = false;
  $('branchBtn').addEventListener('click', async () => {
    if (asked) return;
    asked = true;
    const list = $('branchList');
    list.innerHTML = '<p>Looking…</p>';
    try {
      const res = await fetch(LIST);
      if (!res.ok) throw new Error(res.status);
      const names = (await res.json()).map((b) => b.name).sort((a, b) => (b === 'main') - (a === 'main') || a.localeCompare(b));
      const at = (name) => `${HOSTED ? '/' : SITE}${name === 'main' ? '?branches' : `${name.split('/').map(encodeURIComponent).join('/')}/`}`;
      // One that doesn't build isn't on the website. From somewhere else that can't be asked.
      const there = await Promise.all(names.map(async (n) => !HOSTED || n === 'main' || (await fetch(at(n), { method: 'HEAD' }).catch(() => ({}))).ok));
      list.innerHTML = names.filter((_, i) => there[i]).map((n) => (n === branch && HOSTED ? `<a aria-current="page"><strong>${esc(n)}</strong><small>This one</small></a>`
        : `<a href="${esc(at(n))}"${HOSTED ? '' : ' target="_blank" rel="noopener"'}><strong>${esc(n)}</strong>${HOSTED ? '' : '<small>On urdf.dot-robots.com, in a new tab</small>'}</a>`)).join('');
    } catch {
      asked = false; // again at the next click
      list.innerHTML = '<p>The list couldn’t be loaded from GitHub. Is this computer online?</p>';
    }
  });
}
