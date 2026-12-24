// A new home position: the edits after which joints are at 0 where they are now, without anything else changing.

const tidy = (v) => String(Math.abs(v) < 5e-7 ? 0 : +v.toFixed(6));

/**
 * @param model the parsed URDF
 * @param shifts Map of joint name -> its value now, for the joints that get a new 0
 * @param originNow (name) => { xyz, rpy }: see RobotView
 * @returns edits for the editor (see editor.edit)
 */
export function homeEdits(model, shifts, originNow) {
  const edits = [];
  for (const [name, j] of model.joints) {
    const path = [{ tag: 'joint', name }];
    const add = (tag, attrs) => Object.keys(attrs).length && edits.push({ path: tag ? [...path, { tag }] : path, attrs });
    const shift = shifts.get(name) ?? 0;
    if (shift) {
      const { xyz, rpy } = originNow(name);
      add('origin', { xyz: xyz.map(tidy).join(' '), rpy: rpy.map(tidy).join(' ') });
      if (j.type !== 'continuous') {
        if (j.limit) add('limit', { lower: tidy(j.limit.lower - shift), upper: tidy(j.limit.upper - shift) });
        if (j.safety?.soft) add('safety_controller', { soft_lower_limit: tidy(j.safety.soft.lower - shift), soft_upper_limit: tidy(j.safety.soft.upper - shift) });
      }
    }
    if (j.mimic) {
      // It follows the same way as before, from the new zeros.
      const offset = j.mimic.offset + j.mimic.multiplier * (shifts.get(j.mimic.joint) ?? 0) - shift;
      if (Math.abs(offset - j.mimic.offset) > 1e-9) add('mimic', { offset: tidy(offset) });
    }
  }
  return edits;
}
