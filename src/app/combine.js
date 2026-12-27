// Before materials with the same color become one: which ones, group by group or all at once, and any of them to leave out.
import { $, esc } from './dom.js';

/**
 * groups: [{ hex, members: [{ name, note }] }]
 * @returns {Promise<number[][] | null>} by group, the members to combine (none: leave it as it is), or null if it was canceled
 */
export function reviewGroups(groups) {
  const dialog = $('combineDialog');
  const chosen = [];
  const all = $('combineAll');
  /** By group shown, the members that are ticked. */
  const picked = () => [...$('combineList').children].map((g) => [...g.querySelectorAll('input')].flatMap((input, i) => (input.checked ? [i] : [])));
  function count() {
    const each = picked().filter((g) => g.length > 1);
    $('combineOk').disabled = !each.length;
    $('combineOk').textContent = !each.length ? 'Choose two or more' : all.checked ? `Combine ${each.length} ${each.length === 1 ? 'group' : 'groups'}` : `Combine these ${each[0].length}`;
  }
  function show() {
    const left = groups.slice(chosen.length);
    $('combineTitle').textContent = all.checked ? `Combine ${left.length} groups into one material each?` : `Combine into one material?${groups.length > 1 ? ` (${chosen.length + 1} of ${groups.length})` : ''}`;
    $('combineList').innerHTML = (all.checked ? left : left.slice(0, 1)).map(({ hex, members }) => `<div role="group" aria-label="${hex}">${members.map(({ name, note }) => `<label class="check"><input type="checkbox" checked /><span class="checkbox"></span><i style="background: ${hex}"></i><span>${esc(name || 'No name')}${note ? `<small>${esc(note)}</small>` : ''}</span></label>`).join('')}</div>`).join('');
    $('combineList').scrollTop = 0;
    $('combineSkip').hidden = groups.length < 2 || all.checked;
    all.parentElement.hidden = left.length < 2;
    $('combineAllText').textContent = `Combine all ${left.length} groups`;
    count();
  }
  return new Promise((resolve) => {
    let result = null;
    const next = (...members) => {
      chosen.push(...members);
      if (chosen.length < groups.length) return show();
      result = chosen;
      return dialog.close();
    };
    $('combineList').onchange = count;
    all.checked = false;
    all.onchange = show;
    $('combineOk').onclick = () => next(...picked());
    $('combineSkip').onclick = () => next([]);
    $('combineCancel').onclick = () => dialog.close();
    dialog.onclose = () => resolve(result);
    show();
    dialog.showModal();
  });
}
