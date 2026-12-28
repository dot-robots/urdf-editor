// Right-click a part in the 3D view: a small menu to hide that shape, or open its file by itself.
import { esc } from '../app/dom.js';
import { has } from '../app/features.js';

/** The shape that was clicked: { filename, link, kind, index }, or null if it's a joint or nothing. filename: only of a mesh. pick: as from viewer.pick */
export function shapeAt(pick) {
  if (pick?.kind !== 'link') return null;
  let o = pick.object;
  while (o.parent && !o.parent.userData.pick) o = o.parent;
  const index = o.parent?.children.indexOf(o) ?? -1; // they're in the order of the URDF
  const { visuals, collisions } = pick.robot.model.links.get(pick.name);
  const geometry = (pick.collision ? collisions : visuals)[index]?.geometry;
  return geometry ? { filename: geometry.type === 'mesh' ? geometry.filename : null, link: pick.name, kind: pick.collision ? 'collision' : 'visual', index } : null;
}

/** onOpen(shape, robot), onIsolate(shape, robot), onHide(shape, robot) */
export function setupMeshMenu({ viewer, robots, onOpen, onIsolate, onHide }) {
  const canvas = viewer.renderer.domElement;
  const menu = document.createElement('div');
  menu.className = 'menu-pop mesh-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  document.body.append(menu);
  const close = () => (menu.hidden = true);

  // Not the contextmenu event: on Linux and Mac that comes before it's known if the mouse will be dragged, which moves the camera.
  let down = null;
  canvas.addEventListener('pointerdown', (e) => (down = e.button === 2 && e.buttons === 2 ? e : null), true);
  canvas.addEventListener('pointermove', (e) => down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) >= 4 && (down = null), true);
  canvas.addEventListener('pointerup', (e) => {
    if (!down || e.button !== 2) return;
    down = null;
    const pick = robots.file ? null : viewer.pick(e.clientX, e.clientY);
    const shape = shapeAt(pick);
    const canHide = has('tabs.check') && has('check tab.shapes');
    if (!shape) return;
    menu.innerHTML = `<button type="button" role="menuitem" data-isolate><strong>Isolate this ${shape.kind} shape</strong><small>Only this one, where it is. The rest hides, or goes faint</small></button>
      ${shape.filename ? `<button type="button" role="menuitem" data-open><strong>Open ${esc(shape.filename.split('/').pop())}</strong><small>Just this 3D file. Esc goes back</small></button>` : ''}
      ${canHide ? `<button type="button" role="menuitem" data-hide><strong>Hide this ${shape.kind} shape</strong><small>Of ${esc(shape.link)}. The URDF stays as it is</small></button>` : ''}`;
    for (const b of menu.children) {
      b.onclick = () => {
        close();
        ('open' in b.dataset ? onOpen : 'isolate' in b.dataset ? onIsolate : onHide)(shape, pick.robot);
      };
    }
    menu.hidden = false;
    menu.style.left = `${Math.max(8, Math.min(e.clientX, innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(e.clientY, innerHeight - menu.offsetHeight - 8))}px`;
    menu.firstElementChild.focus({ preventScroll: true });
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('pointerdown', (e) => !menu.contains(e.target) && close(), true);
  addEventListener('wheel', close, { capture: true, passive: true });
  addEventListener('resize', close);
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || menu.hidden) return;
    e.stopImmediatePropagation(); // only this
    close();
  }, true);
}
