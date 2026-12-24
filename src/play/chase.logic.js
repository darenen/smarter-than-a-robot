// Chase: the rules, with no DOM, so the browser and tools/sim_chase.mjs run
// the same game.
//
// One MuJoCo simulation holds the benchmark's own arena and MAX_ROBOTS + 1
// copies of its ball (dm_control's point_mass): ball 0 is the player, the rest
// are robots. Contacts are off in the benchmark, so touching is a distance.
//
// The robots are the SAC agent trained for this site on point_mass-easy. It
// only learned one thing: drive to the arena's centre. So each robot is told
// its position measured from its prey, and that "centre" is you.

export const MAX_ROBOTS = 9;
export const MAX_COINS = 14;
export const HALF = 0.29; // the walls stop a ball's centre here (metres)
export const R = 0.014; // a ball's radius, drawn and for touching (the benchmark's is 0.01: too small on a phone)
export const COIN_R = 0.012;
export const TOUCH = 0.022; // caught when centres are this close: the balls overlap by a fifth, so a near miss is a miss
export const GRAB = 0.031; // a coin is yours from here: a little early

// Tuned with tools/sim_chase.mjs. The benchmark's ball tops out at 0.1 m/s,
// six seconds from wall to wall; these apply to every ball, yours too.
export const SPEED = 1.5; // simulated seconds per real second
export const MOTOR = 1.6; // motor strength, in benchmark motors
export const TOP = 0.1 * MOTOR * SPEED; // top speed along one axis, metres per real second
export const TAU = 0.3 / SPEED; // how long a ball takes to pick up speed, real seconds

