// Memory Maze (Pasukonis, Lillicrap & Hafner 2022, github.com/jurgisp/memory-maze),
// rebuilt for the browser from its source: memory_maze/tasks.py and maze.py on
// top of dm_control's locomotion maze arena, rolling-ball walker and target
// spheres. A random maze of rooms and corridors holds a few coloured balls; the
// border shows which colour to find next. Touch it for +1 and a new colour is
// picked. The maze and the balls stay put for the whole episode, so a good
// memory of where things are is what scores.
//
// Same physics as the benchmark: MJCF built the way dm_control's composer
// builds it (5 ms physics steps, 4 Hz control, elliptic friction cones), the
// same walker (ball, steer and roll motors, the extra joint damping), the same
// six discrete actions and the same touch rule (a contact with the sphere's
// zero margin, which pushes nothing). Wall and floor textures are LabMaze's
// style_01 set (Apache 2.0), downscaled.

import { Physics } from '../../core/physics.js';
import { Rng } from '../../core/rng.js';
import { randomMaze, blockVariations, makeWalls } from './labmaze.js';

const XY_SCALE = 2.0;
const Z_HEIGHT = 1.5;
const TARGET_RADIUS = 0.6;
const PHYSICS_DT = 0.005;
const CONTROL_DT = 0.25; // 4 Hz
// One benchmark step is drawn as CHUNKS frames so the ball rolls smoothly on
// screen; the action is only read at the start of each benchmark step.
const CHUNKS = 10;
const SUB_PER_CHUNK = CONTROL_DT / PHYSICS_DT / CHUNKS;

const WALL_TEXTURES = ['blue', 'cerise', 'green_bright', 'green', 'purple', 'red_bright', 'red', 'yellow'];
export const TEXTURE_FILES = [...WALL_TEXTURES.map((n) => `wall_${n}_d.png`), 'floor_blue_d.png', 'floor_blue_bright_d.png'];

export const TARGET_COLORS = [
  { name: 'red', rgb: [170, 38, 30] },
  { name: 'green', rgb: [99, 170, 88] },
  { name: 'blue', rgb: [39, 140, 217] },
  { name: 'purple', rgb: [93, 105, 199] },
  { name: 'yellow', rgb: [220, 193, 59] },
  { name: 'salmon', rgb: [220, 128, 107] },
].map((c) => ({ ...c, rgb: c.rgb.map((v) => v / 220) }));

const ctl = (label, neg, pos, pad) => ({ label, neg, pos, pad });
export const MAZE_CONTROLS = [
  ctl('Forward', [], ['ArrowUp', 'KeyW'], 'ly'),
  ctl('Turn left / right', ['ArrowLeft', 'KeyA'], ['ArrowRight', 'KeyD'], 'lx'),
];

// Published results: Table 1 and Table 3 of the paper (RL agents after 100M
// environment steps, mean of 5 runs; human = one player, mean of 10 episodes),
// plus Figure A.2's IMPALA run to 400M steps on 15x15.
const SIZES = {
  9: { targets: 3, steps: 1000, rooms: 6, roomMax: 5, oracle: 34.8, human: 26.4, agents: { 'Dreamer (TBTT)': 33.2, Dreamer: 28.2, IMPALA: 23.4 } },
  11: { targets: 4, steps: 2000, rooms: 6, roomMax: 5, oracle: 58.0, human: 44.3, agents: { 'Dreamer (TBTT)': 31.4, Dreamer: 20.4, IMPALA: 28.2 } },
  13: { targets: 5, steps: 3000, rooms: 6, roomMax: 5, oracle: 74.5, human: 55.5, agents: { 'Dreamer (TBTT)': 21.4, Dreamer: 11.6, IMPALA: 27.5 } },
  15: { targets: 6, steps: 4000, rooms: 9, roomMax: 3, oracle: 87.7, human: 67.7, agents: { 'Dreamer (TBTT)': 5.6, Dreamer: 4.1, IMPALA: 17.7 }, extra: { 'IMPALA · 400M': 27.7 } },
};

