// Soccer: the rules, no DOM. A penalty shoot-out on Meta-World's soccer-v3 with
// a small keeper in front of the goal. The browser and tools/sim_soccer.mjs
// both run this file.
//
// Per shot: the arm walks behind the ball by itself, you turn the aim and hold
// to charge (the arm winds up), letting go strikes the ball. Everything the arm
// does is a normal Meta-World action [dx, dy, dz, grip], and a goal is the
// benchmark's own success check (ball within 7 cm of the goal's centre).

export const SHOTS = 7;
export const STEP = 0.0125; // seconds of physics per control step (benchmark)
export const LIMIT = 500; // steps per shot, the benchmark's own limit
export const SHOOT_BY = 400; // the last step to let go, so the ball still has time to roll
/** Seconds of physics per second on the clock on the wall: a little slow while you aim, slower once the ball rolls. */
export const SPEED = { aim: 0.8, roll: 0.6 };
export const GOAL_POINTS = 100;
export const CORNER_POINTS = 20; // on top, for a ball right by the post

const BALL_R = 0.026;
const MOUTH = 0.064; // the goal line is this far in front of the goal's centre; also the furthest a ball's centre fits from the middle
const KEEPER = { hw: 0.013, hd: 0.008, line: 0.07 }; // half width, half depth, distance in front of the goal's centre
export const MAX_AIM = 45; // degrees either side of straight ahead
export const CHARGE = 56; // steps to full power (0.7 s of physics)
export const CALM = 24; // steps you can hold full power before the arm starts to shake
const THROUGH = 0.055; // how far the finger follows the ball (m)
const TIP = [0.015, 0.0235]; // the closed fingers' front corner, from the hand (m)

// The keeper gets better every shot: how far and how fast it paces (m, s),
// how long it takes to react to a moving ball (s) and how fast it dives (m/s).
// For the first it just stands to one side, so there is an obvious gap.
export const LEVELS = [
  { pace: 0.05, period: Infinity, react: 0.4, dive: 0.04 },
  { pace: 0.064, period: 2.7, react: 0.25, dive: 0.09 },
  { pace: 0.064, period: 2.8, react: 0.21, dive: 0.12 },
  { pace: 0.064, period: 3, react: 0.18, dive: 0.15 },
  { pace: 0.064, period: 3.2, react: 0.15, dive: 0.19 },
  { pace: 0.064, period: 3.4, react: 0.12, dive: 0.22 },
  { pace: 0.064, period: 3.8, react: 0.1, dive: 0.24 },
];

// How far (degrees) the ball strays from the line of the stroke, measured over a
// few hundred strikes: rows are charge 25, 50, 75, 100%, columns aim 0, 18, 36.
// The arm allows for it, so the ball goes along the arrow to within a degree or so.
const DRIFT = {
  left: [[-3.7, -1.9, 2.5], [-5.4, -3.5, -2.1], [-5.7, -2.9, -3], [-7.1, -0.5, 1.9]],
  right: [[-2.8, -2.4, -1.1], [-3.8, 3, 4.3], [-2, 0.4, 1.7], [-7.6, -7, -3.8]],
};

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const rad = (d) => (d * Math.PI) / 180;

/** Degrees the ball strays from the line of the stroke, read off DRIFT. */
function drift(deg, charge) {
  const T = deg < 0 ? DRIFT.left : DRIFT.right;
  const x = clamp(charge * 4 - 1, 0, 3), y = Math.min(2, Math.abs(deg) / 18);
  const i = Math.min(2, Math.floor(x)), j = Math.min(1, Math.floor(y)), u = x - i, v = y - j;
  return (T[i][j] * (1 - u) + T[i + 1][j] * u) * (1 - v) + (T[i][j + 1] * (1 - u) + T[i + 1][j + 1] * u) * v;
}