export const RULES = {
  time: 20, // seconds
  cost: 3, // points you drop when you're caught
  coins: 5, // on the floor at any time (a crash adds more)
  safe: 1.6, // seconds nobody can catch you after being caught
  warn: 0.9, // seconds a robot's arrival is announced
  most: 3, // each crash makes coins worth one more, up to this, until you're caught
  more: 4, // two robots to start with, then one more every this many seconds
  gap: 0.6, // seconds between two arrivals
  power: [0.6, 1, 18], // the robots' share of the motor: from, to, after this many seconds
  leads: [0, 0.45, 0.15, 0.7], // robots aim where you'll be in this many seconds, in turn
  reach: 0.25, // how far away (per axis) a robot is told you are, at most: it never saw more in training
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/**
 * The benchmark's model with MAX_ROBOTS more of the same ball, stronger
 * motors, and arcade colours: you orange, the robots cyan. The balls are drawn
 * bigger, which changes nothing in how they move (they slide on rails),
 * and the floor is darker so everything on it stands out.
 */
export function chaseXml(xml) {
  const body = xml.match(/<body name="pointmass"[\s\S]*?<\/body>/)[0];
  const tendons = xml.match(/<fixed[\s\S]*<\/fixed>/)[0];
  const motors = xml.match(/<general name="t1"[\s\S]*tendon="t2"\/>/)[0];
  const copy = (s, i) => s.replace(/(name|joint|tendon)="(pointmass|root_x|root_y|t1|t2)"/g, `$1="$2_${i}"`);
  const all = (s) => [s, ...Array.from({ length: MAX_ROBOTS }, (_, i) => copy(s, i + 1))].join('\n');
  const ball = (rgba) => body.replace(/<camera[^>]*>/g, '').replace('pos="0 0 0.01"', `pos="0 0 ${R}"`).replace('size="0.01"', `size="${R}"`).replace('material="self"', `rgba="${rgba}"`);
  const [you, ...robots] = all(ball('0 0.9 1 1')).split(/\n(?=<body)/);
  return xml
    .replace(/<geom name="target"[^>]*>/, '')
    .replace(body, [you.replace('0 0.9 1 1', '0.95 0.4 0.08 1'), ...robots].join('\n'))
    .replace(tendons, all(tendons))
    .replace(motors, all(motors))
    .replace('rgb1="0.1 0.2 0.3" rgb2="0.2 0.3 0.4" markrgb="0.2 0.3 0.4"', 'rgb1="0.03 0.05 0.13" rgb2="0.06 0.09 0.2" markrgb="0.06 0.09 0.2"')
    .replace('gear="0.1"', `gear="${0.1 * MOTOR}"`);
}

/**
 * A trained policy's action (the same sums as MlpPolicy.act in game/policy.js,
 * skipping neurons that are off: up to nine robots think 75 times a second).
 */
export function act(policy, obs) {
  let x = obs;
  const last = policy.layers.length - 1;
  policy.layers.forEach((L, li) => {
    const y = (L.y ??= new Float32Array(L.out));
    // one row per input, so an input that is off costs nothing
    if (!L.t) {
      L.t = new Float32Array(L.w.length);
      for (let o = 0; o < L.out; o++) for (let i = 0; i < L.in; i++) L.t[i * L.out + o] = L.w[o * L.in + i];
    }
    y.set(L.b);
    for (let i = 0; i < L.in; i++) {
      const v = x[i];
      if (!v) continue;
      const row = i * L.out;
      for (let o = 0; o < L.out; o++) y[o] += L.t[row + o] * v;
    }
    for (let o = 0; o < L.out; o++) y[o] = li < last ? Math.max(0, y[o]) : Math.tanh(y[o]);
    x = y;
  });
  return [x[0], x[1]];
}

/** What a trained agent does at ball `b` when `target` is its centre of the arena. */
export function goTo(policy, b, target, reach = RULES.reach) {
  let dx = b.x - target.x, dy = b.y - target.y;
  const far = Math.max(Math.abs(dx), Math.abs(dy)) / reach;
  if (far > 1) { dx /= far; dy /= far; } // same direction, only nearer
  return act(policy, [dx, dy, b.vx / SPEED, b.vy / SPEED]);
}

export class ChaseGame {
  /**
   * @param {import('../core/physics.js').Physics} p  compiled from chaseXml()
   * @param {{layers: any[]}} hunter  the policy that drives the robots
   */
  constructor(p, hunter, rng, rules = RULES) {
    Object.assign(this, { p, hunter, rng, rules });
    this.dt = p.model.opt.timestep / SPEED; // one physics step in real seconds
    p.resetData();
    this.t = 0;
    this.coins = [];
    this.score = 0;
    this.caught = 0; // times
    this.safe = 0;
    this.worth = 1; // points a coin is worth
    this.over = false;
    this.came = 0; // robots so far
    this.next = 0; // when the next one may come
    this.you = this._ball(0);
    this.robots = Array.from({ length: MAX_ROBOTS }, (_, i) => ({ ...this._ball(i + 1), on: false, coming: 0 }));
    p.forward();
    this._read();
    for (let i = 0; i < rules.coins; i++) this._newCoin();
  }

  _ball(i) { return { i, x: 0, y: 0, vx: 0, vy: 0, px: 0, py: 0 }; }

  _read() {
    const q = this.p.data.qpos, v = this.p.data.qvel;
    for (const b of [this.you, ...this.robots]) {
      b.px = b.x; b.py = b.y; // the step before, to draw in between
      b.x = q[2 * b.i]; b.y = q[2 * b.i + 1];
      b.vx = v[2 * b.i] * SPEED; b.vy = v[2 * b.i + 1] * SPEED; // per real second
    }
  }

  _put(b, x, y) {
    const { qpos, qvel, ctrl } = this.p.data;
    qpos[2 * b.i] = b.x = b.px = x;
    qpos[2 * b.i + 1] = b.y = b.py = y;
    qvel[2 * b.i] = qvel[2 * b.i + 1] = ctrl[2 * b.i] = ctrl[2 * b.i + 1] = 0;
    b.vx = b.vy = 0;
    this._moved = true;
  }

  /** Robots wanted on the floor by now. */
  get wanted() { return Math.min(MAX_ROBOTS, 2 + Math.floor(this.t / this.rules.more)); }

  /** The robots' share of the motor by now. */
  get power() {
    const [a, b, s] = this.rules.power;
    return a + (b - a) * Math.min(1, this.t / s);
  }

  _newCoin() {
    // somewhere free: not beside you, a robot or another coin
    let best = null;
    for (let k = 0; k < 30; k++) {
      const c = { x: this.rng.uniform(-0.25, 0.25), y: this.rng.uniform(-0.25, 0.25), t: this.t };
      const room = Math.min(dist(c, this.you) - 0.15, ...this.coins.map((o) => dist(c, o) - 0.12), ...this.robots.filter((r) => r.on || r.coming).map((r) => dist(c, r) - 0.08));
      if (!best || room > best.room) best = { c, room };
      if (room > 0) break;
    }
    this.coins.push(best.c);
  }

  _arrive() {
    const r = this.robots.find((o) => !o.on && !o.coming);
    if (!r) return null;
    // the corner farthest from you, unless a robot is still standing there
    const spots = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => ({ x: sx * 0.27, y: sy * 0.27 }))
      .filter((s) => this.robots.every((o) => !(o.on || o.coming) || dist(o, s) > 0.08));
    if (!spots.length) return null;
    spots.sort((a, b) => dist(b, this.you) - dist(a, this.you));
    this._put(r, spots[0].x, spots[0].y);
    r.coming = this.rules.warn;
    r.lead = this.rules.leads[this.came % this.rules.leads.length];
    this.came++;
    this.next = this.t + this.rules.gap;
    return r;
  }

  /**
   * One physics step. `u`: your controls, [-1..1, -1..1].
   * Returns what happened: [{type: 'coin'|'crash'|'caught'|'arrive', x, y, ...}].
   */
  step(u) {
    const ev = [];
    if (this.over) return ev;
    const { you, robots, rules, dt } = this;
    const ctrl = this.p.data.ctrl;
    ctrl[0] = clamp(u[0] ?? 0, -1, 1);
    ctrl[1] = clamp(u[1] ?? 0, -1, 1);
    const power = this.power;
    for (const r of robots) {
      if (!r.on) continue;
      const aim = { x: clamp(you.x + you.vx * r.lead, -HALF, HALF), y: clamp(you.y + you.vy * r.lead, -HALF, HALF) };
      const a = goTo(this.hunter, r, dist(r, you) < 0.06 ? you : aim, rules.reach); // close by: straight at you
      ctrl[2 * r.i] = a[0] * power;
      ctrl[2 * r.i + 1] = a[1] * power;
    }
    this.p.stepLegacy(1);
    this._read();
    this.t += dt;
    this.safe = Math.max(0, this.safe - dt);

    this.coins = this.coins.filter((c) => {
      if (dist(c, you) > GRAB) return true;
      this.score += this.worth;
      ev.push({ type: 'coin', x: c.x, y: c.y });
      return false;
    });
    while (this.coins.length < rules.coins) this._newCoin();

    // two robots that touch are both out, and each leaves a coin
    for (const a of robots) {
      for (const b of robots) {
        if (b.i <= a.i || !a.on || !b.on || dist(a, b) > 2 * R) continue;
        const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
        a.on = b.on = false;
        for (const s of [-1, 1]) this.coins.push({ x: clamp(x + s * 0.02, -HALF, HALF), y: clamp(y, -HALF, HALF), t: this.t });
        this.coins = this.coins.slice(-MAX_COINS); // the oldest go if nobody picks them up
        this.next = Math.max(this.next, this.t + rules.gap);
        this.worth = Math.min(rules.most, this.worth + 1);
        ev.push({ type: 'crash', x, y });
      }
    }

    const by = this.safe ? null : robots.find((r) => r.on && dist(r, you) < TOUCH);
    if (by) {
      const lost = Math.min(rules.cost, this.score);
      this.caught++;
      this.score -= lost;
      this.worth = 1;
      ev.push({ type: 'caught', x: by.x, y: by.y, lost });
      // a clean floor and a moment to breathe
      for (const r of robots) r.on = false, r.coming = 0;
      this.safe = rules.safe;
      this.next = this.t + 0.3;
    }

    for (const r of robots) {
      if (!r.coming) continue;
      r.coming = Math.max(0, r.coming - dt);
      if (!r.coming) r.on = true;
    }
    if (this.t >= this.next && robots.filter((r) => r.on || r.coming).length < this.wanted) {
      const r = this._arrive();
      if (r) ev.push({ type: 'arrive', x: r.x, y: r.y, n: this.came });
    }
    if (this._moved) { this.p.forward(); this._moved = false; }
    if (this.t >= rules.time) this.over = true;
    return ev;
  }
}

