// Before materials with the same color become one: which ones, group by group, each to approve and any of them to leave out.
import { $, esc } from './dom.js';

/**
 * groups: [{ hex, members: [{ name, note }] }]
 * @returns {Promise<number[][] | null>} by group, the members to combine (none: leave it as it is), or null if it was canceled
 */
export function reviewGroups(groups) {
  const dialog = $('combineDialog');
  const chosen = [];
  const picked = () => [...$('combineList').querySelectorAll('input')].flatMap((input, i) => (input.checked ? [i] : []));
  function count() {
    const n = picked().length;
    $('combineOk').disabled = n < 2;
    $('combineOk').textContent = n < 2 ? 'Choose two or more' : `Combine these ${n}`;
  }
  function show() {
    const { hex, members } = groups[chosen.length];
    $('combineTitle').textContent = `Combine into one material?${groups.length > 1 ? ` (${chosen.length + 1} of ${groups.length})` : ''}`;
    $('combineList').innerHTML = members.map(({ name, note }) => `<label class="check"><input type="checkbox" checked /><span class="checkbox"></span><i style="background: ${hex}"></i><span>${esc(name || 'No name')}${note ? `<small>${esc(note)}</small>` : ''}</span></label>`).join('');
    $('combineList').scrollTop = 0;
    $('combineSkip').hidden = groups.length < 2;
    count();
  }
  return new Promise((resolve) => {
    let result = null;
    const next = (members) => {
      chosen.push(members);
      if (chosen.length < groups.length) return show();
      result = chosen;
      return dialog.close();
    };
    $('combineList').onchange = count;
    $('combineOk').onclick = () => next(picked());
    $('combineSkip').onclick = () => next([]);
    $('combineCancel').onclick = () => dialog.close();
    dialog.onclose = () => resolve(result);
    show();
    dialog.showModal();
  });
}
