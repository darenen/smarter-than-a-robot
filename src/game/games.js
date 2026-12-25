// The games on the home screen: six AI benchmarks, one episode each, about 40
// seconds at most (Slime can go to a minute if you keep up with it). They keep
// their own scoring, except Meta-World's, which is solved or not, so see
// runScore. Two aren't the benchmark's own length: Coffee gives you longer, and
// the maze is a quarter of an episode. Everything else is under "All games".
//
// `body`: one or two words on what it's like. `note`: how to play it, shown on
// the menu and in the countdown. `goal`: what to do, in a few words.
// `steps`: how many you get, where the benchmark's own number is far too few for
// a person (Meta-World only).
// `level`: which controls (DmcEnv.setLevel). `speed`: how fast the clock runs,
// if not the usual: benchmarks count steps, not seconds, so it's the same run.
// `start`: which of the benchmark's own random starts you can get (pickSeed in
// main.js): 'loose', none that score with no player at all, or 'standing',
// only those that land on their feet.
// `about`: what a player should know about the comparison with the robots.

import * as B from './baselines.js';
import { mazeTaskById, mazeBoard, MAZE_SHORT } from '../envs/maze/maze.js';
import { otherTaskById } from '../other/tasks.js';

export const MAZE_SIZES = [9, 11, 13, 15];
export const mazeId = (n) => `memory-maze-${n}x${n}`;
export const MAZE_GOAL = 'Find the ball that matches the border';
// Random robot on each size: tools/sim_maze.mjs, mean of 30 episodes.
export const MAZE_RANDOM = { 9: 0.23, 11: 0.2, 13: 0.2, 15: 0.2 };

/** A Meta-World episode, in steps. */
export const MW_STEPS = 500;

const ARM_ABOUT = `Your score is how many steps were left when it was solved, or 0 if it wasn't. You get 1600 steps, because the benchmark's own ${MW_STEPS} are over in 12 seconds. The robots had to solve it within ${MW_STEPS}. Papers report how often a robot solves this, not how fast, so each robot here gets its published success rate times the scripted expert's score.`;

const flat = (id, name, body) => { const { goal, note } = otherTaskById(id); return { id, name, body, goal, note }; };

export const GAMES = [
  flat('car-racing', 'Car Racing', 'Cornering'),
  { id: 'coffee-push-v3', steps: 1600, name: 'Coffee', body: 'Robot arm', goal: 'Slide the mug under the coffee machine', note: 'Come down on the mug, grip it, then drag it under. Faster is better.', about: ARM_ABOUT },
  { id: 'walker-walk', name: 'Walker', body: 'Rhythm', goal: 'Walk to the right', level: 'easy', speed: 0.7, start: 'standing', note: 'Swing one leg forward and the other back, then swap. Slow and steady.', about: 'You swing whole legs and get help with balance; the robots drive all six joints themselves. The benchmark drops the walker in a random pose, and about one start in three lands on its feet: you always get one of those, because these controls can\'t get up off the floor. The body, the physics and the scoring are the same.' },
  { id: 'cup-catch', name: 'Ball catch', body: 'Timing', goal: 'Get the ball in the cup', speed: 0.5, start: 'loose', note: 'Dip ↓, flick ↑, then dip ↓ again to scoop it. Missed? Keep the rhythm going.', about: 'About one start in five drops the ball into the cup by itself. You never get those, but the robots\' averages count them. It runs at half speed until you catch the ball, then faster while you hold it: the score counts steps, not seconds.' },
  flat('slime-volley', 'Slime', 'Volleyball'),
  { id: MAZE_SHORT.id, name: 'Maze', body: 'Memory', goal: MAZE_GOAL, note: 'The maze never changes, so remember where things are.' },
];

export const gameById = (id) => GAMES.find((g) => g.id === id) ?? null;

/**
 * A run (or a saved best) as a number, more is better. Meta-World only says
 * solved or not, so there it's the steps left on the clock, 0 if not solved.
 */
export const runScore = (r, steps = MW_STEPS) => (r.suite === 'metaworld' ? (r.success ? Math.max(0, steps - r.successStep) : 0) : r.score);

/** How many steps you get to solve a Meta-World task: `steps` for runScore. */
export const stepsOf = (id) => gameById(id)?.steps ?? MW_STEPS;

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
  const maze = mazeTaskById(taskId);
  if (maze) return mazeBoard(maze, MAZE_RANDOM[maze.size] ?? null);
  const other = otherTaskById(taskId);
  if (other) return other.board;
  const out = [];
  // Meta-World: success rates, turned into the score above with the scripted expert's time
  const ex = B.expert(taskId), left = ex ? stepsOf(taskId) - ex.medianSteps : 1;
  if (ex) out.push({ name: 'Scripted expert', value: ex.successRate * left });
  for (const m of B.METHOD_IDS) {
    if (!B.curve(taskId, m)) continue;
    for (const step of STEPS) {
      if (step <= B.maxStep(taskId, m)) out.push({ name: `${B.METHODS[m].name} · ${B.fmtSteps(step)}`, value: B.scoreAt(taskId, m, step) * left });
    }
  }
  for (const c of policies[taskId] ?? []) out.push({ name: `SAC here · ${B.fmtSteps(c.step)}`, value: c.eval_return });
  out.push({ name: 'Random robot', value: B.randomScore(taskId) * left });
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
