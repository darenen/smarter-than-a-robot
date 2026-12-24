import { Rng } from '../../core/rng.js';
import { OBS } from './obs.js';

// Control levels for the legged bodies (task.assist), easiest first:
//   easy:   fewer keys (task.easy): each moves a whole leg, e.g. "right leg
//           forward" swings the hip and moves the knee with it. Plus
//           balance: some joints also lean the body
//           back toward upright (task.balance), so it doesn't topple while
//           you step.
//   medium: while a key is held its joint swings toward that end of its range
//           (Shift: about a third of the way); let go and it springs back to
//           straight. A PD controller at the physics rate drives each motor
//           toward that angle.
//   hard:   raw: keys push the motors directly, the same controls the robots
//           learn with.
// Gains are in control units (the motor's -1..1 range), the same for every body.
export const LEVELS = ['easy', 'medium', 'hard'];
const PD = { kp: 6, kd: 0.25 };
// Endless play scores the best run of this many consecutive steps: the
// length of a normal episode, so it compares with the robots' returns.
export const WINDOW = 1000;

/** How long a new key press helps a body on the floor (task.easy.steady.lift), in seconds. */
const SHOVE = 0.25;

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
    this.level = 'hard';
    this.endless = false;
    this.goal = null; // endless play ends once the best stretch beats this
  }

  /**
   * Easy and medium are offered for the legged bodies (task.assist: walker,
   * hopper, cheetah), whose motors each drive one hinge. Not for the acrobot:
   * with its one motor holding the elbow straight, it is a free pendulum that
   * keeps swinging and scoring on its own.
   */
  get canAssist() {
    return this.task.assist === true && !this.task.mapAction && this.joints().length === this.p.model.nu;
  }

  /** True when playing easy or medium (keys set joint angles, not torques). */
  get assist() {
    return this.level !== 'hard';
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

  /** 'easy' | 'medium' | 'hard'; bodies without assisted modes always play hard. */
  setLevel(level) {
    this.level = this.canAssist && (level === 'easy' || level === 'medium') ? level : 'hard';
    this.nInputs = this.controls.length;
  }

  /** The key map for the current level: easy has its own, shorter one. */
  get controls() {
    return this.level === 'easy' && this.task.easy ? this.task.easy.controls : this.task.controls;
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
    // Easy and medium endless play of a moving task (task.fallen): start on
    // your feet, and get put back on them after a fall (see _checkFall).
    this.respawns = this.endless && this.assist && !!task.fallen;
    if (!this.respawns) task.init(p, this.rng);
    p.forward();
    this.down = 0; // seconds spent fallen
    this._held = []; // last inputs, to spot a new key press
    this._shove = 0;
    this.falls = 0;
    this.t = 0;
    this.ret = 0;
    this.lastReward = 0;
    this.recent = new Float64Array(WINDOW); // last WINDOW rewards (endless)
    this.windowRet = 0;
    this.best = 0;
    this.targets = this.assist ? this.joints().map((j) => j.neutral) : null;
    this._bal = this.level === 'easy' ? this._balance() : null;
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
    if (this.respawns) this._checkFall();
    return r;
  }

  /** A body that has been down for a second is stood back up where it fell. */
  _checkFall() {
    const { p } = this;
    if (!this.task.fallen(p)) {
      this.down = 0;
      return;
    }
    this.down += this.controlDt;
    if (this.down < 1) return;
    const xa = p.qposAdr('rootx');
    const x = p.data.qpos[xa];
    p.resetData();
    p.data.qpos[xa] = x;
    p.forward();
    this.down = 0;
    this.falls++;
  }

  /** Joint angle each input asks for: neutral, or toward an end of the range. */
  _assistedStep(u) {
    const { p, task } = this;
    const js = this.joints();
    const easy = this.level === 'easy' ? task.easy : null;
    if (easy) {
      // each input adds its per-joint angles, scaled by how far it is pressed
      for (let i = 0; i < js.length; i++) this.targets[i] = js[i].neutral;
      easy.controls.forEach((c, i) => {
        const x = Math.max(-1, Math.min(1, u[i] ?? 0));
        const dir = x > 0 ? c.on.pos : c.on.neg;
        for (const j in dir) this.targets[j] += Math.abs(x) * dir[j];
      });
    } else {
      for (let i = 0; i < js.length; i++) {
        const j = js[i];
        const x = Math.max(-1, Math.min(1, u[i] ?? 0));
        this.targets[i] = j.neutral + x * (x > 0 ? j.hi - j.neutral : j.neutral - j.lo);
      }
    }
    const { qpos, qvel, ctrl } = p.data;
    const bal = this._bal;
    const steady = easy?.steady;
    if (u.some((x, i) => x && Math.sign(x) !== Math.sign(this._held[i] ?? 0))) this._shove = SHOVE;
    this._held = Array.from(u);
    const pushing = this._shove > 0;
    this._shove -= this.controlDt;
    for (let k = 0; k < task.nSubSteps; k++) {
      const lean = bal ? bal.state() : null;
      if (steady) this._steady(steady, pushing);
      for (let i = 0; i < js.length; i++) {
        const j = js[i];
        let tgt = this.targets[i];
        tgt = Math.min(j.hi, Math.max(j.lo, tgt));
        const g = bal?.gains[i];
        if (g) tgt += g[0] * lean[0] + g[1] * lean[1] + (g[2] ?? 0) * lean[2] + (g[3] ?? 0) * lean[3];
        const c = PD.kp * (tgt - qpos[j.q]) - PD.kd * qvel[j.v];
        ctrl[i] = Math.max(-1, Math.min(1, c));
      }
      p.stepLegacy(1);
    }
  }

  /**
   * Easy's training wheels (task.easy.steady = {kp, kd}): a torque on the
   * torso toward upright. Like the balance it fades out past ~37 degrees of
   * tilt, so a big stumble still falls and a body on the ground stays there...
   * unless there's a `lift`: past that tilt, each new key press gives the torso
   * a shove upward that lasts SHOVE seconds, so pumping the legs gets you up and
   * holding a key doesn't (Get up).
   */
  _steady({ kp, kd, lift = 0 }, pushing) {
    const { p } = this;
    const d = p.data;
    this._st ??= { pa: p.qposAdr('rooty'), pv: p.dofAdr('rooty'), i: 6 * p.id('body', 'torso') + 4 };
    const { pa, pv, i } = this._st;
    const pitch = Math.atan2(Math.sin(d.qpos[pa]), Math.cos(d.qpos[pa]));
    const w = Math.max(0, Math.min(1, (Math.cos(pitch) - 0.5) / 0.3));
    d.xfrc_applied[i] = -w * (kp * pitch + kd * d.qvel[pv]) - (pushing && w < 1 ? (1 - w) * lift * Math.sign(pitch) : 0);
  }

  /**
   * Easy-level balance (task.balance): each listed joint's target also moves
   * by gains . [torso pitch, pitch rate, centre of mass ahead of the foot,
   * forward speed], so a body that is up rights itself a little without input.
   */
  _balance() {
    const b = this.task.balance;
    if (!b) return null;
    const { p } = this;
    const pa = p.qposAdr('rooty'), pv = p.dofAdr('rooty'), xv = p.dofAdr('rootx');
    const torso = p.id('body', 'torso');
    const foot = b.foot ? p.id('geom', b.foot) : -1;
    const s = [0, 0, 0, 0];
    return {
      gains: b.gains,
      // fades out past ~37 degrees of tilt (gone by 60), so a body lying on
      // the ground keeps still instead of flailing itself upright
      state() {
        const d = p.data;
        const pitch = Math.atan2(Math.sin(d.qpos[pa]), Math.cos(d.qpos[pa]));
        const w = Math.max(0, Math.min(1, (Math.cos(pitch) - 0.5) / 0.3));
        s[0] = w * pitch;
        s[1] = w * d.qvel[pv];
        s[2] = foot < 0 ? 0 : w * (d.subtree_com[3 * torso] - d.geom_xpos[3 * foot]);
        s[3] = w * d.qvel[xv];
        return s;
      },
    };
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
