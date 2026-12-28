import assert from 'node:assert/strict';
import { test } from 'node:test';
import { branchAt, branchShown } from '../src/app/branch.js';

test('the branch is where the page is', () => {
  for (const [at, branch] of [['/', 'main'], ['/index.html', 'main'], ['/dev/', 'dev'], ['/dev/index.html', 'dev'], ['/fix/handles/', 'fix/handles']]) assert.equal(branchAt(at), branch);
});

test('on main the list is there if it was used to get there, or asked for', () => {
  const off = { showBranch: false };
  assert.equal(branchShown('main', off, ''), false);
  assert.equal(branchShown('main', off, '?branches'), true);
  assert.equal(branchShown('main', { showBranch: true }, ''), true);
  assert.equal(branchShown('dev', off, ''), true);
  assert.equal(branchShown('', { showBranch: true }, '?branches'), false); // not known
});
