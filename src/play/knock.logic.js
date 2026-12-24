// Knockdown: the rules, no DOM. The browser and tools/sim_knock.mjs run this file.
//
// Twenty seconds. Trained robots come at you in five lanes: blue ones walk,
// red ones run. Knock one off its feet with a ball and it scores; one that gets
// past you costs points. Robots and balls are one MuJoCo simulation (walkers.js):
// whether a hit topples a robot is up to the physics and to how well that robot
// learned to stay up. Nothing here decides it.

import { Walker, STEP, SUB_STEPS, FALLEN } from './walkers.js';

export const TIME = 20; // seconds
export const LANES = [-2.6, -1.3, 0, 1.3, 2.6]; // metres to the side
export const START = -9.5; // robots set off here and come toward x = 0
export const LINE = 0;
export const GUN = { x: 2.2, z: 1.1 }; // balls leave from here, in the middle
export const BALLS = 10;
export const BALL = { r: 0.15, mass: 5, rgba: '1 0.55 0.2 1' };
export const SPEED = 17; // m/s
export const RELOAD = 0.4; // seconds between shots
export const G = 9.81;

/** Who comes at you. `from`: seconds into the run before the first one of these. */
export const KINDS = {
  walk: { points: 10, robots: [['walker-walk', 200000], ['walker-walk', 1000000]] },
  run: { points: 30, robots: [['walker-run', 200000], ['walker-run', 1000000]] },
};
export const LOST = 10; // points a robot that gets past you costs
export const RULES = {
  field: [3, 5], // robots on the field: at the start, at the end
  runners: [0.1, 0.55], // the share of them that run: at the start, at the end
  gap: 0.35, // seconds between two arrivals
  lie: 0.7, // seconds a robot lies there before its lane is free again
  blame: 1.5, // a fall this soon after a hit is yours
};
const PARK = 60; // robots and balls not in play wait here, far behind you

const lerp = ([a, b], f) => a + (b - a) * Math.min(1, f);

/** The speed a ball needs to go from the gun to (x, y, z), arcing just enough; and how long it takes. */
export function aim(target) {
  const dx = target.x - GUN.x, dy = target.y, dz = target.z - GUN.z;
  const s = Math.hypot(dx, dy, dz) / SPEED;
  return { v: [dx / s, dy / s, dz / s + (G * s) / 2], s };
}

export class KnockGame {
  /**
   * @param {import('../core/physics.js').Physics} p  walkersXml() with LANES and BALLS
   * @param {Record<string, any[]>} minds  trained policies, as in KINDS: {walk: [..], run: [..]}
   */
  constructor(p, minds, rng, rules = RULES) {
    Object.assign(this, { p, minds, rng, rules });
    p.resetData();
    this.robots = LANES.map((y, i) => Object.assign(new Walker(p, i), { y, on: false, kind: 'walk', hit: -9, down: 0, free: 0, up: false }));
    this.balls = Array.from({ length: BALLS }, (_, i) => ({ i, q: p.qposAdr(`ballx_${i}`), v: p.dofAdr(`ballx_${i}`), t: -9, live: false, vx: 0 }));
    this.robots.forEach((r) => this._park(r));
    this.balls.forEach((b) => this._stow(b));
    this.t = 0;
    this.score = 0;
    this.downs = 0;
    this.past = 0;
    this.shots = 0;
    this.ready = 0; // when the gun is loaded again
    this.next = 0;
    this.over = false;
    // the first three are already on their way
    for (const [lane, x] of [[2, -5], [0, -6.5], [4, -8]]) this._send(this.robots[lane], 'walk', x);
    p.forward();
  }

  _park(r) { r.on = false; r.stand(PARK + 4); }
  _stow(b) {
    const { qpos, qvel } = this.p.data;
    b.live = false;
    qpos.set([PARK, -4 + b.i * 0.8, BALL.r], b.q);
    qvel.set([0, 0, 0], b.v);
  }

  _send(r, kind, x = START) {
    const list = this.minds[kind];
    Object.assign(r, { on: true, kind, hit: -9, down: 0, up: false, policy: list[Math.floor(this.rng.random() * list.length)] });
    r.stand(x);
    for (let k = 3; k < 9; k++) if (k !== 4 && k !== 7) this.p.data.qpos[r.q + k] += this.rng.uniform(-0.05, 0.05);
    this._moved = true;
  }

  /** Fire at a point. Returns the ball, or null while loading. */
  shoot(target) {
    if (this.over || this.t < this.ready) return null;
    const b = this.balls.reduce((a, c) => (c.t < a.t ? c : a)); // the one fired longest ago
    const { v } = aim(target);
    this.p.data.qpos.set([GUN.x, 0, GUN.z], b.q);
    this.p.data.qvel.set(v, b.v);
    Object.assign(b, { t: this.t, live: true, vx: v[0] });
    this.ready = this.t + RELOAD;
    this.shots++;
    return b;
  }

  ballAt(b) { const q = this.p.data.qpos; return { x: q[b.q], y: q[b.q + 1], z: q[b.q + 2] }; }

