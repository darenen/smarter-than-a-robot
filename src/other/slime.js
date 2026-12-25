// Slime Volleyball: the rules of SlimeVolleyGym (David Ha, Apache-2.0,
// https://github.com/hardmaru/slimevolleygym), ported from slimevolley.py.
// You are the right-hand slime. The left one is the benchmark's own opponent,
// a 120-parameter recurrent network. No DOM here except the canvas context
// that draw() is given, so tools/test_other.mjs runs the same code.

const W = 48, H = 48; // the court; the picture shows the bottom 20 units
export const VIEW_H = 20;
const U = 1.5; // ground height
const WALL_W = 1, WALL_H = 3.5;
const SPEED_X = 17.5, SPEED_Y = 13.5, MAX_BALL = 22.5;
const DT = 1 / 30, NUDGE = 0.1, GRAVITY = -9.8 * 2 * 1.5;
const DELAY = 30; // frames the ball waits before each serve
export const LIVES = 5, LIMIT = 3000;
const HIT = 4.3; // about where a jumping slime meets the ball

class Ball {
  constructor(x, y, vx, vy, r) { Object.assign(this, { x, y, vx, vy, r, prevX: x, prevY: y }); }
  move() {
    this.prevX = this.x;
    this.prevY = this.y;
    this.x += this.vx * DT;
    this.y += this.vy * DT;
  }
  /** Bounce off the edges and the fence. -1: it landed on the left, 1: on the right. */
  checkEdges() {
    const r = this.r;
    if (this.x <= r - W / 2) { this.vx *= -1; this.x = r - W / 2 + NUDGE * DT; }
    if (this.x >= W / 2 - r) { this.vx *= -1; this.x = W / 2 - r - NUDGE * DT; }
    if (this.y <= r + U) {
      this.vy *= -1;
      this.y = r + U + NUDGE * DT;
      return this.x <= 0 ? -1 : 1;
    }
    if (this.y >= H - r) { this.vy *= -1; this.y = H - r - NUDGE * DT; }
    const f = WALL_W / 2 + r;
    if (this.x <= f && this.prevX > f && this.y <= WALL_H) { this.vx *= -1; this.x = f + NUDGE * DT; }
    if (this.x >= -f && this.prevX < -f && this.y <= WALL_H) { this.vx *= -1; this.x = -f - NUDGE * DT; }
    return 0;
  }
  touches(p) { return (this.r + p.r) ** 2 > (p.x - this.x) ** 2 + (p.y - this.y) ** 2; }
  bounce(p) {
    let nx = this.x - p.x, ny = this.y - p.y;
    const d = Math.sqrt(nx * nx + ny * ny);
    nx /= d;
    ny /= d;
    while (this.touches(p)) { this.x += nx * NUDGE; this.y += ny * NUDGE; }
    const ux = this.vx - p.vx, uy = this.vy - p.vy;
    const un = ux * nx + uy * ny;
    this.vx = ux - nx * un * 2 + p.vx;
    this.vy = uy - ny * un * 2 + p.vy;
  }
  limitSpeed(max) {
    const m2 = this.vx * this.vx + this.vy * this.vy;
    if (m2 > max * max) { const m = Math.sqrt(m2); this.vx = (this.vx / m) * max; this.vy = (this.vy / m) * max; }
  }
}

class Slime {
  constructor(dir, x) { Object.assign(this, { dir, x, y: U, r: 1.5, vx: 0, vy: 0, wantX: 0, wantY: 0, life: LIVES, sad: false, obs: null }); }
  /** [forward, backward, jump]; forward is towards the net. */
  setAction([f, b, j]) {
    this.wantX = f > 0 && !(b > 0) ? -SPEED_X : b > 0 && !(f > 0) ? SPEED_X : 0;
    this.wantY = j > 0 ? SPEED_Y : 0;
  }
  update() {
    this.vy += GRAVITY * DT;
    if (this.y <= U + NUDGE * DT) this.vy = this.wantY;
    this.vx = this.wantX * this.dir;
    this.x += this.vx * DT;
    this.y += this.vy * DT;
    if (this.y <= U) { this.y = U; this.vy = 0; }
    if (this.x * this.dir <= WALL_W / 2 + this.r) { this.vx = 0; this.x = this.dir * (WALL_W / 2 + this.r); }
    if (this.x * this.dir >= W / 2 - this.r) { this.vx = 0; this.x = this.dir * (W / 2 - this.r); }
  }
  /** What the network sees, always as if it played on the right. (It ignores its opponent.) */
  see(ball) {
    const d = this.dir;
    this.obs = [this.x * d, this.y, this.vx * d, this.vy, ball.x * d, ball.y, ball.vx * d, ball.vy].map((v) => v / 10);
  }
}

