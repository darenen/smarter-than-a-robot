// Claw, measured: scripted people and robots through the game's own rules
// (src/play/claw.logic.js). The two measured robots in src/play/claw.info.js are
// from `--runs 100 robots`.
//   node tools/sim_claw.mjs [--runs 60] [--set ring=0.02] [people | skilled] [robots]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Physics } from '../src/core/physics.js';
import { Rng } from '../src/core/rng.js';
import { SawyerEnv } from '../src/envs/metaworld/sawyer.js';
import { MW_TASKS } from '../src/envs/metaworld/tasks.js';
import { ClawGame, TASK, TRIES, STEPS_PER_S, T, makeTries, robotTry } from '../src/play/claw.logic.js';

/** The same SawyerEnv the browser makes, from the files on disk. */
export async function makeEnv() {
  const root = new URL('../public/models/mw/', import.meta.url);
  const cfg = JSON.parse(fs.readFileSync(new URL('manifest.json', root)))[TASK];
  const assets = Object.fromEntries(cfg.assets.map((f) => [f, new Uint8Array(fs.readFileSync(new URL(`assets/${f}`, root)))]));
  const p = Physics.fromXml(await loadMujoco(), fs.readFileSync(new URL(cfg.xml, root), 'utf8'), assets);
  return new SawyerEnv(p, MW_TASKS.find((t) => t.id === TASK), cfg);
}

/**
 * A person at the keyboard, who moves the way people do: look, hold the arrows
 * for about as long as the gap needs, let go, look again. `look`: ms from
 * something changing to acting on it; `eye`: how far off they judge the claw
 * (sd, metres); `hand`: how far off they time a key (sd, ms); `happy`: how
 * close (metres) they think is close enough to drop the claw; `over`: the same
 * for letting go; `steer`: they keep correcting while the claw goes down;
 * `fly`: they let go without stopping first.
 */
export const PEOPLE = {
  beginner: { look: 300, eye: 0.011, hand: 55, happy: 0.022, over: 0.05, sure: 250, steer: false, fly: false },
  practised: { look: 200, eye: 0.005, hand: 25, happy: 0.02, over: 0.06, sure: 30, steer: true, fly: true },
};

export function person(o, rng) {
  const steps = (ms) => Math.max(1, Math.round((ms * STEPS_PER_S) / 1000));
  let phase = null, lookAt = 0, dir = [0, 0], until = [0, 0], pressAt = -1;
  return (g) => {
    if (g.t === 0 || g.phase !== phase) {
      // something changed: it takes a moment to notice
      if (g.t === 0 || !(o.steer && g.phase === 'down')) lookAt = g.t + steps(o.look);
      if (g.phase !== 'carry' || phase !== 'up') { until = [0, 0]; pressAt = -1; } // they set off for the hoop while the claw still rises
      phase = g.phase;
      if (g.t === 0) { until = [0, 0]; pressAt = -1; }
    }
    const have = phase === 'carry' || phase === 'up';
    if (g.t >= lookAt && phase !== 'close' && phase !== 'fall' && (phase !== 'down' || o.steer)) {
      const to = have ? g.hoop : g.spot;
      const off = [0, 1].map((k) => to[k] - g.claw[k] + rng.randn() * o.eye * (have ? 1.5 : 1));
      if (phase !== 'down' && Math.hypot(...off) < (have ? o.over : o.happy)) {
        if (phase !== 'up') pressAt = g.t + steps(o.sure);
        lookAt = g.t + steps(o.sure + o.look);
      } else {
        const need = off.map((d) => (Math.abs(d) < 0.006 ? 0 : steps((1000 * Math.abs(d)) / (T.speed * 0.01 * STEPS_PER_S) + rng.randn() * o.hand)));
        dir = off.map(Math.sign);
        until = need.map((n) => g.t + n);
        lookAt = Math.max(...until) + steps(o.look + 60); // the claw glides a little
        if (have && o.fly) pressAt = Math.max(...until) - steps(40);
      }
    }
    const press = pressAt >= 0 && g.t >= pressAt && (phase === 'aim' || phase === 'carry');
    if (press) pressAt = -1;
    return { move: dir.map((d, k) => (g.t < until[k] ? d : 0)), press };
  };
}

