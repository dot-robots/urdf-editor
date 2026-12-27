// Masses and inertia in the Check tab: what every part has, the ones that can't be right first.
import { formatMass } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';
import { typingIn } from '../app/typing.js';
import { isViewer } from '../app/pages.js';
import { densityText, lengthText, massText, numberText, decimalsOf, parseMass, shown, unitOf } from './units.js';

const PROBLEMS = {
  missing: () => 'No mass',
  light: (m) => `Very light for its size (${densityText(m.density)})`,
  heavy: (m) => `Very heavy for its size (${densityText(m.density)})`,
};

/** onMass(link, kg): a mass was typed in */
export function setupMasses({ robots, settings, toast, onPick, onMass }) {
  const list = $('massList');
  function render() {
    if (typingIn(list, render)) return;
    const { masses } = settings.display;
    $('massCard').hidden = !masses;
    const found = masses && robots.active?.view?.masses;
    if (!found) return;
    const parts = [...found].sort(([, a], [, b]) => !!b.problem - !!a.problem || (b.mass ?? 0) - (a.mass ?? 0));
    const wrong = parts.filter(([, m]) => m.problem).length;
    $('massTotal').textContent = `${formatMass(parts.reduce((sum, [, m]) => sum + (m.mass ?? 0), 0))} in total`;
    $('massNote').textContent = wrong ? `${wrong} part${wrong > 1 ? 's' : ''} to check` : 'Every part has a mass that fits its size.';
    $('massCard').classList.toggle('has-problems', wrong > 0);
    const { readOnly, parseError } = robots.active;
    const { mass, link } = list.contains(document.activeElement) ? document.activeElement.dataset : {}; // where Tab went
    list.innerHTML = parts.map(([name, m]) => `<div class="mass-row ${m.problem || ''}"><button type="button" data-link="${esc(name)}" data-find="link" title="${m.density ? `About ${densityText(m.density)}. ` : ''}Click to select it">
      <i style="background: ${robots.active.view.massColors.get(name)}"></i><span>${esc(name)}${m.problem ? `<small>${PROBLEMS[m.problem](m)}</small>` : ''}</span></button>
      <input type="text" data-mass="${esc(name)}" value="${massText(m.mass)}" placeholder="${isViewer() ? '' : 'add mass'}" title="Its mass: type one, in g, kg, lb or oz. Sums work too" aria-label="Mass of ${esc(name)}" spellcheck="false" autocomplete="off" ${readOnly || parseError || isViewer() ? 'disabled' : ''} /></div>`).join('');
    if (mass || link) [...list.querySelectorAll('input, button')].find((o) => (mass ? o.dataset.mass === mass : o.dataset.link === link))?.focus();
  }
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-link]');
    if (b) onPick(b.dataset.link);
  });
  list.addEventListener('change', ({ target }) => {
    const before = target.defaultValue;
    const kg = parseMass(target.value, before);
    if (kg === null) {
      target.value = before; // it can't be left out
      return toast('A mass has to be above 0, in g, kg, lb or oz.', true);
    }
    // Later, when Tab has gone to the next field: the list is made again.
    if (kg !== parseMass(before)) setTimeout(() => onMass(target.dataset.mass, kg));
    else target.value = before;
  });
  list.addEventListener('keydown', (e) => {
    if (!e.target.matches('input') || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    if (e.key === 'Escape') e.target.value = e.target.defaultValue;
    e.target.blur();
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
    $('inertiaList').innerHTML = parts.map(([name, { moments, size, problem }]) => `<button type="button" data-link="${esc(name)}" data-find="link" class="${problem ? (moments ? 'light' : 'missing') : ''}" title="Click to select it">
      <span>${esc(name)}${problem ? `<small>${INERTIA_PROBLEMS[problem]}</small>` : ''}${moments ? `<em title="About its own axes, through its center of mass">${moments.map((v) => (decimalsOf('inertia') === undefined ? short(Number(shown('inertia', v))) : numberText('inertia', v))).join(' · ')} ${unitOf('inertia').name}</em>` : ''}</span>${size ? `<b title="The box">${size.map((v) => +parseFloat(lengthText(v, true)).toPrecision(3)).join(' × ')} ${lengthText(0, true).split(' ')[1]}</b>` : ''}</button>`).join('');
  }
  $('inertiaList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-link]');
    if (b) onPick(b.dataset.link);
  });
  return { render };
}
