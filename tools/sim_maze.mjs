// Scores of simple robots on Memory Maze, for the leaderboard's "Random
// robot" row and as a sanity check of the port (the paper gives no random
// score). Usage: node tools/sim_maze.mjs [episodes=20] [sizes=9,11,13,15] [policies=random,wander]
//   random: one of the six discrete actions, uniformly, every step
//   wander: roll ahead, turn away from walls (the home screen's ball)

import loadMujoco from '@mujoco/mujoco';
import fs from 'node:fs';
import { MAZE_TASKS, MazeEnv, TEXTURE_FILES } from '../src/envs/maze/maze.js';
import { Rng } from '../src/core/rng.js';

const episodes = +(process.argv[2] ?? 20);
const sizes = (process.argv[3] ?? '9,11,13,15').split(',').map(Number);
const policies = (process.argv[4] ?? 'random,wander').split(',');
const mj = await loadMujoco();
const assets = Object.fromEntries(TEXTURE_FILES.map((f) => [f, new Uint8Array(fs.readFileSync(new URL(`../public/models/maze/${f}`, import.meta.url)))]));
const ACTIONS = [[0, 0], [1, 0], [0, -1], [0, 1], [1, -1], [1, 1]];

for (const task of MAZE_TASKS.filter((t) => sizes.includes(t.size))) {
  for (const policy of policies) {
    const scores = [];
    for (let ep = 0; ep < episodes; ep++) {
      const env = new MazeEnv(mj, task, assets);
      env.reset(1000 + ep);
      const rng = new Rng(77 + ep);
      let a = [0, 0];
      while (!env.done) {
        if (env.t % env.chunks === 0) a = policy === 'random' ? ACTIONS[Math.floor(rng.random() * 6)] : env.wanderAction();
        env.step(a);
      }
      scores.push(env.ret);
      env.p.dispose();
    }
    const mean = scores.reduce((x, y) => x + y, 0) / scores.length;
    console.log(`${task.id}\t${policy}\tmean ${mean.toFixed(2)}\t(${scores.join(' ')})`);
  }
}
