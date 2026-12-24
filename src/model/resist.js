// Resistance on a slider past a joint's soft limits: it sticks there, then follows more and more easily until it's at
// the end. `extra` is how much further than the end the pointer has to go for that.

/** Where the slider goes when it's pulled to `x`. zone: { lo, hi, soft: {lower, upper}, extra } */
export function resisted(x, { lo, hi, soft, extra }) {
  if (x > soft.upper && hi > soft.upper) return soft.upper + (hi - soft.upper) * Math.min(1, (x - soft.upper) / (hi - soft.upper + extra)) ** 2;
  if (x < soft.lower && lo < soft.lower) return soft.lower - (soft.lower - lo) * Math.min(1, (soft.lower - x) / (soft.lower - lo + extra)) ** 2;
  return Math.min(hi, Math.max(lo, x));
}

/** The other way around: how far it's pulled when it's at `v`. */
export function pulledTo(v, { lo, hi, soft, extra }) {
  if (v > soft.upper && hi > soft.upper) return soft.upper + (hi - soft.upper + extra) * Math.sqrt((v - soft.upper) / (hi - soft.upper));
  if (v < soft.lower && lo < soft.lower) return soft.lower - (soft.lower - lo + extra) * Math.sqrt((soft.lower - v) / (soft.lower - lo));
  return v;
}
