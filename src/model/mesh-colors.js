// The colors in the robot's 3D files, under the URDF's in the Materials tab. Changing one changes the file. A color in
// the URDF goes before them (markRecolored in scene/robots.js).
import { loadedColors } from '../../vendor/3dview/engine.js';
import { colorPicker } from '../app/color-picker.js';
import { reviewGroups } from '../app/combine.js';
import { $, esc } from '../app/dom.js';
import { readColors } from '../app/mesh-colors.js';
import { extOf } from '../app/package-files.js';
import { COMMON, fromHex, toHex } from './materials.js';

/** onEdit(path, content): change a file, onMesh(filename), onPick(link), onFileColors(uses): take the URDF's colors off */
export function setupMeshColors({ robots, settings, onEdit, onMesh, onPick, onFileColors }) {
  const el = $('meshColorList');
  const read = new WeakMap(); // a mesh's File -> what's in it, or a promise
  const [home, after] = [el.parentElement, el.nextSibling];
  let only = null; // a file that's open in 3D: just its colors, in the panel about it
  let current = null; // the one that's open: 'filename#i'
  let html = '';
  let groups = [];

  /** { path, file, colors, write }: the file the colors are in, which for OBJ is its .mtl. Or null. */
  async function look(lib, rec) {
    const ext = extOf(rec.path);
    const from = ext === 'obj' ? lib.mtlOf(rec, await rec.file.text()) : rec;
    const found = from && readColors(extOf(from.path), new Uint8Array(await from.file.arrayBuffer()));
    return found?.colors.length ? { ...found, path: from.path, file: from.file } : null;
  }
  /** What's known of a file now; undefined: it's being read. */
  function contentOf(e, rec) {
    const known = read.get(rec.file);
    const fresh = known && (!known.found || e.meshLib.files.find((f) => f.path === known.found.path)?.file === known.found.file);
    if (known?.promise) return undefined;
    if (fresh) return known.found;
    const promise = look(e.meshLib, rec).catch(() => null).then((found) => {
      read.set(rec.file, { found });
      render();
    });
    read.set(rec.file, { promise });
    return undefined;
  }

  /** @returns [{ filename, uses: [{ link, index, covered }], rec, content, colors }], or null while some are being read */
  function collect(e) {
    const files = new Map();
    for (const [link, { visuals }] of e.model.links) {
      visuals.forEach(({ geometry, material }, index) => {
        if (geometry?.type !== 'mesh' || !geometry.filename) return;
        if (!files.has(geometry.filename)) files.set(geometry.filename, []);
        files.get(geometry.filename).push({ link, index, covered: !!material?.recolored });
      });
    }
    let waiting = false;
    const out = [];
    for (const [filename, uses] of only ? [[only, files.get(only) || []]] : files) {
      const { value } = e.meshLib.get(filename);
      if (!value) continue;
      if (value.geometry?.hasColors) out.push({ filename, uses, colors: [] });
      if (!value.ownMaterials) continue;
      const rec = e.upload && e.meshLib.fileOf(filename);
      const content = rec ? contentOf(e, rec) : null;
      if (content === undefined) waiting = true;
      const colors = content?.colors.map((c) => ({ ...c, hex: c.rgba && toHex(c.rgba) })) || loadedColors(value);
      if (colors.length) out.push({ filename, uses, content, colors });
    }
    return waiting ? null : out;
  }

  function render() {
    const e = robots.active;
    const found = e?.model && e.view ? collect(e) : [];
    if (!found) return; // it's called again when they're read; until then what's there stays
    groups = found;
    $('urdfColors').hidden = !groups.length;
    const next = !groups.length ? '' : `<h4>In the 3D files</h4>${groups.map((g, k) => {
      const covered = g.uses.filter((u) => u.covered);
      return `<section class="mesh-colors"><button type="button" class="mesh-head" data-mesh="${k}" title="Look at this 3D file">${esc(g.filename.split('/').pop())}<small>${g.uses.length} shape${g.uses.length > 1 ? 's' : ''}</small></button>
        ${covered.length ? `<p class="param-note">The URDF’s color is shown instead on ${covered.map((u) => esc(u.link)).join(', ')}. <button type="button" class="linkish" data-uncover="${k}">Show the file’s</button></p>` : ''}
        ${g.content?.same.length ? `<p class="param-note same-colors">${g.content.same.flat().length} materials here share ${g.content.same.length > 1 ? `${g.content.same.length} colors` : 'one color'}. <button type="button" class="linkish" data-combine="${k}">Combine…</button></p>` : ''}
        ${g.colors.length ? '' : '<p class="param-note">It has a color on every corner, which can’t be changed here. A material in the URDF gives the whole part one color.</p>'}
        ${g.colors.map((c, i) => {
          const key = `${g.filename}#${i}`;
          const open = key === current;
          return `<div class="material${open ? ' open' : ''}" data-key="${esc(key)}"><button type="button" class="material-head" aria-expanded="${open}"><i style="background: ${c.hex || 'none'}"></i>
            <span>${esc(c.name || c.hex || 'No name')}${c.picture ? '<small>With a picture on it</small>' : ''}</span></button>
            ${!open ? '' : `<div class="material-body">${g.content && c.hex
              ? '<div class="param picker-row"><span>Color</span><div class="color-picker"></div></div><p class="param-note">This changes the 3D file, so other programs show it too. It’s in your download.</p>'
              : `<p class="param-note">${g.content ? 'This is a picture, not a color.' : 'It can’t be changed in this file from here.'} A material in the URDF gives the whole part one color.</p>`}
              <div class="material-uses">${g.uses.map((u) => `<button type="button" data-link="${esc(u.link)}">${esc(u.link)}</button>`).join('')}</div></div>`}</div>`;
        }).join('')}</section>`;
    }).join('')}`;
    if (next === html) return;
    const focused = el.contains(document.activeElement) ? document.activeElement.dataset.field : null;
    el.innerHTML = html = next;
    const host = el.querySelector('.color-picker');
    if (host) fill(host, current);
    if (focused) el.querySelector(`[data-field="${focused}"]`)?.focus();
  }

  const pathOf = ({ file }) => robots.active.upload.entries.find((x) => x.file === file).path;

  function fill(host, key) {
    const at = key.lastIndexOf('#');
    const i = Number(key.slice(at + 1));
    const group = groups.find((g) => g.filename === key.slice(0, at));
    const color = group.colors[i];
    let painted = null; // the materials in 3D that have it
    const swatches = [...groups.flatMap((g) => g.colors.filter((c) => c.hex)), ...COMMON.map((hex) => ({ hex }))]
      .filter((s, n, all) => all.findIndex((x) => x.hex === s.hex) === n).slice(0, 24);
    colorPicker(host, color.hex, {
      swatches,
      onInput(hex) {
        host.closest('.material').querySelector('.material-head i').style.background = hex;
        if (!only && (settings.display.partColors || settings.display.masses)) return;
        painted ??= paintedWith(group, color);
        for (const m of painted) m.color.set(hex);
      },
      onChange(hex) {
        if (hex === color.hex) robots.rebuild(robots.active); // the same again: take the preview off
        else onEdit(pathOf(group.content), group.content.write(i, fromHex(hex)));
      },
    });
  }
  function paintedWith({ uses }, { name, hex }) {
    const all = [];
    robots.file?.links.forEach(({ visual }) => visual.traverse((o) => o.isMesh && all.push(...[o.material].flat())));
    for (const u of uses.filter((x) => !x.covered)) {
      robots.active.view.links.get(u.link)?.visual.children[u.index]?.traverse((o) => o.isMesh && all.push(...[o.material].flat()));
    }
    const named = name ? all.filter((m) => m.name === name) : [];
    return named.length ? named : all.filter((m) => `#${m.color.getHexString()}` === hex);
  }

  async function combineSome({ content, colors }) {
    const picked = await reviewGroups(content.same.map((g) => ({ hex: colors[g[0]].hex, members: g.map((i) => ({ name: colors[i].name })) })));
    const wanted = (picked || []).map((chosen, k) => chosen.map((i) => content.same[k][i])).filter((g) => g.length > 1);
    if (wanted.length) onEdit(pathOf(content), content.combine(wanted));
  }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const { mesh, uncover, link, combine } = b.dataset;
    if (mesh) onMesh(groups[mesh].filename);
    else if (uncover) onFileColors(groups[uncover].uses.filter((u) => u.covered));
    else if (combine) combineSome(groups[combine]);
    else if (link) onPick(link);
    else if (b.matches('.material-head')) {
      const { key } = b.parentElement.dataset;
      current = current === key ? null : key;
      render();
    }
  });

  return {
    render,
    /** Only this file's, in `host`. null: all of them, back in the Materials tab. */
    show(filename, host) {
      only = filename;
      if (only) host.append(el);
      else home.insertBefore(el, after);
      el.innerHTML = html = '';
      render();
    },
  };
}
