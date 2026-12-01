import { Rng } from '../../core/rng.js';
import { OBS } from './obs.js';

/** One DeepMind Control Suite episode: 1000 control steps, return in [0, 1000]. */
export class DmcEnv {
  constructor(physics, task) {
    this.p = physics;
    this.task = task;
    this.suite = 'dmc';
    this.horizon = task.horizon;
    this.controlDt = physics.model.opt.timestep * task.nSubSteps;
    this.nInputs = task.controls.length;
    this.t = 0;
    this.ret = 0;
    this.lastReward = 0;
  }

  reset(seed) {
    const { p, task } = this;
    this.seed = seed;
    this.rng = new Rng(seed);
    p.resetData();
    task.init(p, this.rng);
    p.forward();
    this.t = 0;
    this.ret = 0;
    this.lastReward = 0;
  }

  get done() {
    return this.t >= this.horizon;
  }

  /** @param {number[]} u human inputs in [-1, 1], one per control entry */
  step(u) {
    const { p, task } = this;
    const a = task.mapAction ? task.mapAction(u) : u;
    for (let i = 0; i < p.model.nu; i++) p.data.ctrl[i] = Math.max(-1, Math.min(1, a[i] ?? 0));
    p.stepLegacy(task.nSubSteps);
    const r = task.reward(p);
    this.lastReward = r;
    this.ret += r;
    this.t++;
    return r;
  }

  /** Action from an attached trained policy (see game/policy.js), if any. */
  expertAction() {
    const fn = OBS[this.task.id];
    if (!this.policy || !fn) return new Array(this.nInputs).fill(0);
    return this.policy.act(fn(this.p));
  }

  /** Score shown to the player (same scale as papers). */
  get score() {
    return this.ret;
  }
}
