// Port of metaworld.sawyer_xyz_env.SawyerXYZEnv (v3) on top of MuJoCo WASM.
//
// Action: [dx, dy, dz, grip] in [-1, 1]. The xyz part moves a mocap body
// (welded to the hand) by action * 1cm per step; grip drives the two finger
// actuators. One env step = frame_skip (5) physics steps of 2.5 ms.

const HAND_LOW = [-0.525, 0.348, -0.0525];
const HAND_HIGH = [0.525, 1.025, 0.7];
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** scipy Rotation.from_matrix(m).as_quat() -> [x, y, z, w] (row-major 3x3). */
export function scipyQuat(m) {
  const M = (r, c) => m[r * 3 + c];
  const trace = M(0, 0) + M(1, 1) + M(2, 2);
  const dec = [M(0, 0), M(1, 1), M(2, 2), trace];
  let choice = 0;
  for (let i = 1; i < 4; i++) if (dec[i] > dec[choice]) choice = i;
  const q = [0, 0, 0, 0];
  if (choice !== 3) {
    const i = choice, j = (i + 1) % 3, k = (j + 1) % 3;
    q[i] = 1 - dec[3] + 2 * M(i, i);
    q[j] = M(j, i) + M(i, j);
    q[k] = M(k, i) + M(i, k);
    q[3] = M(k, j) - M(j, k);
  } else {
    q[0] = M(2, 1) - M(1, 2);
    q[1] = M(0, 2) - M(2, 0);
    q[2] = M(1, 0) - M(0, 1);
    q[3] = 1 + trace;
  }
  const n = Math.hypot(...q);
  return q.map((x) => x / n);
}

export class SawyerEnv {
  /**
   * @param {import('../../core/physics.js').Physics} physics
   * @param {object} task  task spec from tasks.js
   * @param {object} cfg   manifest entry from public/models/mw/manifest.json
   */
  constructor(physics, task, cfg) {
    this.p = physics;
    this.task = task;
    this.cfg = cfg;
    this.frameSkip = cfg.frame_skip;
    this.maxPath = cfg.max_path_length;
    this.actionScale = cfg.action_scale;
    this.handInit = cfg.hand_init_pos;
    this.t = 0;
    this.prevObs = null;
    this.targetPos = [0, 0, 0];
    this.objInitPos = [0, 0, 0];
    this.initTcp = [0, 0, 0];
    this.rv = null;

    this._resetMocapWelds();
    physics.forward();
    this.mocapId = physics.model.body_mocapid[physics.id('body', 'mocap')];
    task.setup?.(this);
  }

  // ---- helpers mirroring the Python names ---------------------------------
  get model() { return this.p.model; }
  get data() { return this.p.data; }

  _resetMocapWelds() {
    const { mj, model } = this.p;
    const WELD = mj.mjtEq.mjEQ_WELD.value;
    const n = mj.mjNEQDATA;
    const vals = [0, 0, 0, 0, 0, 0, -1, 0, 0, 0, 5];
    for (let i = 0; i < model.neq; i++) {
      if (model.eq_type[i] === WELD) for (let k = 0; k < 11; k++) model.eq_data[i * n + k] = vals[k];
    }
  }

  tcpCenter() {
    const r = this.p.siteXpos('rightEndEffector');
    const l = this.p.siteXpos('leftEndEffector');
    return [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2, (r[2] + l[2]) / 2];
  }

  handPos() { return this.p.xpos('hand'); }

  gripperOpen() {
    const r = this.p.xpos('rightclaw');
    const l = this.p.xpos('leftclaw');
    return clamp(Math.hypot(r[0] - l[0], r[1] - l[1], r[2] - l[2]) / 0.1, 0, 1);
  }

  setBodyPos(name, pos) {
    const i = this.p.id('body', name) * 3;
    for (let k = 0; k < 3; k++) this.model.body_pos[i + k] = pos[k];
  }

  setSitePos(name, pos) {
    const i = this.p.id('site', name) * 3;
    for (let k = 0; k < 3; k++) this.model.site_pos[i + k] = pos[k];
  }

  /** Default SawyerXYZEnv._set_obj_xyz: qpos[9:12] = pos, qvel[9:15] = 0. */
  setObjXyzDefault(pos) {
    const { model, data } = this;
    const v = Array.isArray(pos) ? pos : [pos, pos, pos];
    for (let k = 0; k < 3 && 9 + k < model.nq; k++) data.qpos[9 + k] = v[k];
    for (let k = 9; k < 15 && k < model.nv; k++) data.qvel[k] = 0;
    this.p.forward();
  }

  setObjXyz(pos) {
    if (this.task.setObjXyz) this.task.setObjXyz(this, pos);
    else this.setObjXyzDefault(pos);
  }

