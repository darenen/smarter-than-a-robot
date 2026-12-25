// Car Racing (Gymnasium's CarRacing-v3, MIT, Oleg Klimov and the Farama
// Foundation, https://github.com/Farama-Foundation/Gymnasium): ported from
// car_racing.py and car_dynamics.py. The physics is planck, a JavaScript port
// of the Box2D engine the original uses.
import { World, Vec2, Polygon, RevoluteJoint } from 'planck';

const FPS = 50, SCALE = 6;
const TRACK_RAD = 900 / SCALE, FIELD = 2000 / SCALE;
const STEP = 21 / SCALE, TURN = 0.31, WIDTH = 40 / SCALE, BORDER = 8 / SCALE, BORDER_MIN = 4;
const LAP = 0.95; // share of the road to have driven when you cross the line
export const LIMIT = 1000;

const SIZE = 0.02;
const POWER = 1e8 * SIZE * SIZE, INERTIA = 4000 * SIZE * SIZE, GRIP = 1e6 * SIZE * SIZE, STIFF = 205000 * SIZE * SIZE;
const WHEEL_R = 27 * SIZE, WHEEL_W = 14 * SIZE;
const WHEELS = [[-55, 80], [55, 80], [-55, -82], [55, -82]].map(([x, y]) => [x * SIZE, y * SIZE]);
const HULL = [
  [[-60, 130], [60, 130], [60, 110], [-60, 110]],
  [[-15, 120], [15, 120], [20, 20], [-20, 20]],
  [[25, 20], [50, -10], [50, -40], [20, -90], [-20, -90], [-50, -40], [-50, -10], [-25, 20]],
  [[-50, -120], [50, -120], [50, -90], [-50, -90]],
].map((poly) => poly.map(([x, y]) => [x * SIZE, y * SIZE]));

const polygon = (pts) => new Polygon(pts.map(([x, y]) => new Vec2(x, y)));

/** One try at a closed track: [[angle around the middle, heading, x, y], ...], or null (it didn't join up). */
function drawTrack(rng) {
  const N = 12, TAU = 2 * Math.PI;
  const start = (TAU * -0.5) / N;
  const points = [];
  for (let c = 0; c < N; c++) {
    let alpha = (TAU * c) / N + rng.uniform(0, TAU / N);
    let rad = rng.uniform(TRACK_RAD / 3, TRACK_RAD);
    if (c === 0) { alpha = 0; rad = 1.5 * TRACK_RAD; }
    if (c === N - 1) { alpha = (TAU * c) / N; rad = 1.5 * TRACK_RAD; }
    points.push([alpha, rad * Math.cos(alpha), rad * Math.sin(alpha)]);
  }
  let x = 1.5 * TRACK_RAD, y = 0, beta = 0, dest = 0, laps = 0, farSide = false;
  const track = [];
  for (let n = 2500; n > 0; n--) {
    let alpha = Math.atan2(y, x);
    if (farSide && alpha > 0) { laps++; farSide = false; }
    if (alpha < 0) { farSide = true; alpha += TAU; }
    let to;
    for (;;) { // the next checkpoint ahead
      let found = false;
      for (;;) {
        to = points[dest % N];
        if (alpha <= to[0]) { found = true; break; }
        dest++;
        if (dest % N === 0) break;
      }
      if (found) break;
      alpha -= TAU;
    }
    const cx = Math.cos(beta), cy = Math.sin(beta);
    const proj = (cx * (to[1] - x) + cy * (to[2] - y)) * SCALE;
    while (beta - alpha > 1.5 * Math.PI) beta -= TAU;
    while (beta - alpha < -1.5 * Math.PI) beta += TAU;
    const before = beta;
    if (proj > 0.3) beta -= Math.min(TURN, Math.abs(0.001 * proj));
    if (proj < -0.3) beta += Math.min(TURN, Math.abs(0.001 * proj));
    x += -cy * STEP;
    y += cx * STEP;
    track.push([alpha, before * 0.5 + beta * 0.5, x, y]);
    if (laps > 4) break;
  }
  // keep one whole lap: the last one that starts at the line
  let i1 = -1, i2 = -1;
  for (let i = track.length - 1; ; i--) {
    if (i === 0) return null;
    if (!(track[i][0] > start && track[i - 1][0] <= start)) continue;
    if (i2 === -1) i2 = i;
    else { i1 = i; break; }
  }
  const lap = track.slice(i1, i2 - 1);
  const [first, last] = [lap[0], lap.at(-1)];
  const gap = Math.hypot(Math.cos(first[1]) * (first[2] - last[2]), Math.sin(first[1]) * (first[3] - last[3]));
  return gap > STEP ? null : lap;
}

