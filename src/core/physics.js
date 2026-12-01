// Thin wrapper around an MjModel/MjData pair with dm_control-style named
// access helpers and the two stepping conventions the benchmarks use.

const XMAT = { xx: 0, xy: 1, xz: 2, yx: 3, yy: 4, yz: 5, zx: 6, zy: 7, zz: 8 };

export class Physics {
  /**
   * @param {any} mj  loaded MuJoCo module
   * @param {any} model MjModel
   */
  constructor(mj, model) {
    this.mj = mj;
    this.model = model;
    this.data = new mj.MjData(model);
    this._ids = new Map();
    this._obj = {
      body: mj.mjtObj.mjOBJ_BODY.value,
      geom: mj.mjtObj.mjOBJ_GEOM.value,
      site: mj.mjtObj.mjOBJ_SITE.value,
      joint: mj.mjtObj.mjOBJ_JOINT.value,
      sensor: mj.mjtObj.mjOBJ_SENSOR.value,
      actuator: mj.mjtObj.mjOBJ_ACTUATOR.value,
      camera: mj.mjtObj.mjOBJ_CAMERA.value,
      light: mj.mjtObj.mjOBJ_LIGHT.value,
      material: mj.mjtObj.mjOBJ_MATERIAL.value,
      equality: mj.mjtObj.mjOBJ_EQUALITY.value,
    };
    this.isRK4 = model.opt.integrator === mj.mjtIntegrator.mjINT_RK4.value;
  }

  /**
   * Compile an MJCF string. `assets` maps file name -> Uint8Array and is
   * exposed to the compiler through a virtual file system.
   */
  static fromXml(mj, xml, assets = null) {
    let model;
    if (assets && Object.keys(assets).length) {
      const vfs = new mj.MjVFS();
      for (const [name, bytes] of Object.entries(assets)) vfs.addBuffer(name, bytes);
      vfs.addBuffer('__model__.xml', new TextEncoder().encode(xml));
      try {
        model = mj.MjModel.from_xml_path('__model__.xml', vfs);
      } finally {
        vfs.delete();
      }
    } else {
      model = mj.MjModel.from_xml_string(xml);
    }
    return new Physics(mj, model);
  }

  dispose() {
    this.data?.delete();
    this.model?.delete();
    this.data = null;
    this.model = null;
  }

  id(kind, name) {
    const key = kind + ':' + name;
    let id = this._ids.get(key);
    if (id === undefined) {
      id = this.mj.mj_name2id(this.model, this._obj[kind], name);
      if (id < 0) throw new Error(`No ${kind} named "${name}"`);
      this._ids.set(key, id);
    }
    return id;
  }

  has(kind, name) {
    return this.mj.mj_name2id(this.model, this._obj[kind], name) >= 0;
  }

  // ---- named access -------------------------------------------------------
  qposAdr(joint) { return this.model.jnt_qposadr[this.id('joint', joint)]; }
  dofAdr(joint) { return this.model.jnt_dofadr[this.id('joint', joint)]; }
  qpos(joint) { return this.data.qpos[this.qposAdr(joint)]; }
  setQpos(joint, v) { this.data.qpos[this.qposAdr(joint)] = v; }
  qvel(joint) { return this.data.qvel[this.dofAdr(joint)]; }

  xpos(body) { return vec3(this.data.xpos, this.id('body', body)); }
  xipos(body) { return vec3(this.data.xipos, this.id('body', body)); }
  xmat(body, comp) { return this.data.xmat[this.id('body', body) * 9 + XMAT[comp]]; }
  xmat9(body) { const i = this.id('body', body) * 9; return Array.from(this.data.xmat.subarray(i, i + 9)); }
  xquat(body) { const i = this.id('body', body) * 4; return Array.from(this.data.xquat.subarray(i, i + 4)); }
  subtreeCom(body) { return vec3(this.data.subtree_com, this.id('body', body)); }
  geomXpos(geom) { return vec3(this.data.geom_xpos, this.id('geom', geom)); }
  geomXmat9(geom) { const i = this.id('geom', geom) * 9; return Array.from(this.data.geom_xmat.subarray(i, i + 9)); }
  siteXpos(site) { return vec3(this.data.site_xpos, this.id('site', site)); }
  xanchor(joint) { return vec3(this.data.xanchor, this.id('joint', joint)); }

  sensor(name) {
    const id = this.id('sensor', name);
    const adr = this.model.sensor_adr[id];
    const dim = this.model.sensor_dim[id];
    return Array.from(this.data.sensordata.subarray(adr, adr + dim));
  }

  control() { return Array.from(this.data.ctrl); }

  /** Center of mass of a body (Meta-World get_body_com == xipos). */
  bodyCom(body) { return this.xipos(body); }

  // ---- stepping ------------------------------------------------------------
  resetData() { this.mj.mj_resetData(this.model, this.data); }
  forward() { this.mj.mj_forward(this.model, this.data); }
  kinematics() { this.mj.mj_kinematics(this.model, this.data); }

  /**
   * dm_control's legacy step: keeps positions/velocities-derived quantities
   * (xpos, sensors, ...) in sync with the state *after* the step, which is
   * what the suite's rewards are computed from.
   */
  stepLegacy(nstep = 1) {
    const { mj, model, data } = this;
    if (!this.isRK4) {
      mj.mj_step2(model, data);
      for (let i = 1; i < nstep; i++) mj.mj_step(model, data);
    } else {
      for (let i = 0; i < nstep; i++) mj.mj_step(model, data);
    }
    mj.mj_step1(model, data);
  }

  /** Gymnasium MujocoEnv.do_simulation stepping (used by Meta-World). */
  stepGym(nstep = 1) {
    const { mj, model, data } = this;
    for (let i = 0; i < nstep; i++) mj.mj_step(model, data);
    mj.mj_rnePostConstraint(model, data);
  }
}

function vec3(arr, i) {
  return [arr[3 * i], arr[3 * i + 1], arr[3 * i + 2]];
}

// ---- small vector helpers shared by tasks -----------------------------------
export const v3 = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  norm: (a) => Math.hypot(...a),
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  mid: (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
};
