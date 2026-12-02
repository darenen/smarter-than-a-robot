// Runs one episode in real time: each animation frame advances the benchmark
// by however many control steps of simulated time have elapsed (times the
// speed factor), reading the human's input once per control step.

export class EpisodeRunner {
  /**
   * @param {object} o
   * @param {any} o.env       DmcEnv | MwEnv
   * @param {import('../render/renderer.js').MjRenderer} o.renderer
   * @param {import('../input/input.js').Input} o.input
   * @param {number} [o.speed]   1 = real time
   * @param {(env:any)=>void} [o.onFrame]
   * @param {(env:any)=>void} [o.onEnd]
   * @param {boolean} [o.autopilot]  let the scripted expert drive (Meta-World)
   * @param {(t:number)=>number[]} [o.replay]  replay recorded inputs instead
   * @param {boolean} [o.record]  keep the human's inputs in `tape` (for replays)
   */
  constructor(o) {
    Object.assign(this, { speed: 1, autopilot: false, replay: null, record: false }, o);
    this.tape = this.record ? [] : null;
    this.running = false;
    this.paused = false;
    this.acc = 0;
    this.last = 0;
    this.lastAction = [];
    this._raf = null;
    this._frame = this._frame.bind(this);
  }

  /** Start rendering (sim idle until play()). */
  show() {
    if (!this._raf) this._raf = requestAnimationFrame(this._frame);
  }

  play() {
    this.running = true;
    this.paused = false;
    this.acc = 0;
    this.last = performance.now();
    this.show();
  }

  pause(p = true) {
    this.paused = p;
    this.last = performance.now();
  }

  /** End the episode now, as if it had run out (no-time-limit play). */
  finish() {
    if (!this.running) return;
    this.running = false;
    this.paused = false;
    this.onEnd?.(this.env);
  }

  stop() {
    this.running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  /** Human action; Meta-World xy input is camera-relative. */
  _human() {
    const a = this.input.action();
    if (this.env.suite === 'metaworld' && this.renderer.screenAxesXY) {
      const { forward: f, right: r } = this.renderer.screenAxesXY();
      const x = a[0] * r[0] + a[1] * f[0];
      const y = a[0] * r[1] + a[1] * f[1];
      a[0] = x;
      a[1] = y;
    }
    return a;
  }

  _frame(now) {
    this._raf = requestAnimationFrame(this._frame);
    const { env, renderer } = this;
    if (!env.p?.data) return this.stop();
    if (this.running && !this.paused && !env.done) {
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.acc += dt * this.speed;
      let n = 0;
      while (this.acc >= env.controlDt && !env.done && n < 40) {
        const a = this.replay ? this.replay(env.t)
          : this.autopilot && env.expertAction ? env.expertAction() : this._human();
        this.lastAction = a;
        if (this.tape) this.tape.push(...a);
        env.step(a);
        this.acc -= env.controlDt;
        n++;
      }
      if (n === 40) this.acc = 0; // fell behind; drop time rather than spiral
      if (env.done) {
        this.running = false;
        this.onEnd?.(env);
      }
    }
    this.last = now;
    renderer.sync();
    renderer.render();
    this.onFrame?.(env);
  }
}
