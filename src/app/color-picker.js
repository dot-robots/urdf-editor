// A colour picker in the page: an area for the shade, a bar for the hue, the hex code and swatches.
// The browser's own (<input type="color">) looks and works differently everywhere.

/** '#rrggbb' to [hue 0-360, saturation 0-1, brightness 0-1]. */
export function hexToHsv(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, max ? d / max : 0, max];
}

export function hsvToHex([h, s, v]) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0');
  };
  return `#${f(5)}${f(3)}${f(1)}`;
}

/** What someone typed as '#rrggbb', or null: with or without #, 3 or 6 digits. */
export function parseHex(text) {
  const digits = text.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(digits)) return `#${digits}`;
  return /^[0-9a-f]{3}$/.test(digits) ? `#${[...digits].map((c) => c + c).join('')}` : null;
}

let last = [0, 0, 0]; // grey and black have no hue of their own: keep the one that was chosen

/** Fills host. onInput(hex) while choosing, onChange(hex) once it's chosen. swatches: [{ hex, name }] */
export function colorPicker(host, hex, { swatches, onInput, onChange }) {
  let hsv = hsvToHex(last) === hex ? last : hexToHsv(hex);
  let before = null; // the colour when a drag began
  host.innerHTML = `
    <div class="picker-shade" data-field="shade" tabindex="0" role="slider" aria-label="Shade: arrow keys" aria-valuemin="0" aria-valuemax="100"><i></i></div>
    <input class="picker-hue" data-field="hue" type="range" min="0" max="359" aria-label="Hue" />
    <input class="picker-hex" data-field="hex" type="text" aria-label="Hex code" spellcheck="false" autocomplete="off" maxlength="7" />
    <div class="picker-swatches"></div>`;
  const [shade, hue, code, row] = host.children;
  const show = () => {
    const now = hsvToHex(hsv);
    shade.style.setProperty('--hue', `hsl(${hsv[0]} 100% 50%)`);
    shade.firstChild.style.cssText = `left: ${hsv[1] * 100}%; top: ${(1 - hsv[2]) * 100}%; background: ${now}`;
    shade.setAttribute('aria-valuenow', Math.round(hsv[2] * 100));
    shade.setAttribute('aria-valuetext', `Saturation ${Math.round(hsv[1] * 100)}%, brightness ${Math.round(hsv[2] * 100)}%`);
    hue.value = hsv[0];
    code.value = code.defaultValue = now;
    for (const b of row.children) b.setAttribute('aria-pressed', b.dataset.hex === now);
  };
  const choose = (next, done) => {
    last = hsv = next[1] ? next : [hsv[0], next[1], next[2]]; // a grey keeps the hue
    show();
    (done ? onChange : onInput)(hsvToHex(hsv));
  };
  const limit = (v) => Math.min(1, Math.max(0, v));

  for (const { hex: color, name } of swatches) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.hex = color;
    b.style.background = color;
    b.title = name || color;
    b.setAttribute('aria-label', name ? `${name}, ${color}` : color);
    b.onclick = () => choose(hexToHsv(color), true);
    row.append(b);
  }
  const at = (e) => {
    const r = shade.getBoundingClientRect();
    return [hsv[0], limit((e.clientX - r.left) / r.width), 1 - limit((e.clientY - r.top) / r.height)];
  };
  shade.onpointerdown = (e) => {
    if (e.button) return;
    shade.setPointerCapture(e.pointerId);
    before = hsv;
    choose(at(e));
  };
  shade.onpointermove = (e) => before && choose(at(e));
  shade.onpointerup = (e) => {
    if (!before) return;
    before = null;
    choose(at(e), true);
  };
  shade.onpointercancel = () => {
    if (before) choose(before, true);
    before = null;
  };
  shade.onkeydown = (e) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (!by) return;
    e.preventDefault();
    const step = e.shiftKey ? 0.1 : 0.02;
    choose([hsv[0], limit(hsv[1] + by[0] * step), limit(hsv[2] + by[1] * step)], true);
  };
  hue.oninput = () => choose((hsv = [Number(hue.value), hsv[1], hsv[2]]));
  hue.onchange = () => choose((hsv = [Number(hue.value), hsv[1], hsv[2]]), true);
  code.onchange = () => {
    const typed = parseHex(code.value);
    if (typed) choose(hexToHsv(typed), true);
    else show();
  };
  show();
}
