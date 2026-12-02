import { Rng } from '../../core/rng.js';
import { OBS } from './obs.js';

// Assisted control: each input moves its joint's *target angle* (radians per
// second at full press), and a PD controller drives the motor toward it at
// the physics rate, so a joint holds its pose when you let go. Gains are in
// control units (the motor's -1..1 range), the same for every body.
const ASSIST = { rate: 2.5, kp: 6, kd: 0.25 };
// Endless play scores the best run of this many consecutive steps: the
// length of a normal episode, so it compares with the robots' returns.
export const WINDOW = 1000;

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
    this.assist = false;
    this.endless = false;
    this.goal = null; // endless play ends once the best stretch beats this
  }

  /**
   * Assisted play is offered for the legged bodies (task.assist: walker,
   * hopper, cheetah), whose motors each drive one hinge. Not for the acrobot:
   * with its one motor holding the elbow straight, it is a free pendulum that
   * keeps swinging and scoring on its own.
   */
  get canAssist() {
    return this.task.assist === true && !this.task.mapAction && this.joints().length === this.p.model.nu;
  }

  /** For each motor: its hinge's qpos/qvel address, range and neutral angle. */
  joints() {
    if (this._joints) return this._joints;
    const m = this.p.model;
    const out = [];
    for (let i = 0; i < m.nu; i++) {
      const j = m.actuator_trnid[2 * i];
      if (j < 0 || m.jnt_type[j] !== 3) break; // 3 = hinge
      const lo = m.jnt_limited[j] ? m.jnt_range[2 * j] : -Math.PI;
      const hi = m.jnt_limited[j] ? m.jnt_range[2 * j + 1] : Math.PI;
      out.push({ q: m.jnt_qposadr[j], v: m.jnt_dofadr[j], lo, hi, neutral: Math.min(hi, Math.max(lo, 0)) });
    }
    return (this._joints = out);
  }

  setAssist(on) {
    this.assist = !!on && this.canAssist;
  }

  /**
   * Endless play: no step limit (or `maxSteps`, for replays); the score is the
   * best total over WINDOW consecutive steps.
   */
  setEndless(on, maxSteps = Infinity) {
    this.endless = !!on;
    this.horizon = on ? maxSteps : this.task.horizon;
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
    this.recent = new Float64Array(WINDOW); // last WINDOW rewards (endless)
    this.windowRet = 0;
    this.best = 0;
    this.targets = this.assist ? this.joints().map((j) => j.neutral) : null;
  }

  get done() {
    return this.t >= this.horizon || (this.endless && this.goal !== null && this.best > this.goal);
  }

  /** Stop here (the player ends a no-time-limit run). */
  finish() {
    this.horizon = this.t;
  }

  /** @param {number[]} u human inputs in [-1, 1], one per control entry */
  step(u) {
    const { p, task } = this;
    if (this.assist) this._assistedStep(u);
    else {
      const a = task.mapAction ? task.mapAction(u) : u;
      for (let i = 0; i < p.model.nu; i++) p.data.ctrl[i] = Math.max(-1, Math.min(1, a[i] ?? 0));
      p.stepLegacy(task.nSubSteps);
    }
    const r = task.reward(p);
    this.lastReward = r;
    this.ret += r;
    if (this.endless) {
      const k = this.t % WINDOW;
      this.windowRet += r - this.recent[k];
      this.recent[k] = r;
      if (this.windowRet > this.best) this.best = this.windowRet;
    }
    this.t++;
    return r;
  }

  _assistedStep(u) {
    const { p, task } = this;
    const js = this.joints();
    const dt = this.controlDt;
    for (let i = 0; i < js.length; i++) {
      const j = js[i];
      this.targets[i] = Math.min(j.hi, Math.max(j.lo, this.targets[i] + (u[i] ?? 0) * ASSIST.rate * dt));
    }
    const { qpos, qvel, ctrl } = p.data;
    for (let k = 0; k < task.nSubSteps; k++) {
      for (let i = 0; i < js.length; i++) {
        const j = js[i];
        const c = ASSIST.kp * (this.targets[i] - qpos[j.q]) - ASSIST.kd * qvel[j.v];
        ctrl[i] = Math.max(-1, Math.min(1, c));
      }
      p.stepLegacy(1);
    }
  }

  /** Action from an attached trained policy (see game/policy.js), if any. */
  expertAction() {
    const fn = OBS[this.task.id];
    if (!this.policy || !fn) return new Array(this.nInputs).fill(0);
    return this.policy.act(fn(this.p));
  }

  /** Score shown to the player (same scale as papers). */
  get score() {
    return this.endless ? this.best : this.ret;
  }
}
