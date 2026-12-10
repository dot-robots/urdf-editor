/**
 * Plays an MJPEG stream (Spotter's video, or any camera's) into a canvas, away from the page's
 * main thread: a busy page (a big 3D scene, a slow laptop) can't hold the video up.
 *
 * The VideoDisplay sends {canvas} (an OffscreenCanvas) once, then {play: url, id} or {stop: true}
 * or {clear: true}. This answers {id, frame: [width, height]} for each frame drawn, and
 * {id, bitmap} about {floor} ms apart while that's set (> 0: the picture laid on the floor), and
 * {id, done: true, error, network} when a stream ends (error: why, if it failed; network: it
 * couldn't be fetched at all, e.g. the camera doesn't allow other sites to read it).
 */

const CRLF2 = new Uint8Array([13, 10, 13, 10]);

function indexOf(buf, pat, from = 0) {
  outer: for (let i = from; i <= buf.length - pat.length; i++) {
    for (let j = 0; j < pat.length; j++) if (buf[i + j] !== pat[j]) continue outer;
    return i;
  }
  return -1;
}

/** The JPEGs of an MJPEG stream as they arrive; when several come in at once, only the newest. */
async function* mjpegFrames(reader, boundary) {
  const delim = boundary ? new TextEncoder().encode(`\r\n--${boundary}`) : null;
  const text = new TextDecoder();
  let buf = new Uint8Array(0);
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const joined = new Uint8Array(buf.length + value.length);
    joined.set(buf);
    joined.set(value, buf.length);
    buf = joined;
    let pos = 0;
    let newest = null;
    for (;;) {
      const head = indexOf(buf, CRLF2, pos); // end of a part's headers
      if (head < 0) break;
      const len = /content-length:\s*(\d+)/i.exec(text.decode(buf.subarray(pos, head)));
      const start = head + 4;
      let end;
      if (len) end = start + Number(len[1]);
      else if (delim) end = indexOf(buf, delim, start);
      else throw new Error('not an MJPEG stream');
      if (end < 0 || end > buf.length) break; // the rest of this frame hasn't come yet
      newest = buf.slice(start, end);
      pos = end;
    }
    if (pos) buf = buf.slice(pos);
    if (newest) yield newest;
  }
}

let ctx = null;
let current = null; // { id, ctrl } of the stream playing
let floorEvery = 0; // ms between frames shared for the floor picture (0: none)
let floorAt = 0;

async function play(url, id) {
  const ctrl = new AbortController();
  current = { id, ctrl };
  const live = () => current?.ctrl === ctrl;
  let stall = 0;
  const watchdog = (ms = 5000) => {
    clearTimeout(stall);
    stall = setTimeout(() => ctrl.abort(new Error('the video stopped')), ms);
  };
  // Decoding is async: keep only the newest frame while one is being decoded.
  let pending = null;
  let busy = false;
  const pump = async () => {
    busy = true;
    while (pending && live()) {
      const jpeg = pending;
      pending = null;
      let bmp;
      try {
        bmp = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
      } catch {
        continue; // a damaged frame: the next will do
      }
      if (live() && ctx) {
        const c = ctx.canvas;
        if (c.width !== bmp.width || c.height !== bmp.height) {
          c.width = bmp.width;
          c.height = bmp.height;
        }
        ctx.drawImage(bmp, 0, 0);
        self.postMessage({ id, frame: [c.width, c.height] });
        if (floorEvery > 0 && performance.now() - floorAt >= floorEvery) {
          floorAt = performance.now();
          self.postMessage({ id, bitmap: bmp }, [bmp]); // the page closes it
          continue;
        }
      }
      bmp.close();
    }
    busy = false;
  };

  let error = null;
  watchdog(30000); // Spotter holds a new device's first request up to 25 s while it asks the teacher
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    watchdog();
    if (res.status === 403) {
      const device = res.headers.get('X-Spotter-Device'); // Spotter: the teacher's answer about this device
      throw new Error(
        device === 'turned-away'
          ? 'the teacher turned this device away from Spotter'
          : device === 'waiting'
            ? 'waiting for the teacher to let this device in'
            : 'the video wants the class password: log in to MQTT as student or teacher',
      );
    }
    if (!res.ok) throw new Error(`the video answered ${res.status}`);
    const boundary = /boundary="?([^";]+)"?/i.exec(res.headers.get('content-type') || '')?.[1];
    for await (const jpeg of mjpegFrames(res.body.getReader(), boundary)) {
      if (!live()) break;
      watchdog();
      pending = jpeg;
      if (!busy) pump();
    }
  } catch (err) {
    error = ctrl.signal.reason instanceof Error ? ctrl.signal.reason : err;
  } finally {
    clearTimeout(stall);
    ctrl.abort();
  }
  if (live()) {
    current = null;
    self.postMessage({ id, done: true, error: error && (error.message || String(error)), network: error?.name === 'TypeError' });
  }
}

self.onmessage = ({ data: m }) => {
  if (m.canvas) ctx = m.canvas.getContext('2d');
  if ('floor' in m) floorEvery = m.floor;
  if (m.stop || m.play) {
    current?.ctrl.abort();
    current = null;
  }
  if (m.clear && ctx) ctx.canvas.width = 0;
  if (m.play) play(m.play, m.id);
};
