// Talks to server/dot_viewer_server.py when the viewer is served by it (e.g. on the
// robot's Raspberry Pi). Without it the viewer still works, keeping its scene in
// localStorage and loading robots from files you open or drop.

const LOCAL_CONFIG = 'dot-viewer:scene';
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

export const EMPTY_CONFIG = { version: 1, robots: [], displays: [], mqtt: { url: '', autoConnect: true }, packagePaths: [] };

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
    this.info = null; // server info when connected to dot_viewer_server.py
  }

  get server() {
    return !!this.info;
  }

  async detect() {
    try {
      const res = await fetch(api('info'), { cache: 'no-store' });
      const info = res.ok ? await res.json() : null;
      this.info = info?.server === 'dot-viewer' ? info : null;
    } catch {
      this.info = null;
    }
    return this.server;
  }

  async loadConfig() {
    if (this.server) return { ...EMPTY_CONFIG, ...(await json(await fetch(api('config'), { cache: 'no-store' }))) };
    try {
      return { ...EMPTY_CONFIG, ...JSON.parse(localStorage.getItem(LOCAL_CONFIG) || '{}') };
    } catch {
      return structuredClone(EMPTY_CONFIG);
    }
  }

  async saveConfig(config) {
    if (this.server) {
      if (this.info.readOnly) return;
      await json(await fetch(api('config'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) }));
    } else {
      localStorage.setItem(LOCAL_CONFIG, JSON.stringify(config));
    }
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

  async findUrdfs() {
    return (await json(await fetch(api('find-urdfs'), { cache: 'no-store' }))).paths;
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

  /** Default MQTT WebSocket URL: the server's built-in bridge, else a broker websockets port. */
  defaultMqttUrl() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    if (this.server && this.info.bridge !== false) return `${proto}://${location.host}${new URL('mqtt', document.baseURI).pathname}`;
    return `${proto}://${location.hostname || 'localhost'}:9001`;
  }
}