export class CarRacing {
  constructor(rng) {
    Object.assign(this, { rng, limit: LIMIT, t: 0, score: 0, reward: 0, done: false, lap: false, off: false, events: [], visited: 0, skids: [] });
    this.world = new World({ gravity: new Vec2(0, 0) });
    this.world.on('begin-contact', (c) => this.contact(c, true));
    this.world.on('end-contact', (c) => this.contact(c, false));
    do this.track = drawTrack(rng); while (!this.track);
    this.pave();
    const [, beta, x, y] = this.track[0];
    this.buildCar(beta, x, y);
    this.physics(); // reset() takes one step with no controls
    this.mark();
  }
  /** Road tiles (sensors: they only notice wheels), and red and white kerbs on hard turns. */
  pave() {
    const tr = this.track, n = tr.length, at = (i) => tr[(i + n) % n];
    const kerb = new Array(n).fill(false);
    for (let i = 0; i < n; i++) {
      let good = true, side = 0;
      for (let k = 0; k < BORDER_MIN; k++) {
        const d = at(i - k)[1] - at(i - k - 1)[1];
        good &&= Math.abs(d) > TURN * 0.2;
        side += Math.sign(d);
      }
      kerb[i] = good && Math.abs(side) === BORDER_MIN;
    }
    for (let i = 0; i < n; i++) for (let k = 0; k < BORDER_MIN; k++) kerb[(i - k + n) % n] ||= kerb[i];
    this.kerbs = [];
    this.tiles = tr.map(([, b1, x1, y1], i) => {
      const [, b2, x2, y2] = at(i - 1);
      const p = (x, y, b, d) => [x + d * Math.cos(b), y + d * Math.sin(b)];
      const poly = [p(x1, y1, b1, -WIDTH), p(x1, y1, b1, WIDTH), p(x2, y2, b2, WIDTH), p(x2, y2, b2, -WIDTH)];
      const body = this.world.createBody();
      body.createFixture({ shape: polygon(poly), isSensor: true });
      const tile = { i, poly, seen: false };
      body.setUserData({ tile });
      if (kerb[i]) {
        const s = Math.sign(b2 - b1);
        this.kerbs.push({ poly: [p(x1, y1, b1, s * WIDTH), p(x1, y1, b1, s * (WIDTH + BORDER)), p(x2, y2, b2, s * (WIDTH + BORDER)), p(x2, y2, b2, s * WIDTH)], white: i % 2 === 0 });
      }
      return tile;
    });
  }
  buildCar(angle, x, y) {
    this.hull = this.world.createDynamicBody({ position: new Vec2(x, y), angle });
    for (const poly of HULL) this.hull.createFixture({ shape: polygon(poly), density: 1 });
    this.wheels = WHEELS.map(([wx, wy]) => {
      // (the original places them without turning them with the car; the joints pull them in)
      const body = this.world.createDynamicBody({ position: new Vec2(x + wx, y + wy), angle });
      body.createFixture({ shape: polygon([[-WHEEL_W, WHEEL_R], [WHEEL_W, WHEEL_R], [WHEEL_W, -WHEEL_R], [-WHEEL_W, -WHEEL_R]]), density: 0.1, restitution: 0, filterCategoryBits: 0x20, filterMaskBits: 1 });
      const joint = this.world.createJoint(new RevoluteJoint({
        bodyA: this.hull, bodyB: body, localAnchorA: new Vec2(wx, wy), localAnchorB: new Vec2(0, 0), referenceAngle: 0,
        enableMotor: true, enableLimit: true, maxMotorTorque: 180 * 900 * SIZE * SIZE, motorSpeed: 0, lowerAngle: -0.4, upperAngle: 0.4,
      }));
      const wheel = { body, joint, gas: 0, brake: 0, steer: 0, omega: 0, phase: 0, tiles: new Set(), skid: null };
      body.setUserData({ wheel });
      return wheel;
    });
  }
  contact(c, on) {
    const a = c.getFixtureA().getBody().getUserData(), b = c.getFixtureB().getBody().getUserData();
    const tile = a?.tile ?? b?.tile, wheel = a?.wheel ?? b?.wheel;
    if (!tile || !wheel) return;
    if (!on) { wheel.tiles.delete(tile); return; }
    wheel.tiles.add(tile);
    if (tile.seen) return;
    tile.seen = true;
    this.reward += 1000 / this.track.length;
    this.visited++;
    if (tile.i === 0 && this.visited / this.track.length > LAP) this.lap = true;
  }
  mark() { for (const b of [this.hull, ...this.wheels.map((w) => w.body)]) { const p = b.getPosition(); b.was = { x: p.x, y: p.y, a: b.getAngle() }; } }

