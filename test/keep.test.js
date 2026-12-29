import assert from 'node:assert/strict';
import { test } from 'node:test';
import { downloading, fingerprint, unsaved } from '../src/app/keep.js';

globalThis.window = new EventTarget();
const { setupKeeping } = await import('../src/app/keep.js');

/** An open page: robots are only { id, text } here. */
function page(server) {
  const robots = Object.assign(new EventTarget(), {
    entries: [],
    byId: (id) => robots.entries.find((e) => e.id === id),
    serialize: ({ id, text }) => ({ id, text }),
    remove: (e) => (robots.entries = robots.entries.filter((x) => x !== e)),
    adopt: (e, def) => (e.text = def.text),
    setElsewhere: (e, def) => (e.elsewhere = def),
    emit() {},
    active: null,
  });
  const backend = {
    server: true,
    keeps: true,
    loadConfig: async () => structuredClone(server),
    async saveConfig({ changed, removed }) {
      if (server.down) throw new Error('down');
      server.rev++;
      const conflicts = changed.filter((r) => server.robots.some((x) => x.id === r.id && x.rev !== r.rev && x.by !== r.by)).map((r) => r.id);
      const taken = changed.filter((r) => !conflicts.includes(r.id)).map((r) => ({ ...r, rev: server.rev }));
      server.robots = [...server.robots.filter((x) => !removed.includes(x.id) && !taken.some((r) => r.id === x.id)), ...taken];
      return { rev: server.rev, conflicts };
    },
  };
  const restore = async (defs) => robots.entries.push(...defs.map(({ id, text }) => ({ id, text })));
  const keeping = setupKeeping({ backend, robots, toast() {}, restore, flush() {} });
  return { robots, keeping, save: () => { keeping.schedule(); return new Promise((r) => setTimeout(r, 450)); } };
}
const texts = (list) => Object.fromEntries(list.map((r) => [r.id, r.text]));

test('two pages keep each other\'s robots, and a robot changed in both is asked about', async () => {
  const server = { rev: 0, robots: [{ id: 'a', text: '1', rev: 0 }] };
  const [one, two] = [page(server), page(server)];
  for (const p of [one, two]) await p.keeping.start(await structuredClone(server));
  one.robots.entries.push({ id: 'b', text: 'one' });
  two.robots.entries.push({ id: 'c', text: 'two' });
  await Promise.all([one.save(), two.save()]);
  assert.deepEqual(texts(server.robots), { a: '1', b: 'one', c: 'two' });
  await one.keeping.check();
  assert.deepEqual(texts(one.robots.entries), { a: '1', b: 'one', c: 'two' });

  one.robots.byId('a').text = 'from one';
  await one.save();
  two.robots.byId('a').text = 'from two';
  await two.save();
  assert.equal(texts(server.robots).a, 'from one');
  assert.equal(two.robots.byId('a').elsewhere.text, 'from one');
  two.keeping.settle(two.robots.byId('a'), false);
  await two.save();
  assert.equal(texts(server.robots).a, 'from two');
  await one.keeping.check();
  assert.equal(one.robots.byId('a').text, 'from two');
});

test('nothing is saved over a list that was not read, and a failed save is done later', async () => {
  const server = { rev: 0, robots: [{ id: 'a', text: '1', rev: 0 }] };
  const p = page(server);
  p.robots.entries.push({ id: 'x', text: 'example' });
  await p.save();
  assert.deepEqual(texts(server.robots), { a: '1' });

  const q = page(server);
  await q.keeping.start(structuredClone(server));
  server.down = true;
  q.robots.byId('a').text = '2';
  await q.save();
  server.down = false;
  await q.keeping.check();
  assert.deepEqual(texts(server.robots), { a: '2' });
});

test('hiding a shape or ignoring a pair is something to keep', () => {
  assert.notEqual(fingerprint({ text: 'a' }), fingerprint({ text: 'a', looks: { 'arm visual 0': 0 } }));
  assert.notEqual(fingerprint({ text: 'a' }), fingerprint({ text: 'a', ignored: [['shaft', 'bearing']] }));
});

test('changes are unsaved until they are undone or downloaded', () => {
  const x = { file: 'as it was' };
  const e = { source: 'inline', openedText: 'a\r\nb', text: 'a\nb', upload: { entries: [x] } };
  assert.equal(unsaved(e), false);
  e.text = 'c';
  assert.equal(unsaved(e), true);
  const done = downloading([e]);
  e.text = 'd'; // while the download is made
  done();
  assert.equal(unsaved(e), true);
  e.text = 'c';
  assert.equal(unsaved(e), false);
  Object.assign(x, { file: 'simplified', edited: true });
  assert.equal(unsaved(e), true);
  downloading([e])();
  assert.equal(unsaved(e), false);
});
