// Continuous joints on a slider: it's one turn wide, and rolls over from one end to the other.

const TURN = Math.PI * 2;

/** An angle within half a turn of 0. */
export const wrapped = (v) => Math.atan2(Math.sin(v), Math.cos(v));

/** Which way a small move went over the end of the slider: 1 past the right one, -1 past the left one, 0 not at all. */
export function rolled(from, to) {
  if (from === undefined || Math.abs(to - from) >= Math.PI) return 0; // a jump, not a move
  return Math.abs(wrapped(to) - wrapped(from)) > Math.PI ? Math.sign(to - from) : 0;
}

/** Radians per second while the pointer is held past an end: faster further out, up to a turn a second. */
export function spinRate({ x, left, right }) {
  const past = x > right ? x - right : x < left ? x - left : 0;
  return past && Math.sign(past) * TURN * Math.min(1, 0.2 + Math.abs(past) / 100);
}

/** How far a slider that went on turning is from the pointer that's back on it, the short way round. */
export function behind({ x, left, perPx, lo, hi, value }, thumb) {
  const at = lo + (x - left - thumb / 2) * perPx;
  return wrapped(Math.min(hi - 1e-6, Math.max(lo + 1e-6, at)) - value); // just inside: right on an end it could show at the other
}

/** The thumb fades out at the end it went over, while it fades in at the other one. */
export function rollFade(slider, way, size) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = slider.getBoundingClientRect();
  if (!box.width) return;
  const ghost = document.createElement('span');
  ghost.className = 'roll-ghost';
  Object.assign(ghost.style, { left: `${way > 0 ? box.right - size : box.left}px`, top: `${box.top + (box.height - size) / 2}px` });
  document.body.appendChild(ghost);
  ghost.animate([{ opacity: 1 }, { opacity: 0, transform: `translateX(${way * 8}px)` }], { duration: 220, easing: 'ease-out' }).onfinish = () => ghost.remove();
  slider.classList.remove('rolled');
  void slider.offsetWidth; // so it starts again
  slider.classList.add('rolled');
}
