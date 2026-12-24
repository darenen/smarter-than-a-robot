// A JavaScript port of DeepMind's LabMaze random maze generator
// (github.com/google-deepmind/labmaze, labmaze/cc/random_maze.cc and
// algorithm.cc, Apache 2.0), the generator behind DMLab-30 and Memory Maze.
// Same algorithm step for step: separate rooms, a recursive-backtracker maze
// in the space between them, one door per pair of touching regions, dead ends
// and horseshoe bends removed, then spawn/object tokens placed in the rooms.
// Only the random number generator differs (mulberry32 instead of
// std::mt19937_64), so a seed gives a different but equally likely maze.
//
// Also here: Memory Maze's wall blocks (maze.py TextMazeVaryingWalls) and
// dm_control's greedy wall covering (locomotion/arenas/covering.py).

const WALL = '*';
const EMPTY = ' ';
const CONNECTOR = '\u0001'; // labmaze uses char(-1): neither wall nor empty
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]; // PathDirections(): {d_row, d_col}

class Grid {
  constructor(h, w) {
    this.h = h;
    this.w = w;
    this.cells = Array.from({ length: h }, () => new Array(w).fill(WALL));
    this.vars = Array.from({ length: h }, () => new Array(w).fill('.'));
    this.ids = Array.from({ length: h }, () => new Array(w).fill(0));
  }
  inBounds(r, c) { return r >= 0 && r < this.h && c >= 0 && c < this.w; }
  get(r, c) { return this.inBounds(r, c) ? this.cells[r][c] : '\0'; }
  set(r, c, v) { if (this.inBounds(r, c)) this.cells[r][c] = v; }
  id(r, c) { return this.inBounds(r, c) ? this.ids[r][c] : 0; }
  setId(r, c, v) { if (this.inBounds(r, c)) this.ids[r][c] = v; }
}