export const MAZE_TASKS = Object.entries(SIZES).map(([n, s]) => ({
  id: `memory-maze-${n}x${n}`,
  suite: 'maze',
  domain: 'maze', // one set of key bindings for every size
  name: `Memory Maze ${n}×${n}`,
  size: +n,
  ...s,
  controls: MAZE_CONTROLS,
  camera: 'egocentric',
}));

/**
 * The home screen's round: the first quarter of a 9x9 episode, the full one
 * being nearly three minutes. The published scores are cut to a quarter too.
 */
export const MAZE_SHORT = (() => {
  const full = MAZE_TASKS[0], cut = (v) => v / 4;
  return { ...full, id: `${full.id}-quarter`, name: 'Memory Maze, short', part: 4, step: 2, steps: cut(full.steps), oracle: cut(full.oracle), human: cut(full.human), agents: Object.fromEntries(Object.entries(full.agents).map(([k, v]) => [k, cut(v)])) };
})();
export const mazeTaskById = (id) => [...MAZE_TASKS, MAZE_SHORT].find((t) => t.id === id) ?? null;

/** The board for a maze size, best first: [{name, value, human?}]. `random` from tools/sim_maze.mjs. */
export function mazeBoard(task, random = null) {
  const rows = [{ name: 'Oracle (reads the map)', value: task.oracle }];
  for (const [name, v] of Object.entries(task.agents)) rows.push({ name: `${name} · 100M`, value: v });
  for (const [name, v] of Object.entries(task.extra ?? {})) rows.push({ name, value: v });
  rows.push({ name: 'Average human (paper)', value: task.human, human: true });
  if (random !== null) rows.push({ name: 'Random robot', value: random / (task.part ?? 1) });
  return rows.sort((a, b) => b.value - a.value);
}

const f = (v) => +v.toFixed(5);
const vec = (a) => a.map(f).join(' ');

/** Lay out one episode's maze: walls, floor, spawn and target cells. */
export function generateLayout(task, rng) {
  const cells = task.size + 2;
  for (;;) {
    const m = randomMaze(rng, { height: cells, width: cells, maxRooms: task.rooms, roomMinSize: 3, roomMaxSize: task.roomMax, spawnsPerRoom: 1, objectsPerRoom: 1 });
    const find = (tok) => m.entity.flatMap((row, r) => row.flatMap((ch, c) => (ch === tok ? [[r, c]] : [])));
    const goals = find('G');
    if (goals.length < task.targets) continue; // too few rooms: regenerate, as Memory Maze does
    const spawns = find('P');
    blockVariations(m.entity);
    // targets: shuffle the room cells, take the first n
    for (let i = goals.length - 1; i > 0; i--) {
      const j = Math.floor(rng.random() * (i + 1));
      [goals[i], goals[j]] = [goals[j], goals[i]];
    }
    const wallTex = {};
    for (let k = 0; k < 10; k++) wallTex[String(k)] = WALL_TEXTURES[Math.floor(rng.random() * WALL_TEXTURES.length)];
    return { cells, entity: m.entity, variations: m.variations, spawns, targets: goals.slice(0, task.targets), wallTex };
  }
}

/** Grid cell [row, col] to world xy, as MazeWithTargets.grid_to_world_positions. */
export const cellToWorld = (cells, [r, c]) => [(c - (cells - 1) / 2) * XY_SCALE, -(r - (cells - 1) / 2) * XY_SCALE];

