// The Edit tab: a form for one part, its joint and its link, that writes in the code. It follows what the cursor in
// the code is on, which is also what was clicked in 3D or in the TF tree.
import { MOVABLE_TYPES, boxInertia } from '../../vendor/3dview/engine.js';
import { esc } from '../app/dom.js';

const TYPES = ['revolute', 'continuous', 'prismatic', 'fixed', 'floating', 'planar'];
const DEG = Math.PI / 180;
const tidy = (v, digits) => String(+v.toFixed(digits) || 0);
const hasLimits = (type) => type === 'revolute' || type === 'prismatic';

/**
 * What can be edited about a link and the joint that holds it. A row is one or more numbers of an element:
 * { label, unit, angle, path, attr, defaults: [x, y, z] } for a vector, or { attrs: [..] } for one attribute each.
 */
function sections(model, link, editor, degrees, materials) {
  const out = [];
  const angle = { unit: degrees ? '°' : 'rad', angle: degrees };
  const origin = (path) => [
    { label: 'Position', unit: 'm', path: [...path, { tag: 'origin' }], attr: 'xyz', defaults: [0, 0, 0], names: ['x', 'y', 'z'] },
    { label: 'Rotation', ...angle, path: [...path, { tag: 'origin' }], attr: 'rpy', defaults: [0, 0, 0], names: ['roll', 'pitch', 'yaw'] },
  ];
  const joint = model.joints.get(model.parentJoint.get(link));
  if (joint) {
    const path = [{ tag: 'joint', name: joint.name }];
    const { type } = joint;
    const own = type === 'prismatic' ? { unit: 'm' } : angle;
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
        { label: 'Max effort', unit: type === 'prismatic' ? 'N' : 'N·m', path: at('limit'), attrs: ['effort'], min: 0 },
        { label: 'Max speed', unit: type === 'prismatic' ? 'm/s' : 'rad/s', path: at('limit'), attrs: ['velocity'], min: 0 },
        { label: 'Damping', path: at('dynamics'), attrs: ['damping'], min: 0 },
        { label: 'Friction', path: at('dynamics'), attrs: ['friction'], min: 0 },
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
    { label: 'Mass', unit: 'kg', path: [...inertial, { tag: 'mass' }], attrs: ['value'], min: 0, required: true },
    ...origin(inertial).map((r) => ({ ...r, label: r.unit === 'm' ? 'Centre of mass' : 'Inertia axes' })),
    { label: 'Inertia', unit: 'kg·m²', path: [...inertial, { tag: 'inertia' }], attrs: ['ixx', 'iyy', 'izz'], required: true },
    { label: '', unit: 'kg·m²', path: [...inertial, { tag: 'inertia' }], attrs: ['ixy', 'ixz', 'iyz'], required: true },
  ] : [{ label: 'Mass', unit: 'kg', newMass: true, path: [...inertial, { tag: 'mass' }], attrs: ['value'], above: 0, required: true, placeholder: 'none' }] });

  for (const [tag, shapes] of [['visual', data.visuals], ['collision', data.collisions]]) {
    shapes.forEach(({ geometry }, index) => {
      const el = [...path, { tag, index }];
      const shape = [...el, { tag: 'geometry' }, { tag: geometry?.type }];
      const size = { path: shape, unit: 'm', above: 0, required: true };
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
      out.push({ title: `${tag === 'visual' ? 'Visual' : 'Collision'}${shapes.length > 1 ? ` ${index + 1}` : ''}${geometry ? ` · ${geometry.type}` : ''}`, path: el, rows: [
        ...(rows[geometry?.type] || []),
        ...(tag === 'visual' ? [{ label: 'Material', select: 'material', path: [...el, { tag: 'material' }], attrs: ['name'], index, value: materials.find((m) => m.link === link && m.index === index)?.name || '', options: ['', ...new Set(materials.map((m) => m.name).filter(Boolean))], none: 'none' }] : []),
        ...origin(el),
      ] });
    });
  }
  return out;
}

