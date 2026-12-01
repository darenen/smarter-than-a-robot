// Per-browser progress (best scores, show stats, settings). Everything is
// wrapped so private windows / blocked storage just behave like a fresh visit.

const KEY = 'smarter-than-a-robot:v1';
let cache = null;

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(KEY)) ?? {};
  } catch {
    cache = {};
  }
  cache.bests ??= {};
  cache.show ??= { played: 0, bestWinnings: 0, wins: 0 };
  cache.settings ??= {};
  cache.daily ??= {};
  return cache;
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* storage unavailable */
  }
}

export const getBest = (taskId) => load().bests[taskId] ?? null;

/** Record a result; returns true if it is a new personal best. */
export function recordResult(taskId, r) {
  const s = load();
  const prev = s.bests[taskId];
  let better;
  if (r.suite === 'dmc') better = !prev || r.score > prev.score;
  else better = r.success && (!prev?.success || r.successStep < prev.successStep);
  if (!prev && !better) s.bests[taskId] = { ...r, attempts: 1, date: Date.now() };
  else if (better) s.bests[taskId] = { ...r, attempts: (prev?.attempts ?? 0) + 1, date: Date.now() };
  else s.bests[taskId].attempts = (prev.attempts ?? 0) + 1;
  save();
  return better;
}

export const showStats = () => load().show;
export function recordShow(winnings, won) {
  const s = load();
  s.show.played++;
  if (won) s.show.wins++;
  s.show.bestWinnings = Math.max(s.show.bestWinnings, winnings);
  save();
}

export const getSetting = (k, d) => load().settings[k] ?? d;
export function setSetting(k, v) {
  load().settings[k] = v;
  save();
}

// Daily challenge: {[YYYY-MM-DD]: {tries, best}}
export const getDaily = (key) => load().daily[key] ?? null;

/** Record a daily attempt; returns true if it beat today's best. */
export function recordDaily(key, r) {
  const s = load();
  const prev = s.daily[key];
  const keep = { suite: r.suite, score: r.score, success: r.success, successStep: r.successStep };
  let better;
  if (r.suite === 'dmc') better = !prev || r.score > prev.best.score;
  else better = !prev || (r.success && (!prev.best.success || r.successStep < prev.best.successStep));
  s.daily[key] = { tries: (prev?.tries ?? 0) + 1, best: better ? keep : prev.best };
  save();
  return better && !!prev;
}

/** Consecutive days played, ending today or yesterday. */
export function dailyStreak(todayKey, prevKey) {
  const d = load().daily;
  let n = 0;
  let k = d[todayKey] ? todayKey : prevKey(todayKey);
  while (d[k]) {
    n++;
    k = prevKey(k);
  }
  return n;
}