export function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

// ---- players that are not people (the robot board and tools/sim_chase.mjs) ----

const nearest = (list, b) => list.reduce((m, c) => (!m || dist(c, b) < dist(m, b) ? c : m), null);
const danger = (g) => nearest(g.robots.filter((r) => r.on), g.you);

/** A trained agent sent to the nearest coin. It isn't told about the robots. */
export const coinRobot = (policy) => (g) => goTo(policy, g.you, nearest(g.coins, g.you));

/**
 * The same agent with one simple rule on top: skip coins a robot is closer to,
 * and when one gets within `near`, go straight away from it.
 */
export const dodgeRobot = (policy, near = 0.05) => (g) => {
  const y = g.you, d = g.safe > 0.3 ? null : danger(g);
  if (d && dist(d, y) < near) {
    const k = 0.2 / Math.max(1e-6, dist(d, y));
    return goTo(policy, y, { x: clamp(y.x + (y.x - d.x) * k, -HALF, HALF), y: clamp(y.y + (y.y - d.y) * k, -HALF, HALF) });
  }
  const free = d ? g.coins.filter((c) => g.robots.every((r) => !r.on || dist(r, c) > dist(y, c))) : g.coins;
  return goTo(policy, y, nearest(free.length ? free : g.coins, y));
};