/** The benchmark's model plus a keeper: a moving block only the ball can touch. */
export function withKeeper(xml) {
  const box = (size, pos, rgba, solid = false) => `<geom type="box" size="${size}" pos="${pos}" rgba="${rgba}" group="1" contype="0" conaffinity="${solid ? 2 : 0}"/>`;
  const cyan = '0.2 0.85 0.95 1', dark = '0.02 0.05 0.08 1';
  const keeper = `<body name="keeper" mocap="true" pos="0 0.75 -1">
    ${box(`${KEEPER.hw} ${KEEPER.hd} 0.028`, '0 0 0.03', cyan, true)}
    ${box('0.011 0.007 0.011', '0 0 0.073', cyan)}
    ${box('0.0032 0.002 0.004', '-0.006 -0.0065 0.074', dark)}
    ${box('0.0032 0.002 0.004', '0.006 -0.0065 0.074', dark)}
  </body>`;
  return xml
    .replace('<geom name="objGeom"', '<geom name="objGeom" contype="3"') // bit 2: what the keeper stops
    .replace('</worldbody>', `${keeper}</worldbody>`);
}

/** Ball and goal for a shot: the longer, straighter ones of the benchmark's own spots. */
export function sampleSpot(rng) {
  for (;;) {
    const r = [rng.uniform(-0.1, 0.1), rng.uniform(0.6, 0.7), 0.03, rng.uniform(-0.1, 0.1), rng.uniform(0.8, 0.9), 0];
    if (r[4] - r[1] >= 0.2 && Math.abs(r[3] - r[0]) <= 0.08) return r;
  }
}

export class Shootout {
  /** `env` is a SawyerEnv for soccer-v3 whose model went through withKeeper(). */
  constructor(env, rng) {
    this.env = env;
    this.rng = rng;
    this.keeperMocap = env.model.body_mocapid[env.p.id('body', 'keeper')];
    this.shots = []; // finished shots: {result, points}
    this.score = 0;
    this.next();
  }

  get over() { return this.shots.length >= SHOTS; }
  get clock() { return clamp(1 - this.t / SHOOT_BY, 0, 1); }

  /** Put down a new ball and goal. */
  next() {
    const { env, rng } = this;
    this.level = LEVELS[Math.min(this.shots.length, LEVELS.length - 1)];
    const spot = sampleSpot(rng);
    env.reset(spot);
    env.maxPath = Infinity; // the clock is ours: the arm goes on moving after the whistle
    this.goal = env.targetPos;
    this.t = 0;
    this.phase = 'aim'; // aim -> strike -> roll -> done
    this.result = null;
    this.points = 0;
    this.charge = 0; // 0..1
    this.held = 0; // steps held
    this.wasHeld = false;
    this.touched = false;
    this.still = 0;
    this.settled = false;
    this.sentAt = null;
    this.shot = null;
    // point well wide of the goal, so an unaimed shot misses
    const to = (Math.atan2(this.goal[0] - spot[0], this.goal[1] - spot[1]) * 180) / Math.PI;
    this.aim = clamp(to + (to > 0 ? -1 : 1) * 38, -MAX_AIM, MAX_AIM);
    this.turnFor = 0;
    this.phaseOffset = rng.uniform(0, 2 * Math.PI);
    if (this.level.period === Infinity) this.phaseOffset = this.phaseOffset > Math.PI ? Math.PI / 2 : -Math.PI / 2;
    this.keeperX = this.level.pace * Math.sin(this.phaseOffset);
    this.ball = env.p.xpos('soccer_ball');
    this.v = [0, 0];
    this.placeKeeper();
    env.p.forward();
  }

  /** The direction the ball will be sent, in degrees, shaking hands included. */
  get heading() {
    const over = this.held - CHARGE - CALM;
    const shake = over > 0 && this.phase === 'aim' ? Math.min(12, over * 0.16) * Math.sin(over * 0.24) : 0;
    return clamp(this.aim + shake, -MAX_AIM, MAX_AIM);
  }
  get shaking() { return this.phase === 'aim' && this.held > CHARGE + CALM; }

