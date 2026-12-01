// Rough "is this round humanly possible?" check for Meta-World tasks.
// Drives the scripted expert the way a keyboard player would: each axis is
// a key that is either up, held, or held with Shift (35% power), the gripper
// is an open/closed toggle, and the player reacts to what they saw `delayMs`
// of wall-clock time ago (so slower game speed = fewer steps of lag).
//   node tools/sim_human.mjs [--speed 0.5] [--delay 150] [--episodes 20] [task ...]
import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { Physics } from '../src/core/physics.js';
import { SawyerEnv } from '../src/envs/metaworld/sawyer.js';
import { MW_TASKS } from '../src/envs/metaworld/tasks.js';
import { Rng } from '../src/core/rng.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  if (i < 0) return def;
  const v = Number(args[i + 1]);
  args.splice(i, 2);
  return v;
};
const speeds = [opt('--speed', 0), 0].filter(Boolean);
const delayMs = opt('--delay', 150);
const episodes = opt('--episodes', 20);
const deadzone = opt('--deadzone', 0.05); // expert gain is 10/m, so 0.05 = 5 mm
const only = args;

const mj = await loadMujoco();
const root = new URL('../public/models/mw/', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', root)));

const quant = (x) => (Math.abs(x) < deadzone ? 0 : Math.abs(x) < 0.5 ? 0.35 * Math.sign(x) : Math.sign(x));

/**
 * Success step (or null) for one episode. The player sees the observation
 * from `delaySteps` ago. With `predict`, they also remember which keys they
 * held since then and extrapolate where the hand is now (people do this
 * naturally; without it any lag makes bang-bang control overshoot).
 */
function run(env, seed, { quantize, delaySteps, predict, gateGrip }) {
  env.reset(env.sampleRandVec(new Rng(seed)));
  const seen = []; // observation history
  const sent = []; // actions actually sent
  for (let t = 0; t < env.maxPathLength; t++) {
    seen.push([...env.obs]);
    let act = [0, 0, 0, -1]; // nothing pressed yet, gripper open
    if (seen.length > delaySteps) {
      const o = seen[seen.length - 1 - delaySteps].slice();
      if (predict) {
        // A held object (gripper closed, object at the hand) moves with it.
        const held = sent.length && sent[sent.length - 1][3] > 0 && Math.hypot(o[0] - o[4], o[1] - o[5], o[2] - o[6]) < 0.08;
        for (const a of sent.slice(sent.length - delaySteps)) {
          for (let k = 0; k < 3; k++) {
            const d = Math.max(-1, Math.min(1, a[k])) * env.actionScale;
            o[k] += d;
            if (held) o[4 + k] += d;
          }
        }
      }
      act = env.task.policy(o).map((x) => Math.fround(x));
      if (quantize) {
        // Grip is a toggle (fully open / fully closed). Players close it once
        // the fingers are around the object, not on the way down like some
        // scripted experts do with partial force.
        const prev = sent.length ? sent[sent.length - 1][3] : -1;
        const near = Math.hypot(o[0] - o[4], o[1] - o[5], o[2] - o[6]) < 0.035;
        const grip = act[3] > 0.3 ? (prev > 0 || near || !gateGrip ? 1 : -1) : -1;
        act = [quant(act[0]), quant(act[1]), quant(act[2]), grip];
      }
    }
    sent.push(act);
    env.step(act);
    if (env.success) return t + 1;
  }
  return null;
}

const tasks = MW_TASKS.filter((t) => !only.length || only.includes(t.id));
const rows = [];
for (const task of tasks) {
  const cfg = manifest[task.id];
  const assets = {};
  for (const f of cfg.assets) assets[f] = new Uint8Array(fs.readFileSync(new URL('assets/' + f, root)));
  const p = Physics.fromXml(mj, fs.readFileSync(new URL(cfg.xml, root), 'utf8'), assets);
  const env = new SawyerEnv(p, task, cfg);
  env.maxPathLength = cfg.max_path_length;
  const dt = p.model.opt.timestep * cfg.frame_skip;
  const variants = [['expert', [{}]], ['keys', [{ quantize: true }, { quantize: true, gateGrip: true }]]];
  for (const sp of speeds.length ? speeds : [1, 0.5]) {
    const delaySteps = Math.round((delayMs / 1000) * sp / dt);
    const lag = { quantize: true, delaySteps, predict: true };
    variants.push([`keys+lag@${sp}x`, [lag, { ...lag, gateGrip: true }]]);
  }
  // A player can grip early or at the object; report whichever works better.
  const row = { task: task.id };
  for (const [name, styles] of variants) {
    let best = null;
    for (const v of styles) {
      const steps = [];
      for (let e = 0; e < episodes; e++) steps.push(run(env, 1000 + e, { delaySteps: 0, ...v }));
      const ok = steps.filter((x) => x !== null).sort((x, y) => x - y);
      if (!best || ok.length > best.length) best = ok;
    }
    row[name] = `${Math.round((100 * best.length) / episodes)}%` + (best.length ? ` med ${best[best.length >> 1]}` : '');
  }
  rows.push(row);
  console.log(task.id.padEnd(26), Object.entries(row).slice(1).map(([k, v]) => `${k}: ${v}`).join(' | '));
  p.dispose();
}
