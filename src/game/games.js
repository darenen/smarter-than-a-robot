// The games on the home screen: Memory Maze, then the DeepMind Control
// benchmarks that are most fun to play with keys (tools/sim_levels.mjs,
// tools/sim_easy.mjs, tools/sim_catch_reach.mjs), easiest first. Every other
// benchmark is under "All benchmarks".
//
// A walking or swinging run has no time limit: your score is your best 1,000
// steps in a row, and you climb a leaderboard of robots while you play. Maze,
// Catch and Reach are the benchmark's fixed-length episode (task.episodic).
// `note`: one line under the game's buttons on the home screen.
// `goal`: what to do, in a few words, shown during the countdown.
// `fairStart`: skip starts that score with no input at all (see fairSeed in main.js).
// `speed`: game speed when it isn't real time. Balance (cartpole swing-up)
// runs at half speed: the pole falls in about a third of a second, quicker
// than a person reacts. tools/sim_human_dmc.mjs puts a lagged keyboard player
// at about 300 at real time and 660 at half speed. The benchmark counts
// control steps, not seconds, so the score means the same either way.
// `variants`: [[taskId, label], ...] for a game with a choice of task, picked
// like the maze's size (Reach: the big target or reacher-hard's small one).

import * as B from './baselines.js';
import { mazeTaskById, mazeBoard } from '../envs/maze/maze.js';

export const MAZE_SIZES = [9, 11, 13, 15];
export const mazeId = (n) => `memory-maze-${n}x${n}`;
// Random robot on each size: tools/sim_maze.mjs, mean of 30 episodes.
export const MAZE_RANDOM = { 9: 0.23, 11: 0.2, 13: 0.2, 15: 0.2 };

export const GAMES = [
  { id: 'memory-maze', name: 'Maze', body: 'Memory', goal: 'Find the ball that matches the border', maze: true },
  { id: 'cup-catch', name: 'Catch', body: 'Ball in cup', goal: 'Get the ball in the cup', fairStart: true, note: 'Swing the cup, catch the ball, keep it in. 20 seconds.' },
  { id: 'reacher-easy', name: 'Reach', body: 'Arm', goal: 'Touch the red target', variants: [['reacher-easy', 'Big target'], ['reacher-hard', 'Small target']], note: 'Touch the red target and stay on it. 20 seconds.' },
  { id: 'cartpole-swingup', name: 'Balance', body: 'Cartpole', goal: 'Swing the pole up', speed: 0.5, note: 'Rock the cart to swing the pole up, then keep it up.' },
  { id: 'walker-walk', name: 'Walk', body: 'Walker', goal: 'Walk to the right' },
  { id: 'cheetah-run', name: 'Sprint', body: 'Cheetah', goal: 'Run to the right' },
  { id: 'walker-stand', name: 'Get up', body: 'Walker', goal: 'Stand up tall' },
  { id: 'walker-run', name: 'Run', body: 'Walker', goal: 'Run to the right' },
  { id: 'acrobot-swingup', name: 'Swing', body: 'Acrobot', goal: 'Swing up to the top', note: 'One motor. Pump the swing until you reach the top.' },
];

export const gameById = (id) => GAMES.find((g) => g.id === id) ?? null;
/** The game a task is played in: its own, or one it's a variant of. */
export const gameForTask = (taskId) => GAMES.find((g) => g.id === taskId || g.variants?.some(([id]) => id === taskId)) ?? null;
/** "Reach · small target" for a variant, else the game's name. */
export function gameTitle(taskId) {
  const g = gameForTask(taskId);
  const v = g?.variants?.find(([id]) => id === taskId);
  return g ? `${g.name}${v ? ` · ${v[1].toLowerCase()}` : ''}` : null;
}

// Published checkpoints on each method's curve (25K is read between its 0 and
// 100K points) plus the SAC agents trained for this site.
const STEPS = [25000, 100000, 500000];

/**
 * The robots to climb past on a task, best first: [{name, value}].
 * `policies` is public/policies/index.json.
 */
export function robotBoard(taskId, policies = {}) {
  const maze = mazeTaskById(taskId);
  if (maze) return mazeBoard(maze, MAZE_RANDOM[maze.size] ?? null);
  const out = [];
  for (const m of B.METHOD_IDS) {
    if (!B.curve(taskId, m)) continue;
    for (const step of STEPS) {
      if (step <= B.maxStep(taskId, m)) out.push({ name: `${B.METHODS[m].name} · ${B.fmtSteps(step)}`, value: B.scoreAt(taskId, m, step) });
    }
  }
  for (const c of policies[taskId] ?? []) out.push({ name: `SAC here · ${B.fmtSteps(c.step)}`, value: c.eval_return });
  out.push({ name: 'Random robot', value: B.randomScore(taskId) });
  return out.sort((a, b) => b.value - a.value);
}

/** Your place on the board with score `you`: 1 = above every robot. */
export const rankOf = (board, you) => board.filter((b) => b.value >= you).length + 1;

/**
 * The rows to show: everything when the board is short, otherwise the top
 * three, then the robots just above you, you, and the one below, plus any
 * row marked `mine` (your best so far).
 * Rows are {rank, name, value, you?, mine?} or {gap: true}; `above` is how
 * many places above yours to keep.
 */
export function boardRows(board, you, name = 'You', max = 9, above = 3) {
  const r = rankOf(board, you) - 1; // your index once inserted
  const all = [...board.slice(0, r), { name, value: you, you: true }, ...board.slice(r)].map((x, i) => ({ ...x, rank: i + 1 }));
  if (all.length <= max) return all;
  const keep = new Set([0, 1, 2, ...Array.from({ length: above }, (_, k) => r - 1 - k), r, r + 1, all.findIndex((x) => x.mine)].filter((i) => i >= 0 && i < all.length));
  const rows = [];
  for (let i = 0; i < all.length; i++) {
    if (keep.has(i)) rows.push(all[i]);
    else if (keep.has(i - 1)) rows.push({ gap: true });
  }
  return rows;
}
