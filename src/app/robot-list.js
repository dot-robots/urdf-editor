// The open robots, at the top of the panel on the left: click one to show it, × to close it.
import { $, esc } from './dom.js';

/** onShow(): one was clicked. onClose(entry) */
export function setupRobotList({ robots, onShow, onClose }) {
  const list = $('robotRows');
  let html = '';
  list.addEventListener('click', (e) => {
    const { show, close } = e.target.closest('button')?.dataset || {};
    if (show) {
      robots.setActive(show);
      onShow();
    } else if (close) onClose(robots.byId(close));
  });
  return function render() {
    const { entries, activeId } = robots;
    $('robotCount').textContent = entries.length;
    const next = entries.map((e) => {
      const name = esc(e.name || e.path || 'robot');
      const from = e.path || e.meshLib?.urdfPath || e.label || '';
      return `<div class="file-row"><button type="button" class="file robot ${e.id === activeId ? 'current' : ''}" data-show="${e.id}" ${e.id === activeId ? 'aria-current="true"' : ''} title="${esc(from)}">${name}${e.dirty ? ' <small>not saved</small>' : ''}<small>${esc(from.split('/').pop())}</small></button>
        <button type="button" class="file as-text" data-close="${e.id}" title="Close it${e.source === 'path' ? '. The file stays where it is' : ''}" aria-label="Close ${name}">✕</button></div>`;
    }).join('') || '<p>None. Open one with Open URDF, or drop its files here.</p>';
    if (next !== html) list.innerHTML = html = next;
  };
}
