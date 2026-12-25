// BigFish, from Procgen (OpenAI, MIT), hard mode: ported from bigfish.cpp.
import { ProcgenGame, moveOf, drawEntities, STEPS_PER_SECOND } from './procgen.js';

export const FISH = 2, QUOTA = 30;
const MIN_R = 0.25, MAX_R = 2, START_R = 0.5;
/** Width / height of the three fish pictures: a fish's shape is its picture's. */
const ASPECT = [78 / 46, 112 / 88, 108 / 58];

export class BigFish extends ProcgenGame {
  constructor(rng) {
    super(rng, { size: 20, timeout: 6000 });
    this.eaten = 0;
    this.grown = (MAX_R - START_R) / QUOTA;
    this.agent.rx = this.agent.ry = START_R;
    this.agent.y = this.agent.py = 1 + START_R;
  }
  touchAgent(e) {
    if (e.type !== FISH) return;
    if (e.rx > this.agent.rx) { this.done = true; return; }
    this.reward += 1;
    e.gone = true;
    this.agent.rx += this.grown;
    this.agent.ry += this.grown;
    this.eaten++;
    this.events.push('points');
  }
  play(action) {
    super.play(action);
    if (this.randn(10) === 1) {
      const r = (MAX_R - MIN_R) * this.rng.random() ** 1.4 + MIN_R;
      const y = this.rng.random() * (this.size - 2 * r);
      const right = this.rng.random() < 0.5;
      const v = (0.15 + this.rng.random() * 0.25) * (right ? 1 : -1);
      const e = this.add(right ? -r : this.size + r, y, v, 0, r, FISH);
      e.theme = this.randn(3);
      e.ry = r / ASPECT[e.theme];
      e.flipped = !right;
    }
    if (this.eaten >= QUOTA) { this.done = this.won = true; this.reward += 10; }
    if (this.moveX) this.agent.flipped = this.moveX < 0;
  }
}

export default {
  fps: STEPS_PER_SECOND,
  aspect: 1,
  art: 'bigfish',
  create: (rng) => new BigFish(rng),
  act: ([x, y]) => moveOf(x, y),
  status: (s) => `${s.eaten} of ${QUOTA} fish`,
  ending: (s) => (s.won ? 'Biggest fish!' : s.t >= s.limit ? 'Time' : 'Eaten!'),
  /** No clock: it runs for up to 6000 steps, and nobody lasts that long. */
  untimed: true,
  draw(g, s, view) {
    const { w, art } = view;
    art.draw(g, 'water', 0, 0, w, w);
    g.fillStyle = 'rgba(0,10,40,0.45)'; // darker than the original, so the fish stand out
    g.fillRect(0, 0, w, w);
    drawEntities(g, s, view, (e) => (e === s.agent ? 'you' : `fish${e.theme}`));
  },
};