  /** One control step for a person: `turn` -1..1, `hold` = the button is down. */
  step(turn, hold) {
    if (this.phase === 'aim') {
      this.turnFor = turn ? this.turnFor + 1 : 0;
      // a tap moves the arrow a little, holding sweeps it
      this.aim = clamp(this.aim + turn * Math.min(0.9, 0.3 + this.turnFor * 0.03), -MAX_AIM, MAX_AIM);
      if (hold && this.ready) { this.held++; this.wasHeld = true; }
      this.charge = Math.min(1, this.held / CHARGE);
      if (this.wasHeld && (!hold || this.t >= SHOOT_BY)) this.shoot();
      else if (this.t >= SHOOT_BY) this.end('late');
    }
    this.advance(this.armAction());
  }

  /** Take back the wind-up: no shot. */
  relax() {
    if (this.phase !== 'aim') return;
    this.held = this.charge = 0;
    this.wasHeld = false;
  }

  /** One control step for a robot that moves the arm itself: same keeper, same 500 steps, as many touches as it likes. */
  robotStep(action) {
    this.free = true;
    this.advance(action);
  }

  /** The hand is behind the ball, so you can charge. */
  get ready() { return this.settled; }

  shoot() {
    this.shot = { ...this.stroke(), pw: 0.18 + 0.52 * this.charge, from: this.mocap(), ball: this.ball };
    this.phase = 'strike';
    this.sentAt = this.t;
  }

  /** The arm's own line (radians) and which corner of the finger it uses, to send the ball along the arrow. */
  stroke() {
    const h = this.heading;
    return { th: rad(h - drift(h, this.charge)), sg: h >= 0 ? 1 : -1 };
  }

  mocap() {
    const i = this.env.mocapId * 3, m = this.env.data.mocap_pos;
    return [m[i], m[i + 1], m[i + 2]];
  }

  /** The front finger's corner on side `sg` (+1 right, -1 left): the tip that strikes. */
  tip(sg) {
    const c = this.env.p.geomXpos('leftclaw_it'), R = this.env.p.geomXmat9('leftclaw_it');
    return [0, 1].map((r) => c[r] + R[r * 3 + 1] * 0.003 + R[r * 3 + 2] * sg * 0.015);
  }

  /** What the arm does by itself this step. */
  armAction() {
    const to = (p) => { const m = this.mocap(); return [0, 1, 2].map((k) => clamp((p[k] - m[k]) / 0.01, -1, 1)); };
    if (this.phase === 'aim') {
      // stand behind the ball on the aim's line, further back the longer you charge.
      // The fingertips are flat, so it's their corner that steers the ball.
      const { th, sg } = this.stroke();
      const back = BALL_R + 0.035 + 0.035 * this.charge;
      const p = [this.ball[0] - Math.sin(th) * back - sg * TIP[0], this.ball[1] - Math.cos(th) * back - TIP[1], 0.05];
      const m = this.mocap();
      const off = Math.hypot(p[0] - m[0], p[1] - m[1]);
      if (off < 0.012 && m[2] < 0.065) this.settled = true;
      return [...to(off > 0.02 && m[2] > 0.1 ? [p[0], p[1], 0.17] : p), 1];
    }
    if (this.phase === 'strike') {
      const { th, sg, pw } = this.shot;
      const dx = Math.sin(th), dy = Math.cos(th);
      // Keep the tip on the line through the ball while driving along the aim.
      // Halfway between where the finger is and where it was told to go, because
      // it lags; and if the ball sets off to one side, move over to turn it back.
      // The finger rises as it pushes, so the ball rolls off it instead of being dragged.
      // (Gains found by trial.)
      const c = this.tip(sg), m = this.mocap();
      const lat = (x, y) => (this.ball[0] - x) * dy - (this.ball[1] - y) * dx;
      const speed = Math.hypot(...this.v);
      const stray = speed > 0.06 ? (this.v[0] * dy - this.v[1] * dx) / speed : 0;
      const err = (lat(c[0], c[1]) + lat(m[0] + sg * TIP[0], m[1] + TIP[1])) / 2 + 0.04 * stray;
      const l = clamp(err * 150, -0.5, 0.5);
      const near = Math.hypot(this.ball[0] - c[0], this.ball[1] - c[1]) < BALL_R + 0.015;
      return [dx * pw + dy * l, dy * pw - dx * l, near ? pw : 0, 1];
    }
    // Step back so the shot can be seen, and dance if it went in.
    const { from } = this.shot ?? { from: this.mocap() };
    const dance = this.result === 'goal' ? 0.05 * Math.sin(this.after * 0.2) : 0;
    return [...to([from[0] + dance, from[1], from[2]]), 1];
  }

