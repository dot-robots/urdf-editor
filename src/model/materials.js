// The Materials tab: every material in the URDF, its color, texture and the parts that use it.
import { colorPicker } from '../app/color-picker.js';
import { reviewGroups } from '../app/combine.js';
import { $, esc } from '../app/dom.js';
import { typingIn } from '../app/typing.js';
import { groupBy } from '../app/mesh-colors.js';
import { partsIn } from './marked.js';
import { pictureHtml } from './pictures.js';
import { standard } from './units.js';

const byte = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
export const toHex = (rgba) => `#${rgba.slice(0, 3).map(byte).join('')}`;
export const fromHex = (hex) => [1, 3, 5].map((i) => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3));

export const COMMON = ['#ffffff', '#c8c8c8', '#808080', '#303030', '#c73737', '#e8833a', '#f2c230', '#3f9b4f', '#2f74c0', '#7a4fb3'];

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

/** Materials with the same color and no texture: [{ name (what they could all be called), rgba, places, count, members }]. names: that are taken */
export function sameMaterials(materials, names = materials.keys()) {
  const all = [...materials.values()];
  const groups = groupBy(all.filter((m) => m.rgba && !m.texture), (m) => m.rgba.map((v) => +v.toFixed(6)).join(' '));
  const taken = new Set(names);
  return [...groups].filter(([, g]) => g.length > 1).map(([rgba, g]) => {
    let { name } = g.find((m) => m.name && m.defs.some((d) => !d.link)) || g.find((m) => m.name) || {};
    if (!name) {
      const base = `color_${toHex(g[0].rgba).slice(1)}`;
      name = base;
      for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
      taken.add(name);
    }
    return { name, rgba, places: g.flatMap((m) => m.places), count: g.length, members: g };
  });
}