/** Pushes that change at random, `hold` seconds each (the benchmark's random agent draws a new one every step). */
export function randomRobot(rng, hold = 0) {
  let a = [0, 0], until = -1;
  return (g) => {
    if (g.t >= until) { a = [rng.uniform(-1, 1), rng.uniform(-1, 1)]; until = g.t + hold; }
    return a;
  };
}

const MOVES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * A scripted player with no learning in it: tries nine pushes in its head,
 * expects every robot to come straight at it, and takes the push that gets
 * nearest a coin without being touched. `margin`: how wide a berth it gives.
 */
export function planner({ ahead = 0.7, margin = 0.02, every = 0.05, fear = 1 } = {}) {
  let a = [0, 0], until = -1;
  return (g) => {
    if (g.t < until) return a;
    until = g.t + every;
    const h = 0.05, k = 1 - Math.exp(-h / TAU);
    let best = -Infinity;
    for (const m of MOVES) {
      let { x, y, vx, vy } = g.you;
      const rs = g.robots.filter((r) => r.on || (r.coming && r.coming < 0.4)).map((r) => ({ x: r.x, y: r.y, vx: r.vx, vy: r.vy }));
      let risk = 0, got = 0;
      for (let s = h; s <= ahead + 1e-9; s += h) {
        vx += (m[0] * TOP - vx) * k; vy += (m[1] * TOP - vy) * k;
        x = clamp(x + vx * h, -HALF, HALF); y = clamp(y + vy * h, -HALF, HALF);
        for (const r of rs) {
          const dx = x - r.x, dy = y - r.y, n = Math.max(Math.abs(dx), Math.abs(dy), 1e-6);
          r.vx += ((dx / n) * TOP * g.power - r.vx) * k; r.vy += ((dy / n) * TOP * g.power - r.vy) * k;
          r.x += r.vx * h; r.y += r.vy * h;
          const gap = Math.hypot(x - r.x, y - r.y) - TOUCH;
          if (g.safe < s && gap < margin) risk += (gap < 0 ? 3 : 1 - gap / margin) * (1.2 - s);
        }
        for (const c of g.coins) if (Math.hypot(c.x - x, c.y - y) < GRAB) got = Math.max(got, 1.5 - s);
      }
      let coin = 1;
      for (const c of g.coins) coin = Math.min(coin, Math.hypot(c.x - x, c.y - y));
      const edge = Math.max(0, Math.abs(x) - 0.24) + Math.max(0, Math.abs(y) - 0.24); // walls are where you get trapped
      const v = got * 0.12 - coin - edge * 0.4 * fear - risk * 0.5 * fear;
      if (v > best) { best = v; a = m; }
    }
    return a;
  };
}