  physics() {
    const dt = 1 / FPS;
    for (const w of this.wheels) {
      const turn = w.steer - w.joint.getJointAngle();
      w.joint.setMotorSpeed(Math.sign(turn) * Math.min(50 * Math.abs(turn), 3));
      const grass = w.tiles.size === 0;
      const grip = grass ? GRIP * 0.6 : GRIP;
      const fwd = w.body.getWorldVector(new Vec2(0, 1)), side = w.body.getWorldVector(new Vec2(1, 0)), v = w.body.getLinearVelocity();
      const vf = fwd.x * v.x + fwd.y * v.y, vs = side.x * v.x + side.y * v.y;
      w.omega += (dt * POWER * w.gas) / INERTIA / (Math.abs(w.omega) + 5);
      if (w.brake >= 0.9) w.omega = 0;
      else if (w.brake > 0) w.omega -= Math.sign(w.omega) * Math.min(15 * w.brake, Math.abs(w.omega));
      w.phase += w.omega * dt;
      let ff = (-vf + w.omega * WHEEL_R) * STIFF, fs = -vs * STIFF;
      const force = Math.sqrt(ff * ff + fs * fs);
      this.skid(w, force > 2 * grip, grass);
      if (force > grip) { ff = (ff / force) * grip; fs = (fs / force) * grip; }
      w.omega -= (dt * ff * WHEEL_R) / INERTIA;
      w.body.applyForceToCenter(new Vec2(fs * side.x + ff * fwd.x, fs * side.y + ff * fwd.y), true);
    }
    this.world.step(dt, 180, 60);
  }
  /** Tyre marks: only for show. */
  skid(w, on, grass) {
    if (!on) { w.skid = null; return; }
    const p = w.body.getPosition();
    if (!w.skid || w.skid.grass !== grass || w.skid.pts.length > 30) {
      w.skid = { grass, pts: [] };
      this.skids.push(w.skid);
      if (this.skids.length > 30) this.skids.shift();
    }
    w.skid.pts.push([p.x, p.y]);
  }
  /** One step: [steer -1 (left) to 1, gas 0 to 1, brake 0 to 1]. */
  step([steer, gas, brake]) {
    if (this.done) return;
    this.mark();
    this.events = [];
    this.t++;
    this.wheels[0].steer = this.wheels[1].steer = -steer;
    for (const w of this.wheels.slice(2)) w.gas += Math.min(0.1, Math.max(0, Math.min(1, gas)) - w.gas);
    for (const w of this.wheels) w.brake = brake;
    const before = this.t === 1 ? 0 : this.reward;
    this.physics();
    this.reward -= 0.1;
    let r = this.reward - before;
    if (this.visited === this.track.length || this.lap) { this.lap = this.done = true; }
    const p = this.hull.getPosition();
    if (Math.abs(p.x) > FIELD || Math.abs(p.y) > FIELD) { this.done = this.off = true; r = -100; }
    this.score += r;
    if (this.t >= LIMIT) this.done = true;
  }
  get speed() { const v = this.hull.getLinearVelocity(); return Math.hypot(v.x, v.y); }
}

