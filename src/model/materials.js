// The Materials tab: every material in the URDF, its colour, texture and the parts that use it.
import { colorPicker } from '../app/color-picker.js';
import { $, esc } from '../app/dom.js';
import { typingIn } from '../app/typing.js';

const byte = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
const toHex = (rgba) => `#${rgba.slice(0, 3).map(byte).join('')}`;
const fromHex = (hex) => [1, 3, 5].map((i) => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3));

const COMMON = ['#ffffff', '#c8c8c8', '#808080', '#303030', '#c73737', '#e8833a', '#f2c230', '#3f9b4f', '#2f74c0', '#7a4fb3'];

/** Materials by name, from where they stand in the code (editor.materials()): { name, rgba, texture, defs, uses, defined }. */
export function groupMaterials(places) {
  const out = new Map();
  for (const p of places) {
    const name = p.name || '';
    const key = name || `${p.link} ${p.index}`; // without a name it's only that part's
    if (!out.has(key)) out.set(key, { key, name, rgba: null, texture: '', defs: [], uses: [], places: [], defined: false });
    const m = out.get(key);
    m.places.push(p);
    if (p.link) m.uses.push(p);
    const rgba = (p.rgba || '').trim().split(/\s+/).map(Number);
    if (p.rgba !== undefined || p.texture !== undefined) m.defs.push(p);
    if (!m.rgba && rgba.length >= 3 && rgba.every(Number.isFinite)) m.rgba = [...rgba, 1].slice(0, 4);
    m.texture ||= p.texture || '';
  }
  for (const m of out.values()) m.defined = m.defs.length > 0;
  return out;
}

