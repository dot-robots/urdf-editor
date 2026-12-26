// Reading a CSV, as rows of text.

export const isTable = (path) => /\.(csv|tsv)$/i.test(path);

/** The rows of a CSV: between commas, semicolons or tabs, whichever its first line has most of. Quotes can hold any of them, and new lines. */
export function parseCsv(text) {
  const [first] = text.replace(/"[^"]*"/g, '').split('\n');
  const count = (c) => first.split(c).length;
  const between = [',', ';', '\t'].reduce((best, c) => (count(c) > count(best) ? c : best));
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== '') rows.push(row); // an empty line isn't one
    [row, cell] = [[], ''];
  };
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === between) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  endRow();
  return rows;
}
