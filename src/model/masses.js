// The masses card over the 3D view: what every part weighs, the ones that can't be right first.
import { formatMass } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';

const PROBLEMS = {
  missing: () => 'No mass',
  light: (m) => `Very light for its size (${Math.round(m.density)} kg/m³)`,
  heavy: (m) => `Very heavy for its size (${Math.round(m.density).toLocaleString('en')} kg/m³)`,
};

export function setupMasses({ robots, settings, onPick }) {
  function render() {
    const { masses } = settings.display;
    $('massCard').hidden = !masses;
    const found = masses && robots.active?.view?.masses;
    if (!found) return;
    const parts = [...found].sort(([, a], [, b]) => !!b.problem - !!a.problem || (b.mass ?? 0) - (a.mass ?? 0));
    const wrong = parts.filter(([, m]) => m.problem).length;
    $('massTotal').textContent = `${formatMass(parts.reduce((sum, [, m]) => sum + (m.mass ?? 0), 0))} in total`;
    $('massNote').textContent = wrong ? `${wrong} part${wrong > 1 ? 's' : ''} to check` : 'Every part has a mass that fits its size.';
    $('massCard').classList.toggle('has-problems', wrong > 0);
    $('massList').innerHTML = parts.map(([name, m]) => `<button type="button" data-link="${esc(name)}" class="${m.problem || ''}" title="${m.density ? `About ${Math.round(m.density).toLocaleString('en')} kg/m³. ` : ''}Click to edit it">
      <i style="background: ${robots.active.view.massColors.get(name)}"></i><span>${esc(name)}${m.problem ? `<small>${PROBLEMS[m.problem](m)}</small>` : ''}</span><b>${m.mass ? formatMass(m.mass) : '–'}</b></button>`).join('');
  }
  $('massList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-link]');
    if (b) onPick(b.dataset.link);
  });
  return { render };
}
