// Train mode's picture tricks: the ones robots that learn from pictures train
// with, so they don't get hung up on where things are or what colour they are.
//
// They are nine of the ten in "Reinforcement Learning with Augmented Data"
// (RAD, Laskin et al. 2020, https://arxiv.org/abs/2004.14990), at its sizes
// where it gives them; the tenth, random convolution, is left out. As there,
// only the picture changes: the game and the controls don't. Rotate is only
// ever upside down here, because a quarter turn doesn't fit a wide screen.

const pct = (v) => `${(100 * v).toFixed(2)}%`;
/** A black or coloured patch: {x, y, w, h} as fractions of the picture. RAD's is 4 to 24 pixels of 84 a side; these are the bigger half of those. */
const patch = (rng, color) => {
  const w = rng.uniform(14 / 84, 24 / 84), h = rng.uniform(14 / 84, 24 / 84);
  return { cut: { x: rng.uniform(0.15, 0.85 - w), y: rng.uniform(0.15, 0.85 - h), w, h, color } };
};

/**
 * `look(rng)` draws one version: {transform, filter, clip} are CSS for the
 * picture, {cut} a patch over it. `once`: there's nothing to draw again.
 */
export const AUGMENTS = [
  // the picture is 100 pixels wide and the robot gets a random 84 of them
  { id: 'crop', name: 'Random crop', look: (rng) => { const z = 100 / 84, m = (z - 1) / 2; return { transform: `translate(${pct(rng.uniform(-m, m))}, ${pct(rng.uniform(-m, m))}) scale(${z.toFixed(4)})` }; } },
  // the picture somewhere in a bigger, empty one: 100 pixels in 108
  { id: 'translate', name: 'Random shift', look: (rng) => { const z = 100 / 108, m = (1 - z) / 2; return { transform: `translate(${pct(rng.uniform(-m, m))}, ${pct(rng.uniform(-m, m))}) scale(${z.toFixed(4)})` }; } },
  // a crop that isn't blown up: the rest is blacked out
  { id: 'window', name: 'Random window', look: (rng) => { const x = rng.uniform(0, 16 / 100), y = rng.uniform(0, 16 / 100); return { clip: `inset(${pct(y)} ${pct(0.16 - x)} ${pct(0.16 - y)} ${pct(x)})` }; } },
  { id: 'cutout', name: 'Cutout', look: (rng) => patch(rng, '#000') },
  { id: 'cutout-color', name: 'Colour cutout', look: (rng) => patch(rng, `rgb(${[0, 1, 2].map(() => Math.floor(rng.uniform(0, 256))).join(',')})`) },
  { id: 'jitter', name: 'Colour jitter', color: true, look: (rng) => ({ filter: `hue-rotate(${Math.round(rng.uniform(40, 320))}deg) saturate(${rng.uniform(0.6, 1.8).toFixed(2)}) brightness(${rng.uniform(0.8, 1.25).toFixed(2)})` }) },
  { id: 'gray', name: 'Grayscale', color: true, once: true, look: () => ({ filter: 'grayscale(1)' }) },
  { id: 'flip', name: 'Flip', once: true, look: () => ({ transform: 'scaleX(-1)' }) },
  { id: 'rotate', name: 'Rotate', once: true, look: () => ({ transform: 'rotate(180deg)' }) },
];

/** Every trick once in a random order, then again in another, never the same one twice running. */
export function dealer(rng, list = AUGMENTS) {
  let deck = [], last = null;
  return () => {
    if (!deck.length) {
      deck = [...list];
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(rng.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      if (deck[deck.length - 1] === last) deck.reverse();
    }
    return (last = deck.pop());
  };
}

const BEAT = 2000; // ms between two draws of the same trick
const HOLD = 3; // draws before the next trick

/**
 * Start changing `canvas`. `tag`: the element that names the trick. `waiting()`:
 * true while the clock is stopped, when the picture stays as it is. `square`: the
 * picture is a square in the middle of the canvas (the maze). `still`: don't
 * redraw a trick while it's on, for people who asked for less motion.
 * Returns a function that puts the canvas back.
 */
export function augment(canvas, { rng, tag, waiting, square = false, still = false, list = AUGMENTS }) {
  const deal = dealer(rng, list), cover = document.createElement('div');
  cover.className = 'aug-cut';
  canvas.after(cover);
  let trick = null, n = 0;
  const show = () => {
    const { transform = '', filter = '', clip = '', cut = null } = trick.look(rng);
    Object.assign(canvas.style, { transform, filter, clipPath: clip });
    cover.hidden = !cut;
    if (!cut) return;
    const box = { x: canvas.offsetLeft, y: canvas.offsetTop, w: canvas.offsetWidth, h: canvas.offsetHeight };
    if (square) {
      const s = Math.min(box.w, box.h);
      Object.assign(box, { x: box.x + (box.w - s) / 2, y: box.y + (box.h - s) / 2, w: s, h: s });
    }
    Object.assign(cover.style, { left: `${box.x + cut.x * box.w}px`, top: `${box.y + cut.y * box.h}px`, width: `${cut.w * box.w}px`, height: `${cut.h * box.h}px`, background: cut.color });
  };
  const next = () => {
    trick = deal();
    n = 0;
    tag.textContent = trick.name;
    show();
  };
  next();
  const timer = setInterval(() => {
    if (waiting()) return;
    if (++n >= HOLD) next();
    else if (!trick.once && !still) show();
  }, BEAT);
  return () => {
    clearInterval(timer);
    cover.remove();
    Object.assign(canvas.style, { transform: '', filter: '', clipPath: '' });
  };
}
