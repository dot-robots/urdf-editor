// Undo for moved joints, in one line with the code's own undo: the last thing done is undone first.

const PAUSE = 700; // ms: scrolling or arrow keys after this are a new step
let press = 0;
let pressed = false;
globalThis.addEventListener?.('pointerdown', () => { press++; pressed = true; }, true);
for (const type of ['pointerup', 'pointercancel']) globalThis.addEventListener?.(type, () => (pressed = false), true);

const same = (a, b) => [...new Set([...a.keys(), ...b.keys()])].every((n) => (a.get(n) ?? 0) === (b.get(n) ?? 0));

/** A pose is a Map of joint name -> value. depth: how many steps of the code can be undone at that moment. */
export class PoseHistory {
  constructor() {
    this.undo = []; // { pose, depth, withCode }
    this.redo = [];
  }

  /** Joints are about to move from this pose. One drag is one step. withCode: the code's next step belongs to it. */
  moving(pose, depth, withCode = false) {
    const last = this.undo.at(-1);
    const now = performance.now();
    const goesOn = !withCode && last && last.depth === depth && last.press === press && (pressed || now - last.at < PAUSE) && !this.redo.length;
    if (goesOn) last.at = now;
    else this.undo.push({ pose: new Map(pose), depth, withCode, press, at: now });
    this.redo = [];
  }

  /** What comes next if it's a pose, not a step of the code. what: 'undo' or 'redo' */
  next(what, depth, pose) {
    const list = this[what];
    while (list.length && !list.at(-1).withCode && same(list.at(-1).pose, pose)) list.pop(); // it didn't move
    const top = list.at(-1);
    return top && (what === 'undo' ? depth <= top.depth : depth >= top.depth) ? top : null;
  }

  /** Take that step, away from `pose`. */
  take(what, pose) {
    const top = this[what].pop();
    this[what === 'undo' ? 'redo' : 'undo'].push({ ...top, pose: new Map(pose), press: null });
    return top.pose;
  }
}
