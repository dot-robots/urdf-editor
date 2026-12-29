// 3D files opened without a URDF: they get one of their own, so everything here works on them.
import { esc } from './dom.js';
import { isMesh, meshNames } from './package-files.js';

const base = (path) => path.split('/').pop();

/** A URDF with a part for each 3D file, all at the origin, or null without any. */
export function meshRobot(entries) {
  const taken = new Set();
  const unique = (name) => {
    let it = name;
    for (let n = 2; taken.has(it); n++) it = `${name}_${n}`;
    taken.add(it);
    return esc(it);
  };
  const meshes = entries.filter((x) => isMesh(x.path));
  if (!meshes.length) return null;
  const nameOf = (path) => base(path).replace(/\.\w+$/, '');
  const one = meshes.length === 1;
  const robot = one ? nameOf(meshes[0].path) : 'meshes';
  const root = one ? null : unique('base');
  const parts = meshes.map(({ path }) => {
    const link = unique(nameOf(path));
    const joint = root && `  <joint name="${link}_joint" type="fixed">\n    <parent link="${root}"/>\n    <child link="${link}"/>\n  </joint>\n`;
    return `  <link name="${link}">\n    <visual>\n      <geometry>\n        <mesh filename="${esc(path)}"/>\n      </geometry>\n    </visual>\n  </link>\n${joint || ''}`;
  });
  return `<?xml version="1.0"?>\n<robot name="${esc(robot)}">\n${root ? `  <link name="${root}"/>\n` : ''}${parts.join('')}</robot>\n`;
}

/** Are these the files of a robot that's open: does it use one of them? */
export function usesSome(model, entries) {
  const used = new Set(meshNames(model).map(base));
  return entries.some((x) => used.has(base(x.path)));
}
