// What's kept in this browser. The website (urdf.dot-robots.com, built with --mode website) keeps no robots, only how
// someone likes to work: the theme, and what's in PREFERENCES of settings.js.

export const HOSTED = import.meta.env?.MODE === 'website';

export const SETTINGS = 'dot-urdf-editor:settings';
const KEPT = ['theme', 'theme-light-until', 'theme-shown', SETTINGS]; // on the website
const nothing = { getItem: () => null, setItem() {}, removeItem() {} };
const preferences = {
  getItem: (key) => (KEPT.includes(key) ? localStorage.getItem(key) : null),
  setItem(key, value) {
    try {
      if (KEPT.includes(key)) localStorage.setItem(key, value);
    } catch { /* turned off in this browser */ }
  },
  removeItem() {},
};
export const storage = HOSTED ? preferences : globalThis.localStorage;
export const tabStorage = HOSTED ? nothing : globalThis.sessionStorage;
if (HOSTED) {
  try {
    for (const key of Object.keys(localStorage)) if (!KEPT.includes(key)) localStorage.removeItem(key); // from before it was like this
    sessionStorage.clear();
  } catch { /* turned off in this browser: nothing there */ }
}

// ---- the files robots were opened from (app/files.js), with their meshes: too big for the list of robots ----
async function inStore(mode, fn) {
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open('dot-urdf-editor', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('uploads');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('uploads', mode);
      const request = fn(tx.objectStore('uploads'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const loaded = new Map(); // id -> promise: robots opened from the same files share them

/** Keep an upload, or what was added to it. Sets its `id` right away, and `kept` once it's stored. */
export async function keepUpload(upload) {
  upload.id ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  if (HOSTED) return;
  loaded.set(upload.id, Promise.resolve(upload));
  const { id, entries, zips, packages } = upload;
  try {
    await inStore('readwrite', (s) => s.put({ entries, zips, packages }, id));
    upload.kept = true;
  } catch {
    upload.kept = false; // no room: the banner over the code says so
  }
}

/** @returns {Promise<object|null>} null: it's in another browser */
export function loadUpload(id) {
  if (!loaded.has(id)) loaded.set(id, inStore('readonly', (s) => s.get(id)).then((u) => (u ? { ...u, id, kept: true } : null), () => null));
  return loaded.get(id);
}

/** Forget the uploads no robot uses. Not today's: another tab may have only just opened them. */
export async function cleanUploads(used) {
  const old = (id) => Date.now() - parseInt(id, 36) > 24 * 3600e3;
  try {
    for (const id of await inStore('readonly', (s) => s.getAllKeys())) if (!used.has(id) && old(id)) await inStore('readwrite', (s) => s.delete(id));
  } catch { /* next time */ }
}
