// Editing one of the robot's other files as text, in the place of the URDF's code.
import { EditorView, basicSetup } from 'codemirror';
import { keymap } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { indentWithTab } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { isTable, parseCsv } from '../app/csv.js';
import { $, esc } from '../app/dom.js';
import { has } from '../app/features.js';
import { saveSettings, settings } from '../app/settings.js';
import { isXacro } from '../app/files.js';
import { asText, isImage } from '../app/package-files.js';
import { bytes } from './debug.js';
import { clickedName, themeFor } from './editor.js';
import { languageOf } from './languages.js';

const MOST_ROWS = 2000; // shortcut: the rest isn't in the table, draw only what's in view if longer ones come up

/** files: see app/package-files.js. onShow(): opened or closed */
export function setupTextFile({ robots, files, toast, colors, onShow }) {
  const theme = new Compartment();
  let dark = false;
  let open = null; // { upload, path, eol }
  let view = null;
  let timer = null;
  let writing = false;

  const entry = () => files.find(open.upload, open.path);
  const read = async (file) => asText(new Uint8Array(await file.arrayBuffer()));

  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    writing = true;
    files.replace(open.upload, open.path, view.state.doc.toString().replaceAll('\n', open.eol));
    writing = false;
    head();
  }
  function table() {
    const can = isTable(open.path) && has('panels.csv table');
    const on = can && settings.csvTable;
    $('fileAsTable').hidden = !can;
    $('fileAsTable').setAttribute('aria-pressed', on);
    $('fileAsTable').textContent = on ? 'Text' : 'Table';
    $('fileHost').hidden = on;
    $('fileTable').hidden = !on;
    if (!on) return;
    const rows = parseCsv(view.state.doc.toString());
    const isNumber = (c) => c.trim() !== '' && Number.isFinite(Number(c.trim().replace(',', '.')));
    const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
    const line = (row, tag) => Array.from({ length: width }, (_, i) => `<${tag}${isNumber(row[i] ?? '') ? ' class="number"' : ''}>${esc(row[i] ?? '')}</${tag}>`).join('');
    const names = rows.length > 1 && !rows[0].some(isNumber); // the first row says what's in the columns
    const body = rows.slice(names ? 1 : 0);
    $('fileTable').innerHTML = rows.length ? `<table>${names ? `<thead><tr>${line(rows[0], 'th')}</tr></thead>` : ''}<tbody>${body.slice(0, MOST_ROWS).map((r) => `<tr>${line(r, 'td')}</tr>`).join('')}</tbody></table>
      ${body.length > MOST_ROWS ? `<p>The first ${MOST_ROWS.toLocaleString('en')} of ${body.length.toLocaleString('en')} rows. The text has them all.</p>` : ''}` : '<p>There’s nothing in it.</p>';
  }
  function head() {
    $('fileName').textContent = open.path.split('/').pop();
    $('fileName').title = open.path;
    $('fileRevert').hidden = !entry().edited && !timer;
    $('fileNote').hidden = !isXacro(open.path);
  }
  function picture(upload, path) {
    close();
    open = { upload, path };
    $('urdfPage').classList.add('has-file');
    $('filePane').hidden = $('fileImage').hidden = false;
    $('fileHost').hidden = $('fileTable').hidden = $('fileAsTable').hidden = true;
    head();
    const { file } = entry();
    const img = $('fileImg');
    img.alt = path.split('/').pop();
    img.onload = () => ($('fileImageNote').textContent = `${img.naturalWidth} × ${img.naturalHeight} px, ${bytes(file.size)}`);
    img.onerror = () => ($('fileImageNote').textContent = 'This picture can’t be shown.');
    $('fileImageNote').textContent = '';
    img.src = open.url = URL.createObjectURL(file);
    onShow();
  }
  async function show(path) {
    flush();
    const { upload } = robots.active;
    if (isImage(path)) return picture(upload, path);
    const text = await read(files.find(upload, path).file).catch(() => null);
    if (text === null) return toast(`${path.split('/').pop()} isn’t a text file, so it can’t be edited here.`, true);
    if (robots.active?.upload !== upload) return undefined;
    close();
    open = { upload, path, eol: text.includes('\r\n') ? '\r\n' : '\n' };
    $('urdfPage').classList.add('has-file');
    $('filePane').hidden = false;
    view = new EditorView({
      parent: $('fileHost'),
      state: EditorState.create({
        doc: text,
        extensions: [basicSetup, keymap.of([indentWithTab]), indentUnit.of('  '), theme.of(themeFor(dark)), languageOf(path, text), clickedName((name) => robots.emit('find-file', name)), colors,
          EditorView.updateListener.of((u) => {
            if (!u.docChanged || writing) return;
            clearTimeout(timer);
            timer = setTimeout(flush, 400);
            head();
          })],
      }),
    });
    head();
    table();
    onShow();
    if ($('fileHost').hidden) $('fileTable').focus();
    else view.focus();
    return undefined;
  }
  function close() {
    if (!open) return;
    flush();
    view?.destroy();
    if (open.url) URL.revokeObjectURL(open.url);
    $('fileImage').hidden = true;
    view = open = null;
    $('urdfPage').classList.remove('has-file');
    $('filePane').hidden = true;
    onShow();
  }
  $('fileBack').addEventListener('click', close);
  $('fileAsTable').addEventListener('click', () => {
    settings.csvTable = !settings.csvTable;
    saveSettings();
    table();
  });
  $('fileRevert').addEventListener('click', () => {
    clearTimeout(timer);
    timer = null;
    files.replace(open.upload, open.path, entry().original ?? entry().file);
  });
  addEventListener('pagehide', flush);
  robots.addEventListener('active', () => open && robots.active?.upload !== open.upload && close());

  return {
    show,
    close,
    flush,
    path: () => open?.path ?? null,
    /** The file was changed somewhere else, such as a color in it. */
    async changed(upload, path) {
      if (writing || !view || open?.upload !== upload || open.path !== path) return;
      const text = await read(entry().file);
      if (!open || text === null) return;
      writing = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text.replaceAll('\r\n', '\n') } });
      writing = false;
      head();
      table();
    },
    setDark(on) {
      dark = on;
      view?.dispatch({ effects: theme.reconfigure(themeFor(on)) });
    },
  };
}
