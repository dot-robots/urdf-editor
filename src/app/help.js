// The Shortcuts window (H): what the keys do, and the mouse, for the page and the mouse controls in use.
import { $ } from './dom.js';
import { has } from './features.js';
import { isViewer } from './pages.js';

const CTRL = /Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl';

function groups({ nav, manual }) {
  const viewer = isViewer();
  return [
    ['Keys', [
      ['H', 'Show or close this window'],
      ...[['F', 'Fit the robot in view', 'tools.fit'], ['M', 'Measure', 'tools.measure'], ['U', 'Settings: units, mouse controls and more', 'top bar.settings'],
        ['D', 'Dark or light mode', 'settings.dark mode']].filter(([, , feature]) => has(feature)),
      ['Esc', viewer ? 'Clear what’s picked, then leave the tool or the section' : 'Clear what’s picked, then leave the tool'],
      [`${CTRL} Z`, viewer ? 'Undo the last joint move' : 'Undo the last edit or joint move'],
      [`${CTRL} Shift Z`, 'Redo'],
      ...(viewer ? [] : [has('panels.save') && [`${CTRL} S`, 'Save, or download if it isn’t a file on the robot'], has('panels.save') && [`${CTRL} Shift S`, 'Save under another name'], has('panels.code') && [`${CTRL} F`, 'Find, when the cursor is in the code']].filter(Boolean)),
    ]],
    [`Mouse · ${nav.name}`, [
      ...nav.hint.map(([key, does]) => [key, does.replace(/^to /, '')]),
      ...(manual ? [['Drag the robot', 'Move a joint'], ['Scroll on a joint', 'Move it in steps, Shift for smaller ones'], ['Alt drag', 'Turn the view, also from on the robot']] : [['Hover', 'Show info']]),
      ['Click', viewer ? 'Select a part' : 'Go to its code'],
      ['Right-click a part', 'Hide that shape, or open just its 3D file'],
    ]],
    ['Number boxes', [['3/4 in + 2 mm', 'Units and sums work in all of them. A number without a unit is in the one that’s shown'], ['2 * (45 - 10)', 'With + − * / ^ ( ) and pi'], ['3ft', 'In the code too: Enter, or going on, makes it standard URDF']]],
    ['Joint sliders', [['Scroll', 'Move it, after moving the mouse onto it. Shift for smaller steps'], ['← →', 'Move the slider that was clicked last']]],
  ];
}

export function setupHelp({ viewer, settings }) {
  const dialog = $('helpDialog');
  const capital = (text) => text[0].toUpperCase() + text.slice(1);
  function toggle() {
    if (dialog.open) return dialog.close();
    if (document.querySelector('dialog[open]')) return undefined;
    $('helpList').innerHTML = groups({ nav: viewer.nav, manual: settings.manual }).map(([title, rows]) => `<h4>${title}</h4><dl>${rows
      .map(([key, does]) => `<dt>${title === 'Keys' ? key.split(' ').map((k) => `<kbd>${k}</kbd>`).join(' ') : key}</dt><dd>${capital(does)}</dd>`).join('')}</dl>`).join('');
    return dialog.showModal();
  }
  $('hintBtn').addEventListener('click', toggle);
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close()); // beside it
  return { toggle };
}
