// The names to suggest for a 3D file or texture in the code: those of the robot's own files, written the way the URDF does it.

const TYPES = { mesh: /\.(stl|dae|obj|glb|gltf)$/i, texture: /\.(png|jpe?g|tga|bmp|gif|webp)$/i };

const last = (name) => name.split('/').at(-1);
/** The name at a place in a line of code: all that's between the quotes, or up to the next space. '' if it isn't like a file's. */
export function nameAt(line, at) {
  for (const { 0: found, index } of line.matchAll(/"[^"]*"|'[^']*'|[^\s"'<>=]+/g)) {
    if (at < index || at > index + found.length) continue;
    const name = found.replace(/^(["'])(.*)\1$/, '$2').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
    if (/\.\w+$/.test(name)) return name;
  }
  return '';
}

/** Does a path have all the words of a search? */
export const matches = (path, search) => search.toLowerCase().split(/\s+/).every((word) => path.toLowerCase().includes(word));

const relative = (from, to) => {
  const [a, b] = [from.split('/').slice(0, -1), to.split('/')];
  while (a.length && a[0] === b[0]) (a.shift(), b.shift());
  return [...a.map(() => '..'), ...b].join('/');
};

/**
 * tag: 'mesh' or 'texture'. typed: what's there up to the cursor. used: the names in the code now.
 * files: paths. packages: [[name, folder]]. urdf: the URDF's path, in the same folders as `files`, or ''.
 */
export function fileNames(tag, typed, { files, packages, urdf, used }) {
  const known = new Map(packages);
  for (const name of used) { // a package without its package.xml: a file that was found tells where it is
    const [, pkg, rest] = /^package:\/\/([^/]+)\/(.+)$/i.exec(name) || [];
    if (!pkg || known.has(pkg)) continue;
    const at = files.find((f) => f === rest || f.endsWith(`/${rest}`));
    if (at) known.set(pkg, at.slice(0, -rest.length).replace(/\/$/, ''));
  }
  const folders = [...known].sort((a, b) => b[1].length - a[1].length);
  const inPackages = /^package:/i.test(typed) || (used.length ? used.some((n) => /^package:/i.test(n)) : known.size > 0);
  const nameOf = (path) => {
    const pkg = inPackages && folders.find(([, dir]) => !dir || path.startsWith(`${dir}/`));
    return pkg ? `package://${pkg[0]}/${path.slice(pkg[1] ? pkg[1].length + 1 : 0)}` : relative(urdf, path);
  };
  const want = typed.toLowerCase();
  const names = new Set(files.map(nameOf));
  // Files that were opened loose are found by their name alone: the code's own name for one is the one to suggest.
  const loose = new Map(used.filter((n) => !names.has(n)).map((n) => [last(n).toLowerCase(), n]));
  return [...new Set([...[...names].filter((n) => !loose.has(n.toLowerCase())), ...used])]
    .filter((n) => TYPES[tag].test(n) && n.toLowerCase().includes(want))
    .sort((a, b) => last(b).toLowerCase().startsWith(want) - last(a).toLowerCase().startsWith(want) || a.localeCompare(b, 'en', { numeric: true }));
}