  placeKeeper() {
    const i = this.keeperMocap * 3, m = this.env.data.mocap_pos;
    m[i] = this.goal[0] + this.keeperX;
    m[i + 1] = this.goal[1] - KEEPER.line;
    m[i + 2] = 0;
  }

  moveKeeper() {
    const L = this.level, y = this.goal[1] - KEEPER.line - KEEPER.hd - BALL_R;
    const coming = this.v[1] > 0.1 && this.ball[1] < y + 0.02;
    this.seen = coming ? (this.seen ?? 0) + STEP : 0;
    if (this.seen > L.react) {
      const at = this.ball[0] + (this.v[0] / this.v[1]) * Math.max(0, y - this.ball[1]) - this.goal[0];
      this.keeperX += clamp(at - this.keeperX, -L.dive * STEP, L.dive * STEP);
    } else if (this.phase !== 'done') {
      const want = L.pace * Math.sin(this.phaseOffset + (this.t * STEP * 2 * Math.PI) / L.period);
      const max = Math.max(0.05, ((L.pace * 2 * Math.PI) / L.period) * 1.2) * STEP; // walks back after a dive
      this.keeperX += clamp(want - this.keeperX, -max, max);
    }
    this.keeperX = clamp(this.keeperX, -0.074, 0.074);
    this.placeKeeper();
  }

  advance(action) {
    const { env } = this;
    if (this.phase === 'done') this.after++;
    this.moveKeeper();
    env.step(action);
    this.t++;
    const b = env.p.xpos('soccer_ball');
    this.v = [(b[0] - this.ball[0]) / STEP, (b[1] - this.ball[1]) / STEP];
    this.ball = b;
    if (this.phase === 'done') return;
    const dx = b[0] - this.goal[0], dy = b[1] - this.goal[1];
    const k = this.keeperX;
    if (Math.abs(dx - k) < KEEPER.hw + BALL_R + 0.002 && Math.abs(dy + KEEPER.line) < KEEPER.hd + BALL_R + 0.002) this.touched = true;
    if (env.success) return this.end('goal', Math.min(1, Math.abs(dx) / 0.055));
    if (this.t >= LIMIT) return this.end(this.free || this.sentAt === null ? 'late' : 'soft');
    if (this.free) return undefined;
    const speed = Math.hypot(...this.v);
    if (this.phase === 'strike') {
      const s = this.shot;
      // push through the ball for a few centimetres, then let it run
      if (Math.hypot(b[0] - s.ball[0], b[1] - s.ball[1]) > THROUGH) this.phase = 'roll';
      else if (this.t > this.sentAt + 60) this.end('soft');
    } else if (this.phase === 'roll') {
      this.still = speed < 0.04 ? this.still + 1 : 0;
      const post = Math.abs(Math.abs(dx) - 0.0965) < BALL_R + 0.008 && dy > -MOUTH - BALL_R - 0.012;
      if (this.touched && (this.v[1] < 0.03 || this.still > 5)) return this.end('saved');
      if (post && this.v[1] < 0.02) return this.end('post');
      if (dy > -MOUTH + 0.02 && Math.abs(dx) > 0.09) return this.end('wide');
      if (this.v[1] < -0.05 || Math.abs(dx) > 0.3) return this.end('wide');
      if (this.still > 12) return this.end('soft');
    }
    return undefined;
  }

  /** result: 'goal' | 'saved' | 'post' | 'wide' | 'soft' | 'late'; `corner` 0..1. */
  end(result, corner = 0) {
    if (this.touched && result !== 'goal' && result !== 'late') result = 'saved'; // however it rolled on
    this.phase = 'done';
    this.after = 0;
    this.result = result;
    this.points = result === 'goal' ? GOAL_POINTS + Math.round(CORNER_POINTS * corner) : 0;
    this.score += this.points;
    this.shots.push({ result, points: this.points });
  }
}

