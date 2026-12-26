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

/** The thumb, flying back over the slider to where it comes in again. */
export function rollGhost(slider, way, size) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = slider.getBoundingClientRect();
  if (!box.width) return;
  const ghost = document.createElement('span');
  ghost.className = 'roll-ghost';
  Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top + (box.height - size) / 2}px` });
  document.body.appendChild(ghost);
  const steps = 12;
  const frames = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const x = (way > 0 ? 1 - t : t) * (box.width - size);
    const up = Math.sin(t * Math.PI);
    return { transform: `translate(${x}px, ${-up * 26}px) rotate(${-way * t * 720}deg) scale(${1 - up * 0.35}, ${1 - up * 0.55})`, opacity: 0.9 - up * 0.35 };
  });
  ghost.animate(frames, { duration: 420, easing: 'ease-in-out' }).onfinish = () => ghost.remove();
}
