import assert from 'node:assert/strict';
import { test } from 'node:test';
import { branchAt } from '../src/app/branch.js';

test('the branch is where the page is', () => {
  for (const [at, branch] of [['/', 'main'], ['/index.html', 'main'], ['/dev/', 'dev'], ['/dev/index.html', 'dev'], ['/fix/handles/', 'fix/handles']]) assert.equal(branchAt(at), branch);
});