const nobody = () => () => ({ move: [0, 0], press: false });
/** Space six times a second, arrows at random. */
export const masher = (rng) => {
  let move = [0, 0];
  return (g) => {
    if (g.t % 25 === 0) move = [Math.floor(rng.uniform(-1, 2)), Math.floor(rng.uniform(-1, 2))];
    return { move, press: g.t % Math.round(STEPS_PER_S / 6) === 0 };
  };
};
const masherStill = () => (g) => ({ move: [0, 0], press: g.t % 16 === 0 });

/** Play a whole run; returns the game and what was called out. */
export function playRun(env, seed, player) {
  const game = new ClawGame(env, seed);
  const said = [];
  for (;;) {
    while (!game.over) {
      const { move, press } = player(game);
      const s = game.step(move, press);
      if (s) said.push(s);
    }
    said.push(`t${game.t}`);
    if (game.finished) return { game, said };
    game.begin(game.i + 1);
  }
}

const stats = (xs) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length, s = [...xs].sort((a, b) => a - b);
  const q = (f) => s[Math.min(s.length - 1, Math.floor(f * s.length))];
  return { mean: m, lo: q(0.1), mid: q(0.5), hi: q(0.9) };
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--runs');
  const runs = at < 0 ? 60 : Number(args.splice(at, 2)[1]);
  for (let i; (i = args.indexOf('--set')) >= 0;) { const [k, v] = args.splice(i, 2)[1].split('='); T[k] = +v; }
  const want = (k) => !args.length || args.includes(k);
  const env = await makeEnv();
  if (want('people') || args.includes('skilled')) {
    const kinds = { nothing: nobody, 'mash, still': masherStill, mash: masher, beginner: (r) => person(PEOPLE.beginner, r), practised: (r) => person(PEOPLE.practised, r) };
    for (const [name, make] of Object.entries(kinds)) {
      const scores = [], calls = {}, balls = [], secs = [];
      if (args.includes('skilled') && !(name in PEOPLE)) continue;
      const n = name === 'nothing' ? 2 : runs;
      for (let r = 0; r < n; r++) {
        const { game, said } = playRun(env, 5000 + r, make(new Rng(90 + r)));
        scores.push(game.score);
        balls.push(game.results.filter((x) => x > 0).length);
        let total = 0;
        for (const s of said) if (/^t\d/.test(s)) total += +s.slice(1); else calls[s] = (calls[s] ?? 0) + 1;
        secs.push(total / STEPS_PER_S);
      }
      const s = stats(scores);
      console.log(`${name.padEnd(12)} score ${s.mean.toFixed(0).padStart(3)} (10% ${s.lo}, median ${s.mid}, 90% ${s.hi})  balls ${stats(balls).mean.toFixed(2)}  play time ${stats(secs).mean.toFixed(0)} s  ${Object.entries(calls).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(', ')}`);
    }
  }
  if (want('robots')) {
    const kinds = { 'scripted expert': () => () => env.expertAction(), 'random robot': (rng) => () => Array.from({ length: 4 }, () => rng.uniform(-1, 1)) };
    for (const [name, make] of Object.entries(kinds)) {
      const scores = [];
      for (let r = 0; r < runs; r++) {
        const act = make(new Rng(90 + r));
        scores.push(makeTries(env, 5000 + r).reduce((s, v) => s + robotTry(env, v, act), 0));
      }
      const s = stats(scores);
      console.log(`${name.padEnd(15)} score ${s.mean.toFixed(1)} (10% ${s.lo}, median ${s.mid}, 90% ${s.hi}) over ${runs} runs of ${TRIES}`);
    }
  }
}
