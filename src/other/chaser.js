// Chaser, from Procgen (OpenAI, MIT), hard mode: ported from chaser.cpp.
import { ProcgenGame, SPACE, OUTSIDE, WALL, mazeNoDeadEnds, neighbours, moveOf, drawEntities, STEPS_PER_SECOND } from './procgen.js';

export const CRYSTAL = 2, EGG = 4, MAZE_WALL = 5, ENEMY = 6;
const ORB = 1002, MARKER = 1001;
export const SIZE = 13, ENEMIES = 3, ORB_POINTS = 0.04;
const SCARED = 75, HATCH = 50, SPEED = 0.5;

const dist = (a, b) => Math.abs((a % SIZE) - (b % SIZE)) + Math.abs(Math.floor(a / SIZE) - Math.floor(b / SIZE));

export class Chaser extends ProcgenGame {
  constructor(rng) {
    super(rng, { size: SIZE, mixrate: 1, maxspeed: SPEED });
    this.agent.rx = this.agent.ry = 0.5;
    this.ateAt = -SCARED;
    const extra = this.randn(4); // one quarter of the maze gets no crystal
    const maze = mazeNoDeadEnds(this, SIZE);
    this.grid = maze.map((c) => (c === WALL ? MAZE_WALL : c));
    const quarters = [[], [], [], []];
    for (let i = 0; i < SIZE; i++) {
      for (let j = 0; j < SIZE; j++) {
        if (this.cell(i, j) === SPACE) quarters[(i >= SIZE / 2 ? 2 : 0) + (j >= SIZE / 2 ? 1 : 0)].push(j * SIZE + i);
      }
    }
    quarters.forEach((cells, q) => {
      if (q === extra) return;
      const c = cells[this.randn(cells.length)];
      this.add((c % SIZE) + 0.5, Math.floor(c / SIZE) + 0.5, 0, 0, 0.4, CRYSTAL);
      this.grid[c] = MARKER;
    });
    const free = [...this.grid.keys()].filter((c) => this.grid[c] === SPACE);
    const [start, ...eggs] = this.choose(free.length, 1 + ENEMIES).map((i) => free[i]);
    Object.assign(this.agent, { x: (start % SIZE) + 0.5, y: Math.floor(start / SIZE) + 0.5 });
    this.agent.px = this.agent.x;
    this.agent.py = this.agent.y;
    eggs.forEach((c) => this.lay(c));
    for (const c of free) this.grid[c] = ORB;
    this.orbs = free.length;
    this.eaten = 0;
    this.grid.forEach((c, i) => { if (c === MARKER) this.grid[i] = SPACE; });
    this.open = [...this.grid.keys()].filter((c) => this.grid[c] !== MAZE_WALL);
  }
  blocked(kind) { return kind === MAZE_WALL || kind === OUTSIDE; }
  lay(c) { this.add((c % SIZE) + 0.5, Math.floor(c / SIZE) + 0.5, 0, 0, 0.5, EGG).health = HATCH; }
  /** You never stop: a key turns you, and you keep going until a wall. */
  steer() {
    const a = this.agent;
    a.vx = Math.sign(this.moveX || a.vx) * SPEED;
    a.vy = Math.sign(this.moveY || a.vy) * SPEED;
  }
  get hunting() { return this.t - this.ateAt < SCARED; }
  touchAgent(e) {
    if (e.type === CRYSTAL) {
      this.ateAt = this.t;
      this.reward += ORB_POINTS;
      e.gone = true;
      this.events.push('go');
    } else if (e.type === ENEMY) {
      if (this.hunting) { e.gone = true; this.events.push('solved'); } else this.done = true;
    }
  }
  /** At each junction an enemy picks a way on, never back: half the time the one nearest you (or furthest, when scared). */
  chase(e) {
    const x = e.x - 0.5, y = e.y - 0.5;
    const junction = Math.abs(x - Math.round(x)) + Math.abs(y - Math.round(y)) < 0.01;
    if ((e.vx || e.vy) && !junction) return;
    const here = Math.trunc(y) * SIZE + Math.trunc(x);
    const back = Math.trunc(y - Math.sign(e.vy)) * SIZE + Math.trunc(x - Math.sign(e.vx));
    const you = Math.floor(this.agent.y) * SIZE + Math.floor(this.agent.x);
    const ways = neighbours(here, SIZE).filter((c) => this.grid[c] !== MAZE_WALL && (c !== back || (!e.vx && !e.vy)));
    let picks = ways;
    if (this.dice % 2 === 0) {
      const far = ways.map((c) => dist(c, you) * (this.hunting ? -1 : 1));
      const best = Math.min(...far);
      picks = ways.filter((_, i) => far[i] === best);
    }
    if (!picks.length) return;
    const to = picks[this.dice % picks.length], v = this.hunting ? SPEED * 0.5 : SPEED;
    e.vx = ((to % SIZE) - x) * v;
    e.vy = (Math.floor(to / SIZE) - y) * v;
  }
  play(action) {
    super.play(action);
    let enemies = 0;
    for (let i = this.entities.length - 1; i >= 0; i--) {
      const e = this.entities[i];
      if (e.type === EGG) {
        enemies++;
        if (--e.health === 0) { e.gone = true; this.add(e.x, e.y, 0, 0, 0.5, ENEMY).smart = true; }
      } else if (e.type === ENEMY) { enemies++; this.chase(e); }
    }
    if (enemies < ENEMIES) this.lay(this.open[this.dice % this.open.length]);
    const c = Math.floor(this.agent.y) * SIZE + Math.floor(this.agent.x);
    if (this.grid[c] === ORB) {
      this.grid[c] = SPACE;
      this.reward += ORB_POINTS;
      this.eaten++;
      this.events.push('click');
    }
    if (this.eaten === this.orbs) { this.reward += 10; this.done = this.won = true; }
  }
}

