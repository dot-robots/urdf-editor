// The masses and inertia cards over the 3D view: what every part has, the ones that can't be right first.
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

const INERTIA_PROBLEMS = {
  missing: 'No inertia',
  impossible: 'Nothing real can turn like this: each of the three has to be above 0, and below the other two together',
  small: 'Very small for this part and its mass',
  large: 'Too large for this part and its mass: some of it would be outside the part',
};
const short = (v) => (v && Math.abs(v) < 1e-3 ? v.toExponential(1) : String(+v.toPrecision(3)));

export function setupInertias({ robots, settings, onPick }) {
  function render() {
    const { inertias } = settings.display;
    $('inertiaCard').hidden = !inertias;
    const found = inertias && robots.active?.view?.inertias;
    if (!found) return;
    const parts = [...found].sort(([, a], [, b]) => !!b.problem - !!a.problem);
    const wrong = parts.filter(([, p]) => p.problem).length;
    $('inertiaNote').textContent = `${wrong ? `${wrong} part${wrong > 1 ? 's' : ''} to check. ` : ''}Each box is as heavy and as hard to turn as its part, so it should be about as big.`;
    $('inertiaCard').classList.toggle('has-problems', wrong > 0);
    $('inertiaList').innerHTML = parts.map(([name, { moments, size, problem }]) => `<button type="button" data-link="${esc(name)}" class="${problem ? (moments ? 'light' : 'missing') : ''}" title="Click to edit it">
      <span>${esc(name)}${problem ? `<small>${INERTIA_PROBLEMS[problem]}</small>` : ''}${moments ? `<em title="About its own axes, through its centre of mass">${moments.map(short).join(' · ')} kg·m²</em>` : ''}</span>${size ? `<b title="The box">${size.map((v) => Math.round(v * 1000)).join(' × ')} mm</b>` : ''}</button>`).join('');
  }
  $('inertiaList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-link]');
    if (b) onPick(b.dataset.link);
  });
  return { render };
}
