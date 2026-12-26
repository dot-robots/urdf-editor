import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCsv } from '../src/app/csv.js';

test('quotes, new lines, empty cells and other separators', () => {
  assert.deepEqual(parseCsv('a,b\r\n1,"x, ""y""\nz"\r\n\r\n,2'), [['a', 'b'], ['1', 'x, "y"\nz'], ['', '2']]);
  assert.deepEqual(parseCsv('\ufeffname;mass\narm;1,5\n'), [['name', 'mass'], ['arm', '1,5']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv(''), []);
});
