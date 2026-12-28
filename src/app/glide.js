// Scrolling that can be followed by eye: quick, and a new place to go to takes over from the one before.
const MS = 180;
const running = new WeakMap(); // element -> its frame

/** Where to scroll so that something from `top` to `bottom` (px from the view's top) is in a view this high. By as little as it takes, or to the middle. */
export function offsetFor(top, bottom, height, middle = false) {
  if (middle) return (top + bottom - height) / 2;
  if (top < 0 || bottom - top > height) return top;
  return Math.max(0, bottom - height);
}

function stop(el) {
  cancelAnimationFrame(running.get(el));
  running.delete(el);
}
for (const type of ['wheel', 'pointerdown', 'keydown']) globalThis.addEventListener?.(type, (e) => { // someone scrolls it themselves
  for (let el = e.target; el instanceof Element; el = el.parentElement) stop(el);
}, { capture: true, passive: true });

/** Scrolls an element to scrollTop = `to`. */
export function glide(el, to) {
  stop(el);
  const from = el.scrollTop;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return void (el.scrollTop = to);
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / MS));
    el.scrollTop = from + (to - from) * (1 - (1 - t) ** 3);
    if (t < 1) running.set(el, requestAnimationFrame(step));
    else running.delete(el);
  };
  running.set(el, requestAnimationFrame(step));
}

/** Scrolls what `child` is in until it can be seen. */
export function glideTo(child) {
  let { top, bottom } = child.getBoundingClientRect();
  for (let el = child.parentElement; el && el !== document.body; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    const view = el.getBoundingClientRect().top + el.clientTop;
    const by = offsetFor(top - view, bottom - view, el.clientHeight);
    if (by) glide(el, el.scrollTop + by);
    else stop(el);
    top -= by;
    bottom -= by;
  }
}
