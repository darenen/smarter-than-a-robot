// Tiny synthesized game sounds (no audio files). Muted state persists.
import { getSetting, setSetting } from '../game/storage.js';

let ctx = null;
let muted = getSetting('muted', false);

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, start, dur, { type = 'square', gain = 0.06, slide = 0 } = {}) {
  const a = ac();
  if (!a || muted) return;
  const t0 = a.currentTime + start;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

export const sfx = {
  tick: () => tone(660, 0, 0.12),
  go: () => { tone(880, 0, 0.12); tone(1320, 0.1, 0.3); },
  solved: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.07, 0.25, { type: 'triangle', gain: 0.08 })),
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.3, { type: 'triangle', gain: 0.09 })),
  lose: () => { tone(220, 0, 0.35, { type: 'sawtooth', gain: 0.05, slide: -80 }); tone(160, 0.3, 0.6, { type: 'sawtooth', gain: 0.05, slide: -90 }); },
  /** The n-th hundred points: higher each time. */
  points: (n) => { const f = 440 * 2 ** (Math.min(n, 12) / 12); tone(f, 0, 0.08); tone(f * 1.5, 0.07, 0.16); },
  drop: () => tone(330, 0, 0.18, { slide: -160 }),
  click: () => tone(1200, 0, 0.04, { type: 'sine', gain: 0.04 }),
  get muted() { return muted; },
  toggle() {
    muted = !muted;
    setSetting('muted', muted);
    return muted;
  },
};
