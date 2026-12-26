// Resistance on a slider at a joint's soft limits: it sticks there, then quickly catches up with the pointer and follows
// it from there on. `stick` is how far past the soft limit it has caught up.

/** Where the slider goes when it's pulled to `x`. zone: { lo, hi, soft: {lower, upper}, stick } */
export function resisted(x, { lo, hi, soft, stick }) {
  const past = (d, room) => { const s = Math.min(stick, room); return d < s ? s * (d / s) ** 3 : Math.min(d, room); };
  if (x > soft.upper && hi > soft.upper) return soft.upper + past(x - soft.upper, hi - soft.upper);
  if (x < soft.lower && lo < soft.lower) return soft.lower - past(soft.lower - x, soft.lower - lo);
  return Math.min(hi, Math.max(lo, x));
}

/** The other way around: how far it's pulled when it's at `v`. */
export function pulledTo(v, { lo, hi, soft, stick }) {
  const pull = (d, room) => { const s = Math.min(stick, room); return d < s ? s * Math.cbrt(d / s) : d; };
  if (v > soft.upper && hi > soft.upper) return soft.upper + pull(v - soft.upper, hi - soft.upper);
  if (v < soft.lower && lo < soft.lower) return soft.lower - pull(soft.lower - v, soft.lower - lo);
  return v;
}
