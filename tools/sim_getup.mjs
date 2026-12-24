// Get up (walker stand) on Easy: which simple ways of using the four keys get
// the walker off the floor? 15 random starts per pattern, 25 s each.
//   node tools/sim_getup.mjs [--lift torque] [--level easy]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { DMC_TASKS } from '../src/envs/dmc/tasks.js';
import { DmcEnv } from '../src/envs/dmc/DmcEnv.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const mj = await loadMujoco();
const task = DMC_TASKS.find((t) => t.id === 'walker-stand');
const lift = Number(opt('lift', task.easy.steady.lift));
task.easy = { ...task.easy, steady: { ...task.easy.steady, lift } };
const env = new DmcEnv(Physics.fromXml(mj, fs.readFileSync(new URL('../public/models/dmc/walker.xml', import.meta.url), 'utf8')), task);
env.setLevel(opt('level', 'easy'));
env.setEndless(true, 1000);

const odd = (t, T) => Math.floor(t / T) % 2;
const patterns = {
  'nothing': () => [0, 0],
  'alternate forward': (t, T) => (odd(t, T) ? [1, 0] : [0, 1]),
  'alternate back': (t, T) => (odd(t, T) ? [-1, 0] : [0, -1]),
  'scissor': (t, T) => (odd(t, T) ? [1, -1] : [-1, 1]),
  'both forward/back': (t, T) => (odd(t, T) ? [1, 1] : [-1, -1]),
  'both forward, rest': (t, T) => (odd(t, T) ? [1, 1] : [0, 0]),
  'both back, rest': (t, T) => (odd(t, T) ? [-1, -1] : [0, 0]),
  'one leg held': () => [1, 0],
  'one leg tapped': (t, T) => (odd(t, T) ? [1, 0] : [0, 0]),
  'walk both ways': (t, T) => [[1, 0], [0, 1], [-1, 0], [0, -1]][Math.floor(t / T) % 4],
};
console.log(`lift ${lift}`);
for (const [name, press] of Object.entries(patterns)) {
  const scores = [];
  for (const T of [0.3, 0.5, 0.8]) {
    for (let s = 1; s <= 5; s++) {
      env.reset(s * 31);
      while (!env.done) env.step(press(env.t * env.controlDt, T));
      scores.push(env.best);
    }
  }
  scores.sort((a, b) => a - b);
  console.log(`  ${name.padEnd(20)} median ${String(Math.round(scores[7])).padStart(4)}   stood up ${scores.filter((x) => x > 500).length}/15`);
}
