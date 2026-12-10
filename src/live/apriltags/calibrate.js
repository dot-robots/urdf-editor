// Guided lens calibration for ceiling_camera.py. The Pi does the vision (finds the chessboard,
// decides when a view is worth keeping, works out the lens and saves it); this dialog shows what
// the camera sees and says what to do next. Commands go to <prefix>/calibrate, the Pi's status
// comes back (retained) on <prefix>/calibration and its picture on <prefix>/calibration/image.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const STORE = 'dot-viewer.calibration-board';
const PAPER = { A4: [297, 210], Letter: [279.4, 215.9], A3: [420, 297] }; // landscape, mm
const MARGIN = 15; // mm of white around the board (the detector needs some)

const pct = (x, digits = 1) => `${(100 * x).toFixed(digits)} %`;
const signed = (x, digits = 1) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(digits)}`;

/** The biggest whole-millimetre square that fits the paper with a margin. */
export function boardSquare(cols, rows, paper) {
  const [w, h] = PAPER[paper] || PAPER.A4;
  return Math.max(5, Math.floor(Math.min((w - 2 * MARGIN) / (cols + 1), (h - 2 * MARGIN) / (rows + 1))));
}

const MIRROR_KEY = 'dot-viewer:calibrate-mirror';

/** A print-ready page with the chessboard at exact size, in a new tab. */
export function printBoard(cols, rows, square, paper) {
  const [w, h] = PAPER[paper] || PAPER.A4;
  const bw = (cols + 1) * square;
  const bh = (rows + 1) * square;
  let rects = '';
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) if ((i + j) % 2 === 0) rects += `<rect x="${i * square}" y="${j * square}" width="${square}" height="${square}"/>`;
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Chessboard ${cols} x ${rows} inner corners, ${square} mm</title><style>
  @page { size: ${w}mm ${h}mm; margin: 0; }
  html, body { margin: 0; font-family: system-ui, sans-serif; }
  .page { width: ${w}mm; height: ${h}mm; position: relative; overflow: hidden; background: #fff; }
  svg { position: absolute; left: ${(w - bw) / 2}mm; top: ${(h - bh) / 2}mm; width: ${bw}mm; height: ${bh}mm; shape-rendering: crispEdges; }
  .rule { position: absolute; left: ${(w - 100) / 2}mm; bottom: 10mm; width: 100mm; height: 1.6mm; border: 0.25mm solid #666; border-top: 0; box-sizing: border-box; }
  .cap { position: absolute; left: 0; right: 0; bottom: 4mm; text-align: center; font-size: 8pt; color: #666; }
  .tips { max-width: 760px; margin: 18px auto; padding: 14px 18px; background: #fff; border-radius: 12px; line-height: 1.5; font-size: 14px; }
  .tips button { font: inherit; font-weight: 700; padding: 6px 16px; border-radius: 999px; border: 1.5px solid #000; background: #fff; cursor: pointer; }
  @media screen { body { background: #8a8a8a; padding-bottom: 20px; } .page { margin: 0 auto; box-shadow: 0 6px 24px rgba(0,0,0,.3); } }
  @media print { .tips { display: none; } }
</style></head><body>
<div class="tips"><b>Print it at 100 %</b> ("actual size", not "fit to page"), landscape, on ${paper}.
Then check the 100 mm line at the bottom with a ruler, measure one square (edge to edge, across several squares for accuracy),
and glue the page flat to something stiff. <button onclick="print()">Print</button></div>
<div class="page"><svg viewBox="0 0 ${bw} ${bh}">${rects}</svg><div class="rule"></div>
<div class="cap">${cols} × ${rows} inner corners · ${square} mm squares · the line above is 100 mm long</div></div>
</body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const win = window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return !!win;
}

function loadBoard() {
  try {
    return { cols: 9, rows: 6, square_mm: 25, paper: 'A4', wide: false, ...JSON.parse(localStorage.getItem(STORE) || '{}') };
  } catch {
    return { cols: 9, rows: 6, square_mm: 25, paper: 'A4', wide: false };
  }
}

/** One line about a lens, as the Pi describes it (config.lens / status.lens). */
export function lensSummary(lens) {
  if (!lens) return { text: 'Lens: not known yet (the Pi says once the camera has started).', level: 'muted' };
  if (lens.source !== 'calibration') {
    return {
      text: `Lens: guessed from a ${Number(lens.hfov).toFixed(0)}° field of view, so distances are only good to about ±${Number(lens.lens_error_percent).toFixed(0)} %. Calibrating it makes them several times better.`,
      level: 'warn',
    };
  }
  const bits = [`calibrated${lens.date ? ` ${lens.date.split(' ')[0]}` : ''}`];
  if (lens.views) bits.push(`${lens.views} views`);
  if (lens.rms != null) bits.push(`fit ${Number(lens.rms).toFixed(2)} px`);
  bits.push(`${Number(lens.hfov).toFixed(1)}° wide`);
  bits.push(`distances good to about ±${Number(lens.lens_error_percent).toFixed(1)} %`);
  return { text: `Lens: ${bits.join(' · ')}.${lens.warning ? ` ${lens.warning}` : ''}`, level: lens.warning ? 'warn' : 'ok' };
}

let current = null;

/** Open the calibration dialog (or bring back the open one). topics: {calibrate, calibration, image}. */
export function openCalibration(opts) {
  if (current) {
    if (!current.dlg.open) current.dlg.showModal();
    return current;
  }
  current = new CalibrationDialog(opts);
  return current;
}

class CalibrationDialog {
  constructor({ hub, topics, toast, lens }) {
    this.hub = hub;
    this.topics = topics;
    this.toast = toast || (() => {});
    this.lens = lens || null;
    this.status = null;
    this.pending = ''; // a command sent and not answered yet
    this.imgUrl = '';
    this.imgAt = 0;
    this.board = loadBoard();
    this.stepsKey = '';
    this.barsKey = '';
    this.build();
    this.unsubs = [
      hub.subscribe(topics.calibration, (m) => this.onStatus(m.json)),
      hub.subscribe(topics.image, (m) => this.onImage(m.bytes)),
    ];
    this.timer = setInterval(() => this.render(), 1000);
    this.dlg.showModal();
    this.render();
  }

  build() {
    const b = this.board;
    const dlg = document.createElement('dialog');
    dlg.className = 'picker cal-dialog';
    dlg.innerHTML = `
      <div class="cal-head"><h3>Calibrate the camera's lens</h3><span class="badge cal-phase"></span><div class="spacer"></div>
        <button class="icon-btn cal-x" type="button" title="Close" aria-label="Close">✕</button></div>
      <div class="cal-setup">
        <p class="cal-lens"></p>
        <p class="cal-msg" hidden></p>
        <p>The Pi learns exactly how its lens bends the picture by watching a printed chessboard that you hold under it in a dozen or so places and tilts. This page says where to hold it next; a view is taken by itself when you hold the board still somewhere it's needed. It takes about five minutes.</p>
        <ol class="cal-needs">
          <li><b>A chessboard,</b> printed at 100 % and glued or taped flat to something stiff (card, a clipboard, a tray). It must stay flat.</li>
          <li><b>Even light</b> on the board: no glare or shadows across it.</li>
          <li><b>Reach.</b> Stand under the camera and hold the board up toward it (a step stool helps), or calibrate the camera before mounting it, at the same resolution and focus.</li>
        </ol>
        <div class="cal-board">
          <label class="field cal-num"><span>Inner corners across</span><input type="number" min="3" max="30" step="1" data-k="cols" value="${b.cols}"></label>
          <label class="field cal-num"><span>Inner corners down</span><input type="number" min="3" max="30" step="1" data-k="rows" value="${b.rows}"></label>
          <label class="field cal-num"><span>Square (mm)</span><input type="number" min="2" max="500" step="0.1" data-k="square_mm" value="${b.square_mm}"></label>
          <label class="field cal-num"><span>Paper</span><select data-k="paper">${Object.keys(PAPER).map((p) => `<option ${p === b.paper ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
          <button class="btn small cal-print" type="button">Print a board…</button>
        </div>
        <p class="field-help">Inner corners are where four squares meet: a board of 10 × 7 squares has 9 × 6. Printing one sets the square size for the paper; measure a printed square and correct it if your printer scaled it (roughly right is enough: the lens comes out the same).</p>
        <label class="check cal-wide"><input type="checkbox" data-k="wide" ${b.wide ? 'checked' : ''}/><span class="checkbox"></span><span>Very wide lens (over 100°, e.g. Camera Module 3 Wide): fit one more distortion term</span></label>
      </div>
      <div class="cal-main" hidden>
        <div class="cal-pic"><img alt="What the camera sees"><button type="button" class="btn cal-mirror" title="Show the picture like a mirror, so it moves the way you do when you face the camera">Mirror</button><p class="cal-nopic">Waiting for the camera's picture…</p><p class="cal-caption"></p></div>
        <div class="cal-side">
          <div class="cal-run">
            <p class="cal-instr"></p>
            <div class="cal-hintrow"><span class="cal-hint"></span><div class="cal-still" title="Hold still until this fills"><i></i></div></div>
            <p class="cal-event"></p>
            <div class="cal-counts"></div>
            <ol class="cal-steps"></ol>
          </div>
          <div class="cal-result">
            <p class="cal-verdict"></p>
            <table class="cal-table"><tbody></tbody></table>
            <ul class="cal-advice"></ul>
            <div class="cal-views"><span>Each view's fit (px)</span><div class="cal-bars"></div></div>
          </div>
          <p class="field-error cal-error" hidden></p>
        </div>
      </div>
      <div class="picker-actions cal-actions"></div>`;
    document.body.appendChild(dlg);
    this.dlg = dlg;
    const $ = (s) => dlg.querySelector(s);
    this.el = {
      phase: $('.cal-phase'),
      setup: $('.cal-setup'),
      lens: $('.cal-lens'),
      msg: $('.cal-msg'),
      main: $('.cal-main'),
      img: $('.cal-pic img'),
      mirror: $('.cal-mirror'),
      nopic: $('.cal-nopic'),
      caption: $('.cal-caption'),
      run: $('.cal-run'),
      instr: $('.cal-instr'),
      hint: $('.cal-hint'),
      still: $('.cal-still i'),
      event: $('.cal-event'),
      counts: $('.cal-counts'),
      steps: $('.cal-steps'),
      result: $('.cal-result'),
      verdict: $('.cal-verdict'),
      table: $('.cal-table tbody'),
      advice: $('.cal-advice'),
      views: $('.cal-views'),
      bars: $('.cal-bars'),
      error: $('.cal-error'),
      actions: $('.cal-actions'),
    };
    // Mirrored (the default): moving the board right moves it right on screen, as in a mirror.
    // The Pi's instructions name the picture's own sides, so "left" and "right" swap with it.
    this.mirrored = localStorage.getItem(MIRROR_KEY) !== 'no';
    const applyMirror = () => {
      this.el.img.classList.toggle('mirrored', this.mirrored);
      this.el.mirror.setAttribute('aria-pressed', String(this.mirrored));
    };
    applyMirror();
    this.el.mirror.addEventListener('click', () => {
      this.mirrored = !this.mirrored;
      localStorage.setItem(MIRROR_KEY, this.mirrored ? 'yes' : 'no');
      applyMirror();
      this.render();
    });
    $('.cal-x').addEventListener('click', () => this.requestClose());
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault(); // Esc: the same as the close button (it may need to ask first)
      this.requestClose();
    });
    for (const input of dlg.querySelectorAll('.cal-setup [data-k]')) {
      input.addEventListener('change', () => this.readBoard());
    }
    $('.cal-print').addEventListener('click', () => {
      this.readBoard();
      const b = this.board;
      const sq = boardSquare(b.cols, b.rows, b.paper);
      if (!printBoard(b.cols, b.rows, sq, b.paper)) this.toast('The browser blocked the new tab: allow pop-ups for the viewer.', true);
      b.square_mm = sq;
      dlg.querySelector('[data-k="square_mm"]').value = sq;
      this.saveBoard();
    });
    this.el.actions.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-cmd]');
      if (btn && !btn.disabled) this.act(btn.dataset.cmd);
    });
  }

  readBoard() {
    const b = this.board;
    const num = (k, lo, hi, int) => {
      const v = Number(this.dlg.querySelector(`[data-k="${k}"]`).value);
      if (Number.isFinite(v) && v >= lo && v <= hi) b[k] = int ? Math.round(v) : v;
    };
    num('cols', 3, 30, true);
    num('rows', 3, 30, true);
    num('square_mm', 2, 500, false);
    b.paper = this.dlg.querySelector('[data-k="paper"]').value;
    b.wide = this.dlg.querySelector('[data-k="wide"]').checked;
    this.saveBoard();
  }

  saveBoard() {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.board));
    } catch {
      /* private mode */
    }
  }

  // ---- talking to the Pi --------------------------------------------------------------------

  send(cmd, extra = {}) {
    const ok = this.hub.publish(this.topics.calibrate, { cmd, ...extra });
    if (!ok) {
      this.toast('Not sent: MQTT is not connected.', true);
      return false;
    }
    this.pending = cmd;
    clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => {
      if (this.pending !== cmd) return;
      this.pending = '';
      this.localError = cmd === 'start' ? "The Pi didn't answer. Is ceiling_camera.py running (a version that can calibrate)?" : "The Pi didn't answer.";
      this.render();
    }, cmd === 'calibrate' || cmd === 'drop_worst' ? 30000 : 6000);
    this.localError = '';
    this.render();
    return true;
  }

  act(cmd) {
    if (cmd === 'start') {
      this.readBoard();
      const b = this.board;
      this.send('start', { cols: b.cols, rows: b.rows, square_mm: b.square_mm, wide: b.wide });
    } else if (cmd === 'close') {
      this.close();
    } else if (cmd === 'cancel') {
      this.requestClose();
    } else {
      this.send(cmd);
    }
  }

  onStatus(st) {
    if (!st || typeof st !== 'object') return;
    this.status = st;
    this.pending = '';
    if (st.lens) this.lens = st.lens;
    this.render();
  }

  onImage(bytes) {
    if (!bytes?.length) return;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    const old = this.imgUrl;
    this.el.img.onload = () => old && URL.revokeObjectURL(old);
    this.el.img.src = url;
    this.imgUrl = url;
    this.imgAt = performance.now();
    this.el.img.hidden = false;
    this.el.nopic.hidden = true;
  }

  requestClose() {
    const st = this.status;
    if (st && st.phase && st.phase !== 'idle') {
      const n = st.views || 0;
      if (n && !confirm(`Stop calibrating? The ${n} view${n === 1 ? '' : 's'} taken so far will be dropped, and the lens stays as it was.`)) return;
      this.hub.publish(this.topics.calibrate, { cmd: 'cancel' });
    }
    this.close();
  }

  close() {
    for (const u of this.unsubs) u();
    clearInterval(this.timer);
    clearTimeout(this.pendingTimer);
    if (this.imgUrl) URL.revokeObjectURL(this.imgUrl);
    this.dlg.close();
    this.dlg.remove();
    if (current === this) current = null;
  }

  // ---- drawing ------------------------------------------------------------------------------

  render() {
    if (!this.dlg.isConnected) return;
    const st = this.status;
    const phase = st?.phase || 'idle';
    const el = this.el;
    const labels = { idle: ['Not started', 'badge--muted'], capturing: ['Taking views', 'badge--live'], result: ['Result', 'badge--warn'] };
    const [label, cls] = labels[phase] || labels.idle;
    el.phase.textContent = this.pending === 'start' ? 'Starting…' : label;
    el.phase.className = `badge cal-phase ${cls}`;
    el.setup.hidden = phase !== 'idle';
    el.main.hidden = phase === 'idle';
    this.dlg.classList.toggle('cal-wide-dialog', phase !== 'idle');
    const error = this.localError || st?.error || '';
    el.error.textContent = error;
    el.error.hidden = !error || phase === 'idle';
    if (phase === 'idle') this.renderSetup(st, error);
    else {
      const stale = !this.imgAt || performance.now() - this.imgAt > 4000;
      el.nopic.hidden = !stale;
      el.nopic.textContent = this.imgAt ? 'No new picture from the Pi for a few seconds…' : "Waiting for the camera's picture…";
      el.img.hidden = !this.imgAt;
      el.run.hidden = phase !== 'capturing';
      el.result.hidden = phase !== 'result';
      if (phase === 'capturing') this.renderRun(st);
      else this.renderResult(st);
    }
    this.renderActions(phase, st);
  }

  renderSetup(st, error) {
    const el = this.el;
    const s = lensSummary(this.lens);
    el.lens.textContent = s.text;
    el.lens.className = `cal-lens cal-lens--${s.level}`;
    const msg = error || st?.message || '';
    el.msg.textContent = msg;
    el.msg.hidden = !msg;
    el.msg.className = `cal-msg${error || /^Couldn't|^Calibrating needs/.test(msg) ? ' cal-msg--error' : /^Saved/.test(msg) ? ' cal-msg--ok' : ''}`;
  }

  /** The Pi's words for the picture's sides, as shown: swapped when it's mirrored. */
  lr(text) {
    if (!this.mirrored) return text;
    const swap = { left: 'right', right: 'left', Left: 'Right', Right: 'Left' };
    return text.replace(/\b(left|right|Left|Right)\b/g, (w) => swap[w]);
  }

  renderRun(st) {
    const el = this.el;
    const instr = this.lr(st.instruction || '');
    if (el.instr.textContent !== instr) el.instr.textContent = instr;
    el.hint.textContent = st.hint || '';
    el.hint.className = `cal-hint${st.found ? '' : ' cal-hint--lost'}`;
    el.still.style.width = `${Math.round(100 * (st.still || 0))}%`;
    el.event.textContent = this.lr(st.event || '');
    el.caption.textContent = 'Green: the parts of the picture covered so far. Dashed box: where to put the board next.';
    const need = st.views < st.min_views ? `${st.min_views - st.views} more needed` : st.views < st.good_views ? `${st.good_views}+ is better` : 'plenty';
    el.counts.innerHTML = `<div><b>${st.views}</b> view${st.views === 1 ? '' : 's'} <span>(${esc(need)})</span></div>
      <div class="cal-cover" title="How much of the picture the board has covered"><span>Covered</span><div class="cal-meter"><i style="width:${Math.round(100 * st.coverage)}%"></i></div><b>${Math.round(100 * st.coverage)} %</b></div>
      <div><b>${st.tilted}</b> tilted</div>`;
    const key = JSON.stringify(st.steps) + this.mirrored;
    if (key !== this.stepsKey) {
      this.stepsKey = key;
      const icon = { done: '✓', skipped: '–', current: '›', todo: '' };
      el.steps.innerHTML = (st.steps || [])
        .map((s) => `<li class="cal-step cal-step--${s.state}"><i>${icon[s.state] ?? ''}</i>${esc(this.lr(s.label))}${s.state === 'skipped' ? ' <span>(skipped)</span>' : ''}</li>`)
        .join('');
    }
  }

  renderResult(st) {
    const el = this.el;
    const r = st.result;
    el.caption.textContent = 'The live picture with the lens corrected: straight edges in the room should look straight against the green lines.';
    if (!r) return;
    const verdicts = {
      good: ['Good calibration', 'cal-verdict--good', 'Save it to use it.'],
      ok: ['Usable', 'cal-verdict--ok', 'It is better than before; the tips below make it better still.'],
      poor: ['Not good enough yet', 'cal-verdict--poor', 'Follow the tips below, or start again.'],
    };
    const [v, cls, sub] = verdicts[r.verdict] || verdicts.ok;
    el.verdict.className = `cal-verdict ${cls}`;
    el.verdict.innerHTML = `<b>${v}</b><span>${esc(sub)}</span>`;
    const b = r.before || {};
    const lensErr = Math.max(0.3, (100 * r.std.fx) / r.fx);
    const wasErr = this.lens?.lens_error_percent;
    const rows = [
      ['Fit', `${r.rms.toFixed(2)} px`, 'how far the board\'s corners are from where the lens model puts them (under 0.5 px is good)'],
      ['Focal length', `${r.fx.toFixed(1)} px ± ${pct(r.std.fx / r.fx, 2)}`, b.fx ? `was ${b.fx.toFixed(1)} (${b.source === 'guess' ? 'guessed' : 'calibrated'}): ${signed(r.focal_change_percent, 1)} %` : ''],
      ['Field of view', `${r.hfov.toFixed(1)}° × ${r.vfov.toFixed(1)}°`, b.hfov ? `was ${b.hfov.toFixed(1)}° wide` : ''],
      ['Optical centre', `${signed(r.cx - (st.size[0] - 1) / 2)}, ${signed(r.cy - (st.size[1] - 1) / 2)} px from the middle`, `± ${r.std.cx.toFixed(1)}, ${r.std.cy.toFixed(1)} px`],
      ['Distortion', `moves the picture's corners ${r.corner_shift_px.toFixed(1)} px`, b.source === 'guess' ? 'not corrected before' : `was ${Number(b.corner_shift_px || 0).toFixed(1)} px`],
      ['Views', `${r.views} (${r.tilted} tilted) · ${Math.round(100 * r.coverage)} % of the picture covered`, ''],
      ['Tag distances', `good to about ±${lensErr.toFixed(1)} %`, wasErr != null ? `was ±${Number(wasErr).toFixed(1)} % (what the tags' error estimates assume)` : ''],
    ];
    el.table.innerHTML = rows.map(([k, val, help]) => `<tr><th>${esc(k)}</th><td>${esc(val)}${help ? `<span>${esc(help)}</span>` : ''}</td></tr>`).join('');
    el.advice.innerHTML = (r.advice || []).map((a) => `<li>${esc(a)}</li>`).join('');
    el.advice.hidden = !r.advice?.length;
    const key = JSON.stringify([r.per_view, r.outliers]);
    if (key !== this.barsKey) {
      this.barsKey = key;
      const max = Math.max(...r.per_view, 1e-6);
      const bad = new Set(r.outliers);
      el.bars.innerHTML = r.per_view
        .map((e, i) => `<i class="${bad.has(i) ? 'bad' : ''}" style="height:${Math.max(4, Math.round((100 * e) / max))}%" title="View ${i + 1}: ${e.toFixed(2)} px${bad.has(i) ? ' (fits much worse than the rest)' : ''}"></i>`)
        .join('');
      el.views.dataset.max = max.toFixed(2);
    }
  }

  renderActions(phase, st) {
    const busy = !!this.pending;
    const btn = (cmd, text, { primary = false, disabled = false, title = '' } = {}) =>
      `<button class="btn${primary ? ' btn-primary' : ''}" type="button" data-cmd="${cmd}" ${disabled || (busy && cmd !== 'cancel' && cmd !== 'close') ? 'disabled' : ''} title="${esc(title)}">${esc(text)}</button>`;
    let html;
    if (phase === 'capturing') {
      const cur = (st.steps || []).find((s) => s.state === 'current');
      const enough = st.views >= st.min_views;
      html = `${btn('cancel', 'Cancel')}<div class="spacer"></div>
        ${btn('undo', 'Undo last view', { disabled: !st.views })}
        ${btn('skip', 'Skip this step', { disabled: !cur, title: "Can't get the board there? Skip it; others make up for it" })}
        ${btn('capture', 'Take this view', { disabled: !st.found, title: 'Take the view now instead of waiting for the board to be still' })}
        ${btn('calibrate', this.pending === 'calibrate' ? 'Working it out…' : enough ? 'Work out the lens' : `Work out the lens (${st.views}/${st.min_views})`, { primary: true, disabled: !enough })}`;
    } else if (phase === 'result') {
      const n = st.result?.outliers?.length || 0;
      html = `${btn('cancel', 'Cancel')}<div class="spacer"></div>
        ${n ? btn('drop_worst', `Drop the ${n === 1 ? 'worst view' : `${n} worst views`}`) : ''}
        ${btn('back', 'Add more views')}
        ${btn('save', this.pending === 'save' ? 'Saving…' : 'Save and use', { primary: true })}`;
    } else {
      html = `${btn('close', 'Close')}<div class="spacer"></div>${btn('start', this.pending === 'start' ? 'Starting…' : 'Start', { primary: true })}`;
    }
    if (html !== this.actionsHtml) {
      this.actionsHtml = html;
      this.el.actions.innerHTML = html;
    }
  }
}
