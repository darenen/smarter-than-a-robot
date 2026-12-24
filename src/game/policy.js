// Runs the SAC actors trained for this site (tools/train_sac.py).
// Deterministic action = tanh(mu(relu(relu(W1 x + b1) W2 + b2))).
import { remember } from '../core/remember.js';

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function halfToFloat(h) {
  const s = (h & 0x8000) >> 15, e = (h & 0x7c00) >> 10, f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : (s ? -1 : 1) * Infinity;
  return (s ? -1 : 1) * 2 ** (e - 15) * (1 + f / 1024);
}

function decodeF16(b64) {
  const bytes = b64ToBytes(b64);
  const view = new DataView(bytes.buffer);
  const n = bytes.length / 2;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = halfToFloat(view.getUint16(i * 2, true));
  return out;
}

export class MlpPolicy {
  constructor(ckpt) {
    this.step = ckpt.step;
    this.evalReturn = ckpt.eval_return;
    this.layers = ckpt.layers.map((l) => ({ out: l.shape[0], in: l.shape[1], w: decodeF16(l.w), b: decodeF16(l.b) }));
  }

  act(obs) {
    let x = Float32Array.from(obs);
    this.layers.forEach((L, li) => {
      const y = new Float32Array(L.out);
      for (let o = 0; o < L.out; o++) {
        let s = L.b[o];
        const row = o * L.in;
        for (let i = 0; i < L.in; i++) s += L.w[row + i] * x[i];
        y[o] = li < this.layers.length - 1 ? Math.max(0, s) : Math.tanh(s);
      }
      x = y;
    });
    return Array.from(x);
  }
}

const cache = new Map();
const BASE = import.meta.env?.BASE_URL ?? './';

/** Index of trained policies: { taskId: [{step, eval_return}] } (or {} if none). */
let indexPromise = null;
export function policyIndex() {
  indexPromise ??= fetch(`${BASE}policies/index.json`).then((r) => (r.ok ? r.json() : {})).catch(() => { indexPromise = null; return {}; });
  return indexPromise;
}

/** Load one checkpoint for a task. */
export async function loadPolicy(taskId, step) {
  const data = await remember(cache, taskId, () => fetch(`${BASE}policies/${taskId}.json`).then((r) => r.json()));
  const ck = data.checkpoints.find((c) => c.step === step) ?? data.checkpoints.at(-1);
  return new MlpPolicy(ck);
}
