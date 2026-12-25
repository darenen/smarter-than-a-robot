// Lunar Lander (Gymnasium's LunarLander-v3, MIT, Oleg Klimov and the Farama
// Foundation, https://github.com/Farama-Foundation/Gymnasium): ported from
// lunar_lander.py, with the four-button controls and no wind. The physics is
// planck, a JavaScript port of the Box2D engine the original uses.
import { World, Vec2, Polygon, Box, Edge, RevoluteJoint } from 'planck';

const FPS = 50, SCALE = 30;
const MAIN_POWER = 13, SIDE_POWER = 0.6, KICK = 1000;
const BODY = [[-14, 17], [-17, 0], [-17, -10], [17, -10], [17, 0], [14, 17]].map(([x, y]) => [x / SCALE, y / SCALE]);
const LEG_AWAY = 20 / SCALE, LEG_DOWN = 18 / SCALE, LEG_W = 2 / SCALE, LEG_H = 8 / SCALE, LEG_TORQUE = 40;
const ENGINE_Y = 4 / SCALE, SIDE_AWAY = 12 / SCALE, SIDE_X = 17 / SCALE, SIDE_Y = 14 / SCALE;
export const W = 600 / SCALE, H = 400 / SCALE;
const CHUNKS = 11;
export const LIMIT = 1000;

export class LunarLander {
  constructor(rng) {
    Object.assign(this, { rng, limit: LIMIT, t: 0, score: 0, done: false, landed: false, crashed: false, events: [], sparks: [] });
    this.world = new World({ gravity: new Vec2(0, -10), allowSleep: true });
    // the ground: random hills, with a flat pad in the middle
    const height = Array.from({ length: CHUNKS + 1 }, () => rng.uniform(0, H / 2));
    this.padY = H / 4;
    const mid = CHUNKS >> 1;
    for (let i = mid - 2; i <= mid + 2; i++) height[i] = this.padY;
    const at = (i) => height[(i + height.length) % height.length];
    this.ground = Array.from({ length: CHUNKS }, (_, i) => [(W / (CHUNKS - 1)) * i, 0.33 * (at(i - 1) + at(i) + at(i + 1))]);
    this.pad = [this.ground[mid - 1][0], this.ground[mid + 1][0]];
    const moon = this.world.createBody();
    moon.createFixture({ shape: new Edge(new Vec2(0, 0), new Vec2(W, 0)) });
    for (let i = 0; i < CHUNKS - 1; i++) moon.createFixture({ shape: new Edge(new Vec2(...this.ground[i]), new Vec2(...this.ground[i + 1])), density: 0, friction: 0.1 });

    this.body = this.world.createDynamicBody({ position: new Vec2(W / 2, H), angle: 0 });
    this.body.createFixture({ shape: new Polygon(BODY.map((p) => new Vec2(...p))), density: 5, friction: 0.1, restitution: 0, filterCategoryBits: 0x10, filterMaskBits: 1 });
    this.body.applyForceToCenter(new Vec2(rng.uniform(-KICK, KICK), rng.uniform(-KICK, KICK)), true);
    this.legs = [-1, 1].map((i) => {
      const leg = this.world.createDynamicBody({ position: new Vec2(W / 2 - i * LEG_AWAY, H), angle: i * 0.05 });
      leg.createFixture({ shape: new Box(LEG_W, LEG_H), density: 1, restitution: 0, filterCategoryBits: 0x20, filterMaskBits: 1 });
      this.world.createJoint(new RevoluteJoint({
        bodyA: this.body, bodyB: leg, localAnchorA: new Vec2(0, 0), localAnchorB: new Vec2(i * LEG_AWAY, LEG_DOWN), referenceAngle: 0,
        enableMotor: true, enableLimit: true, maxMotorTorque: LEG_TORQUE, motorSpeed: 0.3 * i,
        lowerAngle: i === -1 ? 0.4 : -0.9, upperAngle: i === -1 ? 0.9 : -0.4,
      }));
      return leg;
    });
    this.down = [0, 0]; // is each leg on the ground?
    const contact = (on) => (c) => {
      const a = c.getFixtureA().getBody(), b = c.getFixtureB().getBody();
      if (on && (a === this.body || b === this.body)) this.crashed = true;
      this.legs.forEach((leg, i) => { if (a === leg || b === leg) { if (on && !this.down[i]) this.events.push('tick'); this.down[i] = on ? 1 : 0; } });
    };
    this.world.on('begin-contact', contact(true));
    this.world.on('end-contact', contact(false));
    this.shaping = null;
    this.advance(0); // reset() takes one step with the engines off, for no score
    this.mark();
  }
  mark() { for (const b of [this.body, ...this.legs]) { const p = b.getPosition(); b.was = { x: p.x, y: p.y, a: b.getAngle() }; } }

