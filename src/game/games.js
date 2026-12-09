// The games on the home screen: Memory Maze, then the DeepMind Control
// benchmarks that are most fun to play with keys (tools/sim_levels.mjs,
// tools/sim_easy.mjs), easiest first. Every other benchmark is under
// "All benchmarks".
//
// A DMC run has no time limit: your score is your best 1,000 steps in a row,
// and you climb a leaderboard of robots while you play. A maze run is the
// benchmark's fixed-length episode.

import * as B from './baselines.js';
import { mazeTaskById, mazeBoard } from '../envs/maze/maze.js';

export const MAZE_SIZES = [9, 11, 13, 15];
export const mazeId = (n) => `memory-maze-${n}x${n}`;
// Random robot on each size: tools/sim_maze.mjs, mean of 30 episodes.
export const MAZE_RANDOM = { 9: 0.23, 11: 0.2 };

export const GAMES = [
  { id: 'memory-maze', name: 'Maze', body: 'Memory', maze: true },
  { id: 'walker-walk', name: 'Walk', body: 'Walker' },
  { id: 'cheetah-run', name: 'Sprint', body: 'Cheetah' },
  { id: 'walker-stand', name: 'Get up', body: 'Walker' },
  { id: 'walker-run', name: 'Run', body: 'Walker' },
  { id: 'acrobot-swingup', name: 'Swing', body: 'Acrobot' },
];

export const gameById = (id) => GAMES.find((g) => g.id === id) ?? null;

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
 * three, then the robots just above you, you, and the one below.
 * Rows are {name, value, you?} or {gap: true}.
 */
export function boardRows(board, you, name = 'You', max = 9) {
  const r = rankOf(board, you) - 1; // your index once inserted
  const all = [...board.slice(0, r), { name, value: you, you: true }, ...board.slice(r)];
  if (all.length <= max) return all;
  const keep = new Set([0, 1, 2, r - 3, r - 2, r - 1, r, r + 1].filter((i) => i >= 0 && i < all.length));
  const rows = [];
  for (let i = 0; i < all.length; i++) {
    if (keep.has(i)) rows.push(all[i]);
    else if (keep.has(i - 1)) rows.push({ gap: true });
  }
  return rows;
}