/** MJCF for a layout, structured like the composer model of memory_maze. */
export function mazeXml(task, L) {
  const off = (L.cells - 1) / 2;
  const out = [];
  const assets = [
    '<texture name="skybox" type="skybox" builtin="gradient" rgb1=".4 .6 .8" rgb2="0 0 0" width="100" height="100"/>',
    ...WALL_TEXTURES.map((n) => `<texture name="wall_${n}" type="2d" file="wall_${n}_d.png"/>`),
    '<texture name="floor_blue" type="2d" file="floor_blue_d.png"/>',
    '<texture name="floor_blue_bright" type="2d" file="floor_blue_bright_d.png"/>',
  ];
  // walls: boxes for collision (group 3, not drawn) plus textured planes on their faces
  const XYAXES = { x: { [-1]: '0 -1 0 0 0 1', 1: '0 1 0 0 0 1' }, y: { [-1]: '1 0 0 0 0 1', 1: '-1 0 0 0 0 1' }, z: { 1: '1 0 0 0 1 0' } };
  const walls = [];
  for (let k = 0; k <= 9; k++) {
    const ch = String(k);
    makeWalls(L.entity, ch).forEach((w, i) => {
      const my = (w.start[0] + w.end[0] - 1) / 2, mx = (w.start[1] + w.end[1] - 1) / 2;
      const pos = [(mx - off) * XY_SCALE, -(my - off) * XY_SCALE, Z_HEIGHT / 2];
      const size = [(w.end[1] - mx - 0.5) * XY_SCALE, (w.end[0] - my - 0.5) * XY_SCALE, Z_HEIGHT / 2];
      walls.push(`<geom name="wall${ch}_${i}" type="box" pos="${vec(pos)}" size="${vec(size)}" group="3"/>`);
      ['x', 'y', 'z'].forEach((dir, d) => {
        const idx = [0, 1, 2].filter((j) => j !== d);
        const mat = `wall${ch}_${i}_${dir}`;
        assets.push(`<material name="${mat}" texture="wall_${L.wallTex[ch]}" texrepeat="${vec(idx.map((j) => (2 * size[j]) / XY_SCALE))}"/>`);
        for (const sign of [-1, 1]) {
          if (dir === 'z' && sign === -1) continue;
          const p = pos.map((v, j) => v + (j === d ? sign * size[j] : 0));
          out.push(`<geom type="plane" pos="${vec(p)}" size="${vec([size[idx[0]], size[idx[1]], XY_SCALE])}" xyaxes="${XYAXES[dir][sign]}" material="${mat}" contype="0" conaffinity="0"/>`);
        }
      });
    });
  }
  // floor: corridors in the main texture, rooms in the bright one (Memory Maze's _make_floor_variations)
  const variants = '.ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let v = 0; v < variants.length; v++) {
    const ch = variants[v];
    if (!L.variations.some((row) => row.includes(ch))) break;
    makeWalls(L.variations, ch).forEach((t, i) => {
      const my = (t.start[0] + t.end[0] - 1) / 2, mx = (t.start[1] + t.end[1] - 1) / 2;
      const pos = [(mx - off) * XY_SCALE, -(my - off) * XY_SCALE, 0];
      const size = [(t.end[1] - mx - 0.5) * XY_SCALE, (t.end[0] - my - 0.5) * XY_SCALE, XY_SCALE];
      const mat = `floor_${v}_${i}`;
      assets.push(`<material name="${mat}" texture="${v === 0 ? 'floor_blue' : 'floor_blue_bright'}" texrepeat="${vec([(2 * size[0]) / XY_SCALE, (2 * size[1]) / XY_SCALE])}"/>`);
      out.push(`<geom name="${mat}" type="plane" pos="${vec(pos)}" size="${vec(size)}" material="${mat}" contype="0" conaffinity="0"/>`);
    });
  }
  const targets = L.targets.map(([r, c], i) => {
    const [x, y] = cellToWorld(L.cells, [r, c]);
    const rgb = vec(TARGET_COLORS[i].rgb);
    assets.push(`<texture name="target_${i}" type="cube" builtin="checker" rgb1="${rgb}" rgb2="${rgb}" width="100" height="100"/>`);
    assets.push(`<material name="target_${i}" texture="target_${i}"/>`);
    // margin -2r and gap 2r: touching registers a contact that is never solved
    return `<body name="target_${i}" pos="${vec([x, y, 0])}"><geom name="target_${i}" type="sphere" size="${TARGET_RADIUS}" pos="0 0 ${f(TARGET_RADIUS - 0.6)}" margin="${-2 * TARGET_RADIUS}" gap="${2 * TARGET_RADIUS}" material="target_${i}"/></body>`;
  });
  const ground = (L.cells * XY_SCALE) / 2;
  const wg = 'contype="1" conaffinity="1" condim="4" friction=".5 .02 .02"';
  return `<mujoco model="memory_maze">
  <compiler angle="radian" boundmass="1e-5" boundinertia="1e-11"/>
  <option timestep="${PHYSICS_DT}" cone="elliptic" noslip_iterations="5" noslip_tolerance="0"/>
  <visual><map znear="0.0005"/><headlight diffuse=".6 .6 .6" ambient=".3 .3 .3" specular="0 0 0"/></visual>
  <default><geom rgba="1 1 1 1"/></default>
  <asset>${assets.join('\n    ')}</asset>
  <worldbody>
    <geom name="ground" type="plane" pos="0 0 0" size="${ground} ${ground} 1" rgba="0 0 0 0"/>
    <body name="maze_body">${walls.join('')}</body>
    ${out.join('\n    ')}
    ${targets.join('\n    ')}
    <body name="walker">
      <joint name="root_x" type="slide" axis="1 0 0" limited="false" damping="0" armature="0"/>
      <joint name="root_y" type="slide" axis="0 1 0" limited="false" damping="0" armature="0"/>
      <joint name="root_z" type="slide" axis="0 0 1" limited="false" damping="0" armature="0"/>
      <body name="head_body" pos="0 0 0.6" quat="1 0 0 -1">
        <body name="egocentric_camera" pos="0 0.15 0.3" zaxis="0 -0.99503719021 0.09950371902">
          <inertial pos="0 0 0" mass="1" diaginertia="1 1 1"/>
          <camera name="egocentric" fovy="80"/>
        </body>
        <joint name="steer" type="hinge" axis="0 0 -1" limited="false" damping="20" armature="0" stiffness="0"/>
        <inertial pos="0 0 -0.08" quat="0.05876879 0.70466036 -0.05876879 0.70466036" mass="20" diaginertia="0.14683229 0.10987294 0.10986016"/>
        <geom name="head" type="cylinder" size="0.1 0.06" pos="0 0 -0.07" rgba="0.757 0.757 0.757 1" ${wg}/>
        <geom name="face" type="cylinder" size="0.05 0.035" zaxis="0 1 0" pos="0 0.1 -0.07" rgba="0 0.85 0.5 1" ${wg}/>
        <geom name="neck" type="cylinder" size="0.07 0.02" pos="0 0 -0.13" rgba="0 0.85 0.5 1" ${wg}/>
        <body name="torso" pos="0 0 -0.4">
          <joint name="roll" type="hinge" axis="-1 0 0" damping="5"/>
          <geom name="shell" type="sphere" size="0.2" mass="1" rgba="0.85 0.85 0.85 1" ${wg}/>
        </body>
      </body>
    </body>
  </worldbody>
  <actuator>
    <general name="roll" joint="roll" ctrlrange="-1 1" ctrllimited="true" gear="-50" biasprm="0" biastype="affine"/>
    <motor name="steer" joint="steer" ctrlrange="-1 1" ctrllimited="true" gear="30"/>
  </actuator>
</mujoco>`;
}

