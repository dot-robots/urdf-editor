// The Edit tab: a form for one part, its joint and its link, that writes in the code. It follows what the cursor in
// the code is on, which is also what was clicked in 3D or in the TF tree.
import { MOVABLE_TYPES, boxInertia } from '../../vendor/3dview/engine.js';
import { esc } from '../app/dom.js';
import { has } from '../app/features.js';
import { typingIn } from '../app/typing.js';
import { angleText, jointKinds, lengthText, numberText, parsed, shown, standard, unitOf } from './units.js';

const TYPES = ['revolute', 'continuous', 'prismatic', 'fixed', 'floating', 'planar'];
const tidy = (v, digits) => String(+v.toFixed(digits) || 0);
const hasLimits = (type) => type === 'revolute' || type === 'prismatic';

/**
 * What can be edited about a link and the joint that holds it. A row is one or more numbers of an element:
 * { label, kind (see unitOf), path, attr, defaults: [x, y, z] } for a vector, or { attrs: [..] } for one attribute each.
 */
function sections(model, link, editor, materials) {
  const out = [];
  const origin = (path) => [
    { label: 'Position', kind: 'length', path: [...path, { tag: 'origin' }], attr: 'xyz', defaults: [0, 0, 0], names: ['x', 'y', 'z'] },
    { label: 'Rotation', kind: 'angle', path: [...path, { tag: 'origin' }], attr: 'rpy', defaults: [0, 0, 0], names: ['roll', 'pitch', 'yaw'] },
  ];
  const joint = model.joints.get(model.parentJoint.get(link));
  if (joint) {
    const path = [{ tag: 'joint', name: joint.name }];
    const { type } = joint;
    const kinds = jointKinds(type);
    const own = { kind: kinds.position };
    const at = (tag) => [...path, { tag }];
    const below = new Set([link]); // it can't hang from what hangs from it
    for (const l of below) for (const j of model.childJoints.get(l) || []) below.add(model.joints.get(j).child);
    const rows = [
      { label: 'Type', select: 'type', path, attrs: ['type'], value: type, options: TYPES },
      { label: 'Attached to', select: 'parent', path: at('parent'), attrs: ['link'], value: joint.parent, options: [...model.links.keys()].filter((l) => !below.has(l)) },
      ...origin(path),
    ];
    if (MOVABLE_TYPES.has(type) || type === 'planar') rows.push({ label: 'Axis', path: at('axis'), attr: 'xyz', defaults: [1, 0, 0], names: ['x', 'y', 'z'] });
    if (hasLimits(type)) rows.push({ label: 'Limits', ...own, path: at('limit'), attrs: ['lower', 'upper'] });
    if (MOVABLE_TYPES.has(type)) {
      rows.push(
        { label: 'Max effort', kind: kinds.effort, path: at('limit'), attrs: ['effort'], min: 0 },
        { label: 'Max speed', kind: kinds.speed, path: at('limit'), attrs: ['velocity'], min: 0 },
        { label: 'Damping', path: at('dynamics'), attrs: ['damping'], min: 0 },
        { label: 'Friction', kind: kinds.effort, path: at('dynamics'), attrs: ['friction'], min: 0 },
      );
    }
    out.push({ title: joint.name, kind: 'joint', path, rows, home: MOVABLE_TYPES.has(type) && !joint.mimic });
    if (hasLimits(type)) {
      out.push({ title: 'Safety controller', path: at('safety_controller'), rows: [
        { label: 'Soft limits', ...own, path: at('safety_controller'), attrs: ['soft_lower_limit', 'soft_upper_limit'] },
        { label: 'k_position', path: at('safety_controller'), attrs: ['k_position'] },
        { label: 'k_velocity', path: at('safety_controller'), attrs: ['k_velocity'] },
      ] });
    }
    if (MOVABLE_TYPES.has(type)) {
      const target = editor.attributes(at('mimic'))?.joint || '';
      const others = [...model.joints.values()].filter((j) => j !== joint && MOVABLE_TYPES.has(j.type)).map((j) => j.name);
      out.push({ title: 'Mimic', path: at('mimic'), rows: [
        { label: 'Follows', select: 'mimic', path: at('mimic'), attrs: ['joint'], value: target, options: ['', ...new Set([...others, ...(target ? [target] : [])])] },
        ...(target ? [
          { label: 'Multiplier', path: at('mimic'), attrs: ['multiplier'], placeholder: '1' },
          { label: 'Offset', ...own, path: at('mimic'), attrs: ['offset'] },
        ] : []),
      ] });
    }
  }

  const path = [{ tag: 'link', name: link }];
  const data = model.links.get(link);
  const inertial = [...path, { tag: 'inertial' }];
  out.push({ title: link, kind: 'link', path, rows: data.inertial ? [
    { label: 'Mass', kind: 'mass', path: [...inertial, { tag: 'mass' }], attrs: ['value'], min: 0, required: true },
    ...origin(inertial).map((r) => ({ ...r, label: r.kind === 'length' ? 'Center of mass' : 'Inertia axes' })),
    { label: 'Inertia', kind: 'inertia', path: [...inertial, { tag: 'inertia' }], attrs: ['ixx', 'iyy', 'izz'], required: true },
    { label: '', kind: 'inertia', path: [...inertial, { tag: 'inertia' }], attrs: ['ixy', 'ixz', 'iyz'], required: true },
  ] : [{ label: 'Mass', kind: 'mass', newMass: true, path: [...inertial, { tag: 'mass' }], attrs: ['value'], above: 0, required: true, placeholder: 'none' }] });

  for (const [tag, shapes] of [['visual', data.visuals], ['collision', data.collisions]]) {
    shapes.forEach(({ geometry }, index) => {
      const el = [...path, { tag, index }];
      const shape = [...el, { tag: 'geometry' }, { tag: geometry?.type }];
      const size = { path: shape, kind: 'length', above: 0, required: true };
      const rows = {
        box: [{ ...size, label: 'Size', attr: 'size', defaults: [0.1, 0.1, 0.1], names: ['x', 'y', 'z'] }],
        cylinder: [{ ...size, label: 'Radius', attrs: ['radius'] }, { ...size, label: 'Length', attrs: ['length'] }],
        sphere: [{ ...size, label: 'Radius', attrs: ['radius'] }],
        mesh: [
          { label: 'File', text: true, path: shape, attrs: ['filename'], required: true },
          { label: 'Scale', path: shape, attr: 'scale', defaults: [1, 1, 1], names: ['x', 'y', 'z'] },
        ],
      };
      rows.capsule = rows.cylinder;
      out.push({ title: `${tag === 'visual' ? 'Visual' : 'Collision'}${shapes.length > 1 ? ` ${index + 1}` : ''}${geometry ? ` · ${geometry.type}` : ''}`, path: el, mesh: geometry?.type === 'mesh' && geometry.filename && { filename: geometry.filename, kind: tag, index }, rows: [
        ...(rows[geometry?.type] || []),
        ...(tag === 'visual' ? [{ label: 'Material', select: 'material', path: [...el, { tag: 'material' }], attrs: ['name'], index, value: materials.find((m) => m.link === link && m.index === index)?.name || '', options: ['', ...new Set(materials.map((m) => m.name).filter(Boolean))], none: 'none' }] : []),
        ...origin(el),
      ] });
    });
  }
  const nameOf = ({ kind, title }) => ({ joint: 'joint', link: 'mass and inertia' }[kind] || { Visual: 'visual shapes', Collision: 'collision shapes' }[title.split(' ')[0]] || title.toLowerCase());
  return out.filter((s) => has(`edit tab.${nameOf(s)}`));
}