const between = (b, f) => { const p = b.getPosition(), w = b.was; return [w.x + (p.x - w.x) * f, w.y + (p.y - w.y) * f, w.a + (b.getAngle() - w.a) * f]; };
const path = (g, poly) => { g.beginPath(); poly.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); };
const GRASS = FIELD / 20;

const TURN_IN = 0.08; // how far the wheel turns in a step
const TOP_SPEED = 55; // with the gas held: slow enough to get round without braking, fast enough for a lap

const css = (rgb) => `rgb(${rgb.map(Math.round).join(',')})`;

export default {
  fps: FPS,
  speed: 0.5,
  aspect: null, // the road fills the window
  create: (rng) => new CarRacing(rng),
  /** Train mode: the original's own domain_randomize option, new colours for the road and the grass in every run. */
  randomize(s, rng) {
    const color = () => [0, 1, 2].map(() => rng.uniform(0, 210));
    const road = color(), field = color(), grass = [...field];
    grass[Math.floor(3 * rng.random())] += 20;
    s.paint = { road, field: css(field), grass: css(grass) };
  },
  /** Drives behind the home screen: aims a little way down the road, and slows for what's further on. */
  pilot() {
    return (s) => {
      const p = s.hull.getPosition(), a = s.hull.getAngle(), tr = s.track;
      let at = 0, best = Infinity;
      tr.forEach(([, , x, y], i) => { const d = (x - p.x) ** 2 + (y - p.y) ** 2; if (d < best) { best = d; at = i; } });
      const turn = (n) => { const [, , x, y] = tr[(at + n) % tr.length], h = Math.atan2(y - p.y, x - p.x) - Math.PI / 2 - a; return Math.atan2(Math.sin(h), Math.cos(h)); };
      const want = 78 - 60 * Math.min(1, Math.abs(turn(8))), steer = Math.max(-1, Math.min(1, -1.3 * turn(6)));
      return [steer, s.speed < want ? 1 - 0.95 * Math.abs(steer) : 0, s.speed > want + 5 ? 0.6 : 0];
    };
  },
  // Keys are all or nothing, which spins the car or snakes it off the road. So
  // the wheel turns over a few steps, and less the faster you go, and the gas
  // lets up in turns and near top speed. What comes out is still one of the
  // game's own actions, and the car's physics are untouched.
  act([x, y], t, s) {
    const goal = Math.abs(x) > 0.1 ? x * Math.min(1, 13 / Math.max(1, s.speed)) : 0;
    s.wheel = (s.wheel ?? 0) + Math.max(-TURN_IN, Math.min(TURN_IN, goal - (s.wheel ?? 0)));
    const room = Math.max(0, Math.min(1, (TOP_SPEED - s.speed) / 10));
    return [s.wheel, y > 0.1 ? y * room * (1 - 0.95 * Math.abs(s.wheel)) : 0, y < -0.1 ? -y * 0.8 : 0];
  },
  status: (s) => `${Math.floor((100 * s.visited) / s.track.length)}% of the road · speed ${Math.round(s.speed)}`,
  ending: (s) => (s.lap ? 'Lap done!' : s.off ? 'Off the map!' : 'Time'),
  /** `low`: how much of the bottom the touch controls cover. */
  draw(g, s, { w, h, f, low = 0, help = false }) {
    const [x, y, a] = between(s.hull, f);
    // the original's camera: turned with the car, 49 units tall, the car a quarter of the way up; further away on a narrow screen
    const now = Math.min(1, (s.t + f) / FPS);
    const k = Math.min(h / 800, w / 620) * (0.1 * SCALE * (1 - now) + 2.7 * SCALE * now);
    g.fillStyle = s.paint?.field ?? 'rgb(48,120,58)';
    g.fillRect(0, 0, w, h);
    g.save();
    g.translate(w / 2, h - Math.max(h / 4, low + h * 0.08));
    g.scale(k, -k);
    g.rotate(-a);
    g.translate(-x, -y);
    const reach = Math.hypot(w, h) / k;
    const near = (px, py, extra = 0) => Math.hypot(px - x, py - y) < reach + extra;
    g.fillStyle = s.paint?.grass ?? 'rgb(56,136,66)';
    for (let i = -20; i < 20; i += 2) for (let j = -20; j < 20; j += 2) if (near(GRASS * i, GRASS * j, 2 * GRASS)) g.fillRect(GRASS * i, GRASS * j, GRASS, GRASS);
    g.strokeStyle = '#000';
    g.lineWidth = 2;
    g.strokeRect(-FIELD, -FIELD, 2 * FIELD, 2 * FIELD);
    for (const { poly, seen, i } of s.tiles) {
      if (!near(...poly[0], 20)) continue;
      const c = 3 * (i % 3) + (seen ? 26 : 0); // road you've driven is lighter
      g.fillStyle = i === 0 ? '#fff' : css((s.paint?.road ?? [92, 92, 98]).map((v) => v + c));
      path(g, poly);
      g.fill();
    }
    for (const { poly, white } of s.kerbs) {
      if (!near(...poly[0], 20)) continue;
      g.fillStyle = white ? '#fff' : '#ff2020';
      path(g, poly);
      g.fill();
    }
    g.lineWidth = 0.35;
    for (const { pts, grass } of s.skids) {
      g.strokeStyle = grass ? 'rgb(102,82,0)' : '#1a1a1a';
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
      g.stroke();
    }
    for (const { body, phase } of s.wheels) {
      const [wx, wy, wa] = between(body, f);
      g.save();
      g.translate(wx, wy);
      g.rotate(wa);
      g.fillStyle = '#000';
      g.fillRect(-WHEEL_W, -WHEEL_R, 2 * WHEEL_W, 2 * WHEEL_R);
      g.fillStyle = '#8a8a8a';
      const c = Math.cos(phase);
      if (Math.sin(phase) < 0) g.fillRect(-WHEEL_W, WHEEL_R * c - 0.1, 2 * WHEEL_W, 0.2);
      g.restore();
    }
    g.translate(x, y);
    g.rotate(a);
    g.fillStyle = '#ff9340';
    for (const poly of HULL) { path(g, poly); g.fill(); }
    g.restore();
    // lost? an arrow to the nearest bit of road
    if (!help || now < 1) return;
    let way = null, far = Infinity;
    for (const [, , tx, ty] of s.track) { const d = Math.hypot(tx - x, ty - y); if (d < far) { far = d; way = [tx - x, ty - y]; } }
    if (far < 2 * WIDTH) return;
    const [dx, dy] = way, r = Math.min(w, h) * 0.1;
    g.save();
    g.translate(w / 2, h - Math.max(h / 4, low + h * 0.08));
    g.rotate(Math.atan2(dx * Math.sin(a) - dy * Math.cos(a), dx * Math.cos(a) + dy * Math.sin(a)));
    g.fillStyle = '#ffd800';
    path(g, [[r + 30, 0], [r, -20], [r, 20]]);
    g.fill();
    g.restore();
  },
};