const randint = (rng, lo, hi) => lo + Math.floor(rng.random() * (hi - lo + 1)); // inclusive
function shuffle(rng, a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const isSeparate = (a, b) => a.row + a.h <= b.row || b.row + b.h <= a.row || a.col + a.w <= b.col || b.col + b.w <= a.col;

function makeRandomRectangle(rng, bounds, minS, maxS) {
  const uniform = (lo, hi) => (lo < hi ? randint(rng, lo, hi) : lo);
  const midW = Math.trunc((maxS + minS) / 2);
  const midH = midW;
  let w = uniform(minS, midW);
  let h = uniform(minS, midH);
  if (uniform(0, 1) === 0) w += uniform(midW, maxS) - midW;
  else h += uniform(midH, maxS) - midH;
  const row = bounds.row + uniform(0, bounds.h - h - 1);
  const col = bounds.col + uniform(0, bounds.w - w - 1);
  return { row, col, h, w };
}

function makeSeparateRectangles(rng, H, W, { minSize, maxSize, retryCount, maxRects }) {
  const rects = [];
  const target = H * W; // density 1
  let retries = 0;
  let cells = 0;
  const half = (v) => Math.trunc((v - 1) / 2); // C++ integer division truncates
  const shrunk = { row: half(0), col: half(0), h: half(H), w: half(W) };
  while (retries < retryCount && cells < target && (maxRects === 0 || rects.length !== maxRects)) {
    const s = makeRandomRectangle(rng, shrunk, half(minSize), half(maxSize));
    const rect = { row: s.row * 2 + 1, col: s.col * 2 + 1, h: s.h * 2 + 1, w: s.w * 2 + 1 };
    if (rects.every((o) => isSeparate(rect, o))) {
      rects.push(rect);
      cells += rect.h * rect.w;
    } else retries++;
  }
  return shuffle(rng, rects);
}

function visitOdd(g, f) {
  for (let i = 1; i < g.h; i += 2) for (let j = 1; j < g.w; j += 2) f(i, j, g.id(i, j));
}

function fillWithMaze(rng, g, r0, c0, mazeId) {
  const stack = [[r0, c0]];
  const fillId = g.id(r0, c0);
  g.set(r0, c0, EMPTY);
  g.setId(r0, c0, mazeId);
  while (stack.length) {
    const [r, c] = stack[stack.length - 1];
    const possible = DIRS.filter(([dr, dc]) => g.inBounds(r + 2 * dr, c + 2 * dc) && g.id(r + 2 * dr, c + 2 * dc) === fillId);
    if (!possible.length) { stack.pop(); continue; }
    const [dr, dc] = possible[randint(rng, 0, possible.length - 1)];
    g.set(r + dr, c + dc, EMPTY);
    g.setId(r + dr, c + dc, mazeId);
    g.set(r + 2 * dr, c + 2 * dc, EMPTY);
    g.setId(r + 2 * dr, c + 2 * dc, mazeId);
    stack.push([r + 2 * dr, c + 2 * dc]);
  }
}

function randomConnectRegions(rng, g, extraProbability) {
  const pairs = new Map(); // "id0,id1" -> [[r, c, dr, dc]]
  visitOdd(g, (i, j, id0) => {
    if (id0 === 0) return;
    for (const [dr, dc] of DIRS) {
      if (!g.inBounds(i + 2 * dr, j + 2 * dc)) continue;
      const id1 = g.id(i + 2 * dr, j + 2 * dc);
      if (id1 === 0 || id1 <= id0) continue;
      const key = `${id0},${id1}`;
      if (!pairs.has(key)) pairs.set(key, { id0, id1, locs: [] });
      pairs.get(key).locs.push([i + dr, j + dc, dr, dc]);
    }
  });
  // std::map iterates its (id0, id1) keys in order
  const groups = [...pairs.values()].sort((a, b) => a.id0 - b.id0 || a.id1 - b.id1);
  const result = [];
  for (const { locs } of groups) {
    const door = locs[randint(rng, 0, locs.length - 1)];
    result.push(door);
    g.set(door[0], door[1], CONNECTOR);
  }
  for (const { locs } of groups) {
    for (const loc of locs) {
      if (rng.random() <= extraProbability && extraProbability > 0) {
        const nextToDoor = DIRS.some(([dr, dc]) => g.get(loc[0] + dr, loc[1] + dc) === CONNECTOR);
        if (!nextToDoor) {
          result.push(loc);
          g.set(loc[0], loc[1], CONNECTOR);
        }
      }
    }
  }
  return result;
}

function removeDeadEnds(g) {
  for (let r0 = 0; r0 < g.h; r0++) {
    for (let c0 = 0; c0 < g.w; c0++) {
      let r = r0, c = c0;
      for (;;) {
        if (g.get(r, c) !== EMPTY) break;
        let empty = 0, walls = 0, visits = 0, last = null;
        const look = (rr, cc) => {
          const v = g.get(rr, cc);
          if (v === EMPTY) { last = [rr, cc]; empty++; } else if (v === WALL) walls++;
          visits++;
        };
        // TextMaze::VisitNeighbours: up, down, left, right, in bounds only
        if (r - 1 >= 0) look(r - 1, c);
        if (r + 1 < g.h) look(r + 1, c);
        if (c - 1 >= 0) look(r, c - 1);
        if (c + 1 < g.w) look(r, c + 1);
        if (walls + 1 < visits) break;
        g.set(r, c, WALL);
        if (empty === 0) break;
        [r, c] = last;
      }
    }
  }
}

function removeHorseshoeBendAt(g, r, c, bend) {
  const isWall = (rr, cc) => g.get(rr, cc) === WALL;
  const isCorridor = (rr, cc) => g.get(rr, cc) === EMPTY;
  let removed = false;
  let found;
  do {
    found = false;
    if (!isWall(r, c)) break;
    for (const [vr, vc] of DIRS) {
      const ur = vc, uc = -vr; // u_dir = {v.d_col, -v.d_row}
      let ok = true;
      for (let u = 0; u < bend && ok; u++) {
        if (!isWall(r + u * ur, c + u * uc) || !isWall(r + u * ur - vr, c + u * uc - vc)) ok = false;
      }
      if (!ok) continue;
      for (let u = -1; u <= bend && ok; u++) if (!isCorridor(r + u * ur + vr, c + u * uc + vc)) ok = false;
      if (!ok) continue;
      for (let u = -1; u <= bend && ok; u++) if (!isWall(r + u * ur + 2 * vr, c + u * uc + 2 * vc)) ok = false;
      if (!ok) continue;
      if (!isWall(r - 2 * ur + vr, c - 2 * uc + vc) || !isWall(r + (bend + 1) * ur + vr, c + (bend + 1) * uc + vc)) continue;
      if (!isCorridor(r - ur, c - uc) || !isCorridor(r + bend * ur, c + bend * uc)) continue;
      removed = true;
      for (let u = -1; u <= bend; u++) {
        const r1 = r + u * ur + vr, c1 = c + u * uc + vc;
        if (u >= 0 && u < bend) g.set(r + u * ur, c + u * uc, g.get(r1, c1));
        g.set(r1, c1, WALL);
      }
      r -= vr;
      c -= vc;
      found = true;
      break;
    }
  } while (found);
  return removed;
}

function removeHorseshoeBends(g, bend) {
  let removed = false;
  for (let r = 0; r < g.h; r++) {
    for (let c = 0; c < g.w; c++) removed = removed || removeHorseshoeBendAt(g, r, c, bend);
  }
  return removed;
}

function removeAllHorseshoeBends(g) {
  for (let i = 1; i + 3 < g.w;) {
    const removed = removeHorseshoeBends(g, i);
    if (removed && i !== 1) i = 1;
    else i++;
  }
}

function addEntitiesToRooms(rng, g, rooms, n, token) {
  for (const room of rooms) {
    const samples = [];
    for (let r = room.row; r < room.row + room.h; r++) {
      for (let c = room.col; c < room.col + room.w; c++) if (g.inBounds(r, c) && g.get(r, c) === EMPTY) samples.push([r, c]);
    }
    shuffle(rng, samples);
    for (let i = 0; i < Math.min(samples.length, n); i++) g.set(samples[i][0], samples[i][1], token);
  }
}

/**
 * labmaze.RandomMaze(...).regenerate(): returns {entity, variations}, each an
 * array of rows (arrays of single characters). '*' wall, ' ' floor, 'P' spawn,
 * 'G' object; variations: '.' corridor, 'A'... one letter per room.
 */
export function randomMaze(rng, {
  height, width, maxRooms = 4, roomMinSize = 3, roomMaxSize = 5, retryCount = 1000,
  extraConnectionProbability = 0, maxVariations = 26, simplify = true, spawnsPerRoom = 0, objectsPerRoom = 0,
}) {
  const g = new Grid(height, width);
  const rooms = makeSeparateRectangles(rng, height, width, { minSize: roomMinSize, maxSize: roomMaxSize, retryCount, maxRects: maxRooms });
  rooms.forEach((rect, k) => {
    for (let r = rect.row; r < rect.row + rect.h; r++) {
      for (let c = rect.col; c < rect.col + rect.w; c++) {
        if (!g.inBounds(r, c)) continue;
        g.set(r, c, EMPTY);
        g.setId(r, c, k + 1);
      }
    }
  });
  let nextId = rooms.length + 1;
  visitOdd(g, (i, j, id) => { if (id === 0) fillWithMaze(rng, g, i, j, nextId++); });
  const conns = randomConnectRegions(rng, g, extraConnectionProbability);
  if (simplify) {
    removeDeadEnds(g);
    removeAllHorseshoeBends(g);
  }
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const id = g.id(r, c);
      if (id > 0 && id <= rooms.length) g.vars[r][c] = String.fromCharCode(65 + ((id - 1) % maxVariations));
    }
  }
  addEntitiesToRooms(rng, g, rooms, spawnsPerRoom, 'P');
  addEntitiesToRooms(rng, g, rooms, objectsPerRoom, 'G');
  for (const [r, c, dr, dc] of conns) g.set(r, c, g.get(r + dr, c + dc) === WALL ? WALL : EMPTY);
  return { entity: g.cells, variations: g.vars, rooms };
}

