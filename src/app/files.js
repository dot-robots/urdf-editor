// Collect files (with their relative paths) from drag-and-drop or <input type=file>.

/** @returns {Array<{path: string, file: File}>} */
export function filesFromInput(input) {
  return Array.from(input.files || []).map((file) => ({ path: file.webkitRelativePath || file.name, file }));
}

/** Walks dropped folders recursively. */
export async function filesFromDataTransfer(dt) {
  const entries = Array.from(dt.items || [])
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean);
  if (!entries.length) return Array.from(dt.files || []).map((file) => ({ path: file.name, file }));
  const out = [];
  await Promise.all(entries.map((e) => walk(e, out)));
  return out;
}

async function walk(entry, out) {
  if (entry.isFile) {
    const file = await new Promise((res, rej) => entry.file(res, rej));
    out.push({ path: entry.fullPath.replace(/^\//, ''), file });
    return;
  }
  if (!entry.isDirectory) return;
  if (/^(\.git|node_modules|build|devel|install|log)$/.test(entry.name)) return;
  const reader = entry.createReader();
  // readEntries returns results in batches; keep reading until it returns nothing.
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    await Promise.all(batch.map((e) => walk(e, out)));
  }
}

export const isUrdf = (p) => /\.urdf$/i.test(p);
export const isXacro = (p) => /\.xacro$/i.test(p);

export function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/xml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
