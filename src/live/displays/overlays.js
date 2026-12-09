import { Display, F } from './base.js';
import { decodeImage, getPath } from '../../mqtt/messages.js';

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
