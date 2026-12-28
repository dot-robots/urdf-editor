// The TF tree tab: every link's frame under the one it's attached to, with the joint between them.
// Drag a link onto another to attach it there, or to the left to move it out of the ones it's in.
import { glideTo } from '../app/glide.js';
import { esc } from '../app/dom.js';

export class TfTree {
  /** onHover(link|null), onReveal('link'|'joint', name), onAttach(link, parent), canDrag(): may it be changed now? */
  constructor(el, { onHover, onReveal, onAttach, canDrag }) {
    this.el = el;
    this.onHover = onHover;
    this.onAttach = onAttach;
    this.rows = new Map(); // link name -> its row
    this.drag = null; // { link, x, y, label, target }: label once it's really being dragged
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-kind]');
      if (b) onReveal(b.dataset.kind, b.dataset.name);
    });
    el.addEventListener('pointerover', (e) => !this.drag?.label && onHover(e.target.closest('.tf-row')?.dataset.link ?? null));
    el.addEventListener('pointerleave', () => !this.drag?.label && onHover(null));

    el.addEventListener('pointerdown', (e) => {
      const row = e.target.closest('.tf-row');
      // A finger scrolls the tree, except on the grip.
      if (!row || !canDrag() || e.button !== 0 || (e.pointerType === 'touch' && !e.target.closest('.tf-grip'))) return;
      this.drag = { link: row.dataset.link, x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointermove', (e) => this.moveDrag(e));
    el.addEventListener('pointerup', () => {
      const { link, target } = this.drag || {};
      this.endDrag();
      if (target) this.onAttach(link, target);
    });
    el.addEventListener('pointercancel', () => this.endDrag());
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.endDrag());
  }

  moveDrag(e) {
    const d = this.drag;
    if (!d) return;
    if (!d.label) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      this.el.setPointerCapture(e.pointerId); // and the click that follows is the tree's, not a link's
      this.el.classList.add('dragging');
      // It can't go on itself or on what hangs from it.
      this.rows.get(d.link).closest('li').classList.add('tf-moving');
      d.label = Object.assign(document.createElement('div'), { className: 'tf-drag-label', textContent: d.link });
      document.body.append(d.label);
    }
    d.label.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 8}px)`;
    const box = this.el.getBoundingClientRect();
    if (e.clientY < box.top + 24) this.el.scrollTop -= 10;
    else if (e.clientY > box.bottom - 24) this.el.scrollTop += 10;

    const over = this.targetAt(e.clientX, e.clientY);
    const target = over === this.parents.get(d.link) ? null : over; // it's there already
    if (target === d.target) return;
    d.label.textContent = target ? `${d.link} → ${target}` : d.link;
    this.rows.get(d.target)?.classList.remove('drop');
    this.rows.get(target)?.classList.add('drop');
    d.target = target;
    this.onHover(target);
  }

  /** The link that a drop here attaches to: the one on this line, or one it's in when the pointer is left of it. */
  targetAt(x, y) {
    const box = this.el.getBoundingClientRect();
    if (x < box.left - 24 || x > box.right || y < box.top || y > box.bottom) return null;
    const left = (link) => this.rows.get(link).getBoundingClientRect().left;
    const rows = [...this.rows.values()];
    const row = rows.find((r) => y < r.getBoundingClientRect().bottom) || rows.at(-1);
    const { link: moving, x: from } = this.drag;
    let link = row.dataset.link;
    if (row.closest('.tf-moving')) { // still on its own lines: out by as far as it was dragged to the left
      const at = left(moving) + Math.min(0, x - from);
      link = this.parents.get(moving);
      while (this.parents.has(link) && at < left(link) + 6) link = this.parents.get(link);
    } else while (this.parents.has(link) && x < left(link)) link = this.parents.get(link);
    return link ?? null;
  }

  endDrag() {
    if (this.drag?.label) {
      this.drag.label.remove();
      this.el.classList.remove('dragging');
      this.el.querySelector('.tf-moving')?.classList.remove('tf-moving');
      this.rows.get(this.drag.target)?.classList.remove('drop');
      this.onHover(null);
    }
    this.drag = null;
  }

  /** @param colors Map of link name -> CSS color, or null */
  build(model, colors) {
    this.endDrag();
    this.parents = new Map([...(model?.joints.values() || [])].map((j) => [j.child, j.parent]));
    const node = (name, joint) => {
      const color = colors?.get(name);
      const children = (model.childJoints.get(name) || []).map((j) => model.joints.get(j));
      // The only root has nothing it could go on.
      const grip = joint || model.roots.length > 1 ? '<span class="tf-grip editor-only" title="Drag onto another link to attach it there">⠿</span>' : '';
      return `<li>
        <div class="tf-row" data-link="${esc(name)}">
          ${grip}
          ${color ? `<span class="tf-color" style="background: ${color}"></span>` : ''}
          <button class="tf-link" data-kind="link" data-name="${esc(name)}" data-find="link" title="${esc(name)}: click to select it">${esc(name)}</button>
          ${joint ? `<button class="tf-joint" data-kind="joint" data-name="${esc(joint.name)}" data-find="joint" title="${esc(joint.name)} (${joint.type}): click to select it">${esc(joint.name)} · ${joint.type}</button>` : ''}
        </div>
        ${children.length ? `<ul>${children.map((j) => node(j.child, j)).join('')}</ul>` : ''}
      </li>`;
    };
    const scroll = this.el.scrollTop;
    this.el.innerHTML = model?.roots.length
      ? `<ul>${model.roots.map((r) => node(r)).join('')}</ul>`
      : '<div class="joint-empty">No links to show yet.</div>';
    this.el.scrollTop = scroll;
    this.rows = new Map([...this.el.querySelectorAll('.tf-row')].map((row) => [row.dataset.link, row]));
  }

  /** Mark the link that's pointed at in 3D. */
  setHot(name) {
    const row = this.rows.get(name);
    if (row === this.hot) return;
    this.hot?.classList.remove('hot');
    this.hot = row;
    row?.classList.add('hot');
  }

  scrollTo(name) {
    const row = this.rows.get(name);
    if (row) glideTo(row);
  }
}