/** One Memory Maze episode, with the same surface as DmcEnv. */
export class MazeEnv {
  constructor(mj, task, assets) {
    this.mj = mj;
    this.task = task;
    this.suite = 'maze';
    this.assets = assets;
    this.p = null;
    this.controlDt = CONTROL_DT / CHUNKS;
    this.horizon = task.steps * CHUNKS;
    this.nInputs = 2;
    this.chunks = CHUNKS;
  }

  reset(seed) {
    this.seed = seed;
    this.rng = new Rng(seed);
    this.layout = generateLayout(this.task, this.rng);
    const old = this.p;
    this.p = Physics.fromXml(this.mj, mazeXml(this.task, this.layout), this.assets);
    old?.dispose();
    const p = this.p;
    this.targetGeoms = this.layout.targets.map((_, i) => p.id('geom', `target_${i}`));
    this.walkerGeoms = new Set(['head', 'face', 'neck', 'shell'].map((n) => p.id('geom', n)));
    // spawn in a random room facing a random way (rotation_bias_factor = 0)
    const spawn = this.layout.spawns[Math.floor(this.rng.random() * this.layout.spawns.length)];
    const [x, y] = cellToWorld(this.layout.cells, spawn);
    const yaw = 2 * Math.PI * this.rng.random();
    p.resetData();
    p.setQpos('root_x', x);
    p.setQpos('root_y', y);
    p.setQpos('steer', yaw);
    p.forward();
    this.t = 0;
    this.steps = 0;
    this.ret = 0;
    this.lastReward = 0;
    this.activated = this.layout.targets.map(() => false);
    this._touch();
    this.current = this._pickTarget();
    this.activated.fill(false);
    this.action = [0, 0];
  }

