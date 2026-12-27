import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stepsAfterReload } from '../src/app/package-files.js';

test('after a reload: files changed together are undone together, the last change first', () => {
  const x = (path, now, code) => ({ path, original: `${path} was`, file: `${path} is`, edited: true, step: now && { now, code } });
  const steps = stepsAfterReload([x('a', 20, 3), x('b', 10, 1), x('c', 20, 3), x('old', 0), { path: 'same', file: 1, original: 1, edited: false }], { code: 5, poses: 0 });
  assert.deepEqual(steps.map((s) => [s.files.map((f) => f.path).join(), s.code]), [['old', 5], ['b', 1], ['a,c', 3]]);
  assert.deepEqual(steps[1].files, [{ path: 'b', before: 'b was', after: 'b is' }]);
});