const WEIGHTS = [
  7.5719, 4.4285, 2.2716, -0.3598, -7.8189, -2.5422, -3.2034, 0.3935, 1.2202, -0.49, -0.0316, 0.5221, 0.7026, 0.4179, -2.1689,
  1.646, -13.3639, 1.5151, 1.1175, -5.3561, 5.0442, 0.8451, 0.3987, -2.9501, -3.7811, -5.8994, 6.4167, 2.5014, 7.338, -2.9887,
  2.4586, 13.4191, 2.7395, -3.9708, 1.6548, -2.7554, -1.5345, -6.4708, 9.2426, -0.7392, 0.4452, 1.8828, -2.6277, -10.851, -3.2353,
  -4.4653, -3.1153, -1.3707, 7.318, 16.0902, 1.4686, 7.0391, 1.7765, -1.155, 2.6697, -8.8877, 1.1958, -3.2839, -5.4425, 1.6809,
  7.6812, -2.4732, 1.738, 0.3781, 0.8718, 2.5886, 1.6911, 1.2953, -9.0052, -4.6038, -6.7447, -2.5528, 0.4391, -4.9278, -3.6695,
  -4.8673, -1.6035, 1.5011, -5.6124, 4.9747, 1.8998, 3.0359, 6.2983, -4.8568, -2.1888, -4.1143, -3.9874, -0.0459, 4.7134, 2.8952,
  -9.3627, -4.685, 0.3601, -1.3699, 9.7294, 11.5596, 0.1918, 3.0783, 0.0329, -0.1362, -0.1188, -0.7579, 0.3278, -0.977, -0.9377,
];
const BIAS = [2.2935, -2.0353, -1.7786, 5.4567, -3.6368, 3.4996, -0.0685];

/** The opponent: 7 outputs (3 buttons, 4 memory) from 8 observations and its own last outputs. */
export class Baseline {
  constructor() { this.out = new Array(7).fill(0); }
  act(obs) {
    const inp = [...obs, ...this.out];
    this.out = BIAS.map((b, i) => {
      let s = b;
      for (let j = 0; j < 15; j++) s += WEIGHTS[i * 15 + j] * inp[j];
      return Math.tanh(s);
    });
    return this.out.slice(0, 3).map((v) => (v > 0.75 ? 1 : 0));
  }
}

export class SlimeVolley {
  constructor(rng) {
    this.rng = rng;
    this.limit = LIMIT;
    this.t = 0;
    this.score = 0;
    this.done = false;
    this.events = [];
    this.left = new Slime(-1, -W / 4);
    this.right = new Slime(1, W / 4);
    this.stub = { x: 0, y: WALL_H, vx: 0, vy: 0, r: WALL_W / 2 }; // the fence's round top
    this.robot = new Baseline();
    this.serve();
    this.left.see(this.ball);
    this.right.see(this.ball);
    this.mark();
  }
  serve() {
    const vx = this.rng.uniform(-20, 20), vy = this.rng.uniform(10, 25);
    this.ball = new Ball(0, W / 4, vx, vy, 0.5);
    this.delay = DELAY;
    this.fresh = true; // a new ball: don't draw it flying over from where the last one landed
  }
  /** Where the ball comes down through `height` on your side if nobody touches it again, or null if it doesn't. */
  landing(height = HIT) {
    const b = Object.assign(new Ball(0, 0, 0, 0, 0), this.ball);
    for (let i = 0; i < 200; i++) {
      b.vy += GRAVITY * DT;
      b.limitSpeed(MAX_BALL);
      b.move();
      if (b.touches(this.stub)) b.bounce(this.stub);
      const down = b.checkEdges() || (b.y < height && b.vy < 0);
      if (down) return b.x > 0 ? b.x : null;
    }
    return null;
  }
  /** Remember where everything is, so the picture can glide between steps. */
  mark() { for (const o of [this.ball, this.left, this.right]) { o.px = o.x; o.py = o.y; } }
  step(action) {
    if (this.done) return;
    this.mark();
    this.events = [];
    this.t++;
    this.left.setAction(this.robot.act(this.left.obs));
    this.right.setAction(action);
    this.left.update();
    this.right.update();
    const ball = this.ball;
    if (this.delay === 0) {
      ball.vy += GRAVITY * DT;
      ball.limitSpeed(MAX_BALL);
      ball.move();
    } else this.delay--;
    for (const p of [this.left, this.right, this.stub]) {
      if (ball.touches(p)) { ball.bounce(p); this.events.push('click'); }
    }
    const landed = ball.checkEdges();
    if (landed) {
      const won = landed < 0; // on the robot's side
      this.serve();
      this.mark();
      this.left.sad = won;
      this.right.sad = !won;
      (won ? this.left : this.right).life--;
      this.score += won ? 1 : -1;
      this.events.push(won ? 'solved' : 'drop');
    } else {
      this.left.see(ball);
      this.right.see(ball);
    }
    if (this.t >= LIMIT || this.left.life <= 0 || this.right.life <= 0) { this.done = true; this.won = this.score > 0; }
  }
}