/** Memory Maze's TextMazeVaryingWalls: walls in each of 3x3 blocks get their own char '0'..'8'. */
export function blockVariations(entity) {
  const n = entity.length;
  let k = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const ch = String(k++);
      for (let r = Math.floor((i * n) / 3); r < Math.floor(((i + 1) * n) / 3); r++) {
        for (let c = Math.floor((j * n) / 3); c < Math.floor(((j + 1) * n) / 3); c++) if (entity[r][c] === WALL) entity[r][c] = ch;
      }
    }
  }
  return entity;
}

/**
 * dm_control covering.make_walls: greedy cover of the cells equal to `ch` with
 * rectangles [{start: [y, x], end: [y, x]}] (end exclusive).
 */
export function makeWalls(grid, ch, oddSized = true) {
  const H = grid.length, W = grid[0].length;
  const covered = Array.from({ length: H }, () => new Array(W).fill(false));
  let next = [0, 0];
  const findNextStart = () => {
    for (let y = next[0]; y < H; y++) {
      for (let x = y === next[0] ? next[1] : 0; x < W; x++) {
        if (grid[y][x] === ch && !covered[y][x]) { next = [y, x]; return; }
      }
    }
    next = [H, W];
  };
  const scanRow = (row, start, end) => {
    for (let col = start; col < end; col++) if (grid[row][col] !== ch || covered[row][col]) return col;
    return end;
  };
  const walls = [];
  findNextStart();
  while (next[0] < H) {
    const [sy, sx] = next;
    let x = W;
    const ends = [];
    const total = [];
    for (let y = sy; y < H; y++) {
      x = scanRow(y, sx, x);
      if (x > sx) {
        if (oddSized && (x - sx) % 2 === 0) x -= 1;
        ends.push(x);
        total.push((x - sx) * (y - sy + 1));
      } else break;
    }
    let off;
    if (!oddSized) off = total.indexOf(Math.max(...total));
    else {
      const even = total.filter((_, i) => i % 2 === 0);
      off = 2 * even.indexOf(Math.max(...even));
    }
    const end = [sy + off + 1, ends[off]];
    for (let y = sy; y < end[0]; y++) for (let xx = sx; xx < end[1]; xx++) covered[y][xx] = true;
    walls.push({ start: [sy, sx], end });
    next = [sy, end[1]];
    findNextStart();
  }
  return walls;
}
