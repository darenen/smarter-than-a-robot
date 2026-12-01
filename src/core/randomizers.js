// Port of dm_control.suite.utils.randomizers.

export function randomLimitedQuaternion(rng, limit) {
  let axis = [rng.randn(), rng.randn(), rng.randn()];
  const n = Math.hypot(...axis);
  axis = axis.map((a) => a / n);
  const angle = rng.random() * limit;
  const s = Math.sin(angle / 2);
  return [Math.cos(angle / 2), axis[0] * s, axis[1] * s, axis[2] * s];
}

/** Randomizes limited joints uniformly in range and rotational joints fully. */
export function randomizeLimitedAndRotationalJoints(physics, rng) {
  const { mj, model, data } = physics;
  const HINGE = mj.mjtJoint.mjJNT_HINGE.value;
  const SLIDE = mj.mjtJoint.mjJNT_SLIDE.value;
  const BALL = mj.mjtJoint.mjJNT_BALL.value;
  const FREE = mj.mjtJoint.mjJNT_FREE.value;
  const qpos = data.qpos;
  for (let j = 0; j < model.njnt; j++) {
    const type = model.jnt_type[j];
    const limited = model.jnt_limited[j];
    const lo = model.jnt_range[2 * j];
    const hi = model.jnt_range[2 * j + 1];
    const adr = model.jnt_qposadr[j];
    if (limited) {
      if (type === HINGE || type === SLIDE) {
        qpos[adr] = rng.uniform(lo, hi);
      } else if (type === BALL) {
        const q = randomLimitedQuaternion(rng, hi);
        for (let k = 0; k < 4; k++) qpos[adr + k] = q[k];
      }
    } else if (type === HINGE) {
      qpos[adr] = rng.uniform(-Math.PI, Math.PI);
    } else if (type === BALL) {
      const q = [rng.randn(), rng.randn(), rng.randn(), rng.randn()];
      const n = Math.hypot(...q);
      for (let k = 0; k < 4; k++) qpos[adr + k] = q[k] / n;
    } else if (type === FREE) {
      const q = [rng.random(), rng.random(), rng.random(), rng.random()];
      const n = Math.hypot(...q);
      for (let k = 0; k < 4; k++) qpos[adr + 3 + k] = q[k] / n;
    }
  }
}
