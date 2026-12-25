// What the three Procgen games share (OpenAI, MIT, https://github.com/openai/procgen):
// the world, things that move and bump into each other, and the maze generator.
// Ported from basic-abstract-game.cpp, entity.cpp, game.cpp and mazegen.cpp,
// leaving out what BigFish, StarPilot and Chaser never use (rotation, things
// that push or bounce off each other, cameras, easy mode).
// y points up, as in the original; the picture turns it over.

export const PLAYER = 0, SPACE = 100, WALL = 51, OUTSIDE = -1;
export const EXPLOSION = 54, EXPLOSION5 = 58;
/** Procgen's own speed for human players. */
export const STEPS_PER_SECOND = 15;

const EPS = -0.001;

export class Entity {
  constructor(x, y, vx, vy, rx, ry, type) {
    Object.assign(this, {
      x, y, vx, vy, rx, ry, type, px: x, py: y,
      image: type, theme: 0, rotation: 0, flipped: false, z: 0,
      gone: false, smart: false, hits: false, // `smart` ones stop at walls, `hits` ones are checked against everything
      fireTime: -1, spawnTime: -1, expireTime: -1, life: 0, health: 1, grow: 1,
    });
    if (type === EXPLOSION) { this.grow = 1.4; this.expireTime = 4; }
  }
  step() {
    if (!this.smart) { this.x += this.vx; this.y += this.vy; }
    this.life++;
    if (this.expireTime > 0 && this.life > this.expireTime) this.gone = true;
    if (this.type === EXPLOSION && this.image < EXPLOSION5) this.image++;
    this.rx *= this.grow;
    this.ry *= this.grow;
  }
  face(dx, dy, offset = 0) { if (dx || dy) this.rotation = -Math.atan2(dy, dx) + offset; }
}

export class ProcgenGame {
  constructor(rng, { size, timeout = 1000, mixrate = 0.5, maxspeed = 0.5 }) {
    Object.assign(this, { rng, size, limit: timeout, mixrate, maxspeed, t: 0, score: 0, reward: 0, done: false, won: false, events: [] });
    this.grid = new Int16Array(size * size).fill(SPACE);
    const r = 0.4;
    this.agent = new Entity(rng.random() * (size - 2 * r) + r, rng.random() * (size - 2 * r) + r, 0, 0, r, r, PLAYER);
    this.agent.smart = true;
    this.agent.z = 1;
    this.entities = [this.agent];
  }

  // --- random numbers, as randgen.cpp spells them
  randn(n) { return Math.floor(this.rng.random() * n); }
  randint(lo, hi) { return lo + this.randn(hi - lo); }
  /** k different whole numbers below n. */
  choose(n, k) {
    const out = new Set();
    while (out.size < k) out.add(this.randn(n));
    return [...out];
  }

  // --- the grid
  cell(i, j) { return i < 0 || j < 0 || i >= this.size || j >= this.size ? OUTSIDE : this.grid[j * this.size + i]; }
  blocked(kind) { return kind === WALL || kind === OUTSIDE; }

  add(x, y, vx, vy, r, type) {
    const e = new Entity(x, y, vx, vy, r, r, type);
    this.entities.push(e);
    return e;
  }

  touching(a, b, margin = 0) {
    return Math.abs(a.x - b.x) < a.rx + b.rx + margin && Math.abs(a.y - b.y) < a.ry + b.ry + margin;
  }
  outside(e) { return e.x + e.rx < 0 || e.y + e.ry < 0 || e.x - e.rx > this.size || e.y - e.ry > this.size; }

  /** Move along one axis, stopping at walls and the edge of the world. True if something was in the way. */
  slide(e, vx, vy) {
    if (e.gone) return false;
    let nx = e.x + vx, ny = e.y + vy;
    let block = false;
    for (const i of [-1, 1]) {
      for (const j of [-1, 1]) block ||= this.blocked(this.cell(Math.floor(nx + e.rx * 0.98 * i), Math.floor(ny + e.ry * 0.98 * j)));
    }
    if (block) {
      if (vx !== 0) nx = vx > 0 ? Math.floor(nx + e.rx) - e.rx : Math.ceil(nx - e.rx) + e.rx;
      else ny = vy > 0 ? Math.floor(ny + e.ry) - e.ry : Math.ceil(ny - e.ry) + e.ry;
    }
    e.x = nx;
    e.y = ny;
    return block;
  }
  walk(e) {
    if (e.gone) return;
    const n = Math.max(4, Math.trunc(4 * Math.sqrt(e.vx * e.vx + e.vy * e.vy)));
    const cmp = Math.abs(e.vx) - Math.abs(e.vy);
    let xFirst = cmp === 0 ? this.dice % 2 === 0 : cmp > 0;
    if (e.type === PLAYER) {
      if (this.moveX !== 0) xFirst = true;
      if (this.moveY !== 0) xFirst = false;
    }
    let okX = 0, okY = 0;
    for (let s = 0; s < n; s++) {
      let bx, by;
      if (xFirst) { bx = this.slide(e, e.vx / n, 0); by = this.slide(e, 0, e.vy / n); } else { by = this.slide(e, 0, e.vy / n); bx = this.slide(e, e.vx / n, 0); }
      if (!bx) okX++;
      if (!by) okY++;
      if (bx && by) break;
    }
    e.vx *= okX / n;
    e.vy *= okY / n;
  }

  steer() {
    const a = this.agent, m = this.mixrate;
    a.vx = ((1 - m) * a.vx + m * this.maxspeed * this.moveX) * 0.9;
    a.vy = ((1 - m) * a.vy + m * this.maxspeed * this.moveY) * 0.9;
  }
  touchAgent() {}
  touch() {}