/** onEdit(edits, message), onAdd(xml), onReveal(place), preview(uses, hex) */
export function setupMaterials({ editor, robots, toast, onEdit, onAdd, onReveal, preview }) {
  const el = $('materialList');
  let current = null; // the key of the one that's open
  let materials = new Map();
  let html = '';

  function render() {
    if (typingIn(el, render)) return;
    const e = robots.active;
    if (!e?.model) {
      el.innerHTML = html = '<div class="joint-empty">No materials yet.</div>';
      return;
    }
    if (e.parseError) return el.classList.add('broken');
    el.classList.remove('broken');
    materials = groupMaterials(editor.materials());
    const next = [...materials.values()].map((m) => {
      const open = m.key === current;
      const uses = m.uses.length;
      return `<section class="material${open ? ' open' : ''}" data-key="${esc(m.key)}">
        <button type="button" class="material-head" aria-expanded="${open}">
          <i style="background: ${m.rgba ? toHex(m.rgba) : 'none'}"></i>
          <span>${esc(m.name || 'No name')}<small${m.defined ? '' : ' class="problem"'}>${m.defined ? (uses ? `${uses} shape${uses > 1 ? 's' : ''}` : 'Not used') : 'Used, but not defined'}</small></span>
        </button>
        ${open ? `<div class="material-body">
          <div class="param"><span>Name</span><input type="text" data-field="name" aria-label="Name" value="${esc(m.name)}" spellcheck="false" autocomplete="off" /></div>
          <div class="param picker-row"><span>Colour</span><div class="color-picker"></div></div>
          <div class="param"><span>Opacity</span><input type="text" inputmode="decimal" data-field="alpha" aria-label="Opacity, 0 to 1" title="0 is see-through, 1 is solid" value="${m.rgba ? m.rgba[3] : 1}" /></div>
          <div class="param"><span>Texture</span><input type="text" data-field="texture" aria-label="Texture" value="${esc(m.texture)}" placeholder="none" spellcheck="false" autocomplete="off" /></div>
          ${uses ? `<div class="material-uses">${m.uses.map((u, i) => `<button type="button" data-use="${i}">${esc(u.link)}</button>`).join('')}</div>` : ''}
          <button type="button" class="btn small" data-delete ${uses ? 'disabled title="Parts still use it"' : ''}>Delete</button>
        </div>` : ''}
      </section>`;
    }).join('') || '<div class="joint-empty">No materials yet.</div>';
    if (next === html) return;
    const focused = el.contains(document.activeElement) ? document.activeElement.dataset.field : null;
    el.innerHTML = html = next;
    const picker = el.querySelector('.color-picker');
    if (picker) fillPicker(picker, materials.get(current), e.readOnly);
    if (focused) el.querySelector(`[data-field="${focused}"]`)?.focus();
    for (const f of el.querySelectorAll('input')) f.disabled = e.readOnly;
  }

  const opened = (target) => materials.get(target.closest('[data-key]')?.dataset.key);
  function change(m, attrs, tag) {
    // Used but not defined: that's what was missing.
    if (!m.defined) return onAdd(`  <material name="${esc(m.name)}">\n    <${tag}${Object.entries(attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}/>\n  </material>`);
    const value = Object.values(attrs)[0];
    const defs = m.defs.filter((d) => d[tag === 'color' ? 'rgba' : 'texture'] !== undefined);
    onEdit((defs.length ? defs : m.defs.slice(0, 1)).map((d) => ({ path: [...d.path, { tag }], attrs: value ? attrs : null })));
  }

  function fillPicker(host, { key, rgba }, readOnly) {
    const own = [...materials.values()].filter((m) => m.rgba).map((m) => ({ hex: toHex(m.rgba), name: m.name }));
    const swatches = [...own, ...COMMON.map((hex) => ({ hex }))].filter((s, i, all) => all.findIndex((x) => x.hex === s.hex) === i);
    host.inert = readOnly;
    colorPicker(host, rgba ? toHex(rgba) : '#c8c8c8', {
      swatches,
      onInput(hex) {
        preview(materials.get(key).uses, hex);
        host.closest('.material').querySelector('.material-head i').style.background = hex;
      },
      onChange(hex) {
        const m = materials.get(key); // the code may have changed since
        if (!m.rgba || toHex(m.rgba) !== hex) change(m, { rgba: [...fromHex(hex), m.rgba?.[3] ?? 1].join(' ') }, 'color');
      },
    });
  }
  el.addEventListener('change', (e) => {
    const m = opened(e.target);
    const value = e.target.value.trim();
    switch (e.target.dataset.field) {
      case 'name': {
        const taken = [...materials.values()].some((x) => x !== m && x.name === value);
        if (!value || taken) {
          e.target.value = m.name;
          return toast(taken ? `There's already a material called ${value}.` : 'A material needs a name.', true);
        }
        current = value;
        return onEdit(m.places.map((p) => ({ path: p.path, attrs: { name: esc(value) } })));
      }
      case 'alpha': {
        const alpha = Number(value.replace(',', '.'));
        if (!(alpha >= 0 && alpha <= 1)) {
          e.target.value = m.rgba?.[3] ?? 1;
          return toast('Opacity goes from 0 to 1.', true);
        }
        return change(m, { rgba: [...(m.rgba?.slice(0, 3) ?? fromHex('#c8c8c8')), alpha].join(' ') }, 'color');
      }
      case 'texture':
        return change(m, { filename: esc(value) }, 'texture');
    }
  });
  el.addEventListener('click', (e) => {
    const m = opened(e.target);
    if (!m) return;
    if (e.target.closest('.material-head')) {
      current = current === m.key ? null : m.key;
      render();
      if (current) onReveal(m.defs[0] || m.places[0]);
    } else if (e.target.closest('[data-use]')) onReveal(m.uses[e.target.closest('[data-use]').dataset.use]);
    else if (e.target.closest('[data-delete]')) onEdit(m.places.map((p) => ({ path: p.path, attrs: null })));
  });
  $('addMaterial').addEventListener('click', () => {
    let name = 'new_material';
    for (let n = 2; materials.has(name); n++) name = `new_material_${n}`;
    current = name;
    onAdd(`  <material name="${name}">\n    <color rgba="0.8 0.8 0.8 1"/>\n  </material>`);
    el.querySelector('.material.open')?.scrollIntoView({ block: 'nearest' });
  });

  return {
    render,
    /** Open the material of what the cursor in the code is on. */
    follow(target) {
      const name = target?.kind === 'material' ? target.name
        : [...materials.values()].find((m) => m.uses.some((u) => u.link === (target?.link ?? (target?.kind === 'link' && target.name)) && (target.kind !== 'visual' || u.index === target.index)))?.key;
      if (!name || name === current) return;
      current = name;
      render();
      el.querySelector('.material.open')?.scrollIntoView({ block: 'nearest' });
    },
  };
}
