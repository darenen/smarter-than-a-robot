// The online leaderboard's window, opened from the home screen's links.
// Class names start with "lb-" (total.css).

import * as LB from '../game/leaderboard.js';
import { titleAt } from '../game/rating.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** `failed`: you just came back from GitHub without being signed in. */
export function openBoard($app, sheet, { asDialog, failed = false }) {
  const back = document.activeElement;
  $app.insertAdjacentHTML('beforeend', `<div class="modal tt-card" tabindex="-1"><div class="sheet lb">
    <h2>Leaderboard</h2>
    <div class="lb-rows" tabindex="0" aria-live="polite"></div>
    <div class="lb-me"></div>
    <button class="btn ghost" data-close>Close</button>
  </div></div>`);
  const box = $app.lastElementChild, list = box.querySelector('.lb-rows'), foot = box.querySelector('.lb-me');
  asDialog(box);

  const showRows = async () => {
    list.innerHTML = '<p class="muted">Loading…</p>';
    await LB.send(sheet); // your row first, then the list
    let rows;
    try { rows = await LB.topRows(); } catch { /* down, or over its daily limit */ }
    if (!box.isConnected) return;
    if (LB.myName() !== shown) showMe(); // the server said your day is over
    if (!rows) { list.innerHTML = '<p class="muted">Can\'t reach the leaderboard right now.</p>'; return; }
    const me = LB.myName();
    list.innerHTML = (rows.length ? rows.map((r) => `<div class="hs-row${r.you ? ' you' : ''}"><span>${r.rank}</span><span>${esc(r.name)}</span><span>${esc(titleAt(r.points).label)}</span><b>${r.points}</b></div>`).join('') : '<p class="muted">Nobody yet.</p>')
      + (me && !rows.some((r) => r.you) ? `<p class="muted">${sheet.played ? `You have ${sheet.total}. Not in the top 50 yet.` : 'Play a game to get on the list.'}</p>` : '');
    list.querySelector('.you')?.scrollIntoView({ block: 'nearest' });
  };

  let shown; // whose name is up
  const showMe = (say = '') => {
    const me = shown = LB.myName();
    foot.innerHTML = `${say ? `<p>${say}</p>` : ''}${me
      ? `<p>You are <b class="you">${esc(me)}</b></p><p class="small"><button class="linkish" data-out>Sign out</button> <button class="linkish" data-remove>Remove me</button></p>`
      : '<button class="btn" data-in>Sign in with GitHub</button><p class="small muted">Shows your GitHub username and points. Nothing else is kept.</p>'}`;
  };

  const close = () => { box.remove(); back?.focus?.({ preventScroll: true }); };
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (e.target === box || b?.matches('[data-close]')) close();
    else if (b?.matches('[data-in]')) { b.disabled = true; b.textContent = 'Off to GitHub…'; LB.signIn(); }
    else if (b?.matches('[data-out]')) { LB.signOut(); showMe(); showRows(); box.focus(); }
    else if (b?.matches('[data-sure]')) {
      b.disabled = true;
      const ok = await LB.removeMe();
      if (!box.isConnected) return;
      showMe(ok ? 'You are off the list.' : "That didn't work. Try again in a minute.");
      if (ok) showRows();
      box.focus();
    } else if (b?.matches('[data-remove]')) { b.dataset.sure = ''; b.textContent = 'Sure? Remove me'; }
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  showMe(failed ? "Signing in didn't work. Try again." : '');
  showRows();
  box.querySelector('[data-close]').focus();
}