  /**
   * One step. `action`: 0-8 is a move (3 * (x + 1) + (y + 1), so 4 is stay),
   * 9 and up are special: 9 fires right, 10 fires left, standing still.
   */
  step(action) {
    if (this.done) return;
    for (const e of this.entities) { e.px = e.x; e.py = e.y; }
    this.events = [];
    this.reward = 0;
    this.t++;
    this.play(action);
    this.score += this.reward;
    if (this.t >= this.limit) this.done = true;
  }
  /** The part every game does first; each one adds its own rules after it. */
  play(action) {
    this.dice = this.randn(1000000);
    this.special = action >= 9 ? action - 8 : 0;
    const move = this.special ? 4 : action;
    this.moveX = Math.floor(move / 3) - 1;
    this.moveY = (move % 3) - 1;
    this.steer();
    const es = this.entities;
    for (let i = es.length - 1; i >= 0; i--) {
      if (es[i].smart) this.walk(es[i]);
      es[i].step();
    }
    for (let i = es.length - 1; i >= 0; i--) {
      const e = es[i];
      if (e !== this.agent && this.touching(e, this.agent)) this.touchAgent(e);
      if (!e.hits) continue;
      for (let j = es.length - 1; j >= 0; j--) {
        const o = es[j];
        if (i !== j && !e.gone && !o.gone && this.touching(e, o)) this.touch(e, o);
      }
    }
    this.entities = es.filter((e) => !e.gone && !this.outside(e));
    if (this.outside(this.agent)) this.done = true;
  }
}

/**
 * A maze with no dead ends (mazegen.cpp), as a size x size grid of WALL and
 * SPACE: Kruskal's algorithm on the even cells, then one wall opened beside
 * every dead end.
 */
export function mazeNoDeadEnds(game, size) {
  const grid = new Int16Array(size * size).fill(WALL);
  const set = Array.from({ length: size * size }, (_, i) => i);
  const walls = [];
  for (let i = 1; i < size - 1; i += 2) for (let j = 0; j < size; j += 2) walls.push([i - 1, j, i + 1, j]);
  for (let i = 0; i < size; i += 2) for (let j = 1; j < size - 1; j += 2) walls.push([i, j - 1, i, j + 1]);
  while (walls.length) {
    const [[x1, y1, x2, y2]] = walls.splice(game.randn(walls.length), 1);
    const mid = (size * (y1 + y2)) / 2 + (x1 + x2) / 2;
    const a = set[size * y1 + x1], b = set[size * y2 + x2];
    if (grid[mid] !== WALL || a === b) continue;
    for (const c of [size * y1 + x1, mid, size * y2 + x2]) grid[c] = SPACE;
    set[mid] = b;
    for (let c = 0; c < set.length; c++) if (set[c] === a) set[c] = b;
  }
  const near = (c, kind) => neighbours(c, size).filter((n) => grid[n] === kind);
  for (let c = 0; c < grid.length; c++) {
    if (grid[c] !== SPACE || near(c, SPACE).length !== 1) continue;
    const shut = near(c, WALL);
    if (shut.length) grid[shut[game.randn(shut.length)]] = SPACE;
  }
  return grid;
}

/** The cells left, below, above and right of a cell, in the original's order. */
export function neighbours(c, size) {
  const x = c % size, y = Math.floor(c / size);
  return [[-1, 0], [0, -1], [0, 1], [1, 0]].filter(([dx, dy]) => x + dx >= 0 && x + dx < size && y + dy >= 0 && y + dy < size).map(([dx, dy]) => (y + dy) * size + x + dx);
}

/** Two controls (-1..1) as one of the nine moves. A stick gives eight directions. */
export function moveOf(x, y) {
  const m = Math.hypot(x, y);
  const s = (v) => (m > 0.3 && Math.abs(v) > 0.38 * m ? Math.sign(v) : 0);
  return 3 * (s(x) + 1) + (s(y) + 1);
}

/** Draw everything that moves. `sprite(e)` names an entity's picture; f: how far between two steps we are. */
export function drawEntities(g, game, { w, f, art }, sprite) {
  const k = w / game.size;
  const list = [...game.entities].sort((a, b) => a.z - b.z);
  for (const e of list) {
    const name = sprite(e);
    if (!name) continue;
    const x = (e.px + (e.x - e.px) * f) * k, y = w - (e.py + (e.y - e.py) * f) * k;
    g.save();
    g.translate(x, y);
    if (e.rotation) g.rotate(e.rotation);
    if (e.flipped) g.scale(-1, 1);
    art.draw(g, name, -e.rx * k, -e.ry * k, 2 * e.rx * k, 2 * e.ry * k);
    g.restore();
  }
  if (game.t > 2.5 * STEPS_PER_SECOND) return;
  // which one is you, for the first moments
  const a = game.agent, x = (a.px + (a.x - a.px) * f) * k, mid = w - (a.py + (a.y - a.py) * f) * k;
  const up = mid - a.ry * k > 34 ? 1 : -1, y = mid - up * a.ry * k; // above, or below if there's no room
  g.fillStyle = '#ff9340';
  g.beginPath();
  g.moveTo(x, y - 4 * up);
  g.lineTo(x - 7, y - 14 * up);
  g.lineTo(x + 7, y - 14 * up);
  g.fill();
  g.font = '12px "Press Start 2P", monospace';
  g.textAlign = x < 30 ? 'left' : x > w - 30 ? 'right' : 'center';
  g.fillText('YOU', x < 30 ? 4 : x > w - 30 ? w - 4 : x, up > 0 ? y - 18 : y + 30);
}
