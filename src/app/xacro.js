// Xacro files opened from this computer, expanded to a URDF here in the browser. (Files on the robot
// are expanded by the server, with ROS's own xacro.)
import { XacroParser } from 'xacro-parser';

/** @param files [{path, file}]  @param packages Map of package name -> folder */
export async function expandXacro(path, files, packages) {
  const byPath = new Map(files.map((f) => [f.path, f.file]));
  let missing = null; // the parser's own message doesn't say what was missing
  const read = async (p) => {
    const parts = [];
    for (const part of p.split('/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    const file = byPath.get(parts.join('/'));
    if (!file) throw (missing = new Error(`${parts.join('/')} isn't among the files`));
    return file.text();
  };

  const parser = new XacroParser();
  parser.workingPath = `/${path.split('/').slice(0, -1).join('/')}`;
  parser.getFileContents = read;
  parser.rospackCommands = {
    find(name) {
      if (!packages.has(name)) throw (missing = new Error(`it needs the package ${name}: open a folder or zip with both`));
      return `/${packages.get(name)}`;
    },
    optenv: (name, ...fallback) => fallback.join(' '),
  };
  let doc;
  try {
    doc = await parser.parse(await read(path));
  } catch (err) {
    throw missing || new Error(err.message.replace(/XacroParser: /g, ''));
  }
  const broken = doc.querySelector('parsererror');
  if (broken) throw new Error(broken.textContent.trim().split('\n').slice(0, 2).join(' '));

  let text = new XMLSerializer().serializeToString(doc.documentElement).replace(/\n\s*\n/g, '\n');
  // $(find …) gave folders that only exist among these files.
  for (const [name, dir] of packages) text = text.replaceAll(`file:///${dir}/`, `package://${name}/`);
  return `<?xml version="1.0"?>\n${text}\n`;
}
