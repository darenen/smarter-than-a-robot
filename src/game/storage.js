// Per-browser progress (best scores, replays, settings). Everything is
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
  cache.settings ??= {};
  cache.daily ??= {};
  cache.runs ??= {};
  cache.history ??= {};
  return cache;
}

// Another tab saved something: read it again, or this tab's next save would undo it.
globalThis.addEventListener?.('storage', (e) => { if (e.key === KEY || e.key === null) cache = null; });

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    // Out of space? Recorded runs are the big part: drop them, keep the rest.
    if (Object.keys(cache.runs ?? {}).length) {
      cache.runs = {};
      save();
    }
  }
}

function f32ToB64(arr) {
  const bytes = new Uint8Array(Float32Array.from(arr).buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function b64ToF32(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

// Longest run kept as a replay, in stored numbers (steps x inputs): about
// 1 MB of storage. No-time-limit runs can go on far longer than an episode.
const MAX_TAPE = 200000;

/** Your best run's inputs, for replaying: {seed, speed, n, actions, score, success, successStep, endless, level}. */
export function getRun(taskId) {
  const r = load().runs[taskId];
  if (!r) return null;
  try {
    return { ...r, actions: b64ToF32(r.actions) };
  } catch {
    return null;
  }
}

export const getBest = (taskId) => load().bests[taskId] ?? null;

// Your last scores on each task, oldest first, so a result can show how you're getting on.
const HISTORY = 30;
export const getHistory = (taskId) => load().history[taskId] ?? [];

/** Record a result; returns true if it is a new personal best. */
export function recordResult(taskId, run) {
  const { tape, nInputs, trail, ...r } = run; // trail: a maze run's path, only drawn on its result
  const s = load();
  const prev = s.bests[taskId];
  let better;
  if (r.suite !== 'metaworld') better = !prev || r.score > prev.score;
  else better = r.success && (!prev?.success || r.successStep < prev.successStep);
  if (!prev && !better) s.bests[taskId] = { ...r, attempts: 1, date: Date.now() };
  else if (better) s.bests[taskId] = { ...r, attempts: (prev?.attempts ?? 0) + 1, date: Date.now() };
  else s.bests[taskId].attempts = (prev.attempts ?? 0) + 1;
  if (r.suite !== 'metaworld' && Number.isFinite(r.score)) s.history[taskId] = [...(s.history[taskId] ?? []), Math.round(r.score * 10) / 10].slice(-HISTORY);
  if ((better || (!prev && !s.runs[taskId])) && tape?.length && nInputs) {
    if (tape.length <= MAX_TAPE) s.runs[taskId] = { seed: r.seed, speed: r.speed, n: nInputs, actions: f32ToB64(tape), score: r.score, success: r.success, successStep: r.successStep, endless: !!r.endless, level: r.level ?? 'hard' };
    else if (better) delete s.runs[taskId]; // too long to keep; don't leave an older, worse run as "your best"
  }
  save();
  return better;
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
  if (r.suite !== 'metaworld') better = !prev || r.score > prev.best.score;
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