  /** What the robots see: position, speed, tilt, spin and which legs are down. */
  get state() {
    const p = this.body.getPosition(), v = this.body.getLinearVelocity();
    return [
      (p.x - W / 2) / (W / 2), (p.y - (this.padY + LEG_DOWN)) / (H / 2),
      (v.x * (W / 2)) / FPS, (v.y * (H / 2)) / FPS,
      this.body.getAngle(), (20 * this.body.getAngularVelocity()) / FPS, ...this.down,
    ];
  }
  /** Push the body away from an engine's flame. */
  push(ox, oy, power, at) {
    this.body.applyLinearImpulse(new Vec2(-ox * power, -oy * power), new Vec2(...at), true);
  }
  /** Fire (0 nothing, 1 left, 2 main, 3 right), run the physics for 1/50 s and return the reward. */
  advance(action) {
    const a = this.body.getAngle(), p = this.body.getPosition();
    const tip = [Math.sin(a), Math.cos(a)], side = [-tip[1], tip[0]];
    const d = [this.rng.uniform(-1, 1) / SCALE, this.rng.uniform(-1, 1) / SCALE];
    if (action === 2) {
      const k = ENGINE_Y + 2 * d[0];
      const ox = tip[0] * k + side[0] * d[1], oy = -tip[1] * k - side[1] * d[1];
      const at = [p.x + ox, p.y + oy];
      this.push(ox, oy, MAIN_POWER, at);
      this.spark(at, ox, oy, 55, 1);
    } else if (action === 1 || action === 3) {
      const k = 3 * d[1] + (action - 2) * SIDE_AWAY;
      const ox = tip[0] * d[0] + side[0] * k, oy = -tip[1] * d[0] - side[1] * k;
      const at = [p.x + ox - tip[0] * SIDE_X, p.y + oy + tip[1] * SIDE_Y];
      this.push(ox, oy, SIDE_POWER, at);
      this.spark(at, ox, oy, 14, 0.6);
    }
    this.world.step(1 / FPS, 180, 60);
    const s = this.state;
    const shaping = -100 * Math.hypot(s[0], s[1]) - 100 * Math.hypot(s[2], s[3]) - 100 * Math.abs(s[4]) + 10 * s[6] + 10 * s[7];
    let reward = this.shaping === null ? 0 : shaping - this.shaping;
    this.shaping = shaping;
    if (action === 2) reward -= 0.3;
    else if (action) reward -= 0.03;
    if (this.crashed || Math.abs(s[0]) >= 1) { this.done = true; this.crashed = true; reward = -100; }
    if (!this.body.isAwake()) { this.done = this.landed = true; this.crashed = false; reward = 100; }
    return reward;
  }
  step(action) {
    if (this.done) return;
    this.mark();
    this.events = [];
    this.t++;
    this.sparks = this.sparks.filter((q) => (q.life -= 0.06) > 0);
    for (const q of this.sparks) { q.x += q.vx / FPS; q.y += q.vy / FPS; }
    this.score += this.advance(action);
    if (this.t >= LIMIT) this.done = true;
  }
  /** Flames are only for show: they don't touch anything. */
  spark(at, ox, oy, speed, size) {
    const v = this.body.getLinearVelocity();
    this.sparks.push({ x: at[0], y: at[1], vx: v.x + ox * speed, vy: v.y + oy * speed, life: 1, size });
  }
}

