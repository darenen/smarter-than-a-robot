// StarPilot, from Procgen (OpenAI, MIT), hard mode: ported from starpilot.cpp.
import { ProcgenGame, Entity, EXPLOSION, moveOf, drawEntities, STEPS_PER_SECOND } from './procgen.js';

const V = 2 / 5;
const BULLET_PLAYER = 1, BULLET2 = 2, BULLET3 = 3;
export const FLYER = 4, METEOR = 5, CLOUD = 6, TURRET = 7, FAST_FLYER = 8, FINISH = 9;
export const FINISH_TIME = 500;
const KINDS = 9, SHIPS = 7;
const SPEED = [1, 1, 1, 1, 1, 1, 1, 1, 1];
SPEED[BULLET_PLAYER] = 2; SPEED[BULLET2] = 2; SPEED[BULLET3] = 2; SPEED[FAST_FLYER] = 1.5;
const HEALTH = { [TURRET]: 5, [FLYER]: 2, [FAST_FLYER]: 1, [METEOR]: 500, [CLOUD]: 0 };
const RADIUS = { [TURRET]: 2, [METEOR]: 2, [CLOUD]: 2, [FLYER]: 0.5, [FAST_FLYER]: 0.5 };
/** How often each kind turns up: ordinary flyers three times as often as the rest. */
const WEIGHT = [0, 0, 0, 0, 3, 1, 1, 1, 1];
const TOTAL = WEIGHT.reduce((a, b) => a + b);
const SLOW = 0.5, BULLET_R = 1 / 2.5;
const THEMES = { [METEOR]: 8, [CLOUD]: 9, [TURRET]: 2, [FINISH]: 4 };
/** Width / height of the pictures whose shape sets the thing's shape. */
const TURRET_ASPECT = 172 / 52, FINISH_ASPECT = [122 / 374, 157 / 309, 118 / 315, 136 / 369];

const shootable = (type) => type === FLYER || type === FAST_FLYER || type === TURRET || type === METEOR;
const deadly = (type) => shootable(type) || type === BULLET2 || type === BULLET3;

