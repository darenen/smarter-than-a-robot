// Knockdown, played by scripted shooters: node tools/sim_knock.mjs [runs=12] [player]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Physics } from '../src/core/physics.js';
import { Rng } from '../src/core/rng.js';
import { MlpPolicy } from '../src/game/policy.js';
import { walkersXml } from '../src/play/walkers.js';
import * as K from '../src/play/knock.logic.js';

const root = new URL('../', import.meta.url);
const mj = await loadMujoco();
export const p = Physics.fromXml(mj, walkersXml(fs.readFileSync(new URL('public/models/dmc/walker.xml', root), 'utf8'), { lanes: K.LANES, colors: ['1 1 1 1'], balls: K.BALLS, ball: K.BALL }));
const load = ([task, step]) => new MlpPolicy(JSON.parse(fs.readFileSync(new URL(`public/policies/${task}.json`, root))).checkpoints.find((c) => c.step === step));
export const minds = Object.fromEntries(Object.entries(K.KINDS).map(([k, v]) => [k, v.robots.map(load)]));

const best = (g, on) => on.sort((a, b) => K.KINDS[b.kind].points * (b.x + 14) - K.KINDS[a.kind].points * (a.x + 14))[0];
export const PLAYERS = {
  'Marksman': (r) => K.shooter(r, { wait: 0.12, off: 0.05, part: 1.4, choose: best }),
  'Quick shot': (r) => K.shooter(r, { wait: 0.35, off: 0.15, part: 1.3, choose: best }),
  'Slow shot': (r) => K.shooter(r, { wait: 0.5, off: 0.25, part: 1.1 }),
  '(beginner)': (r) => K.shooter(r, { wait: 0.8, off: 0.4, part: 1, lead: false }),
  'Leg shot': (r) => K.shooter(r, { wait: 0.35, off: 0.15, part: 0.35, choose: best }),
  'Random robot': K.randomRobot,
};

/** One run; returns the finished game. */
export function play(who, seed) {
  const g = new K.KnockGame(p, minds, new Rng(seed)), act = who(new Rng(seed + 999));
  while (!g.over) { act(g); g.step(); }
  return g;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const n = +process.argv[2] || 12, only = process.argv[3]; // runs each; just the player whose name starts like this
  for (const [name, who] of Object.entries(PLAYERS)) {
    if (only && !name.startsWith(only)) continue;
    const t0 = Date.now(), out = Array.from({ length: n }, (_, s) => play(who, s + 1)), scores = out.map((g) => g.score);
    const m = (f) => (out.reduce((a, g) => a + f(g), 0) / n).toFixed(1);
    console.log(name.padEnd(14), 'score', m((g) => g.score).padStart(6), `(${Math.min(...scores)} to ${Math.max(...scores)})  down ${m((g) => g.downs)}  past ${m((g) => g.past)}  shots ${m((g) => g.shots)}  ${((Date.now() - t0) / (n * K.TIME * 10)).toFixed(1)}% of real time`);
  }
}
