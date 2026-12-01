// Daily challenge: one benchmark per day with the same random seed for
// everyone, so every player starts from the identical initial state and
// scores are directly comparable. Days follow the player's local date.

import { Rng } from '../core/rng.js';

export const EPOCH = '2026-12-01'; // daily #1

// Tasks where doing nothing can't score well and a person can make progress.
// (cartpole-balance and ball-in-cup are left out: standing still already
// scores high there.) The order is shuffled once with a fixed seed so the
// schedule doesn't follow the suites, and each task comes up once per cycle.
// Seed 5610 was picked so the first week alternates suites and stays gentle.
const POOL = [
  'reach-v3', 'button-press-topdown-v3', 'drawer-open-v3', 'drawer-close-v3', 'door-open-v3', 'window-open-v3',
  'push-v3', 'pick-place-v3', 'faucet-open-v3', 'coffee-push-v3', 'basketball-v3', 'peg-insert-side-v3',
  'sweep-into-v3', 'plate-slide-v3', 'lever-pull-v3', 'handle-press-v3', 'hammer-v3', 'assembly-v3',
  'soccer-v3', 'dial-turn-v3', 'shelf-place-v3',
  'cartpole-swingup', 'pendulum-swingup', 'point_mass-easy', 'reacher-easy', 'reacher-hard', 'finger-spin',
  'finger-turn-easy', 'acrobot-swingup', 'cheetah-run', 'walker-stand', 'walker-walk', 'walker-run',
  'hopper-stand', 'hopper-hop', 'humanoid-stand',
];

const SCHEDULE = (() => {
  const a = POOL.slice();
  const rng = new Rng(5610);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
})();

/** Local calendar date as YYYY-MM-DD. */
export function dateKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const dayIndex = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  const [y0, m0, d0] = EPOCH.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y0, m0 - 1, d0)) / 86400000);
};

/** FNV-1a: a stable 32-bit seed from the date string. */
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** {key, n, taskId, seed} for a date (default today). */
export function daily(key = dateKey()) {
  const i = Math.max(0, dayIndex(key));
  return { key, n: i + 1, taskId: SCHEDULE[i % SCHEDULE.length], seed: hash(`daily:${key}`) };
}

/** The day before a YYYY-MM-DD key. */
export function prevKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d - 1));
}

/** Milliseconds until the next local midnight. */
export function msUntilTomorrow(now = new Date()) {
  const t = new Date(now);
  t.setHours(24, 0, 0, 0);
  return t - now;
}

/**
 * The copyable result line, e.g.
 *   Smarter than a Robot? Daily #3 · Walker Walk
 *   🧑 612 vs 🤖 341 (SAC @ 100K) · I win 🏆
 *   ▰▰▰▰▰▰▱▱▱▱ · 3 tries
 */
export function shareText({ n, taskName, suite, best, opponent, tries, url }) {
  const lines = [`Smarter than a Robot? Daily #${n} · ${taskName}`];
  if (suite === 'dmc') {
    const s = Math.round(best.score);
    const bot = opponent ? Math.round(opponent.value) : null;
    const verdict = bot === null ? '' : s > bot ? ' · I win 🏆' : ' · robot wins 🤖';
    lines.push(bot === null ? `🧑 ${s} / 1000` : `🧑 ${s} vs 🤖 ${bot} (${opponent.name})${verdict}`);
    const filled = Math.max(0, Math.min(10, Math.round(s / 100)));
    lines.push(`${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)} · ${tries} ${tries === 1 ? 'try' : 'tries'}`);
  } else {
    lines.push(best.success
      ? `🧑 solved in ${best.successStep} steps${opponent?.expertSteps ? ` · scripted expert: ${opponent.expertSteps}` : ''} ✅`
      : '🧑 not solved yet ❌');
    lines.push(`${tries} ${tries === 1 ? 'try' : 'tries'}`);
  }
  if (url) lines.push(url);
  return lines.join('\n');
}
