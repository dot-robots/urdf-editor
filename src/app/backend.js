// Talks to server/urdf_editor_server.py when the editor is served by it (e.g. on the
// robot's Raspberry Pi). Without it the editor still works, keeping its robot list in
// localStorage and loading robots from files you open or drop. The website keeps nothing.
import { HOSTED, storage } from './storage.js';

const LOCAL_CONFIG = 'dot-urdf-editor:robots';
const api = (p) => new URL(`api/${p}`, document.baseURI).href;

async function json(res) {
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new Error(body?.error || `${res.status} ${res.statusText}`);
  return body;
}

export const EMPTY_CONFIG = { version: 1, robots: [], packagePaths: [] };

const b64url = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const encPath = (p) => p.split('/').filter(Boolean).map(encodeURIComponent).join('/');

function normalize(p) {
  const out = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return '/' + out.join('/');
}

export class Backend {
  constructor() {
    this.info = null; // server info when connected to urdf_editor_server.py
  }

  get server() {
    return !!this.info;
  }

  /** Are the robots kept, so they're there again after a reload? */
  get keeps() {
    return this.server ? !this.info.readOnly : !HOSTED;
  }

  /** Is there an editor server? Throws if there is but it can't be reached: that's not the same as none. */
  async detect() {
    if (HOSTED) return;
    const res = await fetch(api('info'), { cache: 'no-store' });
    if (!res.ok && res.status !== 404 && !import.meta.env.DEV) throw new Error(`${res.status} ${res.statusText}`);
    const info = res.ok ? await res.json().catch(() => null) : null;
    this.info = info?.server === 'dot-urdf-editor' ? info : null;
  }

  /** The kept robots. With `rev`, only if the list changed since that one. */
  async loadConfig(rev = null) {
    if (this.server) return json(await fetch(api(rev === null ? 'config' : `config?rev=${rev}`), { cache: 'no-store' }));
    try {
      return { ...EMPTY_CONFIG, ...JSON.parse(storage.getItem(LOCAL_CONFIG) || '{}') };
    } catch {
      return structuredClone(EMPTY_CONFIG);
    }
  }

  /** changed: robots, removed: ids; all(): every robot. leaving: the page is closing. @returns {Promise<{rev, conflicts}>} */
  async saveConfig({ changed, removed, all }, { leaving = false } = {}) {
    if (this.server) {
      return json(await fetch(api('config'), { method: 'PUT', keepalive: leaving, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changed, removed }) }));
    }
    // shortcut: with two tabs open the last one to save wins, merge them if people do that without a server
    storage.setItem(LOCAL_CONFIG, JSON.stringify({ ...EMPTY_CONFIG, initialized: true, robots: all() }));
    return { conflicts: [] };
  }

  /** @returns {Promise<{path, text, mtime, readOnly}>} */
  async readUrdf(path) {
    return json(await fetch(api(`urdf?path=${encodeURIComponent(path)}`), { cache: 'no-store' }));
  }

  async statUrdf(path) {
    return json(await fetch(api(`urdf?stat=1&path=${encodeURIComponent(path)}`), { cache: 'no-store' }));
  }

  async saveUrdf(path, text) {
    return json(await fetch(api(`urdf?path=${encodeURIComponent(path)}`), { method: 'PUT', body: text }));
  }

  /** Make a new file; fails if there is one already. @returns {Promise<{path, mtime}>} */
  async createUrdf(path, text) {
    return json(await fetch(api(`urdf?new=1&path=${encodeURIComponent(path)}`), { method: 'PUT', body: text }));
  }

  async findUrdfs() {
    return (await json(await fetch(api('find-urdfs'), { cache: 'no-store' }))).paths;
  }

  /** The meshes and textures in the packages of a URDF. @returns {Promise<{urdf, packages: [[name, folder]], files}>} */
  async robotFiles(path) {
    return json(await fetch(api(`files?path=${encodeURIComponent(path)}`), { cache: 'no-store' }));
  }

  /** Mesh URI resolver for a URDF that lives at `urdfPath` on the server. */
  assetResolver(urdfPath) {
    const key = b64url(urdfPath);
    const dir = urdfPath.split('/').slice(0, -1).join('/');
    return (uri) => {
      const raw = uri.trim();
      if (/^(https?:|blob:|data:)/i.test(raw)) return raw;
      let m = raw.match(/^(?:package|model):\/\/(.+)$/i);
      if (m) return api(`asset/${key}/pkg/${encPath(m[1])}`);
      m = raw.match(/^file:\/\/(.+)$/i);
      const abs = m ? decodeURIComponent(m[1]) : raw.startsWith('/') ? raw : `${dir}/${raw}`;
      return api(`asset/${key}/abs/${encPath(normalize(abs))}`);
    };
  }
}
