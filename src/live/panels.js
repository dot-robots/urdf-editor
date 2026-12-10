import { renderForm } from '../app/form.js';
import { DISPLAY_TYPES } from './displays/index.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hz = (meter) => {
  const v = meter.hz;
  return v ? `${v < 10 ? v.toFixed(1) : Math.round(v)} Hz` : '';
};

const ICON = {
  eye: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
  eyeOff: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".45"/><path d="M2.5 13.5l11-11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  chev: '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  up: '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  down: '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/** Expandable list rows with an eye toggle, a title/subtitle, badges and a settings body. */
class RowList {
  constructor(el) {
    this.el = el;
    this.rows = new Map(); // id -> {row, head, body, expanded}
  }

  sync(items, idOf) {
    const ids = new Set(items.map(idOf));
    for (const [id, r] of this.rows) {
      if (!ids.has(id)) {
        r.row.remove();
        this.rows.delete(id);
      }
    }
    let prev = null;
    for (const item of items) {
      const id = idOf(item);
      let r = this.rows.get(id);
      if (!r) {
        const row = document.createElement('div');
        row.className = 'item-row';
        row.innerHTML = `<div class="item-head">
            <button class="eye" title="Show / hide"></button>
            <button class="item-main"><span class="item-title"></span><span class="item-sub"></span></button>
            <span class="item-badges"></span>
            <button class="chev" title="Settings">${ICON.chev}</button>
          </div><div class="item-body" hidden></div>`;
        r = { row, head: row.firstElementChild, body: row.lastElementChild, expanded: false, item };
        this.rows.set(id, r);
        this.bind(r, id);
      }
      r.item = item;
      // Keep list order, moving only rows that are out of place: moving a row takes the focus
      // out of a field being edited in it.
      const want = prev ? prev.nextSibling : this.el.firstChild;
      if (r.row !== want) this.el.insertBefore(r.row, want);
      prev = r.row;
    }
  }

  toggle(id, open) {
    const r = this.rows.get(id);
    if (!r) return;
    r.expanded = open ?? !r.expanded;
    r.row.classList.toggle('expanded', r.expanded);
    r.body.hidden = !r.expanded;
    if (r.expanded) this.renderBody(r);
  }
}

// ---------------------------------------------------------------------------------------------
export class RobotsPanel extends RowList {
  constructor(el, { robots, onActivate, onFocus, onEdit, onHide, onRemove, onReload, onSave, onDownload }) {
    super(el);
    this.robots = robots;
    this.cb = { onActivate, onFocus, onEdit, onHide, onRemove, onReload, onSave, onDownload };
  }

  /** Redraw a robot's open settings (changed from elsewhere). Not while one of its fields is being edited. */
  refreshBody(id) {
    const r = this.rows.get(id);
    if (r?.expanded && !r.body.contains(document.activeElement)) this.renderBody(r);
  }

  /** Scroll a robot's row into view (clicked in the 3D view). */
  reveal(id) {
    this.rows.get(id)?.row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  bind(r, id) {
    const e = () => this.robots.byId(id);
    r.head.querySelector('.eye').addEventListener('click', () => this.cb.onHide(e()));
    r.head.querySelector('.item-main').addEventListener('click', () => this.cb.onActivate(e()));
    r.head.querySelector('.item-main').addEventListener('dblclick', () => this.cb.onFocus(e()));
    r.head.querySelector('.chev').addEventListener('click', () => this.toggle(id));
  }

  render() {
    this.sync(this.robots.entries, (e) => e.id);
    for (const [id, r] of this.rows) this.renderHead(r, this.robots.byId(id));
    if (!this.robots.entries.length) {
      this.el.innerHTML = '<div class="list-empty">No robots in the scene.</div>';
      this.rows.clear();
    } else this.el.querySelector('.list-empty')?.remove();
  }

  renderHead(r, e) {
    const active = e.id === this.robots.activeId;
    r.row.classList.toggle('active', active);
    r.row.classList.toggle('is-hidden', !e.visible);
    const eye = r.head.querySelector('.eye');
    eye.innerHTML = e.visible ? ICON.eye : ICON.eyeOff;
    eye.title = e.visible ? 'Hide this robot (H over it in the 3D view)' : 'Show this robot';
    const hideBtn = r.body.querySelector('.hide-btn');
    if (hideBtn) hideBtn.textContent = e.visible ? 'Hide' : 'Show';
    r.head.querySelector('.item-title').innerHTML = `${esc(e.name || '(loading)')}${e.dirty ? ' <i class="dirty-dot" title="Unsaved changes">●</i>' : ''}`;
    const sub = e.source === 'path' ? e.path : e.local ? 'local files · not on the robot' : e.label || 'stored in the viewer';
    const subEl = r.head.querySelector('.item-sub');
    subEl.textContent = sub;
    subEl.title = sub;
    r.head.querySelector('.item-main').title = `${active ? 'Selected' : 'Click to select'} · double-click to zoom to it`;
    this.renderBadges(r, e);
  }

  renderBadges(r, e) {
    const b = [];
    if (e.loading) b.push(['muted', 'loading…']);
    if (e.loadError) b.push(['error', 'file error', e.loadError]);
    else if (e.parseError) b.push(['error', 'XML error', e.parseError.message]);
    const meshErr = e.view?.meshErrors.length || 0;
    if (meshErr) b.push(['warn', `${meshErr} mesh${meshErr > 1 ? 'es' : ''}`, 'Some meshes could not be loaded']);
    if (e.diskChanged) b.push(['warn', 'changed on disk', 'The file changed on disk while you had unsaved edits']);
    if (e.topics.joints) {
      if (this.robots.isLive(e)) b.push(['live', `live ${hz(e.jointRate)}`, `Joint states from ${e.topics.joints}`]);
      else if (!e.follow) b.push(['muted', 'paused', 'Not following live joint states']);
      else b.push(['muted', 'no data', `Waiting for ${e.topics.joints}`]);
    }
    if (e.topics.pose && e.poseRate.age < 2000 && !e.placedByTag) b.push(['live', `pose ${hz(e.poseRate)}`, `Pose of ${e.poseLinkUsed || 'the root link'} from ${e.topics.pose}`]);
    if (e.poseWarning && !e.placedByTag) b.push(['warn', 'pose frame', e.poseWarning]);
    const tag = this.robots.tagStatus(e);
    if (tag) b.push([tag.level, tag.text, tag.title]);
    const html = b.map(([k, t, title]) => `<span class="badge badge--${k}" title="${esc(title || t)}">${esc(t)}</span>`).join('');
    const el = r.head.querySelector('.item-badges');
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  /** Refresh rates (called ~1/s). */
  tick() {
    for (const [id, r] of this.rows) {
      const e = this.robots.byId(id);
      if (e) this.renderBadges(r, e);
    }
  }

  renderBody(r) {
    const e = this.robots.byId(r.item.id);
    if (!e) return;
    r.body.innerHTML = `<div class="robot-form"></div><div class="item-actions"></div>`;
    renderForm(
      r.body.firstElementChild,
      [
        { key: 'name', label: 'Name', type: 'text', help: 'Frames of this robot are called name/link.' },
        {
          key: 'poseLink',
          label: 'Place the robot by link',
          type: 'select',
          options: poseLinkOptions(e),
          help: 'The link that the position below and the pose topic describe. Any link works, whatever it is called.',
        },
        { key: 'xyz', label: 'Position in the world', type: 'vec3', unit: 'm' },
        { key: 'rpy', label: 'Rotation', type: 'angles3', unit: '°' },
        {
          key: 'joints',
          label: 'Joint states topic',
          type: 'topic',
          placeholder: 'e.g. dot_arm/joint_states',
          help: 'JSON like sensor_msgs/JointState: {"name": [...], "position": [...]}. While data arrives the sliders follow it.',
        },
        {
          key: 'pose',
          label: 'Pose topic',
          type: 'topic',
          placeholder: 'e.g. dot_rover/odom',
          help: 'Pose, PoseStamped, Odometry, TransformStamped or {"x", "y", "yaw"}. Moves the robot in the world (replaces the position above).',
        },
        { key: 'follow', label: 'Follow live joint states', type: 'checkbox' },
        { type: 'heading', label: 'AprilTag on the robot' },
        {
          key: 'tagId',
          label: 'Tag ID',
          type: 'text',
          placeholder: 'none',
          help: 'A tag the ceiling camera sees (AprilTags display) places the robot in Live, instead of the position and pose topic above. Leave empty for no tag.',
        },
        ...(e.tag.id === null
          ? []
          : [
              {
                key: 'tagLink',
                label: 'The tag is on link',
                type: 'select',
                options: tagLinkOptions(e),
              },
              { key: 'tagXyz', label: 'Tag position on that link', type: 'vec3', unit: 'm', help: 'Where the centre of the tag is, in the link\'s frame.' },
              {
                key: 'tagRpy',
                label: 'Tag rotation on that link',
                type: 'angles3',
                unit: '°',
                help: 'Tag axes: x to the right of the printed tag, y toward its top, z out of its face. All zero: face up along the link\'s z, top toward the link\'s +y (left). Yaw −90° turns its top to the front (+x). The tag is drawn on the robot so you can check it.',
              },
            ]),
      ],
      {
        name: e.name,
        poseLink: e.poseLink,
        xyz: e.pose.xyz,
        rpy: e.pose.rpy,
        joints: e.topics.joints,
        pose: e.topics.pose,
        follow: e.follow,
        tagId: e.tag.id === null ? '' : String(e.tag.id),
        tagLink: e.tag.link,
        tagXyz: e.tag.xyz,
        tagRpy: e.tag.rpy,
      },
      (patch) => {
        if ('name' in patch) this.robots.configure(e, { name: patch.name });
        if ('poseLink' in patch) this.robots.configure(e, { poseLink: patch.poseLink });
        if ('xyz' in patch) this.robots.configure(e, { pose: { xyz: patch.xyz } });
        if ('rpy' in patch) this.robots.configure(e, { pose: { rpy: patch.rpy } });
        if ('joints' in patch) this.robots.configure(e, { topics: { joints: patch.joints } });
        if ('pose' in patch) this.robots.configure(e, { topics: { pose: patch.pose } });
        if ('follow' in patch) this.robots.configure(e, { follow: patch.follow });
        if ('tagId' in patch) {
          const v = patch.tagId === '' ? null : Number(patch.tagId);
          if (v === null || (Number.isInteger(v) && v >= 0)) {
            if (v === null) this.robots.configure(e, { tag: { id: null } });
            else this.robots.assignTag(v, e.id); // a tag is on one robot at a time
          }
          this.renderBody(r); // show / hide the tag's link and offset (and undo a bad ID)
        }
        if ('tagLink' in patch) this.robots.configure(e, { tag: { link: patch.tagLink } });
        if ('tagXyz' in patch) this.robots.configure(e, { tag: { xyz: patch.tagXyz } });
        if ('tagRpy' in patch) this.robots.configure(e, { tag: { rpy: patch.tagRpy } });
      },
    );
    const actions = r.body.lastElementChild;
    const btn = (label, fn, cls = '') => {
      const b = document.createElement('button');
      b.className = `btn small ${cls}`;
      b.textContent = label;
      b.addEventListener('click', fn);
      actions.appendChild(b);
      return b;
    };
    btn('Edit URDF', () => this.cb.onEdit(e), 'btn-primary');
    btn('Zoom to', () => this.cb.onFocus(e));
    if (e.source === 'path') btn('Reload file', () => this.cb.onReload(e));
    if (e.source === 'path' && !e.readOnly) btn('Save', () => this.cb.onSave(e));
    btn('Download', () => this.cb.onDownload(e));
    const sp = document.createElement('div');
    sp.className = 'spacer';
    actions.appendChild(sp);
    btn(e.visible ? 'Hide' : 'Show', () => this.cb.onHide(e), 'hide-btn').title = 'Stop showing it, but keep it in the list';
    btn('Remove', () => this.cb.onRemove(e), 'danger');
  }
}

function poseLinkOptions(e) {
  const links = e.model ? [...e.model.links.keys()] : [];
  const root = e.model?.roots[0] || 'root link';
  const opts = [['', `Auto: child_frame_id, else the root (${root})`], ...links.map((l) => [l, l === root ? `${l} (root)` : l])];
  if (e.poseLink && !links.includes(e.poseLink)) opts.push([e.poseLink, `${e.poseLink} (not in the URDF)`]);
  return opts;
}

function tagLinkOptions(e) {
  const links = e.model ? [...e.model.links.keys()] : [];
  const root = e.model?.roots[0] || 'root link';
  const opts = [['', `${root} (root)`], ...links.filter((l) => l !== root).map((l) => [l, l])];
  if (e.tag.link && !links.includes(e.tag.link)) opts.push([e.tag.link, `${e.tag.link} (not in the URDF)`]);
  return opts;
}

// ---------------------------------------------------------------------------------------------
export class DisplaysPanel extends RowList {
  constructor(el, menuEl, { displays, onAdd, onOpenTags }) {
    super(el);
    this.displays = displays;
    this.onAdd = onAdd;
    this.onOpenTags = onOpenTags;
    for (const T of DISPLAY_TYPES) {
      const b = document.createElement('button');
      b.innerHTML = `<strong>${esc(T.label)}</strong><small>${esc(T.description)}</small>`;
      b.addEventListener('click', () => {
        const d = this.onAdd(T.type);
        if (d) {
          this.render();
          this.toggle(d.id, true);
          this.rows.get(d.id)?.row.scrollIntoView({ block: 'nearest' });
        }
      });
      menuEl.appendChild(b);
    }
  }

  /** Redraw a display's open settings (changed from elsewhere: a card resized). Not while one of its fields is being edited. */
  refreshBody(id) {
    const r = this.rows.get(id);
    if (r?.expanded && !r.body.contains(document.activeElement)) this.renderBody(r);
  }

  bind(r, id) {
    const d = () => this.displays.items.find((x) => x.id === id);
    r.head.querySelector('.eye').addEventListener('click', () => this.displays.update(d(), { visible: !d().cfg.visible }));
    r.head.querySelector('.item-main').addEventListener('click', () => this.toggle(id));
    r.head.querySelector('.chev').addEventListener('click', () => this.toggle(id));
  }

  render() {
    this.sync(this.displays.items, (d) => d.id);
    for (const [, r] of this.rows) this.renderHead(r, r.item);
    if (!this.displays.items.length) {
      this.el.innerHTML = '<div class="list-empty">No displays yet. Add one to show lidar scans, point clouds, maps, camera images, trails…</div>';
      this.rows.clear();
    } else this.el.querySelector('.list-empty')?.remove();
  }

  renderHead(r, d) {
    const T = d.constructor;
    r.row.classList.toggle('is-hidden', !d.cfg.visible);
    r.row.dataset.type = T.type;
    const eye = r.head.querySelector('.eye');
    eye.innerHTML = d.cfg.visible ? ICON.eye : ICON.eyeOff;
    r.head.querySelector('.item-title').textContent = d.cfg.name || T.label;
    const sub = d.subtitle?.() || (T.needsTopic ? d.cfg.topic || 'no topic' : d.cfg.frame || 'no frame');
    r.head.querySelector('.item-sub').textContent = d.cfg.name ? `${T.label} · ${sub}` : sub;
    this.renderStatus(r, d);
  }

  renderStatus(r, d) {
    const s = d.status();
    const html = `<span class="status-dot status-dot--${s.level}"></span><span class="status-text">${esc(s.text)}</span>`;
    const el = r.head.querySelector('.item-badges');
    if (el.innerHTML !== html) el.innerHTML = html;
    el.title = s.text;
  }

  tick() {
    for (const [, r] of this.rows) this.renderStatus(r, r.item);
  }

  renderBody(r) {
    const d = r.item;
    const T = d.constructor;
    r.body.innerHTML = `<div class="display-form"></div><div class="display-extra"></div><div class="item-actions"></div>`;
    renderForm(r.body.firstElementChild, [{ key: 'name', label: 'Name', type: 'text', placeholder: T.label }, ...T.fields], d.cfg, (patch) => {
      this.displays.update(d, patch);
      this.renderHead(r, d);
    });
    const extra = r.body.querySelector('.display-extra');
    if (T.type === 'apriltags') {
      // Its tags and Spotter's tag settings: the AprilTags tab, where there's room for them.
      extra.innerHTML = '<p class="field-help">The tags, which robot each is on, and Spotter\'s tag settings: <button class="linkish" type="button">the AprilTags tab</button>.</p>';
      extra.querySelector('button').addEventListener('click', () => this.onOpenTags?.());
    } else if (d.renderSettings) d.renderSettings(extra); // e.g. the camera's lens
    else extra.remove();
    const actions = r.body.lastElementChild;
    const btn = (html, title, fn, cls = '') => {
      const b = document.createElement('button');
      b.className = `btn small ${cls}`;
      b.innerHTML = html;
      b.title = title;
      b.addEventListener('click', fn);
      actions.appendChild(b);
    };
    btn(ICON.up, 'Move up', () => this.displays.move(d, -1));
    btn(ICON.down, 'Move down', () => this.displays.move(d, 1));
    if (d.clear) btn('Clear', 'Forget the data received so far', () => d.clear());
    const sp = document.createElement('div');
    sp.className = 'spacer';
    actions.appendChild(sp);
    btn('Remove', 'Remove this display', () => this.displays.remove(d), 'danger');
  }
}
