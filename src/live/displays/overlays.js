import { Display, F } from './base.js';
import { decodeImage, getPath } from '../../mqtt/messages.js';
import { RateMeter } from '../../mqtt/hub.js';

/** A small card floating over the 3D view (camera image, values). */
class OverlayDisplay extends Display {
  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.card = document.createElement('section');
    this.card.className = 'overlay-card';
    this.head = document.createElement('header');
    this.title = document.createElement('span');
    this.title.className = 'overlay-title';
    this.meta = document.createElement('span');
    this.meta.className = 'overlay-meta';
    this.head.append(this.title, this.meta);
    this.body = document.createElement('div');
    this.body.className = 'overlay-body';
    this.card.append(this.head, this.body);
    ctx.overlay.append(this.card);
    this.syncCard();
  }

  syncCard() {
    this.card.hidden = !this.cfg.visible;
    this.title.textContent = this.cfg.name || this.cfg.label || this.cfg.topic || this.constructor.label;
  }

  setConfig(patch) {
    super.setConfig(patch);
    this.syncCard();
  }

  dispose() {
    super.dispose();
    this.card.remove();
  }
}

// ---------------------------------------------------------------------------------------------
export class ImageDisplay extends OverlayDisplay {
  static type = 'image';
  static label = 'Camera image';
  static description = 'JPEG/PNG payloads, CompressedImage or raw Image messages';
  static defaults = { topic: '', width: 320 };
  static fields = [F.topic, { key: 'width', label: 'Width', type: 'range', min: 120, max: 960, step: 10, unit: 'px' }];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'overlay-image';
    this.empty = document.createElement('div');
    this.empty.className = 'overlay-empty';
    this.empty.textContent = 'waiting for images…';
    this.body.append(this.canvas, this.empty);
    this.busy = false;
    this.pending = null;
    this.applyConfig();
  }

  applyConfig() {
    this.card.style.width = `${this.cfg.width}px`;
  }

  onMessage(msg) {
    // Decoding is async: only keep the newest frame while one is being decoded.
    this.pending = msg;
    if (!this.busy) return this.pump();
  }

  async pump() {
    this.busy = true;
    try {
      while (this.pending) {
        const msg = this.pending;
        this.pending = null;
        const bmp = await decodeImage(msg);
        if (this.canvas.width !== bmp.width || this.canvas.height !== bmp.height) {
          this.canvas.width = bmp.width;
          this.canvas.height = bmp.height;
        }
        this.canvas.getContext('2d').drawImage(bmp, 0, 0);
        this.meta.textContent = `${bmp.width}×${bmp.height}`;
        bmp.close?.();
        this.empty.hidden = true;
      }
    } finally {
      this.busy = false;
    }
  }

  clear() {
    this.empty.hidden = false;
    this.canvas.width = 0;
    this.meta.textContent = '';
  }
}

// ---------------------------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Live video from Spotter's camera, or any MJPEG stream. Spotter's settings topic says where its
 * video is, and the MQTT password is its key. A worker reads the stream and draws each frame the
 * moment it's in, straight into the card's canvas, so a busy page can't hold it up; a stalled
 * stream is noticed and opened again, and the frame rate shows. (A URL that other sites can't
 * fetch() is shown in an <img> instead.)
 */