export class ParamsPanel {
  /** onPick(link), onReveal(path, attr, part): show that place in the code, onAttach(link, parent), onEdit(edits, message): edits as for editor.edit, onMaterial(link, index, name), onHome(joint) */
  constructor(el, partEl, { editor, settings, toast, onPick, onReveal, onAttach, onEdit, onMaterial, onHome }) {
    Object.assign(this, { el, partEl, editor, settings, toast, onAttach, onEdit, onMaterial });
    this.link = null; // the part it's on, also when all are shown
    this.closed = new Set(); // when all are shown: the parts folded up
    partEl.addEventListener('change', () => onPick(partEl.value));
    el.addEventListener('change', (e) => this.commit(e.target));
    el.addEventListener('click', (e) => e.target.closest('[data-home]') && onHome(e.target.closest('[data-home]').dataset.home));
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

  /** @param colors Map of link name -> CSS colour, or null */
  show(entry, colors) {
    this.entry = entry;
    this.colors = colors;
    this.refresh();
  }

  refresh() {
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
    partEl.innerHTML = `<option value="">All parts</option>${[...model.links.keys()].map((l) => `<option value="${esc(l)}">${esc(l)}${jointOf(l) ? ` · ${esc(jointOf(l))}` : ''}</option>`).join('')}`;
    partEl.value = editAll ? '' : this.link;
    const colorOf = (l) => this.colors?.get(l) || '';
    partEl.classList.toggle('in-part-color', !editAll && !!colorOf(this.link));
    partEl.style.setProperty('--part', editAll ? '' : colorOf(this.link));

    this.rows = [];
    this.sections = [];
    const materials = this.editor.materials();
    const partHtml = (link) => sections(model, link, this.editor, this.settings.degrees, materials).map((s) => `<section data-section="${this.sections.push(s) - 1}">
      <h4>${s.kind ? `<span>${s.kind}</span> ` : ''}${esc(s.title)}</h4>
      ${s.rows.map((r) => this.rowHtml(r)).join('')}
      ${s.home ? `<button type="button" class="btn small" data-home="${esc(s.title)}" title="Where this joint is now becomes its 0. Its limits move along.">Make this position 0</button>` : ''}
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
    for (const b of el.querySelectorAll('[data-home]')) b.disabled = !!entry.parseError || entry.readOnly;
    for (const field of el.querySelectorAll('[data-key]')) {
      field.value = this.valueOf(field);
      field.disabled = !!entry.parseError || entry.readOnly;
    }
    el.classList.toggle('broken', !!entry.parseError);
  }

  rowHtml(r) {
    const id = this.rows.push(r) - 1;
    const label = esc(r.label || 'Inertia');
    if (r.select) {
      return `<label class="param"><span>${label}</span><select data-key="${id}:0">${r.options.map((o) => `<option value="${esc(o)}">${esc(o || r.none || 'no joint')}</option>`).join('')}</select></label>`;
    }
    const names = r.names || r.attrs;
    return `<div class="param"><span>${esc(r.label)}</span>${names.map((n, i) => `<input type="text" ${r.text ? '' : 'inputmode="decimal"'} spellcheck="false" autocomplete="off" data-key="${id}:${i}" title="${n}" aria-label="${label} ${n}" placeholder="${r.placeholder ?? (names.length > 1 && r.attrs ? n.replace(/^soft_|_limit$/g, '') : r.text ? '' : '–')}" />`).join('')}<i>${r.unit || ''}</i></div>`;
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

  valueOf(field) {
    const { row, i } = this.rowOf(field);
    if (row.select) return row.value;
    const raw = row.attr ? this.parts(row)[i] : this.editor.attributes(row.path)?.[row.attrs[i]] ?? '';
    return row.angle && raw !== '' && Number.isFinite(Number(raw)) ? tidy(Number(raw) / DEG, 4) : raw;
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
      const n = Number(text.replace(',', '.'));
      const problem = !Number.isFinite(n) ? `"${text}" isn't a number.` : n < row.min ? "This can't be below 0." : n <= row.above ? 'This has to be above 0.' : '';
      if (problem) {
        this.refresh();
        return this.toast(problem, true);
      }
      value = row.angle ? tidy(n * DEG, 6) : String(n);
    }
    if (!text && (row.attr || row.required)) return this.refresh(); // can't be left out
    if (row.newMass) return this.setMass(this.link, Number(value));
    if (row.attr) {
      const parts = this.parts(row);
      parts[i] = value;
      return this.onEdit([{ path: row.path, attrs: { [row.attr]: parts.join(' ') } }]);
    }
    this.onEdit([{ path: row.path, attrs: { [row.attrs[i]]: text ? esc(value) : null } }]);
  }

  /** A link's mass. A first one comes with the centre and inertia of a box around the part. */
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
    // Radians aren't metres: limits of the other kind can't stay.
    const otherUnit = MOVABLE_TYPES.has(type) && MOVABLE_TYPES.has(joint.type) && (type === 'prismatic') !== (joint.type === 'prismatic');
    const edits = [{ path, attrs: { type } }];
    const attrs = {};
    let message = '';
    if (hasLimits(type) && (otherUnit || limit?.lower === undefined || limit?.upper === undefined)) {
      [attrs.lower, attrs.upper] = type === 'prismatic' ? ['0', '0.1'] : ['-1.5708', '1.5708'];
      for (const a of ['effort', 'velocity']) if (limit?.[a] === undefined) attrs[a] = '1';
      message = `${joint.name} is ${type} now, with limits to start from: ${type === 'prismatic' ? '0 to 0.1 m' : '±90°'}. Check them.`;
    } else if (otherUnit && limit) Object.assign(attrs, { lower: null, upper: null });
    if (Object.keys(attrs).length) edits.push({ path: [...path, { tag: 'limit' }], attrs });
    if (otherUnit && safety) {
      edits.push({ path: [...path, { tag: 'safety_controller' }], attrs: { soft_lower_limit: null, soft_upper_limit: null } });
      message += ' Its soft limits were removed.';
    }
    this.onEdit(edits, message);
  }
}