export class StarPilot extends ProcgenGame {
  constructor(rng) {
    super(rng, { size: 16, maxspeed: 0.75 });
    this.agent.rotation = Math.PI / 2;
    this.plan();
  }
  /** Decide the whole wave up front: what comes, when, from where and when it shoots. */
  plan() {
    const list = [];
    const gap = () => this.randint(10, 30);
    for (let t = 1 + gap(); t <= FINISH_TIME; t += gap()) {
      let left = this.rng.random() * TOTAL, type = 2;
      for (; type < KINDS; type++) { left -= WEIGHT[type]; if (left <= 0) break; }
      type = Math.min(type, KINDS - 1);
      // a roll of exactly 0 picks a bullet; the original would then send one in, and so do we
      const r = RADIUS[type] ?? 0.5;
      const ship = type === FLYER || type === FAST_FLYER;
      const group = ship ? this.randint(0, 5) + 1 : 1;
      const shipTheme = ship ? this.randn(SHIPS) : 0;
      const y = this.size <= 2 * r ? this.size / 2 : (this.size - 2 * r) * this.rng.random() + r;
      for (let j = 0; j < group; j++) {
        let fire = this.randint(10, 100);
        let theta = (this.rng.random() - 0.5) * (Math.PI / 2);
        let speed = SPEED[type];
        if (this.randint(0, 2) === 1) theta = 0;
        if (type === METEOR || type === CLOUD) { theta = 0; speed = SLOW; fire = -1; } else if (type === TURRET) { theta = 0; speed = SLOW; fire = this.randint(20, 30); }
        speed *= V;
        let vx = -Math.cos(theta) * speed;
        const vy = Math.sin(theta) * speed;
        const behind = ship && this.rng.random() > 0.9;
        if (behind) vx *= -1;
        const e = new Entity(behind ? -r : this.size + r, y, vx, vy, r, r, type);
        e.fireTime = fire;
        e.spawnTime = t + j * 5;
        e.health = HEALTH[type] ?? 0;
        if (type === CLOUD) e.z = 1;
        if (ship) { e.theme = shipTheme; e.rotation = ((vx > 0 ? -1 : 1) * Math.PI) / 2; } else e.theme = this.randn(THEMES[type] ?? 1);
        if (type === TURRET) e.ry = e.rx / TURRET_ASPECT;
        list.push(e);
      }
    }
    this.waiting = list.sort((a, b) => b.spawnTime - a.spawnTime);
  }
  touchAgent(e) {
    if (e.type === FINISH) { this.done = this.won = true; this.reward += 10; } else if (deadly(e.type)) this.done = true;
  }
  touch(bullet, e) {
    if (bullet.type !== BULLET_PLAYER || !shootable(e.type)) return;
    bullet.gone = true;
    e.health--;
    this.add(bullet.x, bullet.y, e.vx, e.vy, 0.5 * bullet.rx, EXPLOSION);
    this.events.push('click');
  }
  fires(e) {
    if (e.fireTime <= 0) return false;
    const age = this.t - e.spawnTime;
    return e.type === TURRET ? age % e.fireTime === 0 : age === e.fireTime;
  }
  play(action) {
    super.play(action);
    const a = this.agent;
    for (let i = this.entities.length - 1; i >= 0; i--) {
      const m = this.entities[i];
      if (m === a) continue;
      if (this.fires(m)) {
        const type = m.type === TURRET ? BULLET3 : BULLET2;
        const dx = a.x - m.x, dy = a.y - m.y, k = (SPEED[type] * V) / Math.sqrt(dx * dx + dy * dy);
        this.add(m.x, m.y, dx * k, dy * k, BULLET_R, type).face(dx, dy, -Math.PI / 2);
      }
      if (m.health <= 0 && shootable(m.type) && !m.gone) {
        this.add(m.x, m.y, m.vx, m.vy, 0.5 * m.rx, EXPLOSION);
        this.reward += 1;
        m.gone = true;
        this.events.push('points');
      }
    }
    while (this.waiting.length && this.t === this.waiting.at(-1).spawnTime) this.entities.push(this.waiting.pop());
    if (this.special) {
      const dir = this.special === 2 ? -1 : 1;
      const b = this.add(a.x + a.rx * dir, a.y, SPEED[BULLET_PLAYER] * V * dir, 0, BULLET_R, BULLET_PLAYER);
      b.hits = true;
      b.face(dir, 0, -Math.PI / 2);
    }
    if (this.t === FINISH_TIME) {
      const theme = this.randn(4), ry = this.size / 2, rx = ry * FINISH_ASPECT[theme];
      const e = new Entity(this.size + rx, ry, -SLOW * V, 0, rx, ry, FINISH);
      e.theme = theme;
      this.entities.push(e);
    }
  }
}

const NAMES = { [BULLET_PLAYER]: 'shot', [BULLET2]: 'shot2', [BULLET3]: 'shot3' };
const THEMED = { [FLYER]: 'ship', [FAST_FLYER]: 'ship', [METEOR]: 'meteor', [CLOUD]: 'cloud', [TURRET]: 'turret', [FINISH]: 'finish' };

export default {
  fps: STEPS_PER_SECOND,
  aspect: 1,
  art: 'starpilot',
  create: (rng) => new StarPilot(rng),
  /** A step is a move or a shot, never both: hold the two and they take turns. */
  act([x, y, right, left], t) {
    const move = moveOf(x, y), fire = right > 0.3 ? 9 : left > 0.3 ? 10 : 0;
    return fire && (move === 4 || t % 2 === 0) ? fire : move;
  },
  /** The finish line comes on at step 500 and reaches you soon after. */
  clock: (s) => Math.max(0, 1 - s.t / FINISH_TIME),
  status: (s) => (s.t >= FINISH_TIME ? 'Finish line ahead!' : ''),
  ending: (s) => (s.won ? 'Finished!' : s.t >= s.limit ? 'Time' : 'Shot down!'),
  draw(g, s, view) {
    const { w, f, art } = view;
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, w);
    // the stars drift by behind everything
    const bw = (w * 272) / 160, off = (((s.t + f) * 0.012 * w) % bw + bw) % bw;
    g.globalAlpha = 0.35;
    for (let x = -off; x < w; x += bw) art.draw(g, 'space', x, 0, bw, w);
    g.globalAlpha = 1;
    drawEntities(g, s, view, (e) => (e === s.agent ? 'you' : e.type === EXPLOSION ? `boom${e.image - EXPLOSION}` : NAMES[e.type] ?? `${THEMED[e.type]}${e.theme}`));
  },
};