  setMocap(pos) {
    const d = this.data;
    const i = this.mocapId;
    for (let k = 0; k < 3; k++) d.mocap_pos[i * 3 + k] = pos[k];
    d.mocap_quat[i * 4] = 1; d.mocap_quat[i * 4 + 1] = 0;
    d.mocap_quat[i * 4 + 2] = 1; d.mocap_quat[i * 4 + 3] = 0;
  }

  doSimulation(ctrl, n) {
    this.data.ctrl[0] = ctrl[0];
    this.data.ctrl[1] = ctrl[1];
    this.p.stepGym(n);
  }

  resetHand(steps = 50) {
    for (let s = 0; s < steps; s++) {
      this.setMocap(this.handInit);
      this.doSimulation([-1, 1], this.frameSkip);
    }
    this.initTcp = this.tcpCenter();
  }

  // ---- observations ---------------------------------------------------------
  currObs() {
    const hand = this.handPos();
    const pos = this.task.posObjects(this);
    const quat = this.task.quatObjects ? this.task.quatObjects(this) : new Array((pos.length / 3) * 4).fill(0);
    const padded = new Array(14).fill(0);
    let o = 0;
    for (let i = 0; i < pos.length / 3; i++) {
      for (let k = 0; k < 3; k++) padded[o++] = pos[i * 3 + k];
      for (let k = 0; k < 4; k++) padded[o++] = quat[i * 4 + k];
    }
    return [...hand, this.gripperOpen(), ...padded];
  }

  goalPos() {
    return this.task.goal ? this.task.goal(this) : this.targetPos;
  }

  getObs() {
    const curr = this.currObs();
    const obs = [...curr, ...this.prevObs, ...this.goalPos()];
    this.prevObs = curr;
    return obs;
  }

  clipObs(obs) {
    const { goal_low: gl, goal_high: gh } = this.cfg;
    for (const off of [0, 18]) {
      for (let k = 0; k < 3; k++) obs[off + k] = clamp(obs[off + k], HAND_LOW[k], HAND_HIGH[k]);
      obs[off + 3] = clamp(obs[off + 3], -1, 1);
    }
    for (let k = 0; k < 3; k++) obs[36 + k] = clamp(obs[36 + k], gl[k], gh[k]);
    return obs;
  }

  // ---- episode API ----------------------------------------------------------
  /** Sample a valid random task vector (MetaWorld's _random_reset_space). */
  sampleRandVec(rng) {
    const { rand_low: lo, rand_high: hi } = this.cfg;
    for (let tries = 0; tries < 1000; tries++) {
      const rv = lo.map((l, i) => rng.uniform(l, hi[i]));
      if (!this.task.valid || this.task.valid(rv)) return rv;
    }
    throw new Error('could not sample a valid task');
  }

  /**
   * Mirrors SawyerXYZEnv.reset(): reset_model() on the current state, then
   * gymnasium's mj_resetData + reset_model() again.
   */
  reset(randVec) {
    this.rv = randVec;
    this.t = 0;
    this.prevObs = this.currObs();
    this.task.reset(this);
    this.p.resetData();
    this.task.reset(this);
    const curr = this.currObs();
    this.prevObs = curr;
    this.obs = [...curr, ...curr, ...this.goalPos()];
    this.success = false;
    this.successStep = null;
    const ev = this.task.evaluate(this, this.obs);
    this.d0 = ev.d;
    this.dist = ev.d;
    this.progress = 0;
    return this.obs;
  }

  get done() {
    return this.t >= this.maxPath;
  }

  step(action) {
    if (this.done) throw new Error('episode is over');
    const a = action.map((x) => (Number.isFinite(x) ? x : 0));
    const d = this.data;
    const i = this.mocapId;
    for (let k = 0; k < 3; k++) {
      const delta = clamp(a[k], -1, 1) * this.actionScale;
      d.mocap_pos[i * 3 + k] = clamp(d.mocap_pos[i * 3 + k] + delta, this.cfg.mocap_low[k], this.cfg.mocap_high[k]);
    }
    d.mocap_quat[i * 4] = 1; d.mocap_quat[i * 4 + 1] = 0;
    d.mocap_quat[i * 4 + 2] = 1; d.mocap_quat[i * 4 + 3] = 0;
    this.doSimulation([a[3], -a[3]], this.frameSkip);
    this.t++;
    this.p.forward();
    this.obs = this.clipObs(this.getObs());
    const ev = this.task.evaluate(this, this.obs, a);
    if (ev.success && !this.success) {
      this.success = true;
      this.successStep = this.t;
    }
    this.dist = ev.d;
    const thr = this.task.threshold ?? 0;
    const span = Math.max(1e-6, this.d0 - thr);
    this.progress = clamp((this.d0 - ev.d) / span, 0, 1);
    if (ev.success) this.progress = 1;
    return { obs: this.obs, success: ev.success, d: ev.d };
  }

  /** Scripted expert action for the current observation (float32 like numpy). */
  expertAction() {
    return this.task.policy([...this.obs]).map((x) => Math.fround(x));
  }
}