export class VideoDisplay extends OverlayDisplay {
  static type = 'video';
  static label = 'Video stream';
  static description = "Live, low-latency video: Spotter's camera, or any MJPEG stream";
  static needsTopic = false; // a URL works without MQTT
  static defaults = { topic: 'ceiling_cam/config', url: '', fps: 0, width: 480 };
  static fields = [
    { ...F.topic, label: 'Spotter topic', placeholder: 'ceiling_cam/config', help: "Spotter's settings topic: it says where the video is. Your MQTT password is the video's key." },
    { key: 'url', label: 'Or a URL', type: 'text', placeholder: 'http://spotter.local:8081/video.mjpg?key=…', help: 'Any MJPEG stream. Used instead of the topic when set.' },
    { key: 'fps', label: 'Frame rate limit', type: 'range', min: 0, max: 30, step: 1, unit: 'fps', help: "0: every frame. Fewer frames use less Wi-Fi (Spotter's video)." },
    { key: 'width', label: 'Width', type: 'range', min: 160, max: 1280, step: 10, unit: 'px' },
  ];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'overlay-image';
    this.canvas.hidden = true;
    this.img = document.createElement('img');
    this.img.className = 'overlay-image';
    this.img.alt = '';
    this.img.hidden = true;
    this.empty = document.createElement('div');
    this.empty.className = 'overlay-empty';
    this.empty.textContent = 'waiting for video…';
    this.body.append(this.canvas, this.img, this.empty);
    this.video = null; // where Spotter says its video is
    this.frames = new RateMeter();
    this.videoError = '';
    this.run = 0; // bumped to stop the stream that's playing
    this.playing = ''; // the addresses it's playing from
    this.waiting = null; // { id, resolve } while the worker plays a stream
    try {
      this.worker = new Worker(new URL('./video-worker.js', import.meta.url), { type: 'module' });
      const canvas = this.canvas.transferControlToOffscreen();
      this.worker.postMessage({ canvas }, [canvas]);
      this.worker.onmessage = (e) => this.fromWorker(e.data);
    } catch {
      this.worker = null; // an old browser: <img> it is
    }
    this.onHub = () => this.restart(); // a new login may mean a new key
    ctx.hub.addEventListener('state', this.onHub);
    this.applyConfig();
  }

  syncCard() {
    super.syncCard();
    if (!this.cfg.name) this.title.textContent = (this.cfg.url || '').trim() ? 'Video' : "Spotter's camera";
  }

  /** The display list's second line. */
  subtitle() {
    const url = (this.cfg.url || '').trim();
    if (!url) return this.cfg.topic || 'no topic';
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  }

  resubscribe() {
    // The topic is optional: subscribe whenever there is one.
    this.unsub?.();
    this.unsub = null;
    if (this.cfg.topic) this.unsub = this.ctx.hub.subscribe(this.cfg.topic, (msg) => this.receive(msg));
  }

  applyConfig() {
    this.card.style.width = `${this.cfg.width}px`;
    this.restart();
  }

  onMessage(msg) {
    const v = msg.json?.video;
    if (!v?.port) throw new Error("no video in this message: is it Spotter's settings topic, with its video on?");
    this.video = v;
    this.restart();
  }

  onResume() {
    this.restart();
  }

  /** Where to look for the video, best first. */
  urls() {
    const url = (this.cfg.url || '').trim();
    if (url) return [url];
    const v = this.video;
    if (!v) return [];
    const q = new URLSearchParams();
    if (v.key && this.ctx.hub.auth?.password) q.set('key', this.ctx.hub.auth.password);
    if (this.cfg.fps > 0) q.set('fps', String(this.cfg.fps));
    const qs = q.toString() ? `?${q}` : '';
    const hosts = [];
    try {
      // Connected straight to Spotter's broker (not through this page's server): that name works.
      const h = new URL(this.ctx.hub.url).hostname;
      if (h && h !== location.hostname) hosts.push(h);
    } catch {
      /* not connected */
    }
    hosts.push(...(v.addresses || []), v.host);
    return [...new Set(hosts.filter(Boolean))].map((h) => `http://${h.includes(':') ? `[${h}]` : h}:${v.port}${v.path || '/video.mjpg'}${qs}`);
  }

  /** Play what's wanted now: nothing while hidden or in Model, else the current addresses. */
  restart() {
    const urls = this.cfg.visible && !this.ctx.paused?.() ? this.urls() : [];
    if (urls.join(' ') === this.playing) return;
    this.stop();
    this.playing = urls.join(' ');
    if (!urls.length) return;
    if (this.video?.key && !this.ctx.hub.auth?.password && !this.cfg.url) {
      this.videoError = 'log in to MQTT (student or teacher) to see the video';
      return;
    }
    if (!this.worker) return this.showImg(urls[0]);
    this.loop(urls, this.run);
  }

  stop() {
    this.run++;
    this.worker?.postMessage({ stop: true });
    this.waiting?.resolve(null);
    this.waiting = null;
    this.playing = '';
    this.videoError = '';
    if (this.img.getAttribute('src')) this.img.removeAttribute('src'); // closes the <img>'s stream
  }

  async loop(urls, run) {
    for (let i = 0; run === this.run; i = (i + 1) % urls.length) {
      const end = await new Promise((resolve) => {
        this.waiting = { id: run, resolve };
        this.worker.postMessage({ play: urls[i], id: run });
      });
      if (run !== this.run) return;
      if (end?.network && this.cfg.url) return this.showImg(urls[i]); // fetch() not allowed: <img>
      if (end?.error) this.videoError = end.network ? `can't reach the video at ${new URL(urls[i]).host}` : end.error;
      if (i === urls.length - 1) await sleep(2000); // tried them all: wait, then again
    }
  }

  fromWorker(m) {
    if (m.id !== this.run) return; // from a stream that's been stopped
    if (m.frame) {
      if (this.ctx.paused?.()) return this.stop(); // back in Live, onResume() opens it again
      this.frames.tick();
      this.videoError = '';
      const size = `${m.frame[0]}×${m.frame[1]}`;
      if (this.meta.textContent !== size) this.meta.textContent = size;
      if (this.canvas.hidden) {
        this.canvas.hidden = false;
        this.img.hidden = true;
        this.empty.hidden = true;
      }
    } else if (m.done && this.waiting?.id === m.id) {
      this.waiting.resolve(m);
      this.waiting = null;
    }
  }

  showImg(url) {
    this.canvas.hidden = true;
    this.img.hidden = false;
    this.img.onload = () => (this.empty.hidden = true);
    this.img.onerror = () => {
      this.videoError = "couldn't open the video";
      setTimeout(() => this.playing && !this.img.hidden && (this.img.src = url), 5000);
    };
    this.img.src = url;
  }

  status() {
    if (!this.cfg.visible) return { level: 'off', text: 'hidden' };
    if (this.error) return { level: 'error', text: this.error };
    if (this.videoError) return { level: 'error', text: this.videoError };
    if (!(this.cfg.url || '').trim()) {
      if (!this.cfg.topic) return { level: 'warn', text: "set Spotter's topic or a URL" };
      if (!this.ctx.hub.connected && !this.video) return { level: 'off', text: 'MQTT not connected' };
      if (!this.video) return { level: 'idle', text: 'waiting for Spotter' };
    }
    if (!this.img.hidden) return this.img.naturalWidth ? { level: 'ok', text: 'playing' } : { level: 'idle', text: 'opening…' };
    if (!this.frames.count) return { level: 'idle', text: 'opening the video…' };
    if (this.frames.age > 2000) return { level: 'idle', text: 'no frames for a moment' };
    const hz = this.frames.hz;
    return { level: 'ok', text: `${hz < 10 ? hz.toFixed(1) : Math.round(hz)} fps` };
  }

  clear() {
    this.video = null;
    this.restart();
    this.worker?.postMessage({ clear: true });
    this.canvas.hidden = true;
    this.empty.hidden = false;
    this.meta.textContent = '';
  }

  dispose() {
    this.stop();
    this.worker?.terminate();
    this.ctx.hub.removeEventListener('state', this.onHub);
    super.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
/** A number or text from any topic (battery voltage, temperature, status...) with a sparkline. */
export class ValueDisplay extends OverlayDisplay {
  static whilePaused = 'process'; // cheap, and the history graph needs every sample at its time
  static type = 'value';
  static label = 'Value';
  static description = 'Show a number or text from a topic, with a history graph';
  static defaults = { topic: '', field: '', label: '', unit: '', decimals: 2, history: 30 };
  static fields = [
    F.topic,
    { key: 'field', label: 'Field', type: 'text', placeholder: 'e.g. voltage or data or ranges[0]', help: 'Dotted path into the JSON message. Leave empty to use the whole payload.' },
    { key: 'label', label: 'Label', type: 'text', placeholder: 'defaults to the topic' },
    { key: 'unit', label: 'Unit', type: 'text', placeholder: 'e.g. V, °C, %' },
    { key: 'decimals', label: 'Decimals', type: 'number', min: 0, max: 6, step: 1 },
    { key: 'history', label: 'Graph length', type: 'range', min: 0, max: 300, step: 5, unit: 's', help: '0 hides the graph.' },
  ];

  constructor(cfg, ctx) {
    super(cfg, ctx);
    this.card.classList.add('overlay-card--value');
    this.value = document.createElement('div');
    this.value.className = 'overlay-value';
    this.value.textContent = '–';
    this.spark = document.createElement('canvas');
    this.spark.className = 'overlay-spark';
    this.body.append(this.value, this.spark);
    this.samples = [];
    this.drawn = 0;
  }

  applyConfig() {
    this.render();
  }

  onMessage(msg) {
    const root = msg.json ?? msg.text;
    let v = getPath(root, this.cfg.field);
    if (v && typeof v === 'object' && 'data' in v && !this.cfg.field) v = v.data; // std_msgs style {data: ...}
    if (v === undefined) throw new Error(`no field "${this.cfg.field}" in the message`);
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : NaN;
    if (Number.isFinite(n)) {
      this.samples.push({ t: msg.time, v: n });
      this.text = `${n.toFixed(Math.max(0, Math.min(6, this.cfg.decimals | 0)))}${this.cfg.unit ? ` ${this.cfg.unit}` : ''}`;
    } else {
      this.text = typeof v === 'string' ? v : JSON.stringify(v);
    }
    this.dirty = true;
  }

  tick(now) {
    const cutoff = now - this.cfg.history * 1000;
    while (this.samples.length > 1 && this.samples[0].t < cutoff) this.samples.shift();
    if (this.dirty || (this.samples.length > 1 && now - this.drawn > 250)) this.render(now);
  }

  render(now = performance.now()) {
    this.dirty = false;
    this.drawn = now;
    if (this.text !== undefined) this.value.textContent = this.text;
    const show = this.cfg.history > 0 && this.samples.length > 1;
    this.spark.hidden = !show;
    if (!show) return;
    const dpr = window.devicePixelRatio || 1;
    const w = this.spark.clientWidth || 200;
    const h = this.spark.clientHeight || 36;
    if (this.spark.width !== Math.round(w * dpr)) this.spark.width = Math.round(w * dpr);
    if (this.spark.height !== Math.round(h * dpr)) this.spark.height = Math.round(h * dpr);
    const g = this.spark.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of this.samples) {
      lo = Math.min(lo, s.v);
      hi = Math.max(hi, s.v);
    }
    if (hi - lo < 1e-9) {
      hi += 0.5;
      lo -= 0.5;
    }
    // Span the window, or just the data so far while the window is still filling.
    const t0 = Math.max(now - this.cfg.history * 1000, this.samples[0].t);
    const span = Math.max(now - t0, 1);
    const x = (t) => 30 + ((t - t0) / span) * (w - 32);
    const y = (v) => h - 3 - ((v - lo) / (hi - lo)) * (h - 6);
    g.beginPath();
    this.samples.forEach((s, i) => (i ? g.lineTo(x(s.t), y(s.v)) : g.moveTo(x(s.t), y(s.v))));
    g.strokeStyle = '#c73737';
    g.lineWidth = 1.5;
    g.stroke();
    const style = getComputedStyle(this.card);
    g.fillStyle = style.getPropertyValue('--muted') || '#888';
    g.font = '10px Manjari, sans-serif';
    g.fillText(fmtShort(hi), 2, 10);
    g.fillText(fmtShort(lo), 2, h - 2);
  }

  clear() {
    this.samples = [];
    this.text = undefined;
    this.value.textContent = '–';
    this.render();
  }
}

const fmtShort = (v) => (Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v !== 0) ? v.toExponential(1) : +v.toFixed(2)).toString();