const ICONS = {
  xyz: '<path d="M8 1.5v13M1.5 8h13M6 3.5l2-2 2 2M6 12.5l2 2 2-2M3.5 6l-2 2 2 2M12.5 6l2 2-2 2"/>',
  rpy: '<path d="M13.5 8A5.5 5.5 0 1 1 11.6 3.8M11.8 1.2v2.9H8.9"/>',
};
const handleButton = (id, { attr, label }) => {
  const does = `${attr === 'xyz' ? 'Move' : 'Turn'} it in the 3D view`;
  return `<button type="button" class="handle-btn" data-handle="${id}" title="${does}" aria-label="${label}: ${does.toLowerCase()}"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[attr]}</svg></button>`;
};

export class ParamsPanel {
  /** onPick(link), onReveal(path, attr, part): show that place in the code, onAttach(link, parent), onEdit(edits, message): edits as for editor.edit, onMaterial(link, index, name), onHome(joint), onMesh(filename, { link, kind, index }), onHandle(row): a handle in 3D for this origin */
  constructor(el, partEl, { editor, settings, toast, onPick, onReveal, onAttach, onEdit, onMaterial, onHome, onMesh, onHandle }) {
    Object.assign(this, { el, partEl, editor, settings, toast, onAttach, onEdit, onMaterial });
    this.link = null; // the part it's on, also when all are shown
    this.closed = new Set(); // when all are shown: the parts folded up
    partEl.addEventListener('change', () => onPick(partEl.value));
    el.addEventListener('change', (e) => this.commit(e.target));
    el.addEventListener('click', (e) => e.target.closest('[data-home]') && onHome(e.target.closest('[data-home]').dataset.home));
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-handle]');
      if (!b) return;
      this.link = this.linkOf(b);
      onHandle(this.rows[b.dataset.handle]);
    });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mesh]');
      if (b) onMesh(b.dataset.mesh, { link: this.linkOf(b), kind: b.dataset.kind, index: Number(b.dataset.index) });
    });
    el.addEventListener('click', (e) => {
      const head = e.target.closest('summary');
      if (!head) return;
      e.preventDefault(); // refresh() opens it, with its fields
      const { link } = head.parentElement.dataset;
      if (!this.closed.delete(link)) this.closed.add(link);
      this.link = link;
      this.refresh();
      onReveal([{ tag: 'link', name: link }]);
    });
    const show = (e) => {
      const field = e.target.closest('[data-key]') || e.target.closest('.param')?.querySelector('[data-key]');
      const section = e.target.closest('[data-section]');
      if (!section || e.target.closest('button')) return;
      this.link = this.linkOf(section); // before the code's cursor gets there, so it doesn't scroll
      if (!field) return onReveal(this.sections[section.dataset.section].path);
      const { row, i } = this.rowOf(field);
      onReveal(row.path, row.attr || row.attrs[i], row.attr ? i : undefined);
    };
    el.addEventListener('click', show);
    el.addEventListener('focusin', show); // with the keyboard too
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.refresh();
      if (e.key === 'Enter' && e.target.matches('input')) this.commit(e.target);
    });
  }

  /** Show another part: a target of the editor (see targetAt). */
  follow(target) {
    const joint = target?.kind === 'joint' && this.entry?.model?.joints.get(target.name);
    const link = joint ? joint.child : target?.link || (target?.kind === 'link' && target.name);
    if (!link || link === this.link) return;
    this.link = link;
    this.closed.delete(link);
    this.refresh();
    this.scrollToPart();
  }

  /** One part, or null for all of them, in groups. */
  choose(link) {
    this.settings.editAll = !link;
    if (link) this.link = link;
    this.refresh();
    this.scrollToPart();
  }

  scrollToPart() {
    const { el, link } = this;
    const group = this.settings.editAll && [...el.children].find((g) => g.dataset.link === link);
    el.scrollTop = group ? group.offsetTop - el.offsetTop : 0;
  }

  linkOf = (inside) => inside.closest('[data-link]').dataset.link;

  /** @param colors Map of link name -> CSS color, or null */
  show(entry, colors) {
    this.entry = entry;
    this.colors = colors;
    this.refresh();
  }

  refresh = () => {
    if (typingIn(this.el, this.refresh)) return;
    const { entry, el, partEl } = this;
    const model = entry?.model;
    if (!model?.links.size) {
      partEl.innerHTML = '';
      el.innerHTML = this.html = '<div class="joint-empty">No parts to edit yet.</div>';
      return;
    }
    if (!model.links.has(this.link)) this.link = model.roots[0] ?? [...model.links.keys()][0];
    const jointOf = (l) => model.parentJoint.get(l);
    const { editAll } = this.settings;
    partEl.innerHTML = `<option value="">All parts</option>${[...model.links.keys()].map((l) => `<option value="${esc(l)}" data-name="${esc(l)}" data-note="${esc(jointOf(l) || '')}" data-color="${esc(this.colors?.get(l) || '')}">${esc(l)}${jointOf(l) ? ` · ${esc(jointOf(l))}` : ''}</option>`).join('')}`;
    partEl.value = editAll ? '' : this.link;
    const colorOf = (l) => this.colors?.get(l) || '';
    partEl.classList.toggle('in-part-color', !editAll && !!colorOf(this.link));
    partEl.style.setProperty('--part', editAll ? '' : colorOf(this.link));

    const jointColors = (child) => {
      if (!this.colors) return '';
      const { parent } = model.joints.get(jointOf(child));
      const [from, to] = [parent, child].map((l) => colorOf(l) || '#9a9a9a');
      return `class="two-colors" style="--parent: ${from}; --child: ${to}"`;
    };
    this.rows = [];
    this.sections = [];
    const materials = this.editor.materials();
    const partHtml = (link) => sections(model, link, this.editor, materials).map((s) => `<section data-section="${this.sections.push(s) - 1}" ${s.kind === 'joint' ? jointColors(link) : ''}>
      <h4>${s.kind ? `<span>${s.kind}</span> ` : ''}${esc(s.title)}</h4>
      ${s.rows.map((r) => this.rowHtml(r)).join('')}
      ${s.mesh ? `<button type="button" class="btn small" data-mesh="${esc(s.mesh.filename)}" data-kind="${s.mesh.kind}" data-index="${s.mesh.index}" title="What it looks like, its origin, size and more">Look at the 3D file</button>` : ''}
      ${s.home ? `<button type="button" class="btn small" data-feature="joints tab.set as home" data-home="${esc(s.title)}" title="Where this joint is now becomes its 0. Its limits move along.">Make this position 0</button>` : ''}
    </section>`).join('');
    const attrs = (link) => `data-link="${esc(link)}" ${colorOf(link) ? `class="in-part-color" style="--part: ${colorOf(link)}"` : ''}`;
    const html = !editAll ? `<div ${attrs(this.link)}>${partHtml(this.link)}</div>` : [...model.links.keys()].map((l) => {
      const open = !this.closed.has(l); // folded up, its fields aren't made: it keeps big robots quick
      return `<details ${attrs(l)} ${open ? 'open' : ''}><summary>${esc(l)}${jointOf(l) ? ` <small>${esc(jointOf(l))}</small>` : ''}</summary>${open ? partHtml(l) : ''}</details>`;
    }).join('');
    // The same fields as before stay, so the one being used keeps the focus.
    if (html !== this.html) {
      const active = el.contains(document.activeElement) ? document.activeElement : null;
      const { key } = active?.dataset || {};
      const head = active?.matches('summary') && this.linkOf(active);
      const { scrollTop } = el;
      el.innerHTML = this.html = html;
      el.scrollTop = scrollTop;
      if (key) el.querySelector(`[data-key="${key}"]`)?.focus();
      else if (head) [...el.children].find((g) => g.dataset.link === head).firstChild.focus();
    }
    for (const b of el.querySelectorAll('[data-home], [data-handle]')) b.disabled = !!entry.parseError || entry.readOnly;
    for (const field of el.querySelectorAll('[data-key]')) {
      field.value = this.valueOf(field);
      field.disabled = !!entry.parseError || entry.readOnly;
    }
    el.classList.toggle('broken', !!entry.parseError);
    this.markHandle(this.handled);
    this.onShow?.(); // another part, or it changed
  };

  isRow = (row, other) => !!other && row.attr === other.attr && JSON.stringify(row.path) === JSON.stringify(other.path);

  /** The row that has the handle in 3D ({ path, attr }), or null. */
  markHandle(row) {
    this.handled = row;
    for (const b of this.el.querySelectorAll('[data-handle]')) b.setAttribute('aria-pressed', this.isRow(this.rows[b.dataset.handle], row));
  }

  /** Numbers that aren't in the code yet: the handle is being dragged. */
  preview(row, values) {
    for (const field of this.el.querySelectorAll('[data-key]')) {
      const { row: its, i } = this.rowOf(field);
      if (this.isRow(its, row)) field.value = numberText(its.kind, values[i]);
    }
  }

  rowHtml(r) {
    const id = this.rows.push(r) - 1;
    const label = esc(r.label || 'Inertia');
    if (r.select) {
      return `<label class="param dropdown"><span>${label}</span><select data-key="${id}:0">${r.options.map((o) => `<option value="${esc(o)}"${r.select === 'parent' ? ` data-color="${esc(this.colors?.get(o) || '')}"` : ''}>${esc(o || r.none || 'no joint')}</option>`).join('')}</select></label>`;
    }
    const names = r.names || r.attrs;
    return `<div class="param"><span>${esc(r.label)}</span>${names.map((n, i) => `<input type="text" spellcheck="false" autocomplete="off" data-key="${id}:${i}" title="${n}" aria-label="${label} ${n}" placeholder="${r.placeholder ?? (names.length > 1 && r.attrs ? n.replace(/^soft_|_limit$/g, '') : r.text ? '' : '–')}" />`).join('')}<i>${unitOf(r.kind).name}</i>${r.path.at(-1).tag === 'origin' && has('edit tab.handles') ? handleButton(id, r) : ''}</div>`;
  }

  /** The row and which of its numbers a field is for. */
  rowOf(field) {
    const [id, i] = field.dataset.key.split(':').map(Number);
    return { row: this.rows[id], i };
  }

  /** The three numbers of a vector, as written in the code. */
  parts(row) {
    const parts = (this.editor.attributes(row.path)?.[row.attr] || '').trim().split(/\s+/);
    if (parts.length === 3) return parts;
    return row.attr === 'scale' && Number(parts[0]) ? [parts[0], parts[0], parts[0]] : row.defaults.map(String);
  }

  /** Its number as written in the code. */
  rawOf(field) {
    const { row, i } = this.rowOf(field);
    return row.attr ? this.parts(row)[i] : this.editor.attributes(row.path)?.[row.attrs[i]] ?? '';
  }

  valueOf(field) {
    const { row } = this.rowOf(field);
    if (row.select) return row.value;
    const raw = this.rawOf(field);
    return row.kind ? numberText(row.kind, raw) : raw; // with the decimals that were chosen
  }

  commit(field) {
    if (!field.dataset.key || !this.el.contains(field)) return; // taken away while it was being edited: done already
    const text = field.value.trim();
    if (text === this.valueOf(field)) return;
    this.link = this.linkOf(field);
    const { row, i } = this.rowOf(field);
    if (row.select === 'type') return this.setType(text);
    if (row.select === 'parent') return this.onAttach(this.link, text);
    if (row.select === 'material') return this.onMaterial(this.link, row.index, esc(text));
    const joint = this.entry.model.parentJoint.get(this.link);
    if (row.select === 'mimic') return this.onEdit([{ path: [{ tag: 'joint', name: joint }, { tag: 'mimic' }], attrs: text ? { joint: esc(text) } : null }]);

    let value = text;
    if (!row.text && text) {
      let problem = '';
      try {
        const n = parsed(row.kind, text);
        problem = n < row.min ? "This can't be below 0." : n <= row.above ? 'This has to be above 0.' : '';
        value = standard(row.kind, text);
      } catch (err) {
        problem = err.message;
      }
      if (problem) {
        this.refresh();
        return this.toast(problem, true);
      }
    }
    if (!text && (row.attr || row.required)) {
      this.refresh();
      return this.toast("This can't be empty, so it's back to what it was.", true);
    }
    if (value === this.rawOf(field)) return this.refresh(); // a sum that comes to what it was
    if (row.newMass) return this.setMass(this.link, Number(value));
    if (row.attr) {
      const parts = this.parts(row);
      parts[i] = value;
      return this.onEdit([{ path: row.path, attrs: { [row.attr]: parts.join(' ') } }]);
    }
    this.onEdit([{ path: row.path, attrs: { [row.attrs[i]]: text ? esc(value) : null } }]);
  }

  /** A link's mass. A first one comes with the center and inertia of a box around the part. */
  setMass(link, mass) {
    const inertial = [{ tag: 'link', name: link }, { tag: 'inertial' }];
    if (this.entry.model.links.get(link).inertial) return this.onEdit([{ path: [...inertial, { tag: 'mass' }], attrs: { value: String(mass) } }]);
    const box = boxInertia(this.entry.view, link, mass) || { xyz: [0, 0, 0], ixx: 1e-6, iyy: 1e-6, izz: 1e-6 };
    const inertia = (v) => String(+v.toPrecision(4));
    this.onEdit([{ path: inertial, attrs: {}, children: [
      `<origin xyz="${box.xyz.map((v) => tidy(v, 6)).join(' ')}" rpy="0 0 0"/>`,
      `<mass value="${mass}"/>`,
      `<inertia ixx="${inertia(box.ixx)}" ixy="0" ixz="0" iyy="${inertia(box.iyy)}" iyz="0" izz="${inertia(box.izz)}"/>`,
    ] }], 'Its inertia is an estimate, as for a solid box of its size. Put in the real one if you have it.');
  }

  /** Another joint type, with the limits it needs. */
  setType(type) {
    const joint = this.entry.model.joints.get(this.entry.model.parentJoint.get(this.link));
    const path = [{ tag: 'joint', name: joint.name }];
    const limit = this.editor.attributes([...path, { tag: 'limit' }]);
    const safety = this.editor.attributes([...path, { tag: 'safety_controller' }]);
    // Radians aren't meters: limits of the other kind can't stay.
    const otherUnit = MOVABLE_TYPES.has(type) && MOVABLE_TYPES.has(joint.type) && (type === 'prismatic') !== (joint.type === 'prismatic');
    const edits = [{ path, attrs: { type } }];
    const attrs = {};
    let message = '';
    if (hasLimits(type) && (otherUnit || limit?.lower === undefined || limit?.upper === undefined)) {
      [attrs.lower, attrs.upper] = type === 'prismatic' ? ['0', '0.1'] : ['-1.5708', '1.5708'];
      for (const a of ['effort', 'velocity']) if (limit?.[a] === undefined) attrs[a] = '1';
      message = `${joint.name} is ${type} now, with limits to start from: ${type === 'prismatic' ? `0 to ${lengthText(0.1)}` : `±${angleText(Math.PI / 2)}`}. Check them.`;
    } else if (otherUnit && limit) Object.assign(attrs, { lower: null, upper: null });
    if (Object.keys(attrs).length) edits.push({ path: [...path, { tag: 'limit' }], attrs });
    if (otherUnit && safety) {
      edits.push({ path: [...path, { tag: 'safety_controller' }], attrs: { soft_lower_limit: null, soft_upper_limit: null } });
      message += ' Its soft limits were removed.';
    }
    this.onEdit(edits, message);
  }
}
