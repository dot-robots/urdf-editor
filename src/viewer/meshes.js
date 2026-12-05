import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const SUPPORTED = new Set(['stl', 'dae', 'obj', 'glb', 'gltf']);

const extOf = (p) => (p.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();

function normalizePath(p) {
  const out = [];
  for (const part of p.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/**
 * Resolves URDF mesh URIs (package://, file://, relative, http) to loadable
 * sources and caches the parsed results, so live edits re-use meshes instantly.
 *
 * Sources are either files the user opened/dropped (matched by path suffix,
 * since we don't know where their ROS packages live) or URLs relative to the
 * URDF's own URL.
 */
export class MeshLibrary {
  constructor() {
    this.files = []; // { path, lower, file }
    this.blobUrls = new Map(); // lower path -> object URL
    this.cache = new Map(); // key -> { state, value, promise, error }
    this.urdfPath = ''; // path of the URDF within the opened files, for relative URIs
    this.baseUrl = null; // URL of the URDF when loaded over http
    this.resolver = null; // (uri) => url, when the URDF lives on the viewer server

    this.manager = new THREE.LoadingManager();
    // Textures referenced from inside DAE/OBJ/glTF files resolve relative to the
    // mesh's blob: URL, which is meaningless; map them back onto opened files.
    this.manager.setURLModifier((url) => {
      if (url.startsWith('data:')) return url;
      if (url.startsWith('blob:') && [...this.blobUrls.values()].includes(url)) return url;
      const tail = decodeURIComponent(url.replace(/^blob:[^/]*\/\/[^/]*\//, '').replace(/^[a-z]+:\/\/[^/]*\//i, ''));
      const hit = this.findFile(tail);
      return hit ? this.blobUrlFor(hit) : url;
    });
  }

  get fileCount() {
    return this.files.length;
  }

  /** @param {Array<{path:string,file:File}>} entries */
  addFiles(entries) {
    for (const { path, file } of entries) {
      const norm = normalizePath(path);
      const lower = norm.toLowerCase();
      const existing = this.files.findIndex((f) => f.lower === lower);
      const rec = { path: norm, lower, file };
      if (existing >= 0) this.files[existing] = rec;
      else this.files.push(rec);
      const old = this.blobUrls.get(lower);
      if (old) URL.revokeObjectURL(old);
      this.blobUrls.delete(lower);
    }
    // Previously-missing meshes may resolve now.
    for (const [key, entry] of this.cache) if (entry.state !== 'ok' || key.startsWith('file:')) this.cache.delete(key);
  }

  clearFiles() {
    for (const url of this.blobUrls.values()) URL.revokeObjectURL(url);
    this.blobUrls.clear();
    this.files = [];
    this.urdfPath = '';
    for (const key of [...this.cache.keys()]) if (key.startsWith('file:')) this.cache.delete(key);
    this.textures?.clear();
  }

  blobUrlFor(rec) {
    let url = this.blobUrls.get(rec.lower);
    if (!url) {
      url = URL.createObjectURL(rec.file);
      this.blobUrls.set(rec.lower, url);
    }
    return url;
  }

  /** Find an opened file whose path ends with the given relative path (longest match wins). */
  findFile(relPath) {
    const parts = normalizePath(relPath).toLowerCase().split('/').filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const suffix = parts.slice(i).join('/');
      const hit = this.files.find((f) => f.lower === suffix || f.lower.endsWith('/' + suffix));
      if (hit) return hit;
    }
    return null;
  }

  /** @returns {{key:string, url:string, ext:string} | null} */
  resolve(uri) {
    const raw = uri.trim();
    const ext = extOf(raw);
    if (/^(https?:|blob:|data:)/i.test(raw)) return { key: raw, url: raw, ext };
    if (this.resolver) {
      const url = this.resolver(raw);
      return { key: url, url, ext };
    }

    let path = raw;
    let pkg = null;
    if (/^package:\/\//i.test(path)) {
      path = path.slice('package://'.length);
      pkg = path.split('/')[0];
    } else if (/^file:\/\//i.test(path)) {
      path = path.slice('file://'.length);
    } else if (/^model:\/\//i.test(path)) {
      path = path.slice('model://'.length);
    }

    if (this.files.length) {
      let hit = null;
      if (!pkg && !path.startsWith('/') && this.urdfPath) {
        const dir = this.urdfPath.split('/').slice(0, -1).join('/');
        const lower = normalizePath(`${dir}/${path}`).toLowerCase();
        hit = this.files.find((f) => f.lower === lower) || null;
      }
      hit = hit || this.findFile(path);
      if (hit) return { key: 'file:' + hit.lower, url: this.blobUrlFor(hit), ext: extOf(hit.path) || ext };
    }

    if (this.baseUrl) {
      let url;
      if (pkg) {
        // .../<pkg>/urdf/robot.urdf + package://<pkg>/meshes/a.stl -> .../<pkg>/meshes/a.stl
        const base = new URL(this.baseUrl, location.href);
        const idx = base.pathname.lastIndexOf(`/${pkg}/`);
        const rest = path.slice(pkg.length + 1);
        url = idx >= 0 ? new URL(base.pathname.slice(0, idx + pkg.length + 2) + rest, base).href : new URL(`../${rest}`, base).href;
      } else {
        url = new URL(path, new URL(this.baseUrl, location.href)).href;
      }
      return { key: url, url, ext };
    }
    return null;
  }

  /**
   * Returns the cached entry for a mesh URI, starting the load if needed.
   * entry.state: 'loading' | 'ok' | 'error'. entry.promise resolves when settled.
   */
  get(uri) {
    const res = this.resolve(uri);
    if (!res) {
      return { state: 'error', error: `not found: open the robot's package folder so "${uri}" can be found`, promise: Promise.resolve() };
    }
    if (!SUPPORTED.has(res.ext)) {
      return { state: 'error', error: `unsupported mesh format ".${res.ext || '?'}" (${uri})`, promise: Promise.resolve() };
    }
    let entry = this.cache.get(res.key);
    if (entry) return entry;
    entry = { state: 'loading', value: null, error: null, promise: null };
    entry.promise = this.loadUrl(res.url, res.ext)
      .then((value) => {
        entry.state = 'ok';
        entry.value = value;
      })
      .catch((err) => {
        entry.state = 'error';
        entry.error = `failed to load ${uri}: ${err?.message || err}`;
      });
    this.cache.set(res.key, entry);
    return entry;
  }

  async loadUrl(url, ext) {
    switch (ext) {
      case 'stl': {
        const geometry = await new STLLoader(this.manager).loadAsync(url);
        geometry.computeVertexNormals();
        return { kind: 'geometry', geometry };
      }
      case 'dae': {
        const dae = await new ColladaLoader(this.manager).loadAsync(url);
        // RViz/Gazebo ignore the Collada up_axis; three rotates Z_UP files to Y_UP. Undo that.
        dae.scene.rotation.set(0, 0, 0);
        dae.scene.updateMatrixWorld(true);
        return { kind: 'object', object: dae.scene, ownMaterials: true };
      }
      case 'obj': {
        const obj = await new OBJLoader(this.manager).loadAsync(url);
        // OBJ without an .mtl comes back with default materials; let the URDF colour it.
        return { kind: 'object', object: obj, ownMaterials: false };
      }
      case 'glb':
      case 'gltf': {
        const gltf = await new GLTFLoader(this.manager).loadAsync(url);
        return { kind: 'object', object: gltf.scene, ownMaterials: true };
      }
      default:
        throw new Error(`unsupported format .${ext}`);
    }
  }

  /** URDF <texture> maps, cached so live edits don't reload them. */
  loadTexture(uri) {
    const res = this.resolve(uri);
    if (!res) return null;
    this.textures ??= new Map();
    let tex = this.textures.get(res.key);
    if (!tex) {
      tex = new THREE.TextureLoader(this.manager).load(res.url);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.textures.set(res.key, tex);
    }
    return tex;
  }
}
