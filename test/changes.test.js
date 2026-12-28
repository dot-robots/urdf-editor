import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { notIn, readChanges } from '../src/app/changes.js';

test('what one version has and the other does not', () => {
  const main = readChanges('<!-- about\n- this file -->\n## A\n- one\n- gone\n');
  const dev = readChanges('## A\r\n- one\r\n- two\r\n\r\n## B\r\n- three\r\n## C\r\n- gone again\r\n');
  assert.deepEqual(notIn(dev, main), [{ group: 'A', items: ['two'] }, { group: 'B', items: ['three'] }, { group: 'C', items: ['gone again'] }]);
  assert.deepEqual(notIn(main, dev), [{ group: 'A', items: ['gone'] }]);
  assert.deepEqual(notIn(main, main), []);
  assert.deepEqual(readChanges(''), []);
});

test('every line of changes.md is read', () => {
  const text = readFileSync(new URL('../public/changes.md', import.meta.url), 'utf8');
  const items = readChanges(text).flatMap((g) => g.items);
  assert.equal(items.length, text.match(/^- /gm).length);
  assert.equal(new Set(items).size, items.length);
});
