// The picture for src/game/rating.js: your total and title on the home
// screen, on a result, on the score card, and the big moment when the title
// changes. Class names start with "tt-" (total.css).

import './total.css';
import { LADDER, MAX_TOTAL, PER_GAME, titleWords, titleFrom } from '../game/rating.js';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** "1.5B model", or a rung that isn't a model size: "Untrained", "Human". */
const rung = (t) => (t.year ? `${t.label} model` : t.label);

/** "62", or a gold star at 100. */
export const pointsHTML = (p) => (p >= PER_GAME ? '<i class="top">★ 100</i>' : `<i>${p}</i>`);

/** The home screen's one line, answering the title above it: opens the score card. Before your first game, what you're in for. */
export const homeLine = (sheet) => (sheet.played
  ? `<button class="tt-home" id="total" aria-haspopup="dialog">You are ${titleWords(sheet.title)} <u>${sheet.total}/${MAX_TOTAL}</u></button>`
  : '<p class="tt-home">Six real robot benchmarks.</p>');

/** "94 more to 175B" */
const toNext = ({ total, next }) => (next ? `<b>${next.at - total}</b> more to <b>${next.label}</b>` : 'Top of the ladder');

/**
 * Under a result: the total with what this run added, and how far the next
 * title is. The bar runs from this title to the next one. `before` is the
 * total from before the run.
 */
export function resultTotal(sheet, before, fresh) {
  const { total, title, next } = sheet;
  const pct = (v) => (next ? Math.max(0, Math.min(1, (v - title.at) / (next.at - title.at))) * 100 : 100);
  const from = pct(before), gain = total - before;
  return `<div class="tt-sum">
    <div class="tt-line"><b class="you">${rung(title)}</b><b>${gain > 0 ? `<span class="tt-gain">+${gain}</span> ` : ''}${total}/${MAX_TOTAL}</b></div>
    <div class="bar you"><i style="width:${from}%"></i>${gain > 0 ? `<i class="tt-new${fresh ? ' run' : ''}" style="left:${from}%;width:${pct(total) - from}%"></i>` : ''}</div>
    <div class="tt-line muted"><span>${titleFrom(title)}</span><span>${next ? toNext(sheet) : ''}</span></div>
  </div>`;
}

/**
 * A new title: the sizes race up the ladder and stop on yours. Any key press
 * on the button, click or Esc moves on. Resolves then; never, if you leave the page.
 */
export function showTitle(title, { setScreen, sfx, touch }) {
  const words = title.human ? ['You are', ''] : ['You are a', 'model'];
  setScreen(`<div class="modal tt-reveal"><div>
    <h2 aria-label="You are ${titleWords(title)}"><span>${words[0]}</span> <b class="tt-big" style="--n:${title.label.length}">${title.label}</b> <span>${words[1]}</span></h2>
    <p class="tt-from">${titleFrom(title)}</p>
    <p class="muted">${title.name ? `${title.name}. ` : ''}${title.line}</p>
    <button class="btn big">${touch ? 'Tap to go on' : 'Press Enter'}</button>
  </div></div>`);
  const box = document.querySelector('.tt-reveal'), big = box.querySelector('.tt-big');
  const steps = still() ? [] : LADDER.slice(1, LADDER.indexOf(title)).map((t) => t.label);
  const opened = performance.now();
  let n = 0;
  const race = () => {
    if (!box.isConnected) return;
    if (n < steps.length) {
      big.textContent = steps[n++];
      sfx.points(n);
      setTimeout(race, 150);
      return;
    }
    big.textContent = title.label;
    box.classList.add('done');
    sfx.win();
  };
  race();
  return new Promise((resolve) => {
    const on = () => {
      if (performance.now() - opened < 500) return; // still mashing keys from the game
      resolve();
    };
    box.addEventListener('click', on);
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') on(); });
  });
}

/** All six games with their points. `share(button)` copies the result. */
export function openScoreCard($app, sheet, { asDialog, share }) {
  const { title, total, games } = sheet;
  const back = document.activeElement;
  $app.insertAdjacentHTML('beforeend', `<div class="modal tt-card" tabindex="-1"><div class="sheet">
    <div class="muted">You are${title.year ? ' a' : ''}</div>
    <h2>${rung(title)}</h2>
    <p>${titleFrom(title)}<br><span class="muted">${title.name ? `${title.name}. ` : ''}${title.line}</span></p>
    <div class="tt-rows">${games.map((g) => `<div class="tt-row"><span>${g.name}</span><div class="bar you"><i style="width:${g.points ?? 0}%"></i></div>${g.points === null ? '<b class="muted">–</b>' : `<b>${pointsHTML(g.points)}</b>`}</div>`).join('')}
      <div class="tt-row tt-all"><span>Total</span><span>${toNext(sheet)}</span><b>${total}</b></div></div>
    <div class="row"><button class="btn" data-copy>Copy result</button><button class="btn ghost" data-close>Close</button></div>
  </div></div>`);
  const box = $app.lastElementChild;
  asDialog(box);
  const close = () => { box.remove(); back?.focus?.({ preventScroll: true }); };
  box.addEventListener('click', (e) => {
    if (e.target === box || e.target.closest('[data-close]')) close();
    else if (e.target.closest('[data-copy]')) share(e.target);
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  box.querySelector('[data-copy]').focus();
}
