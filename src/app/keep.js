// Keeps the open robots as they are: the text, edits that aren't saved to the file yet, and the joints. On the
// editor server, for every browser that opens it, or in this browser without a server. The website keeps nothing.

// What's compared to see if a robot changed.
const PARTS = ['name', 'path', 'text', 'openedText', 'draft', 'mtime', 'label', 'local', 'files', 'urdfPath', 'joints', 'looks', 'ignored'];
export const fingerprint = (def) => JSON.stringify(PARTS.map((k) => def[k]));

const same = (a, b) => (a ?? '').replace(/\r\n?/g, '\n') === (b ?? '').replace(/\r\n?/g, '\n');
const filesChanged = (e) => !!e.upload?.entries.some((x) => x.edited && x.file !== x.downloaded);
/** Changes that are in no file yet: made since it was opened, and not downloaded. */
export const unsaved = (e) => e.dirty || filesChanged(e) || (e.source === 'inline' && !same(e.text, e.openedText) && !same(e.text, e.downloadedText));
/** Call it before making a download of these robots, and what it gives once that's done: they're saved as they were. */
export function downloading(list) {
  const texts = list.map((e) => [e, e.text]);
  const files = list.flatMap((e) => e.upload?.entries || []).map((x) => [x, x.file]);
  return () => {
    for (const [e, text] of texts) e.downloadedText = text;
    for (const [x, file] of files) x.downloaded = file;
  };
}

/**
 * restore(defs) opens robots from the list; flush() takes over what was typed last.
 * Each robot has `kept` (its fingerprint when it was last kept), `rev` (the server's number for that) and `elsewhere`
 * (what another browser made of it, while it was also changed here).
 */
export function setupKeeping({ backend, robots, toast, restore, flush }) {
  const page = Math.random().toString(36).slice(2);
  const removed = new Set(); // closed here, not told yet
  let rev = null; // the list as it was last read
  let timer = null;
  let queue = Promise.resolve(); // one thing at a time
  let failed = false;
  let off = true; // until the list is read: else it would be replaced by nothing

  const now = (e) => fingerprint(robots.serialize(e));
  const changed = () => robots.entries.filter((e) => !e.transient && !e.elsewhere && now(e) !== e.kept);
  const inTurn = (fn) => (queue = queue.then(fn, fn));

  function changes(list) {
    const all = robots.entries.filter((e) => !e.transient);
    return { changed: list.map((e) => ({ ...robots.serialize(e), rev: e.rev, by: page })), removed: [...removed], all: () => all.map((e) => robots.serialize(e)) };
  }

  async function save() {
    flush();
    clearTimeout(timer);
    timer = null;
    const list = changed();
    if (off || !(list.length || removed.size)) return;
    const sent = changes(list);
    const prints = list.map(now);
    try {
      const { rev: at, conflicts } = await backend.saveConfig(sent);
      list.forEach((e, i) => !conflicts.includes(e.id) && Object.assign(e, { kept: prints[i], rev: at }));
      for (const id of sent.removed) removed.delete(id);
      failed = false;
      if (conflicts.length) await pull();
    } catch (err) {
      if (!failed) toast(`Couldn't keep your changes: ${err.message}. Trying again.`, true);
      failed = true;
    }
  }

  /** Take over what other browsers changed. */
  async function pull() {
    if (off || robots.entries.some((e) => e.loading)) return;
    const config = await backend.loadConfig(rev);
    if (!config.robots) return;
    flush();
    rev = config.rev;
    const before = robots.active;
    const theirs = new Map(config.robots.map((r) => [r.id, r]));
    for (const e of [...robots.entries]) {
      const r = theirs.get(e.id);
      const edited = now(e) !== e.kept;
      if (e.transient || !e.kept || (r && r.rev === e.rev)) continue;
      if (!r && !edited) robots.remove(e, { save: false }); // closed there
      else if (!r) e.kept = null; // closed there but edited here: it stays
      else if (edited) robots.setElsewhere(e, r);
      else await adopt(e, r);
    }
    await open(config.robots.filter((r) => !robots.byId(r.id) && !removed.has(r.id)));
    if (!before && robots.active) robots.emit('active', robots.active);
  }

  async function adopt(e, def) {
    Object.assign(e, { kept: fingerprint(def), rev: def.rev, elsewhere: null });
    await robots.adopt(e, def);
  }
  async function open(defs) {
    await restore(defs);
    for (const def of defs) Object.assign(robots.byId(def.id), { kept: fingerprint(def), rev: def.rev });
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => inTurn(save), 400);
  }
  robots.addEventListener('save', schedule);
  robots.addEventListener('removed', (ev) => ev.detail.kept && removed.add(ev.detail.id));

  // Leaving: the last bit goes out while the page closes. Browsers only allow that for up to 64 kB.
  const pending = () => changed().length > 0 || removed.size > 0;
  window.addEventListener('beforeunload', (ev) => {
    flush();
    const lost = backend.keeps
      ? off || failed || robots.entries.some((e) => e.elsewhere || (filesChanged(e) && !e.upload.kept)) || (pending() && backend.server && JSON.stringify(changes(changed())).length > 5e4)
      : robots.entries.some(unsaved);
    if (!lost) return;
    ev.preventDefault();
    ev.returnValue = '';
  });
  window.addEventListener('pagehide', () => {
    if (!off && pending()) backend.saveConfig(changes(changed()), { leaving: true }).catch(() => {});
  });

  return {
    schedule,
    /** Open the robots of the list, and keep them from now on. */
    async start(config) {
      await open(config.robots.map((r) => ({ ...r, id: r.id || Math.random().toString(36).slice(2, 9) })));
      rev = config.rev;
      off = !backend.keeps;
    },
    /** Now and then: what others changed, and what couldn't be kept before. */
    check: () => inTurn(async () => {
      if (failed) await save();
      await pull();
    }).catch(() => {}), // the server is away: next time
    /** Settle a robot that was changed in two places. */
    settle(e, theirs) {
      const def = e.elsewhere;
      if (theirs) return inTurn(() => adopt(e, def));
      Object.assign(e, { rev: def.rev, elsewhere: null });
      return schedule();
    },
  };
}