  /** One control step. Returns what happened: [{type: 'hit'|'down'|'past'|'send', robot, points?, ball?}]. */
  step() {
    const ev = [];
    if (this.over) return ev;
    const { p, robots, rules } = this, { ctrl, qvel } = p.data;
    for (const r of robots) {
      if (r.on && !r.down) r.think();
      else for (let k = 0; k < 6; k++) ctrl[r.u + k] = 0; // out: it goes limp
    }
    p.stepLegacy(SUB_STEPS);
    this.t += STEP;

    // a ball that suddenly slowed down in mid-air hit whoever is there
    for (const b of this.balls) {
      if (!b.live) continue;
      const vx = qvel[b.v], at = this.ballAt(b);
      if (vx - b.vx > 1.5) {
        const r = robots.filter((o) => o.on && Math.abs(o.y - at.y) < 0.6).sort((m, n) => Math.abs(m.x - at.x) - Math.abs(n.x - at.x))[0];
        if (r && Math.abs(r.x - at.x) < 1.2) {
          r.hit = this.t;
          ev.push({ type: 'hit', robot: r, ball: b, at });
        }
      }
      b.vx = vx;
      if (this.t - b.t > 2.4) this._stow(b);
    }

    for (const r of robots) {
      if (!r.on) continue;
      if (r.down) {
        if (this.t - r.down > rules.lie) { this._park(r); r.free = this.t; this._moved = true; }
        continue;
      }
      const h = r.height;
      if (h > 1) r.up = true;
      if (h < FALLEN && r.up && this.t - r.hit < rules.blame) {
        r.down = this.t;
        this.downs++;
        const { points } = KINDS[r.kind];
        this.score += points;
        ev.push({ type: 'down', robot: r, points });
      } else if (r.x > LINE) {
        this.past++;
        const points = -Math.min(LOST, this.score);
        this.score += points;
        this._park(r);
        this._moved = true;
        ev.push({ type: 'past', robot: r, points });
      }
    }

    const f = this.t / TIME;
    if (this.t >= this.next && robots.filter((r) => r.on && !r.down).length < Math.round(lerp(rules.field, f))) {
      const empty = robots.filter((r) => !r.on);
      if (empty.length) {
        const r = empty[Math.floor(this.rng.random() * empty.length)];
        this._send(r, this.rng.random() < lerp(rules.runners, f) ? 'run' : 'walk');
        this.next = this.t + rules.gap;
        ev.push({ type: 'send', robot: r });
      }
    }
    if (this._moved) { p.forward(); this._moved = false; }
    if (this.t >= TIME - 1e-9) this.over = true;
    return ev;
  }

  /** The spot to hit a robot at, `part` metres off the ground, by the time a ball gets there. */
  lead(r, part = 1.3) {
    let x = r.x;
    for (let k = 0; k < 3; k++) x = r.x + r.vx * aim({ x, y: r.y, z: part }).s;
    return { x, y: r.y, z: part };
  }
}

/**
 * What a shot along a line of sight is aimed at: the nearest robot under the
 * pointer (with some room around it, and led so the ball meets it), or else
 * the spot on the floor or in the distance. `from`, `dir`: [x, y, z].
 */
export function pick(game, from, dir) {
  const at = (x) => { const s = (x - from[0]) / dir[0]; return s > 0 ? { x, y: from[1] + s * dir[1], z: from[2] + s * dir[2] } : null; };
  const under = game.robots.filter((r) => r.on && !r.down && r.x < from[0] - 1).sort((a, b) => b.x - a.x);
  for (const r of under) {
    const p = at(r.x), room = 0.32 + 0.012 * (from[0] - r.x); // far ones are small: more forgiving
    if (p && Math.abs(p.y - r.y) < room && p.z > -0.1 && p.z < r.height + 0.65) {
      const to = game.lead(r, Math.max(0.15, Math.min(r.height + 0.2, p.z)));
      return { ...to, y: r.y + Math.max(-0.2, Math.min(0.2, p.y - r.y)) };
    }
  }
  const s = dir[2] < 0 ? -from[2] / dir[2] : Infinity, x = from[0] + s * dir[0];
  if (x > START - 4 && x < GUN.x - 1) return { x, y: from[1] + s * dir[1], z: 0 };
  return at(START - 4) ?? { x: START, y: 0, z: 1 };
}

/**
 * A scripted shooter: picks a robot, takes `wait` seconds over it, and misses
 * its mark by about `off` metres each way at ten metres (less up close).
 */
export function shooter(rng, { wait = 0.45, off = 0.2, part = 1.25, choose = (g, on) => on.sort((a, b) => b.x - a.x)[0], lead = true } = {}) {
  let aimAt = null, since = 0;
  return (g) => {
    const on = g.robots.filter((r) => r.on && !r.down && g.t - r.hit > 0.4);
    if (!aimAt || !on.includes(aimAt)) { aimAt = choose(g, on) ?? null; since = g.t; }
    if (!aimAt || g.t - since < wait || g.t < g.ready) return;
    const to = lead ? g.lead(aimAt, part) : { x: aimAt.x, y: aimAt.y, z: part };
    const e = off * (Math.hypot(to.x - GUN.x, to.y) / 10);
    g.shoot({ x: to.x, y: to.y + e * rng.randn(), z: Math.max(0.1, to.z + e * rng.randn()) });
    aimAt = null;
  };
}

/** Fires at random spots in front of it as fast as it can. */
export const randomRobot = (rng) => (g) => { if (g.t >= g.ready) g.shoot({ x: rng.uniform(START, -1), y: rng.uniform(-3, 3), z: rng.uniform(0.1, 1.8) }); };