/** Gymnasium's own hand-written pilot for this game: tools/test_other.mjs flies it. */
export function heuristic(s) {
  const lean = Math.max(-0.4, Math.min(0.4, s[0] * 0.5 + s[2]));
  let turn = (lean - s[4]) * 0.5 - s[5], hover = (0.55 * Math.abs(s[0]) - s[1]) * 0.5 - s[3] * 0.5;
  if (s[6] || s[7]) { turn = 0; hover = -s[3] * 0.5; }
  if (hover > Math.abs(turn) && hover > 0.05) return 2;
  return turn < -0.05 ? 3 : turn > 0.05 ? 1 : 0;
}

/** A body's place between two steps. */
const between = (b, f) => { const p = b.getPosition(), w = b.was; return [w.x + (p.x - w.x) * f, w.y + (p.y - w.y) * f, w.a + (b.getAngle() - w.a) * f]; };

export default {
  fps: FPS,
  speed: 0.5,
  aspect: W / H,
  create: (rng) => new LunarLander(rng),
  /** One engine at a time, as in the benchmark: hold two keys and they take turns. */
  act([x, up], t) {
    const side = x < -0.3 ? 1 : x > 0.3 ? 3 : 0;
    return up > 0.3 && (!side || t % 2 === 0) ? 2 : side;
  },
  status(s) {
    if (s.down[0] || s.down[1]) return 'Touchdown: engines off';
    const v = -s.body.getLinearVelocity().y;
    return v > 3 ? `Falling fast: ${v.toFixed(1)}` : v > 0 ? `Falling: ${v.toFixed(1)}` : 'Climbing';
  },
  ending: (s) => (s.landed ? 'Landed!' : s.crashed ? 'Crashed!' : 'Time'),
  draw(g, s, { w, f }) {
    const k = w / W;
    g.save();
    g.scale(k, k);
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#fff';
    for (let i = 0; i < 40; i++) g.fillRect((i * 7.31) % W, (i * i * 0.37) % (H * 0.7), 0.05, 0.05); // stars, for show
    g.translate(0, H);
    g.scale(1, -1);
    g.fillStyle = '#c9c9d6';
    g.beginPath();
    g.moveTo(0, -1);
    for (const [x, y] of s.ground) g.lineTo(x, y);
    g.lineTo(W, -1);
    g.fill();
    g.fillStyle = '#35e06a';
    g.fillRect(s.pad[0], s.padY - 0.12, s.pad[1] - s.pad[0], 0.12);
    for (const x of s.pad) {
      g.fillStyle = '#fff';
      g.fillRect(x - 0.03, s.padY, 0.06, 1.6);
      g.fillStyle = '#ffd800';
      g.beginPath();
      g.moveTo(x, s.padY + 1.6);
      g.lineTo(x, s.padY + 1.2);
      g.lineTo(x + 0.8, s.padY + 1.4);
      g.fill();
    }
    for (const q of s.sparks) {
      g.fillStyle = q.life > 0.6 ? '#ffd800' : q.life > 0.3 ? '#ff9340' : '#7a2a10';
      const r = 0.14 * q.size;
      g.fillRect(q.x - r, q.y - r, 2 * r, 2 * r);
    }
    for (const [b, color] of [[s.legs[0], '#b9b9d2'], [s.legs[1], '#b9b9d2'], [s.body, '#ff9340']]) {
      const [x, y, a] = between(b, f);
      g.save();
      g.translate(x, y);
      g.rotate(a);
      g.fillStyle = color;
      if (b === s.body) {
        g.beginPath();
        BODY.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
        g.fill();
        g.fillStyle = '#000';
        g.fillRect(-0.2, 0.08, 0.4, 0.24);
      } else g.fillRect(-LEG_W, -LEG_H, 2 * LEG_W, 2 * LEG_H);
      g.restore();
    }
    g.restore();
  },
};
