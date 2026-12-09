// Small schema-driven form used for robot and display settings.
//
// field: { key, label, type, help?, placeholder?, min?, max?, step?, unit?, options?: [[value, label]] }
// types: text | topic | frame | number | range | select | checkbox | color | vec3 | angles3
//   topic/frame: text inputs with autocompletion from #topicList / #frameList
//   vec3: three numbers (metres); angles3: three angles shown in degrees, stored in radians

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const DEG = 180 / Math.PI;
const round = (v, d = 4) => +Number(v).toFixed(d);

/** A number input holds a complete number (not empty or half-typed like "-"). */
const numberReady = (inp) => inp.value !== '' && !inp.validity.badInput;

export function renderForm(container, fields, values, onChange) {
  container.textContent = '';
  container.classList.add('form');
  for (const f of fields) {
    const id = `f-${Math.random().toString(36).slice(2, 8)}`;
    const wrap = document.createElement('div');
    wrap.className = `form-row form-row--${f.type}`;
    const value = values[f.key] ?? f.default;
    const label = `<label for="${id}">${esc(f.label)}${f.unit && f.type !== 'range' ? ` <small>(${esc(f.unit)})</small>` : ''}</label>`;

    switch (f.type) {
      case 'heading': {
        wrap.innerHTML = `<h4 class="form-heading">${esc(f.label)}</h4>`;
        break;
      }
      case 'checkbox': {
        wrap.innerHTML = `<label class="check"><input type="checkbox" id="${id}" ${value ? 'checked' : ''}/><span class="checkbox"></span><span>${esc(f.label)}</span></label>`;
        wrap.querySelector('input').addEventListener('change', (e) => onChange({ [f.key]: e.target.checked }));
        break;
      }
      case 'select': {
        wrap.innerHTML = `${label}<select id="${id}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
        wrap.querySelector('select').addEventListener('change', (e) => onChange({ [f.key]: e.target.value }));
        break;
      }
      case 'range': {
        const fmt = (v) => `${round(v, 2)}${f.unit ? ` ${f.unit}` : ''}`;
        wrap.innerHTML = `<div class="range-head"><label for="${id}">${esc(f.label)}</label><output>${fmt(value)}</output></div>
          <input type="range" class="dot-range" id="${id}" min="${f.min}" max="${f.max}" step="${f.step ?? 'any'}" value="${value}"/>`;
        const out = wrap.querySelector('output');
        wrap.querySelector('input').addEventListener('input', (e) => {
          out.textContent = fmt(e.target.value);
          onChange({ [f.key]: Number(e.target.value) });
        });
        break;
      }
      case 'number': {
        wrap.innerHTML = `${label}<input type="number" id="${id}" value="${esc(value)}" step="${f.step ?? 'any'}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''}/>`;
        const inp = wrap.querySelector('input');
        // Applies as the value changes (typing, holding an arrow or the spinner), not just on blur.
        const send = () => {
          if (!numberReady(inp)) return;
          const v = Number(inp.value);
          if (Number.isFinite(v)) onChange({ [f.key]: v });
        };
        inp.addEventListener('input', send);
        inp.addEventListener('change', send);
        break;
      }
      case 'color': {
        wrap.innerHTML = `${label}<input type="color" id="${id}" value="${esc(value)}"/>`;
        wrap.querySelector('input').addEventListener('input', (e) => onChange({ [f.key]: e.target.value }));
        break;
      }
      case 'vec3':
      case 'angles3': {
        const angles = f.type === 'angles3';
        const v = (value || [0, 0, 0]).map((x) => round(angles ? x * DEG : x, angles ? 2 : 4));
        const names = f.names || (angles ? ['roll', 'pitch', 'yaw'] : ['x', 'y', 'z']);
        // Arrow keys / the spinner step 1 cm or 1° (any value can still be typed).
        const step = f.step ?? (angles ? 1 : 0.01);
        wrap.innerHTML = `${label}<div class="vec3">${names
          .map((n, i) => `<label><span>${n}</span><input type="number" step="${step}" value="${v[i]}" ${i === 0 ? `id="${id}"` : ''}/></label>`)
          .join('')}</div>`;
        const inputs = [...wrap.querySelectorAll('input')];
        // Live: the robot moves while you type or hold an arrow. Half-typed values ("-", "1e") wait.
        const send = (live) => {
          if (live && !inputs.every(numberReady)) return;
          const nums = inputs.map((x) => Number(x.value) || 0);
          onChange({ [f.key]: angles ? nums.map((x) => x / DEG) : nums });
        };
        for (const inp of inputs) {
          inp.addEventListener('input', () => send(true));
          inp.addEventListener('change', () => send(false));
        }
        break;
      }
      default: {
        // text, topic, frame
        const list = f.type === 'topic' ? 'topicList' : f.type === 'frame' ? 'frameList' : '';
        wrap.innerHTML = `${label}<input type="text" id="${id}" value="${esc(value)}" placeholder="${esc(f.placeholder || '')}" spellcheck="false" autocomplete="off" ${list ? `list="${list}"` : ''}/>`;
        const input = wrap.querySelector('input');
        // Commit on change (blur/enter/pick from list) so half-typed topics aren't subscribed to.
        input.addEventListener('change', () => onChange({ [f.key]: input.value.trim() }));
        input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
      }
    }
    if (f.help) {
      const help = document.createElement('p');
      help.className = 'field-help';
      help.textContent = f.help;
      wrap.appendChild(help);
    }
    container.appendChild(wrap);
  }
}