  get done() { return this.t >= this.horizon; }
  get score() { return this.ret; }
  get targetColor() { return TARGET_COLORS[this.current]; }

  /** Walker position (x, y) and heading (radians from +x). */
  pose() {
    return { x: this.p.qpos('root_x'), y: this.p.qpos('root_y'), heading: -this.p.qpos('steer') };
  }

  /** Discrete action from [forward, turn] input: one of noop, forward, left, right, forward+left, forward+right. */
  static discrete(a) {
    const fwd = (a[0] ?? 0) > 0.1 ? 1 : 0;
    const turn = (a[1] ?? 0) > 0.1 ? 1 : (a[1] ?? 0) < -0.1 ? -1 : 0;
    return [-fwd, turn]; // ctrl for the roll and steer actuators
  }

  step(a) {
    const { p } = this;
    if (this.t % CHUNKS === 0) {
      this.action = MazeEnv.discrete(a);
      p.data.ctrl[0] = this.action[0];
      p.data.ctrl[1] = this.action[1];
    }
    for (let k = 0; k < SUB_PER_CHUNK; k++) {
      p.stepLegacy(1);
      this._touch();
    }
    this.t++;
    if (this.t % CHUNKS === 0) this._afterStep();
  }

  /** TargetSphere._update_activation: any contact with a target sphere. */
  _touch() {
    const d = this.p.data;
    if (!d.ncon) return;
    // `data.contact` hands back a fresh copy of the contact list, and get() a
    // copy of one contact: both live on the WASM heap until deleted.
    const list = d.contact;
    for (let i = 0, n = list.size(); i < n; i++) {
      const c = list.get(i);
      const g1 = c.geom1, g2 = c.geom2;
      c.delete();
      const k = this.targetGeoms.findIndex((g) => g === g1 || g === g2);
      if (k >= 0) this.activated[k] = true;
    }
    list.delete();
  }

  /** MemoryMazeTask.after_step: +1 for the requested target, then a new one. */
  _afterStep() {
    this.steps++;
    this.lastReward = 0;
    this.activated.forEach((on, i) => {
      if (!on) return;
      if (i === this.current) {
        this.lastReward = 1;
        this.ret += 1;
        this.current = this._pickTarget();
      }
      this.activated[i] = false;
    });
  }

  _pickTarget() {
    for (;;) {
      const i = Math.floor(this.rng.random() * this.layout.targets.length);
      if (!this.activated[i]) return i;
    }
  }

  /** Is grid cell [r, c] a wall? */
  isWall(r, c) {
    const row = this.layout.entity[r];
    return !row || row[c] === undefined || /[0-9*]/.test(row[c]);
  }

  /** The home screen's demo drives with this (EpisodeRunner autopilot). */
  expertAction() { return this.wanderAction(); }

  /** A simple wanderer for the home screen: roll ahead, turn away from walls. */
  wanderAction() {
    const { x, y, heading } = this.pose();
    const off = (this.layout.cells - 1) / 2;
    const ahead = (d, da = 0) => {
      const px = x + d * Math.cos(heading + da), py = y + d * Math.sin(heading + da);
      return this.isWall(Math.round(off - py / XY_SCALE), Math.round(off + px / XY_SCALE));
    };
    if (this._turn && this.t % CHUNKS === 0 && --this._turnLeft <= 0) this._turn = 0;
    if (!this._turn && ahead(1.3)) {
      const l = ahead(1.5, Math.PI / 2), r = ahead(1.5, -Math.PI / 2);
      this._turn = l && !r ? 1 : r && !l ? -1 : this.rng.random() < 0.5 ? 1 : -1;
      this._turnLeft = 3;
    }
    return this._turn ? [0, this._turn] : [1, 0];
  }
}
