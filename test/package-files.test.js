import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setupPackageFiles, stepsAfterReload } from '../src/app/package-files.js';

test('after a reload: files changed together are undone together, the last change first', () => {
  const x = (path, now, code) => ({ path, original: `${path} was`, file: `${path} is`, edited: true, step: now && { now, code } });
  const steps = stepsAfterReload([x('a', 20, 3), x('b', 10, 1), x('c', 20, 3), x('old', 0), { path: 'same', file: 1, original: 1, edited: false }], { code: 5, poses: 0 });
  assert.deepEqual(steps.map((s) => [s.files.map((f) => f.path).join(), s.code]), [['old', 5], ['b', 1], ['a,c', 3]]);
  assert.deepEqual(steps[1].files, [{ path: 'b', before: 'b was', after: 'b is' }]);
});

test('the same file changed twice is undone twice', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); // it isn't kept in a browser here
  const at = { code: 0, poses: 0 };
  const entry = { path: 'a.txt', file: new File(['first'], 'a.txt') };
  const e = { upload: { entries: [entry] }, meshLib: { addFiles() {} } };
  const files = setupPackageFiles({ robots: { entries: [e], emit: () => files.next(e, 'undo', at) }, onChange() {} }); // the buttons look at it meanwhile
  files.edit(e, [{ path: 'a.txt', content: 'second one' }], at);
  files.edit(e, [{ path: 'a.txt', content: 'three' }], at);
  const sizes = ['undo', 'undo', 'redo', 'redo', 'undo'].map((what) => {
    assert.ok(files.next(e, what, at), what);
    files.take(e, what, at);
    return entry.file.size;
  });
  assert.deepEqual(sizes, [10, 5, 10, 5, 10]);
});
