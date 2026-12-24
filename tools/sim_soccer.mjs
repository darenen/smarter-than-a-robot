// Soccer (src/play/soccer.logic.js): scripted players and robots, measured on
// the game's own rules and fixed seeds.
//   node tools/sim_soccer.mjs [runs]        players and robots
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Physics } from '../src/core/physics.js';
import { Rng } from '../src/core/rng.js';
import { SawyerEnv } from '../src/envs/metaworld/sawyer.js';
import { MW_TASKS } from '../src/envs/metaworld/tasks.js';
import * as L from '../src/play/soccer.logic.js';

/** soccer-v3 with the keeper in it, as the browser builds it. */
export async function loadSoccer(edit = L.withKeeper) {
  const mj = await loadMujoco();
  const root = new URL('../public/models/mw/', import.meta.url);
  const cfg = JSON.parse(fs.readFileSync(new URL('manifest.json', root)))['soccer-v3'];
  const assets = Object.fromEntries(cfg.assets.map((f) => [f, new Uint8Array(fs.readFileSync(new URL(`assets/${f}`, root)))]));
  const p = Physics.fromXml(mj, edit(fs.readFileSync(new URL(cfg.xml, root), 'utf8')), assets);
  return new SawyerEnv(p, MW_TASKS.find((t) => t.id === 'soccer-v3'), cfg);
}

const steps = (ms) => Math.round((ms / 1000) * L.SPEED.aim / L.STEP); // wall-clock delay while aiming, in steps
const deg = (r) => (r * 180) / Math.PI;

/** Aim (degrees) that sends the ball `off` metres right of the middle of the goal. */
const aimAt = (g, off) => deg(Math.atan2(g.goal[0] + off - g.ball[0], g.goal[1] - 0.075 - g.ball[1]));

/**
 * A person: looks, picks a side, turns, charges, lets go. `o`: delay (ms) on
 * everything they see, look (ms) before the first move, spread (degrees) of
 * their aim, corner (m from the middle), charge [mean, sd], timing (ms) = they
 * have learned the keeper's walk and start charging so that it is on the far
 * side when the ball arrives, give or take this much; without it they let go
 * when the keeper looks out of the way.
 */
export function player(o) {
  return (rng) => {
    let shot = -1, seen = [], target = 0, side = 0, want = 1, aimed = false, slip = 0, go = false, letGo = false;
    return (g) => {
      if (g.shots.length !== shot) {
        shot = g.shots.length; seen = []; side = 0; aimed = go = letGo = false;
        want = Math.max(0.15, Math.min(1, o.charge[0] + o.charge[1] * rng.randn()));
        slip = o.timing ? steps(o.timing) * rng.randn() : 0;
      }
      seen.push([g.keeperX, g.aim]);
      const at = (ago) => seen[Math.max(0, seen.length - 1 - ago)];
      if (seen.length < steps(o.look)) return [0, false];
      if (!side) {
        side = at(steps(o.delay))[0] > 0 ? -1 : 1; // the open side, as last seen
        target = aimAt(g, side * o.corner) + o.spread * rng.randn();
      }
      const left = target - at(6)[1];
      if (Math.abs(left) > 1.2 && !aimed) return [Math.sign(left), false];
      aimed = true;
      if (!g.ready || letGo) return [0, false];
      if (!go && o.timing) {
        // where the keeper walks by the time the ball gets there
        const then = g.t + (L.CHARGE + 30) + slip;
        const k = g.level.pace * Math.sin(g.phaseOffset + (then * L.STEP * 2 * Math.PI) / g.level.period);
        go = -side * k > 0.035 || g.t > 300;
      } else go = true;
      // without a plan: let go once the keeper looks out of the way, or when the arm shakes
      const open = o.timing || -side * at(steps(o.delay))[0] > 0.01 || g.held > L.CHARGE + L.CALM + 10;
      if (go && g.charge >= want && open) letGo = true;
      return [0, go && !letGo];
    };
  };
}

/** Mashing: random arrows and rapid taps of Space. */
export const masher = (rng) => {
  let turn = 0, hold = false, n = 0;
  return () => {
    if (n-- <= 0) { n = 6 + Math.floor(rng.random() * 8); turn = Math.floor(rng.random() * 3) - 1; hold = !hold; }
    return [turn, hold];
  };
};

export const PLAYERS = {
  nothing: () => () => [0, false],
  mashing: masher,
  beginner: player({ delay: 300, look: 700, spread: 4.5, corner: 0.03, charge: [0.65, 0.25] }),
  practised: player({ delay: 200, look: 350, spread: 1.5, corner: 0.045, charge: [1, 0], timing: 130 }),
};

/** One run of a player. */
export function run(env, make, seed) {
  const g = new L.Shootout(env, new Rng(seed)), act = make(new Rng(seed + 7919));
  let steps = 0;
  while (!g.over) {
    while (g.phase !== 'done') { g.step(...act(g)); steps++; }
    if (!g.over) g.next();
  }
  return { score: g.score, shots: g.shots, steps };
}

/** One run of a robot that drives the arm itself: `policy(env, rng)` -> action. */
export function runRobot(env, policy, seed) {
  const g = new L.Shootout(env, new Rng(seed)), rng = new Rng(seed + 7919);
  while (!g.over) {
    while (g.phase !== 'done') g.robotStep(policy(env, rng));
    if (!g.over) g.next();
  }
  return { score: g.score, shots: g.shots };
}

export const ROBOTS = {
  expert: (env) => env.expertAction(),
  random: (env, rng) => [0, 1, 2, 3].map(() => rng.uniform(-1, 1)),
};

function report(name, runs) {
  const n = runs.length, s = runs.map((r) => r.score).sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const count = {}, byShot = Array(L.SHOTS).fill(0);
  for (const r of runs) r.shots.forEach((x, i) => { count[x.result] = (count[x.result] ?? 0) + 1; if (x.result === 'goal') byShot[i]++; });
  console.log(`${name.padEnd(10)} mean ${mean.toFixed(0).padStart(4)}  p10 ${s[Math.floor(n * 0.1)]}  p90 ${s[Math.floor(n * 0.9)]}  goals ${(byShot.reduce((a, b) => a + b, 0) / n).toFixed(2)}/${L.SHOTS}  by shot ${byShot.map((x) => `${Math.round((100 * x) / n)}%`).join(' ')}  ${JSON.stringify(count)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const n = Number(process.argv[2] ?? 40), only = process.argv[3]?.split(',');
  const env = await loadSoccer();
  for (const [name, make] of Object.entries(PLAYERS)) {
    if (only && !only.includes(name)) continue;
    report(name, Array.from({ length: name === 'nothing' ? 2 : n }, (_, i) => run(env, make, 1000 + i)));
  }
  for (const [name, policy] of Object.entries(ROBOTS)) {
    if (only && !only.includes(name)) continue;
    report(name, Array.from({ length: n }, (_, i) => runRobot(env, policy, 1000 + i)));
  }
}