export default {
  fps: STEPS_PER_SECOND,
  aspect: 1,
  art: 'chaser',
  create: (rng) => new Chaser(rng),
  act: ([x, y]) => moveOf(x, y),
  status: (s) => (s.hunting ? 'Eat the bugs!' : `${s.orbs - s.eaten} dots left`),
  ending: (s) => (s.won ? 'All clear!' : s.t >= s.limit ? 'Time' : 'Caught!'),
  draw(g, s, view) {
    const { w, art } = view, k = w / SIZE;
    g.fillStyle = '#11111f';
    g.fillRect(0, 0, w, w);
    for (let c = 0; c < s.grid.length; c++) {
      const x = (c % SIZE) * k, y = w - (Math.floor(c / SIZE) + 1) * k;
      if (s.grid[c] === MAZE_WALL) art.draw(g, 'wall', x, y, k + 0.5, k + 0.5);
      else if (s.grid[c] === ORB) {
        g.fillStyle = '#35e06a';
        g.fillRect(x + k * 0.35, y + k * 0.35, k * 0.3, k * 0.3);
      }
    }
    // a red glow under the bugs while they're dangerous: they're dark, and so is the floor
    g.fillStyle = 'rgba(255,60,80,0.55)';
    for (const e of s.hunting ? [] : s.entities) {
      if (e.type !== ENEMY) continue;
      g.beginPath();
      g.arc((e.px + (e.x - e.px) * view.f) * k, w - (e.py + (e.y - e.py) * view.f) * k, k * 0.5, 0, 7);
      g.fill();
    }
    const flap = [0, 1, 2, 1][Math.floor(s.t / 2) % 4];
    drawEntities(g, s, view, (e) => (e === s.agent ? 'you' : e.type === CRYSTAL ? 'crystal' : e.type === EGG ? 'egg' : s.hunting ? 'weak' : `bug${flap}`));
  },
};
