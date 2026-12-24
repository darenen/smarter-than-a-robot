// The games on the home screen: six, about 20 seconds each, so a whole run is
// two minutes. Five are arcade games built on the benchmarks' robots and
// physics (src/play); Park is a benchmark as it is, which happens to last 20
// seconds too. Everything else, the Memory Maze included, is under "All games".
//
// `note`: one line under the game's buttons on the home screen.
// `goal`: what to do, in a few words, shown during the countdown.
// `points(score)`: optional, the game's own 0 to 100 for the total; otherwise
// it's worked out from the robots on its board (rating.js).
// `task`: an arcade game's stand-in for a benchmark task ({suite: 'play'}).
// `save`: what its best score is saved under, if not its id: a new name when
// the rules changed so much that old scores mean something else.

import * as B from './baselines.js';
import { mazeTaskById, mazeBoard } from '../envs/maze/maze.js';
import knock from '../play/knock.info.js';
import race from '../play/race.info.js';
import claw from '../play/claw.info.js';
import freeze from '../play/freeze.info.js';
import chase from '../play/chase.info.js';

export const MAZE_SIZES = [9, 11, 13, 15];
export const mazeId = (n) => `memory-maze-${n}x${n}`;
export const MAZE_GOAL = 'Find the ball that matches the border';
// Random robot on each size: tools/sim_maze.mjs, mean of 30 episodes.
export const MAZE_RANDOM = { 9: 0.23, 11: 0.2, 13: 0.2, 15: 0.2 };

const arcade = (info) => ({ ...info, task: { ...info, suite: 'play' } });

export const GAMES = [
  arcade(knock),
  arcade(race),
  arcade(claw),
  arcade(freeze),
  arcade(chase),
  { id: 'point_mass-easy', name: 'Park', body: 'Braking', goal: 'Steer the ball onto the target', note: 'It slides like it\'s on ice: brake before you get there.' },
];

export const gameById = (id) => GAMES.find((g) => g.id === id) ?? null;
/** Where an arcade game's best score is saved. */
export const playKey = (info) => `play:${info.save ?? info.id}`;
/**
 * What to aim for next: the next robot if it's close, otherwise the next round
 * number, so there's always something within reach. {name?, value}, or null at the top.
 */
export function nextGoal(board, you, step = 100) {
  const next = [...board].reverse().find((b) => b.value >= you);
  if (!next) return null;
  const round = (Math.floor(you / step) + 1) * step;
  return next.value - you > step && round < next.value ? { value: round } : next;
}
// Published checkpoints on each method's curve (25K is read between its 0 and
// 100K points) plus the SAC agents trained for this site.
const STEPS = [25000, 100000, 500000];

/**
 * The robots to climb past on a task, best first: [{name, value}].
 * `policies` is public/policies/index.json.
 */
export function robotBoard(taskId, policies = {}) {
  const own = gameById(taskId);
  if (own?.board) return own.board(policies);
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
