// Your total over the home screen's games, and the title it earns. Rules
// only, no DOM: src/ui/total.js draws it, tools/test_rating.mjs checks it.
//
// Each game pays 0 to 100 points for your best score in it: the random robot
// is 0, the best robot on that game's board is 100, a straight line between.
// People and the maze's Oracle (it is handed the map) aren't robots to beat.
// A game can set its own scale with `points(score)` in its info.
//
// The title says what size of AI model that makes you. Real models grew with
// the years, so one ladder tells both: "a 1.5B model, straight out of 2019".

import { GAMES, MAZE_SIZES, mazeId, robotBoard } from './games.js';

export const PER_GAME = 100;
export const MAX_TOTAL = PER_GAME * GAMES.length;

/**
 * The ladder, lowest first: {at, size, label, year, name, line}. `at` is the
 * total it takes, `size` the parameter count its makers published. The first
 * rungs take a game or two, a first go at all eight ends in the middle, and the
 * top is close to level with the best robot everywhere: a perfect total needs
 * near-perfect runs in every game, and nobody should have to play for that.
 */
export const LADDER = [
  { at: 0, size: 0, label: 'Untrained', from: 'fresh out of the box', line: 'Random weights. Every move is a guess.' },
  // LeCun et al. 1998, section II.B: 60,000 trainable parameters. http://vision.stanford.edu/cs598_spring07/papers/Lecun98.pdf
  { at: 10, size: 60e3, label: '60K', year: 1998, name: 'LeNet-5', line: 'Reads handwritten digits. That is all.' },
  // "60 million parameters and 650,000 neurons". https://papers.nips.cc/paper_files/paper/2012/hash/c399862d3b9d6b76c8436e924a68c45b-Abstract.html
  { at: 60, size: 60e6, label: '60M', year: 2012, name: 'AlexNet', line: 'Knows a cat when it sees one.' },
  // Released June 2018 (https://openai.com/index/language-unsupervised/); the GPT-2 paper's table 2 gives its size, 117M:
  // https://cdn.openai.com/better-language-models/language_models_are_unsupervised_multitask_learners.pdf
  { at: 110, size: 117e6, label: '117M', year: 2018, name: 'GPT-1', line: 'Starts sentences well. Endings are harder.' },
  // Held back for most of 2019 over misuse worries. https://openai.com/index/gpt-2-1-5b-release/
  { at: 180, size: 1.5e9, label: '1.5B', year: 2019, name: 'GPT-2', line: 'Once thought too risky to release.' },
  // https://arxiv.org/abs/2005.14165
  { at: 320, size: 175e9, label: '175B', year: 2020, name: 'GPT-3', line: 'Show it two examples and it gets the idea.' },
  // https://arxiv.org/abs/2204.02311
  { at: 480, size: 540e9, label: '540B', year: 2022, name: 'PaLM', line: 'Can explain a joke. Working on telling one.' },
  // https://arxiv.org/abs/2412.19437
  { at: 600, size: 671e9, label: '671B', year: 2024, name: 'DeepSeek-V3', line: 'Learned a lot on a small budget.' },
  // https://huggingface.co/moonshotai/Kimi-K3
  { at: 700, size: 2.8e12, label: '2.8T', year: 2026, name: 'Kimi K3', line: 'As new as it gets. Enjoy it while it lasts.' },
  // Not a model any more: a brain has an estimated 100 trillion synapses.
  // https://bri.ucla.edu/brain-fact/billions-of-neurons-trillions-of-synapses/
  { at: 760, size: 100e12, label: 'Human', human: true, from: 'about 100T connections, no GPU', line: 'Yes. You are smarter than a robot.' },
];

/** The title for a total, and the one after it (null at the top). */
export const titleAt = (total) => LADDER.findLast((t) => total >= t.at) ?? LADDER[0];
export const nextTitle = (total) => LADDER.find((t) => t.at > total) ?? null;

/** "a 1.5B model", "an untrained model", "human": what comes after "You are". */
export const titleWords = (t) => (t.human ? 'human' : t.size ? `a ${t.label} model` : 'an untrained model');
/** "straight out of 2019" */
export const titleFrom = (t) => t.from ?? `straight out of ${t.year}`;

/** The robot to beat on a board: the best one that isn't a person or handed the answer. */
export const topRobot = (board) => board.find((b) => !b.human && !/^Oracle/.test(b.name)) ?? null;

const clamp = (p) => Math.max(0, Math.min(PER_GAME, Math.floor(p))) || 0;

/** Points for a score on a board. Rounded down, so 100 always means level with the best robot. */
export function pointsFor(board, score) {
  const top = topRobot(board)?.value ?? 0;
  const low = board.find((b) => /^Random/.test(b.name))?.value ?? 0;
  if (!(top > low)) return 0;
  return score >= top ? PER_GAME : clamp((PER_GAME * (score - low)) / (top - low));
}

/** Where a game's best scores are saved (one per maze size or target size), as [storage key, task]. */
export function scoreKeys(g) {
  if (g.task) return [[`play:${g.id}`, g.id]];
  const ids = g.maze ? MAZE_SIZES.map(mazeId) : g.variants?.map(([id]) => id) ?? [g.id];
  return ids.map((id) => [id, id]);
}

/**
 * Where you stand: {games: [{id, name, points}], played, total, title, next}.
 * `points` is null for a game you haven't played. Only today's games count.
 */
export function scoreSheet(getBest, policies = {}) {
  const games = GAMES.map((g) => {
    const got = scoreKeys(g).flatMap(([key, taskId]) => {
      const score = getBest(key)?.score;
      if (!Number.isFinite(score)) return [];
      return [g.points ? clamp(g.points(score)) : pointsFor(robotBoard(taskId, policies), score)];
    });
    return { id: g.id, name: g.name, points: got.length ? Math.max(...got) : null };
  });
  const total = games.reduce((sum, g) => sum + (g.points ?? 0), 0);
  return { games, played: games.filter((g) => g.points !== null).length, total, title: titleAt(total), next: nextTitle(total) };
}

/** The game to play after `id`: the next one you haven't played, then the one with the most points left. Null when there's nothing left to win elsewhere. */
export function nextGame(sheet, id) {
  const i = sheet.games.findIndex((g) => g.id === id);
  const others = [...sheet.games.slice(i + 1), ...sheet.games.slice(0, Math.max(0, i))];
  const left = others.filter((g) => (g.points ?? 0) < PER_GAME);
  return left.find((g) => g.points === null) ?? left.reduce((a, b) => (a && a.points <= b.points ? a : b), null);
}

/** One square per game, in menu order: no names or scores given away. */
const square = (p) => (p >= 80 ? '🟩' : p >= 40 ? '🟨' : p > 0 ? '🟧' : '⬛');

export const shareText = ({ title, total, games }) =>
  `I'm ${titleWords(title)}, ${titleFrom(title)}. ${total}/${MAX_TOTAL}\n${games.map((g) => square(g.points)).join('')}`;
