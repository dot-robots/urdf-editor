// The lists that open from a <select> inside a .dropdown label, instead of the browser's own. The <select> itself stays:
// it has the value, the focus and the change event. It gets no clicks (base.css), so the browser never opens its list, on phones too.

const pop = Object.assign(document.createElement('div'), { className: 'menu-pop dropdown-list', tabIndex: -1 });
pop.setAttribute('role', 'listbox');
let select = null; // the one it's open for
let typed = '';
let typedAt = 0;

const items = () => [...pop.children];
const current = () => items().findIndex((o) => o.classList.contains('active'));

function light(i) {
  const all = items();
  const at = Math.max(0, Math.min(all.length - 1, i));
  all.forEach((o, n) => o.classList.toggle('active', n === at));
  pop.setAttribute('aria-activedescendant', all[at].id);
  all[at].scrollIntoView({ block: 'nearest' });
}

function close(focus = true) {
  if (!select) return;
  const was = select;
  select = null;
  pop.remove();
  was.removeAttribute('aria-expanded');
  if (focus) was.focus({ preventScroll: true });
}

function choose(i) {
  const was = select;
  close();
  if (was.selectedIndex === i) return;
  was.selectedIndex = i;
  was.dispatchEvent(new Event('change', { bubbles: true }));
}

function open(of) {
  if (of.disabled || !of.options.length) return;
  select = of;
  pop.replaceChildren(...[...of.options].map((o, i) => {
    const el = Object.assign(document.createElement('div'), { id: `dropdown-${i}` });
    el.setAttribute('role', 'option');
    el.setAttribute('aria-selected', o.selected);
    if (o.dataset.color) {
      el.classList.add('in-part-color');
      el.style.setProperty('--part', o.dataset.color);
    }
    el.append(Object.assign(document.createElement('span'), { textContent: o.dataset.name || o.text }));
    if (o.dataset.note) el.append(Object.assign(document.createElement('small'), { textContent: o.dataset.note }));
    return el;
  }));
  pop.setAttribute('aria-label', of.getAttribute('aria-label') || of.closest('label').textContent.trim());
  of.setAttribute('aria-expanded', 'true');
  document.body.append(pop);
  const r = of.getBoundingClientRect();
  const [below, above] = [innerHeight - r.bottom - 12, r.top - 12];
  const down = pop.scrollHeight <= below || below >= above;
  Object.assign(pop.style, {
    left: `${r.left}px`, width: `${r.width}px`, maxHeight: `${Math.min(420, down ? below : above)}px`,
    top: down ? `${r.bottom + 4}px` : 'auto', bottom: down ? 'auto' : `${innerHeight - r.top + 4}px`,
  });
  pop.focus({ preventScroll: true });
  light(of.selectedIndex);
}

/** Every .dropdown inside `root`, also those made later. */
export function setupDropdowns(root) {
  root.addEventListener('click', (e) => {
    const of = e.target.closest('.dropdown')?.querySelector('select');
    if (!of) return;
    e.preventDefault(); // a label would go to the <select>
    if (select === of) close();
    else open(of);
  });
  root.addEventListener('keydown', (e) => {
    if (!e.target.matches('.dropdown select') || !['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    open(e.target);
  });
}

pop.addEventListener('pointermove', (e) => {
  const o = e.target.closest('[role=option]');
  if (o && !o.classList.contains('active')) light(items().indexOf(o));
});
pop.addEventListener('click', (e) => {
  const o = e.target.closest('[role=option]');
  if (o) choose(items().indexOf(o));
});
pop.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  e.stopPropagation(); // letters are shortcuts elsewhere
  const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8, Home: -Infinity, End: Infinity }[e.key];
  if (step) light(current() + step);
  else if (e.key === 'Enter' || (e.key === ' ' && Date.now() - typedAt > 700)) choose(current());
  else if (e.key === 'Escape' || e.key === 'Tab') close();
  else if (e.key.length === 1) {
    typed = (Date.now() - typedAt > 700 ? '' : typed) + e.key.toLowerCase();
    typedAt = Date.now();
    const names = items().map((o) => o.textContent.toLowerCase());
    const found = names.findIndex((n) => n.startsWith(typed));
    const i = found >= 0 ? found : names.findIndex((n) => n.includes(typed));
    if (i >= 0) light(i);
  } else return;
  e.preventDefault();
});
document.addEventListener('pointerdown', (e) => {
  if (select && !pop.contains(e.target) && !select.closest('.dropdown').contains(e.target)) close(false);
}, true);
document.addEventListener('scroll', (e) => select && e.target.contains(select) && close(false), true); // it would stay behind
addEventListener('resize', () => close(false));
