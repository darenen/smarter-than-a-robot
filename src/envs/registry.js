// Single entry point for creating any benchmark environment in the browser.

import { getMujoco } from '../core/mujoco.js';
import { Physics } from '../core/physics.js';
import { Rng } from '../core/rng.js';
import { remember } from '../core/remember.js';
import { DMC_TASKS } from './dmc/tasks.js';
import { DmcEnv } from './dmc/DmcEnv.js';
import { MW_TASKS } from './metaworld/tasks.js';
import { SawyerEnv } from './metaworld/sawyer.js';
import { MW_CONTROLS, MW_CAMERAS, MW_INSET } from './metaworld/controls.js';
import { gripperDropLine } from '../render/helpers.js';
import { OTHER_TASKS } from '../other/tasks.js';
import { MAZE_TASKS, MazeEnv, TEXTURE_FILES, mazeTaskById } from './maze/maze.js';

export const TASKS = [...DMC_TASKS, ...MW_TASKS, ...OTHER_TASKS];
export const taskById = (id) => TASKS.find((t) => t.id === id);
/** Any playable task, including the Memory Maze games (not in TASKS: they have no learning curves). */
export const anyTaskById = (id) => taskById(id) ?? mazeTaskById(id);
export { MAZE_TASKS };

const BASE = import.meta.env?.BASE_URL ?? './';
const url = (p) => `${BASE}${p}`;

const textCache = new Map();
const bytesCache = new Map();
const get = async (p) => { const r = await fetch(url(p)); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r; };
const fetchText = (p) => remember(textCache, p, () => get(p).then((r) => r.text()));
const fetchBytes = (p) => remember(bytesCache, p, () => get(p).then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)));
const mwManifest = () => fetchText('models/mw/manifest.json').then(JSON.parse);

/** Meta-World episode wrapper with the same surface as DmcEnv. */
class MwEnv {
  constructor(physics, task, cfg) {
    this.p = physics;
    this.task = { ...task, controls: MW_CONTROLS };
    this.suite = 'metaworld';
    this.sawyer = new SawyerEnv(physics, task, cfg);
    this.horizon = this.limit = cfg.max_path_length;
    this.controlDt = physics.model.opt.timestep * cfg.frame_skip;
    this.nInputs = 4;
  }
  reset(seed) {
    this.seed = seed;
    const rv = this.sawyer.sampleRandVec(new Rng(seed));
    this.sawyer.reset(rv);
  }
  get t() { return this.sawyer.t; }
  get done() { return this.sawyer.done || this.sawyer.success; }
  get success() { return this.sawyer.success; }
  get successStep() { return this.sawyer.successStep; }
  get progress() { return this.sawyer.progress; }
  /** The task's distance-to-goal measure (metres, or radians for `unit: 'rad'`). */
  get dist() { return this.sawyer.dist; }
  /** Give the player `n` steps, or the benchmark's own number. Set it for every episode, before setPractice. */
  setSteps(n) { this.horizon = this.sawyer.maxPath = n ?? this.limit; }
  /** Practice mode lifts the step limit. Envs are cached, so set it for every episode. */
  setPractice(on) { this.sawyer.maxPath = on ? Infinity : this.horizon; }
  step(u) { this.sawyer.step(u); }
  expertAction() { return this.sawyer.expertAction(); }
  get score() { return this.sawyer.success ? 1 : 0; }
}

/** Fetch, compile and wrap a MuJoCo benchmark (the "Other" games have their own player, other/host.js). Resolves to a DmcEnv, MwEnv or MazeEnv. */
export async function createEnv(taskId) {
  const task = anyTaskById(taskId);
  if (!task) throw new Error(`unknown task ${taskId}`);
  const mj = await getMujoco();
  if (task.suite === 'maze') {
    const bufs = await Promise.all(TEXTURE_FILES.map((f) => fetchBytes(`models/maze/${f}`)));
    return new MazeEnv(mj, task, Object.fromEntries(TEXTURE_FILES.map((f, i) => [f, bufs[i]])));
  }
  if (task.suite === 'dmc') {
    const xml = await fetchText(`models/dmc/${task.domain}.xml`);
    return new DmcEnv(Physics.fromXml(mj, xml), task);
  }
  const manifest = await mwManifest();
  const cfg = manifest[task.id];
  const [xml, ...bufs] = await Promise.all([
    fetchText(`models/mw/${cfg.xml}`),
    ...cfg.assets.map((a) => fetchBytes(`models/mw/assets/${a}`)),
  ]);
  const assets = Object.fromEntries(cfg.assets.map((a, i) => [a, bufs[i]]));
  return new MwEnv(Physics.fromXml(mj, xml, assets), task, cfg);
}

/** Renderer options per suite (camera presets, which sites to draw). */
export function renderOptions(task) {
  if (task.suite === 'metaworld') {
    return {
      modelCameras: false, // Meta-World's own cameras render upside-down
      freeCams: MW_CAMERAS,
      showSite: (name) => /goal/i.test(name) && !/goal_close/i.test(name),
      defaultCamera: MW_CAMERAS[0].name,
      inset: MW_INSET,
    };
  }
  if (task.suite === 'maze') {
    // first person, as the benchmark sees it; "Above" is for the home screen
    const half = task.size + 2; // half the arena's width in metres (2 m cells, outer walls included)
    return { defaultCamera: 'egocentric', showSite: () => false, square: true, freeCams: [{ name: 'Above', pos: [0, -half * 1.75, half * 2.35], target: [0, -half * 0.12, 0], fov: 45 }] };
  }
  return { defaultCamera: task.camera, showSite: () => true };
}

/** Build the scene for an env in a renderer, with suite-specific extras. */
export function setupScene(renderer, env) {
  const task = env.task;
  const ro = renderOptions(task);
  renderer.setModel(env.p, ro);
  renderer.setCamera(ro.defaultCamera);
  renderer.setSquare?.(!!ro.square);
  if (env.suite === 'metaworld') {
    renderer.setInset(ro.inset);
    const h = gripperDropLine(() => env.sawyer.tcpCenter());
    renderer.addHelper(h.object3d, h.update);
  }
  return ro;
}
