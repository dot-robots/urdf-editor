// The Units menu at the top, and the note over the code when that's shown in other units than it is in.
import { setMassFormat } from '../../vendor/3dview/engine.js';
import { $ } from '../app/dom.js';
import { PRESETS, massText, onUnits, setUnits, unitOf, units } from './units.js';

const FIELDS = { unitLength: 'length', unitAngle: 'angle', unitMass: 'mass', unitForce: 'force' };

export function setupUnits({ settings, saveSettings }) {
  setMassFormat((kg) => massText(kg, 3) || `0 ${unitOf('mass').name}`);
  let before = null; // the units to go back to from the original ones
  function show() {
    for (const [id, key] of Object.entries(FIELDS)) $(id).value = units[key];
    $('unitCode').checked = units.code;
    $('unitDecimals').value = units.decimals;
    $('unitZeros').checked = units.zeros;
    $('unitsInCode').checked = units.inCode;
    for (const b of $('unitPresets').children) {
      const on = Object.entries(PRESETS[b.dataset.preset]).every(([k, v]) => units[k] === v);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on);
    }
    const other = Object.entries(FIELDS).filter(([, key]) => unitOf(key === 'force' ? 'torque' : key).size !== 1);
    const list = (u) => Object.entries(FIELDS).map(([id, key]) => [...$(id).options].find((o) => o.value === u[key]).text).join(', ');
    $('unitsBanner').hidden = !before && (!units.code || !units.inCode || !other.length);
    $('unitsBanner').classList.toggle('original', !!before);
    $('unitsShown').textContent = before ? 'Everything is in the original units now: m, rad, kg.' : `Shown in ${other.map(([id]) => $(id).selectedOptions[0].text).join(', ')}.`;
    $('unitsNote').hidden = !!before;
    $('unitsOff').textContent = before ? 'Back to mine' : 'Show the original';
    $('unitsOff').title = before ? `Back to ${list(before)}` : 'Everything as in the file: the code, joints, masses and measurements';
  }
  $('unitPresets').addEventListener('click', (e) => {
    const preset = PRESETS[e.target.dataset.preset];
    if (preset) setUnits(preset);
  });
  // Choosing a unit is for the code too, until that's switched off.
  for (const [id, key] of Object.entries(FIELDS)) $(id).addEventListener('change', (e) => setUnits({ [key]: e.target.value, code: true }));
  $('unitCode').addEventListener('change', (e) => setUnits({ code: e.target.checked }));
  let switching = false;
  const setAside = (partial) => { // these aren't other units
    switching = true;
    setUnits(partial);
    switching = false;
  };
  $('unitDecimals').addEventListener('change', (e) => setAside({ decimals: e.target.value }));
  $('unitZeros').addEventListener('change', (e) => setAside({ zeros: e.target.checked }));
  $('unitsInCode').addEventListener('change', (e) => setAside({ inCode: e.target.checked }));
  $('unitsOff').addEventListener('click', () => {
    const next = before || PRESETS.urdf;
    before = before ? null : { ...units };
    for (const key of ['decimals', 'inCode', 'zeros']) delete before?.[key];
    setAside(next);
  });
  onUnits(() => {
    if (!switching) before = null; // others were chosen
    settings.units = { ...units };
    saveSettings();
    show();
  });
  show();
}