const lerp = (a, b, f) => a + (b - a) * f;

function drawSlime(g, s, ball, f, color) {
  const x = lerp(s.px, s.x, f), y = lerp(s.py, s.y, f), r = s.r;
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, -y, r, Math.PI, 0);
  g.fill();
  // one eye, on the ball (or on the floor after losing a point)
  const a = (Math.PI * (s.dir === 1 ? 120 : 60)) / 180;
  const ex = x + 0.6 * r * Math.cos(a), ey = y + 0.6 * r * Math.sin(a);
  let dx = ball.x - ex, dy = ball.y - ey;
  if (s.sad) { dx = -s.dir; dy = -3; }
  const d = Math.hypot(dx, dy) || 1;
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(ex, -ey, r * 0.3, 0, 7);
  g.fill();
  g.fillStyle = '#000';
  g.beginPath();
  g.arc(ex + (dx / d) * 0.15 * r, -(ey + (dy / d) * 0.15 * r), r * 0.13, 0, 7);
  g.fill();
  // points left
  for (let i = 1; i <= s.life; i++) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(s.dir * (W / 2 + 0.5 - i * 1.6), -(VIEW_H - 1.5), 0.5, 0, 7);
    g.fill();
  }
}

export default {
  fps: 50,
  aspect: W / VIEW_H,
  create: (rng) => new SlimeVolley(rng),
  /** Controls [left/right, jump] to [forward, backward, jump]: you're on the right, so forward is left. */
  act: ([x, j]) => [x < -0.3 ? 1 : 0, x > 0.3 ? 1 : 0, j > 0.3 ? 1 : 0],
  /** The same network on your side: they're level. */
  pilot: () => { const net = new Baseline(); return (s) => net.act(s.right.obs); },
  status: (s) => `You ${LIVES - s.left.life} · Robot ${LIVES - s.right.life}`,
  ending: (s) => (s.score > 0 ? 'You win!' : s.score < 0 ? 'Robot wins' : 'Draw'),
  draw(g, s, { w, f, help = false }) {
    const k = w / W;
    g.save();
    g.scale(k, k);
    g.fillStyle = 'rgb(11,16,19)';
    g.fillRect(0, 0, W, VIEW_H);
    g.translate(W / 2, VIEW_H);
    g.fillStyle = 'rgb(150,82,51)';
    g.fillRect(-WALL_W / 2, -WALL_H, WALL_W, WALL_H);
    g.beginPath();
    g.arc(0, -WALL_H, WALL_W / 2, 0, 7);
    g.fill();
    const b = s.ball;
    drawSlime(g, s.left, b, f, '#00e5ff');
    drawSlime(g, s.right, b, f, '#ff9340');
    g.fillStyle = '#ffd800';
    g.beginPath();
    g.arc(lerp(b.px, b.x, f), -lerp(b.py, b.y, f), b.r, 0, 7);
    g.fill();
    g.fillStyle = 'rgb(116,114,117)';
    g.fillRect(-W / 2, -U, W, U);
    // for a person playing: the network is told the ball's exact speed, you get a mark to stand on
    const at = help && !s.done ? s.landing() : null;
    if (at !== null) {
      g.fillStyle = '#ffd800';
      g.fillRect(at - 1.5, -U, 3, 0.45);
    }
    g.restore();
  },
};
