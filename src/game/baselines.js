// Robot reference data: published learning curves (mean over 3 seeds),
// random-policy scores and Meta-World scripted-expert stats.

import data from '../data/baselines.json' with { type: 'json' };

export const METHODS = {
  tdmpc2: { name: 'TD-MPC2', year: 2024, kind: 'model-based', blurb: 'Learns a world model and plans with it. Current state of the art on these suites.' },
  dreamerv3: { name: 'DreamerV3', year: 2023, kind: 'world model', blurb: 'Learns to imagine the future and trains its policy inside its own dreams.' },
  sac: { name: 'SAC', year: 2018, kind: 'model-free', blurb: 'Soft Actor-Critic: the classic, no-frills deep RL workhorse.' },
  tdmpc: { name: 'TD-MPC', year: 2022, kind: 'model-based', blurb: 'The original TD-MPC: model predictive control with a learned latent model.' },
};
export const METHOD_IDS = Object.keys(METHODS);
// SAC agents trained for this site (tools/train_sac.py). They have no
// published curve, so they are not in METHOD_IDS; their checkpoints are
// scored in this exact port (public/policies/index.json).
METHODS['sac-here'] = { name: 'SAC (trained here)', year: 2026, kind: 'model-free', blurb: 'SAC trained for this site on a laptop CPU and scored in this browser port.' };
export const SOURCE_URL = data.source;

export const info = (taskId) => data.tasks[taskId];
export const curve = (taskId, method) => data.tasks[taskId]?.curves?.[method] ?? null;
export const randomScore = (taskId) => data.tasks[taskId]?.random ?? 0;
export const expert = (taskId) => data.tasks[taskId]?.expert ?? null;
export const hasCurves = (taskId) => Object.keys(data.tasks[taskId]?.curves ?? {}).length > 0;

/** Linearly interpolated value of a method's curve at `step`. */
export function scoreAt(taskId, method, step) {
  const c = curve(taskId, method);
  if (!c) return null;
  if (step <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    if (c[i][0] >= step) {
      const [s0, v0] = c[i - 1], [s1, v1] = c[i];
      return v0 + ((step - s0) / (s1 - s0)) * (v1 - v0);
    }
  }
  return c[c.length - 1][1];
}

export const maxStep = (taskId, method) => {
  const c = curve(taskId, method);
  return c ? c[c.length - 1][0] : 0;
};

/** First training step at which the method's curve reaches `value` (interpolated), or null. */
export function stepsToReach(taskId, method, value) {
  const c = curve(taskId, method);
  if (!c) return null;
  if (c[0][1] >= value) return 0;
  for (let i = 1; i < c.length; i++) {
    if (c[i][1] >= value) {
      const [s0, v0] = c[i - 1], [s1, v1] = c[i];
      return Math.round(s0 + ((value - v0) / (v1 - v0)) * (s1 - s0));
    }
  }
  return null;
}

/** Best final score among methods: {method, value}. */
export function best(taskId) {
  let out = null;
  for (const m of METHOD_IDS) {
    const c = curve(taskId, m);
    if (!c) continue;
    const v = Math.max(...c.map((p) => p[1]));
    if (!out || v > out.value) out = { method: m, value: v };
  }
  return out;
}

export function fmtSteps(n) {
  if (n === null || n === undefined) return 'never';
  if (n === 0) return '0';
  if (n >= 1e6) return `${+(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

/**
 * "Robot-equivalent" summary for a human DMC score: for each method, how
 * many training steps it needed to first reach that score.
 */
export function equivalents(taskId, score) {
  return METHOD_IDS.filter((m) => curve(taskId, m)).map((m) => ({
    method: m,
    steps: stepsToReach(taskId, m, score),
    final: curve(taskId, m).at(-1)[1],
  }));
}