/** onCombine(groups), onEdit(edits, message), onAdd(xml), onReveal(place), preview(uses, hex), onMark(key): outline what it's on, or null */
export function setupMaterials({ editor, robots, toast, onCombine, onEdit, onAdd, onReveal, onMark, preview }) {
  const el = $('materialList');
  let current = null; // the key of the one that's open
  let materials = new Map();
  let same = []; // see sameMaterials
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
    same = e.readOnly ? [] : sameMaterials(materials);
    const offer = !same.length ? '' : `<div class="same-colors"><strong>Some materials have the same color</strong>${same.map((g, i) => `<div><i style="background: ${toHex(g.rgba.split(' ').map(Number))}"></i><span>${g.count} materials</span><button type="button" class="btn small" data-combine="${i}" title="See which, and choose">Combine…</button></div>`).join('')}
      ${same.length > 1 ? '<button type="button" class="btn small" data-combine="all">Go through all of them…</button>' : ''}<p>It looks the same, and one change then colors all of them. You can undo it.</p></div>`;
    const next = offer + ([...materials.values()].map((m) => {
      const open = m.key === current;
      const uses = m.uses.length;
      const painted = open && m.uses.some((u) => {
        const { type, filename } = e.model.links.get(u.link)?.visuals[u.index]?.geometry ?? {};
        return type === 'mesh' && e.meshLib.get(filename).value?.ownMaterials;
      });
      const picture = m.texture && e.meshLib.resolve(m.texture)?.url;
      return `<section class="material${open ? ' open' : ''}" data-key="${esc(m.key)}">
        <button type="button" class="material-head" aria-expanded="${open}">
          <i style="background: ${picture ? `center / cover url('${esc(encodeURI(picture))}')` : m.rgba ? toHex(m.rgba) : 'none'}"></i>
          <span>${esc(m.name || 'No name')}<small${m.defined ? '' : ' class="problem"'}>${m.defined ? (uses ? `${uses} shape${uses > 1 ? 's' : ''}` : 'Not used') : 'Used, but not defined'}</small></span>
        </button>
        ${open ? `<div class="material-body">
          <div class="param"><span>Name</span><input type="text" data-field="name" aria-label="Name" value="${esc(m.name)}" spellcheck="false" autocomplete="off" /></div>
          <div class="param picker-row"><span>Color</span><div class="color-picker"></div></div>
          ${painted ? '<p class="param-note">The mesh file has colors of its own. A color you pick here goes over them all in this editor, but other programs may still show the file\'s. To change those, see In the 3D files below.</p>' : ''}
          <div class="param"><span>Opacity</span><input type="text" data-field="alpha" aria-label="Opacity, 0 to 1" title="0 is see-through, 1 is solid" value="${m.rgba ? m.rgba[3] : 1}" /></div>
          <div class="param"><span>Texture</span><input type="text" data-field="texture" aria-label="Texture" value="${esc(m.texture)}" placeholder="none" spellcheck="false" autocomplete="off" /></div>
          ${picture ? pictureHtml({ url: picture }) : ''}
          ${uses ? `<div class="material-uses">${m.uses.map((u, i) => `<button type="button" data-use="${i}">${esc(u.link)}</button>`).join('')}</div>` : ''}
          <button type="button" class="btn small" data-delete ${uses ? 'disabled title="Parts still use it"' : ''}>Delete</button>
        </div>` : ''}
      </section>`;
    }).join('') || '<div class="joint-empty">No materials yet.</div>');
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
        else robots.rebuild(robots.active); // the same again: take the preview off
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
        let alpha = NaN;
        try {
          alpha = Number(standard(undefined, value));
        } catch { /* said below */ }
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
    const { combine } = e.target.closest('[data-combine]')?.dataset || {};
    if (combine) return combineSome(combine === 'all' ? same : [same[combine]]);
    const m = opened(e.target);
    if (!m) return;
    if (e.target.closest('.material-head')) {
      current = current === m.key ? null : m.key;
      render();
      if (current) onReveal(m.defs[0] || m.places[0]);
      onMark(current); // after the code's cursor, which takes the outline off
    } else if (e.target.closest('[data-use]')) onReveal(m.uses[e.target.closest('[data-use]').dataset.use]);
    else if (e.target.closest('[data-delete]')) onEdit(m.places.map((p) => ({ path: p.path, attrs: null })));
  });
  async function combineSome(groups) {
    const list = (links) => (links.length > 4 ? `${links.slice(0, 4).join(', ')} and ${links.length - 4} more` : links.join(', '));
    const picked = await reviewGroups(groups.map(({ rgba, members }) => ({
      hex: toHex(rgba.split(' ').map(Number)),
      members: members.map((m) => ({ name: m.name, note: m.uses.length ? `On ${list([...new Set(m.uses.map((u) => u.link))])}` : 'Not used' })),
    })));
    const wanted = (picked || []).flatMap((chosen, i) => sameMaterials(new Map(chosen.map((k) => [groups[i].members[k].key, groups[i].members[k]])), materials.keys()));
    if (wanted.length) onCombine(wanted);
  }
  $('addMaterial').addEventListener('click', () => {
    let name = 'new_material';
    for (let n = 2; materials.has(name); n++) name = `new_material_${n}`;
    current = name;
    onAdd(`  <material name="${name}">\n    <color rgba="0.8 0.8 0.8 1"/>\n  </material>`);
    el.querySelector('.material.open')?.scrollIntoView({ block: 'nearest' });
  });

  function open(key) {
    current = key;
    render();
    el.querySelector('.material.open')?.scrollIntoView({ block: 'nearest' });
  }

  return {
    render,
    open,
    /** Those with a color, for the picker in the code. */
    colors: () => [...groupMaterials(editor.materials()).values()].filter((m) => m.rgba)
      .map((m) => ({ name: m.name, note: m.uses.length ? `${m.uses.length} shape${m.uses.length > 1 ? 's' : ''}` : 'Not used', rgba: m.rgba })),
    /** Show the material at a place in the code in another color for now. null: in its own again. */
    previewAt(pos, hex) {
      if (!hex) return robots.rebuild(robots.active);
      const all = [...groupMaterials(editor.materials()).values()];
      const at = all.flatMap((m) => m.places).filter((p) => p.from <= pos).sort((a, b) => b.from - a.from)[0];
      return at && preview(all.find((m) => m.places.includes(at)).uses, hex);
    },
    keyAt: (link, index) => [...materials.values()].find((m) => m.uses.some((u) => u.link === link && u.index === index))?.key,
    lookOf(key) {
      const m = materials.get(key);
      return m && { name: m.name, hex: m.rgba && toHex(m.rgba) };
    },
    partsOf: (key) => (materials.get(key)?.uses || []).flatMap((u) => partsIn(robots.active.view?.links.get(u.link)?.visual.children[u.index], () => true)),
    rowsOf: (link) => [...el.querySelectorAll('.material')].filter((row) => materials.get(row.dataset.key)?.uses.some((u) => u.link === link)),
    /** Open the material of what the cursor in the code is on. */
    follow(target) {
      const name = target?.kind === 'material' ? target.name
        : [...materials.values()].find((m) => m.uses.some((u) => u.link === (target?.link ?? (target?.kind === 'link' && target.name)) && (target.kind !== 'visual' || u.index === target.index)))?.key;
      if (name && name !== current) open(name);
    },
  };
}
