// Drop-down menus and popovers, and buttons anywhere that name what they do: data-action="…".

/** data-action name -> what it does. Filled in by whoever owns the action. */
export const actions = {};

// Popovers in scrolling panels (Add display) are placed against the window: below the button if
// they fit, else on whichever side has more room, scrolling inside if they're still too tall.
function placeFloating(m) {
  const pop = m.querySelector('.menu-pop.float');
  if (!pop) return;
  const r = m.querySelector('.btn').getBoundingClientRect();
  const gap = 8, edge = 8;
  const below = innerHeight - r.bottom - gap - edge, above = r.top - gap - edge;
  pop.style.maxHeight = 'none';
  const down = pop.scrollHeight <= below || below >= above;
  Object.assign(pop.style, {
    left: `${r.left}px`,
    width: `${r.width}px`,
    maxHeight: `${Math.max(160, down ? below : above)}px`,
    top: down ? `${r.bottom + gap}px` : 'auto',
    bottom: down ? 'auto' : `${innerHeight - r.top + gap}px`,
  });
}

export function setupMenus() {
  const menus = [...document.querySelectorAll('.menu')];
  for (const m of menus) {
    m.querySelector('button').addEventListener('click', (e) => {
      e.stopPropagation();
      const open = !m.classList.contains('open');
      menus.forEach((x) => x.classList.remove('open'));
      m.classList.toggle('open', open);
      if (open) placeFloating(m);
    });
    // Clicks inside a popover (forms) shouldn't close it; menu items do.
    m.querySelector('.menu-pop').addEventListener('click', (e) => {
      if (!e.target.closest('button[role="menuitem"], #samplesMenu button, #addDisplayMenu button')) e.stopPropagation();
    });
  }
  const closeAll = () => menus.forEach((x) => x.classList.remove('open'));
  document.addEventListener('click', closeAll);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeAll());
  // A floating popover stays where it was put, so close it when what's under it scrolls away.
  document.addEventListener('scroll', (e) => {
    if (!e.target.closest?.('.menu-pop')) menus.filter((m) => m.querySelector('.menu-pop.float')).forEach((m) => m.classList.remove('open'));
  }, true);
  addEventListener('resize', () => menus.filter((m) => m.classList.contains('open')).forEach(placeFloating));

  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (a && actions[a.dataset.action]) actions[a.dataset.action]();
  });
}
