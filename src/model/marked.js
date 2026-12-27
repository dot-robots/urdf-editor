// Which faces have a material: an outline around them in 3D for the one that's clicked in a list or in the code, and the
// other way round, what's on the face that's clicked (the Material tool).
import { plainMaterials } from '../../vendor/3dview/engine.js';
import { $, esc } from '../app/dom.js';
import { onPage } from '../app/pages.js';

/** materials and meshColors: the two lists of the Materials tab. onOpen(): show that tab */
export function setupMarked({ viewer, robots, materials, meshColors, onOpen }) {
  let marked = null; // { list, key }

  const draw = () => viewer.setMarked(marked ? marked.list.partsOf(marked.key) : null);
  /** key: of a row in that list, or null */
  function mark(list, key) {
    marked = key ? { list, key } : null;
    draw();
  }
  function clear() {
    const was = !!marked;
    if (was) mark(null, null);
    return was;
  }

  /** found: what MaterialPick in 3dview gives */
  function onPick(found) {
    const title = $('materialTitle');
    const about = $('materialAbout');
    clear();
    about.textContent = '';
    if (!found) return void (title.textContent = 'Click a face to see its material');
    const { link, index, material, robot } = found;
    const visual = robot.model.links.get(link)?.visuals[index];
    const filename = visual?.geometry?.type === 'mesh' && visual.geometry.filename;
    const value = filename && robot.meshLib.get(filename).value;
    const inFile = value && !visual.material?.recolored && (value.ownMaterials || (value.geometry?.hasColors && !visual.material?.color));
    const list = inFile ? meshColors : materials;
    const key = inFile ? meshColors.keyOf(filename, material) : robot !== robots.file && materials.keyAt(link, index);
    const { name, hex } = (key && list.lookOf(key)) || {};
    title.innerHTML = `${hex ? `<i style="background: ${hex}"></i>` : ''}<span>${esc(name || hex || (inFile ? 'A color on every corner' : 'No material'))}</span>`;
    const part = robot === robots.file ? '' : ` On ${link}.`;
    about.textContent = (inFile ? `In the 3D file ${filename.split('/').pop()}.` : key ? 'In the URDF.' : robot === robots.file ? 'This 3D file has none.' : 'The URDF gives it none, so it has the default gray.') + part;
    if (!key) return;
    onOpen();
    list.open(key);
    mark(list, key);
  }

  for (const type of ['rebuilt', 'meshes']) robots.addEventListener(type, () => marked && draw());
  for (const type of ['active', 'file']) robots.addEventListener(type, clear);
  onPage(clear);
  $('tabs').addEventListener('click', clear);
  return { mark, clear, onPick };
}

/** The meshes under `root` and their materials: [{ mesh, materials }], with only the materials that `test` lets through. */
export function partsIn(root, test) {
  const out = [];
  root?.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const some = plainMaterials(mesh).filter(test);
    if (some.length) out.push({ mesh, materials: new Set(some) });
  });
  return out;
}

/** A material's color as in its file, also while the parts have other colors (part colors, masses). */
export const ownHex = (m) => `#${(m.userData.baseLook?.color ?? m.color).getHexString()}`;

/** Which of a file's colors ({ name, hex }) a material is, or -1. Names can come twice, and be left out. */
export function indexOfColor(colors, { name, hex }) {
  for (const same of [(c) => c.name === name && c.hex === hex, (c) => name && c.name === name, (c) => c.hex === hex]) {
    const i = colors.findIndex(same);
    if (i >= 0) return i;
  }
  return -1;
}
