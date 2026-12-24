// Chase (src/play/chase.logic.js): how far simple players and the robots get,
// through the same rules as the browser. The robot board's numbers come from
// here.
//   node tools/sim_chase.mjs [runs=30] [only these players, split by |] [first run=0]
//   nothing, mashing    no keys; random arrow keys every fifth of a second
//   beginner            sees 0.30 s late, looks half a second ahead, presses a wrong key 15% of the time
//   practised           sees 0.20 s late, looks 0.8 s ahead, 3% wrong keys
//   Scripted dodger     the board's best: no wrong keys, sees 0.20 s late (Fast dodger: 0.10 s)
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { Rng } from '../src/core/rng.js';
import { MlpPolicy } from '../src/game/policy.js';
import * as C from '../src/play/chase.logic.js';

const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const mj = await loadMujoco();
const sac = Object.fromEntries(JSON.parse(read('policies/point_mass-easy.json')).checkpoints.map((c) => [c.step, new MlpPolicy(c)]));
export const physics = Physics.fromXml(mj, C.chaseXml(read('models/dmc/point_mass.xml')));
export const best = sac[200000];
const MAX_T = 300; // seconds: stop a player that never gets caught

/** One run. `make(rng)` returns act(game). */
export function play(make, seed, rules = C.RULES) {
  const g = new C.ChaseGame(physics, best, new Rng(seed), rules);
  const act = make(new Rng(seed ^ 0x5bd1e995));
  const n = { coin: 0, crash: 0, caught: 0, arrive: 0 };
  while (!g.over && g.t < MAX_T) for (const e of g.step(act(g))) n[e.type]++;
  return { score: g.score, t: g.t, ...n };
}

/** A person: sees the floor `lag` seconds late and presses arrow keys only. */
const late = (lag, sense, inner) => (rng) => {
  const seen = [], act = inner(rng);
  return (g) => {
    const copy = (b) => ({ ...b });
    seen.push({ t: g.t, you: copy(g.you), robots: g.robots.map(copy), coins: g.coins.map(copy), safe: g.safe, power: g.power });
    while (seen.length > 1 && seen[1].t <= g.t - lag) seen.shift();
    const now = seen[0];
    // people see where moving things are heading and allow for it (`sense`: how well)
    const drift = (b) => ({ ...b, x: b.x + b.vx * lag * sense, y: b.y + b.vy * lag * sense });
    now.now ??= { ...now, you: drift(now.you), robots: now.robots.map(drift) };
    now.now.t = g.t;
    return act(now.now);
  };
};

/** Now and then a wrong key, held until the next decision. */
const slips = (chance, every, inner) => (rng) => {
  const act = inner(rng);
  let a = [0, 0], until = -1;
  return (g) => {
    if (g.t < until) return a;
    until = g.t + rng.uniform(0.7, 1.3) * every;
    return (a = rng.random() < chance ? [Math.floor(rng.uniform(0, 3)) - 1, Math.floor(rng.uniform(0, 3)) - 1] : act(g));
  };
};
const mash = (rng) => {
  let a = [0, 0], until = -1;
  return (g) => {
    if (g.t >= until) { a = [Math.floor(rng.uniform(0, 3)) - 1, Math.floor(rng.uniform(0, 3)) - 1]; until = g.t + 0.2; }
    return a;
  };
};

export const PLAYERS = {
  nothing: () => () => [0, 0],
  mashing: mash,
  beginner: late(0.3, 0.5, slips(0.15, 0.25, () => C.planner({ every: 0, margin: 0.05, ahead: 0.5 }))),
  practised: late(0.2, 0.8, slips(0.03, 0.12, () => C.planner({ every: 0, margin: 0.035, ahead: 0.8 }))),
  'Scripted dodger': late(0.2, 0.5, () => C.planner()),
  'Fast dodger': late(0.1, 0.5, () => C.planner()), // quicker than people are: not on the board
  'SAC 200K + dodge': () => C.dodgeRobot(best),
  'SAC 200K + panic': () => C.dodgeRobot(best, 0.14),
  'SAC 200K': () => C.coinRobot(best),
  'SAC 50K': () => C.coinRobot(sac[50000]),
  'SAC 10K': () => C.coinRobot(sac[10000]),
  'Random robot': (rng) => C.randomRobot(rng),
};

if (import.meta.url === `file://${encodeURI(process.argv[1])}` ) {
  const runs = +(process.argv[2] ?? 30);
  const only = process.argv[3]?.split('|');
  const first = +(process.argv[4] ?? 0); // to split a long measurement
  for (const [name, make] of Object.entries(PLAYERS)) {
    if (only && !only.includes(name)) continue;
    const w = Date.now();
    const rs = Array.from({ length: runs }, (_, k) => play(make, 1000 + first + k));
    const s = rs.map((r) => r.score).sort((a, b) => a - b), t = rs.map((r) => r.t).sort((a, b) => a - b);
    const mean = (f) => rs.reduce((m, r) => m + f(r), 0) / runs;
    const at = (l, q) => l[Math.floor((l.length - 1) * q)];
    console.log(`${name.padEnd(18)} coins ${mean((r) => r.score).toFixed(1).padStart(5)}  (10-90%: ${at(s, 0.1)}-${at(s, 0.9)})  seconds ${mean((r) => r.t).toFixed(0).padStart(3)} (${at(t, 0.1).toFixed(0)}-${at(t, 0.9).toFixed(0)})  crashes ${mean((r) => r.crash).toFixed(1)}  [${Date.now() - w} ms]`);
  }
}
