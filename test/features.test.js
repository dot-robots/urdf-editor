import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { NAMES, readFeatures } from '../src/app/features.js';

const file = readFileSync(new URL('../public/features.yaml', import.meta.url), 'utf8');
const names = Object.entries(NAMES).flatMap(([group, list]) => list.map((n) => `${group}.${n}`));

test('the file that comes with it has every name, all on', () => {
  const { values, problems } = readFeatures(file);
  assert.deepEqual(problems, []);
  assert.deepEqual([...values.keys()].sort(), names.filter((n) => !n.startsWith('decimals.')).sort());
  assert.ok([...values.values()].every((v) => v === true));
});

test('what the page marks as a feature is one', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const marked = [...html.matchAll(/data-feature="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(marked.length > 50);
  assert.deepEqual(marked.filter((m) => !names.includes(m)), []);
});

test('off, a whole group, always, decimals and mistakes', () => {
  const { values, decimals, problems } = readFeatures('tabs: {TF_Tree: off, joints: "no"}\nhover card:\n  link: off\nshown in 3d: {links: always}\ndecimals: {length: 2, mass: 99}\ntools: {mesure: off, fit: maybe}\ncheck tab:\n');
  assert.equal(values.get('tabs.tf tree'), false);
  assert.equal(values.get('tabs.joints'), false);
  assert.ok(NAMES['hover card.link'].every((n) => values.get(`hover card.link.${n}`) === false));
  assert.equal(values.get('hover card.joint.axis'), undefined);
  assert.equal(values.get('shown in 3d.links'), 'always');
  assert.deepEqual(decimals, { length: 2 });
  assert.equal(problems.length, 3);
  assert.throws(() => readFeatures('tabs:\n  a: on\n b: off'));
});

test('British spelling, from files made before', () => {
  const { values, problems } = readFeatures('shown in 3d: {part colours: off}\nhover card: {link: {centre of mass: off}}');
  assert.deepEqual(problems, []);
  assert.deepEqual([...values], [['shown in 3d.part colors', false], ['hover card.link.center of mass', false]]);
});
