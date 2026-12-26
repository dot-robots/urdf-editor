// Which colors a file's text gets in the editor, from its name or else from how it starts.
import { StreamLanguage } from '@codemirror/language';
import { json } from '@codemirror/legacy-modes/mode/javascript';
import { cpp } from '@codemirror/legacy-modes/mode/clike';
import { cmake } from '@codemirror/legacy-modes/mode/cmake';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { python } from '@codemirror/legacy-modes/mode/python';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { yaml as plainYaml } from '@codemirror/legacy-modes/mode/yaml';
import { xml } from '@codemirror/lang-xml';

/** With the numbers it leaves out: in lists, and before a comment. */
const yaml = {
  ...plainYaml,
  token(s, state) {
    if (!state.literal && /[\s,[]$/.test(s.string.slice(0, s.pos)) && s.match(/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?(?=\s*([,\]}]|\s#|$))/i)) return 'number';
    return plainYaml.token(s, state);
  },
};

/** Lines that start with what they're about, with # for comments: OBJ, MTL, ROS messages, text STL. */
const lines = {
  name: 'lines',
  token(s) {
    if (s.match(/^#.*/)) return 'comment';
    const first = s.string.slice(0, s.start).trim() === '';
    if (s.eatSpace()) return null;
    if (s.match(/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?(?![\w.])/i)) return 'number';
    s.match(/^[^\s#]+/) || s.next();
    return first ? 'keyword' : null;
  },
};
const csv = {
  name: 'csv',
  token(s) {
    if (s.match(/^"([^"]|"")*"?/)) return 'string';
    if (s.match(/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?(?=\s*([,;\t]|$))/i)) return 'number';
    if (s.match(/^[^,;\t"]+/)) return null;
    s.next();
    return 'punctuation';
  },
};
// shortcut: headings, code, bold and links only; use lang-markdown (which brings HTML, CSS and JS along) if that's not enough
const markdown = {
  name: 'markdown',
  startState: () => ({ code: false }),
  token(s, state) {
    if (s.sol() && s.match(/^\s*(```|~~~).*/)) {
      state.code = !state.code;
      return 'meta';
    }
    if (state.code) {
      s.skipToEnd();
      return 'string';
    }
    if (s.sol() && s.match(/^#{1,6}\s.*/)) return 'heading';
    if (s.sol() && s.match(/^\s*([-*+]|\d+\.|>)\s/)) return 'keyword';
    if (s.match(/^`[^`]+`/)) return 'string';
    if (s.match(/^\*\*[^*]+\*\*/)) return 'strong';
    if (s.match(/^\[[^\]]*\]\([^)]*\)/)) return 'link';
    s.next();
    return null;
  },
};

const MODES = [
  [/(^|\/)CMakeLists\.txt$|\.cmake$/i, cmake],
  [/(^|\/)Dockerfile[^/]*$|\.dockerfile$/i, dockerFile],
  [/\.(ya?ml|rviz|repos)$/i, yaml],
  [/\.py$/i, python],
  [/\.(json|gltf)$/i, json],
  [/\.(c|cc|cpp|cxx|h|hh|hpp|ino)$/i, cpp],
  [/\.(sh|bash|zsh|env)$/i, shell],
  [/\.toml$/i, toml],
  [/\.(ini|cfg|conf|properties)$/i, properties],
  [/\.lua$/i, lua],
  [/\.(md|markdown)$/i, markdown],
  [/\.(csv|tsv)$/i, csv],
  [/\.(obj|mtl|msg|srv|action|stl)$/i, lines],
];

/** An extension for the editor, or [] if it's plain text. */
export function languageOf(path, text) {
  if (/^\ufeff?\s*</.test(text) && !/\.(md|markdown)$/i.test(path)) return xml(); // URDF, xacro, SDF, launch files, Collada…
  const mode = MODES.find(([name]) => name.test(path))?.[1] ?? (/^#!.*python/.test(text) ? python : /^#!.*sh\b/.test(text) ? shell : null);
  return mode ? StreamLanguage.define(mode) : [];
}
