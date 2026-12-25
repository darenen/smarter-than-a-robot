import './style.css';
import { TASKS, taskById, anyTaskById, createEnv, setupScene } from './envs/registry.js';
import { mazeTaskById } from './envs/maze/maze.js';
import { MW_CONTROLS } from './envs/metaworld/controls.js';
import { MjRenderer } from './render/renderer.js';
import { trailMarks } from './render/helpers.js';
import { Input } from './input/input.js';
import { EpisodeRunner } from './game/runner.js';
import * as B from './game/baselines.js';
import * as S from './game/storage.js';
import { GAMES, gameById, runScore, stepsOf, nextGoal, robotBoard, boardRows, MAZE_SIZES, MAZE_GOAL, mazeId } from './game/games.js';
import { remember } from './core/remember.js';
import { Rng } from './core/rng.js';
import { scoreSheet, nextGame, shareText, topRobot } from './game/rating.js';
import { homeLine, pointsHTML, resultTotal, showTitle, openScoreCard } from './ui/total.js';
import { trainingCurve, practiceLine } from './ui/train.js';
import * as LB from './game/leaderboard.js';
import { openBoard } from './ui/board.js';
import { augment, AUGMENTS } from './game/augment.js';
import { learningChart } from './ui/chart.js';
import { sfx } from './ui/sfx.js';
import { policyIndex, loadPolicy } from './game/policy.js';
import { mountTouchControls, prefersTouch, rockerKeys, spoken } from './ui/touch.js';
import * as KEYS from './game/keys.js';
import * as DAILY from './game/daily.js';
import { tipFor } from './game/tips.js';
import { SUITES, suiteById, groupTasks } from './game/arcade.js';
import { playOther } from './other/host.js';
import { startDemo } from './other/demo.js';
import { nextOther, otherTaskById } from './other/tasks.js';
import { WINDOW } from './envs/dmc/DmcEnv.js';

let POLICIES = {};
let signedIn = LB.setup(import.meta.env.VITE_LEADERBOARD_URL); // back from GitHub? 'in' or 'failed'

/** The trained-here checkpoint with the highest score (for Peek). */
const bestCkpt = (taskId) => POLICIES[taskId]?.reduce((a, b) => (b.eval_return > a.eval_return ? b : a)) ?? null;

const $app = document.getElementById('app');
const $stage = document.getElementById('stage');
const input = new Input();
let renderer = null;
let runner = null;
// Show on-screen controls on touch-first devices, or once someone touches the screen.
let touchSeen = prefersTouch();
window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') touchSeen = true; }, { capture: true, passive: true });
const envCache = new Map();

// ---------------------------------------------------------------------------
// helpers
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const controlsOf = (task) => (task.suite === 'metaworld' ? MW_CONTROLS : task.controls);
/** The keys for a task at a control level: easy has its own, shorter map for some bodies. */
const controlsAt = (task, level = 'hard') => (task.suite === 'metaworld' ? MW_CONTROLS : levelOf(task, level) === 'easy' && task.easy ? task.easy.controls : task.controls);
const suiteName = (s) => ({ dmc: 'DeepMind Control', maze: 'Memory Maze', other: 'Other' }[s] ?? 'Meta-World');
// Memory Maze's human players stepped it 6 times a second (gui/run_gui.py --fps 6): 1.5x its 4 Hz.
const defaultSpeed = (task) => ({ metaworld: 0.5, maze: 1.5 }[task.suite] ?? 1);
/** A score as shown: maze results have a decimal (published means), the "Other" games say how many, the rest are whole numbers. */
const num = (task, v) => {
  const k = 10 ** (task.suite === 'maze' ? 1 : task.digits ?? 0);
  return String(Math.round(v * k) / k);
};
const mazeMinutes = (t) => Math.round((t.steps / 6 / 60) * 2) / 2;

// Control levels for the legged bodies (DmcEnv.setLevel). Easy and medium
// results are kept apart from hard ones: their own personal bests and replays.
const assistable = (task) => task.assist === true;
const LEVELS = ['easy', 'medium', 'hard'];
const LEVEL_NAME = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const levelOf = (task, level) => (assistable(task) && (level === 'easy' || level === 'medium') ? level : 'hard');
const resultKey = (task, level) => (levelOf(task, level) === 'hard' ? task.id : `${task.id}+${level}`);
const savedLevel = () => (LEVELS.includes(S.getSetting('level')) ? S.getSetting('level') : 'easy');
/** One line on what a level means for this task (DmcEnv.setLevel, task.easy, task.fallen). */
function ctrlNote(level, task) {
  if (level === 'easy' && task?.easy?.steady?.lift) return 'One key pair per leg. Pump them: every new press shoves you up off the floor.';
  if (level === 'easy') return `${task?.easy ? 'One key pair per leg' : 'Springy keys'}, and training wheels keep you upright.`;
  if (level === 'medium') return `Each key swings one joint. Balancing is up to you.`;
  return 'Raw motors, the same controls the robots learn with. The real benchmark.';
}
const ctrlModeHTML = (level, task) => `<div class="field"><label class="ctrl-label">Difficulty</label><div class="seg" id="ctrlmode" role="group" aria-label="Difficulty">${LEVELS.map((l) => `<button data-level="${l}" class="${l === level ? 'on' : ''}" aria-pressed="${l === level}">${LEVEL_NAME[l]}</button>`).join('')}</div></div>
  <p class="small muted" id="ctrlnote">${ctrlNote(level, task)}</p>`;
/** Wire the Easy / Medium / Hard switch; remembers the choice. */
function wireCtrlMode(onChange, task) {
  $app.querySelectorAll('[data-level]').forEach((b) => b.addEventListener('click', () => {
    const level = b.dataset.level;
    S.setSetting('level', level);
    $app.querySelectorAll('[data-level]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    $app.querySelector('#ctrlnote').textContent = ctrlNote(level, task);
    onChange?.(level);
  }));
}
const tipHTML = (id) => (tipFor(id) ? `<p class="tip"><b>Tip</b> ${esc(tipFor(id))}</p>` : '');
const pips = (n) => `<span class="pips" aria-label="difficulty ${n} of 5">${'●'.repeat(n)}<span class="off">${'●'.repeat(5 - n)}</span></span>`;
const newSeed = () => (Math.random() * 2 ** 31) >>> 0;

const KEY_LABELS = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space', ShiftLeft: 'Shift' };
const keyLabel = (code) => KEY_LABELS[code] ?? code.replace(/^Key/, '').replace(/^Digit/, '');
const keycaps = (codes, map = null) => codes.map((c) => {
  const k = map ? KEYS.shownKey(map, c) : c;
  return k ? `<kbd>${esc(keyLabel(k))}</kbd>` : '<kbd class="unbound" title="No key: it was given to another action">—</kbd>';
}).join('');

/** Spoken name of each of a control's default keys, e.g. {KeyQ: 'Right hip: forward'}. */
function keyNames(c) {
  if (c.toggle) return { [c.toggle[0]]: c.label.replace(/\s*\(toggle\)/i, '') };
  const k = rockerKeys(c);
  const [na, nb] = spoken(c, k);
  return { [k.a]: na, [k.b]: nb };
}

/** A key pair in reading order (left before right, down before up), whichever way it turns the joint. */
const RIGHTISH = new Set(['ArrowRight', 'KeyD', 'KeyL', 'ArrowUp', 'KeyW', 'KeyI']);
const pairKeys = (c) => (RIGHTISH.has(c.neg[0]) && !RIGHTISH.has(c.pos[0]) ? [c.pos[0], c.neg[0]] : [c.neg[0], c.pos[0]]);

function controlsTable(task, { edit = false, level = savedLevel() } = {}) {
  const map = KEYS.getKeyMap(task);
  const cap = (c, code) => {
    if (!edit) return keycaps([code], map);
    const k = KEYS.shownKey(map, code);
    return `<button class="kbtn" data-def="${code}" aria-label="Change key for ${esc(keyNames(c)[code] ?? c.label)}, now ${k ? esc(keyLabel(k)) : 'none'}">${k ? esc(keyLabel(k)) : '—'}</button>`;
  };
  const rows = controlsAt(task, level).map((c) =>
    c.toggle
      ? `<div class="control-row"><span>${esc(c.label)}</span><span class="keys">${cap(c, c.toggle[0])}</span></div>`
      : `<div class="control-row"><span>${esc(c.label)}</span><span class="keys">${pairKeys(c).map((k) => cap(c, k)).join(' / ')}</span></div>`,
  );
  const extra = edit
    ? `<p class="small muted" id="kmsg" aria-live="polite">Pick a key, then press the one you want. Esc cancels. These keys apply to ${task.suite === 'metaworld' ? 'every Meta-World task' : `every ${esc(task.domain.replace('_', ' '))} task`}.</p>`
    : task.suite === 'metaworld'
      ? '<p class="small muted">Movement is relative to the camera. Hold <kbd>Shift</kbd> for fine moves. <kbd>C</kbd> switches camera. Gamepad: left stick moves, triggers go up/down, A grips.</p>'
      : `<p class="small muted">Hold <kbd>Shift</kbd> for 35% power${assistable(task) ? ' (on Easy and Medium: a smaller swing)' : ''}. <kbd>C</kbd> switches camera. Gamepads work too.</p>`;
  return `<div class="controls-list">${rows.join('')}</div>${extra}`;
}

/** The Controls panel, with a "Change keys" mode (handled below). */
function controlsPanel(task) {
  return `<div class="panel" data-controls="${task.id}"><div class="row" style="justify-content:space-between;margin-bottom:10px"><h3 style="margin:0">Controls</h3><button class="btn ghost small" data-rebind aria-expanded="false">Change keys</button></div><div class="ctable">${controlsTable(task)}</div></div>`;
}

function renderControlsPanel(panel, edit) {
  const task = taskById(panel.dataset.controls);
  const changed = Object.keys(KEYS.getKeyMap(task)).length > 0;
  panel.querySelector('.ctable').innerHTML = controlsTable(task, { edit })
    + (edit ? `<div class="row" style="margin-top:8px"><button class="btn small" data-rebind-done>Done</button>${changed ? '<button class="btn ghost small" data-rebind-reset>Reset to defaults</button>' : ''}</div>` : '');
  const t = panel.querySelector('[data-rebind]');
  t.hidden = edit;
  t.setAttribute('aria-expanded', String(edit));
}

// Change keys: click a key, then press the new one.
let stopListening = null; // cancels a key button that is waiting for a key press
$app.addEventListener('click', (e) => {
  stopListening?.();
  const panel = e.target.closest('[data-controls]');
  if (!panel) return;
  const task = taskById(panel.dataset.controls);
  if (e.target.closest('[data-rebind]')) {
    renderControlsPanel(panel, true);
    panel.querySelector('.kbtn')?.focus();
  } else if (e.target.closest('[data-rebind-done]')) {
    renderControlsPanel(panel, false);
    panel.querySelector('[data-rebind]').focus();
  } else if (e.target.closest('[data-rebind-reset]')) {
    KEYS.resetKeys(task);
    renderControlsPanel(panel, true);
    panel.querySelector('#kmsg').textContent = 'Back to the default keys.';
    panel.querySelector('.kbtn')?.focus();
  } else if (e.target.closest('.kbtn')) {
    const b = e.target.closest('.kbtn');
    const def = b.dataset.def;
    const was = b.textContent;
    b.classList.add('listening');
    b.textContent = 'press a key';
    const onKey = (ev) => {
      removeEventListener('keydown', onKey, true);
      removeEventListener('pointerdown', onPointer, true);
      stopListening = null;
      if (!b.isConnected) return; // the screen changed: leave the key alone
      ev.preventDefault();
      ev.stopPropagation();
      // ...and its keyup, or Space/Enter would "click" the refocused key button
      const eatUp = (u) => { if (u.code === ev.code) { u.preventDefault(); u.stopPropagation(); removeEventListener('keyup', eatUp, true); } };
      addEventListener('keyup', eatUp, true);
      const focusDef = () => panel.querySelector(`.kbtn[data-def="${def}"]`)?.focus();
      if (ev.code === 'Escape') { renderControlsPanel(panel, true); return focusDef(); }
      if (ev.code in KEYS.RESERVED) {
        renderControlsPanel(panel, true);
        panel.querySelector('#kmsg').textContent = `${keyLabel(ev.code)} can't be used: ${KEYS.RESERVED[ev.code] || 'it is a modifier key'}.`;
        return focusDef();
      }
      KEYS.setBinding(task, def, ev.code);
      renderControlsPanel(panel, true);
      const lost = controlsOf(task).flatMap((c) => (c.toggle ? [c.toggle[0]] : [c.neg[0], c.pos[0]])).filter((d) => !KEYS.shownKey(KEYS.getKeyMap(task), d));
      panel.querySelector('#kmsg').textContent = lost.length
        ? `${keyLabel(ev.code)} was another action's key, so that action has no key now (—). Give it one.`
        : `Saved: ${keyLabel(ev.code)}.`;
      focusDef();
    };
    addEventListener('keydown', onKey, true);
    // a click anywhere else (also outside #app) cancels
    const onPointer = (pe) => { if (pe.target !== b) stopListening?.(); };
    addEventListener('pointerdown', onPointer, true);
    stopListening = () => {
      removeEventListener('keydown', onKey, true);
      removeEventListener('pointerdown', onPointer, true);
      stopListening = null;
      b.classList.remove('listening');
      b.textContent = was;
    };
  }
});

function ensureRenderer() {
  if (!renderer) {
    try {
      renderer = new MjRenderer($stage);
    } catch (e) {
      console.warn(e);
      throw new Error('This browser can\'t show 3D graphics (WebGL). Try another one, or turn on hardware acceleration in its settings.');
    }
    renderer.setRetro(S.getSetting('retro', true));
  }
  return renderer;
}

async function getEnv(taskId) {
  if (envCache.has(taskId)) {
    // LRU: move to the back so it's evicted last
    const p = envCache.get(taskId);
    envCache.delete(taskId);
    envCache.set(taskId, p);
  } else {
    remember(envCache, taskId, () => createEnv(taskId));
    if (envCache.size > 4) {
      const [oldId, oldP] = envCache.entries().next().value;
      envCache.delete(oldId);
      oldP.then((e) => e.p.dispose()).catch(() => {});
    }
  }
  return envCache.get(taskId);
}

function stopRunner() {
  runner?.stop();
  runner = null;
}

let screens = 0; // how many have been shown
/** Show a screen. Returns a check for async work that started on it: is this screen still the one up? */
function setScreen(html, { playing = false } = {}) {
  const mine = ++screens;
  unReveal?.();
  $app.classList.toggle('playing', playing);
  input.capture = playing;
  $app.innerHTML = html;
  $app.scrollTop = 0;
  // Keyboard and screen-reader users land on the new content instead of <body>.
  const modal = $app.querySelector('.modal');
  if (modal) {
    asDialog(modal);
    modal.querySelector('button, a[href], select, input')?.focus();
  } else if (!playing) {
    const h = $app.querySelector('h1, h2');
    if (h) {
      h.tabIndex = -1;
      h.focus({ preventScroll: true });
    }
  }
  return () => mine === screens;
}

/** A game didn't load: say so. Resolves to null once you press Back. */
function loadFailed(name, e) {
  console.error(e);
  setScreen(`<div class="modal"><div class="sheet"><h2>Couldn't load ${esc(name)}</h2><p class="muted">${esc(e.message)}</p><div class="row"><button class="btn" id="retry">Try again</button><button class="btn ghost" id="back">Back</button></div></div></div>`, { playing: true });
  $app.querySelector('#retry').onclick = () => location.reload(); // a clean start, whatever failed
  return new Promise((resolve) => { $app.querySelector('#back').onclick = () => resolve(null); });
}

/** Mark a .modal as a dialog named by its heading. */
function asDialog(modal) {
  const h = modal.querySelector('h2, .verdict');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  if (h) {
    h.id ||= `dlg-${Math.random().toString(36).slice(2, 8)}`;
    modal.setAttribute('aria-labelledby', h.id);
  }
}

// Holding Enter or Space down doesn't also press the button the next screen focuses.
addEventListener('keydown', (e) => {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button')) e.preventDefault();
});

// Esc gives up on a slow load. (Once the HUD is up, Esc is the game's.)
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $app.querySelector('.loading') && !$app.querySelector('.hud')) route();
});

// Tab stays inside an open dialog.
addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const modals = $app.querySelectorAll('.modal');
  const modal = modals[modals.length - 1];
  if (!modal) return;
  const items = [...modal.querySelectorAll('button, a[href], select, input, summary, [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent !== null);
  if (!items.length) return;
  const i = items.indexOf(document.activeElement);
  if (i === -1 || (e.shiftKey && i === 0) || (!e.shiftKey && i === items.length - 1)) {
    e.preventDefault();
    items[e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === -1 || i === items.length - 1 ? 0 : i + 1)].focus();
  }
});

function topbar(active) {
  const link = (href, label, key) => `<a href="${href}" class="${active === key ? 'on' : ''}">${label}</a>`;
  return `<header class="topbar wrap">
    <a class="brand" href="#/">Smarter than a <span>Robot</span>?</a>
    <nav class="nav">${link('#/', 'Play', 'home')}${link('#/daily', 'Daily', 'daily')}${link('#/arcade', '<span class="lg">All benchmarks</span><span class="sm">All</span>', 'arcade')}${link('#/about', '<span class="lg">How it works</span><span class="sm">About</span>', 'about')}<a href="#" data-mute>${sfx.muted ? 'Sound off' : 'Sound on'}</a></nav>
  </header>`;
}

$app.addEventListener('click', (e) => {
  const px = e.target.closest('[data-retro]');
  if (px) {
    e.preventDefault();
    const on = !S.getSetting('retro', true);
    S.setSetting('retro', on);
    renderer?.setRetro(on);
    px.textContent = on ? 'Pixels on' : 'Pixels off';
    return;
  }
  const m = e.target.closest('[data-mute]');
  if (!m) return;
  e.preventDefault();
  m.textContent = sfx.toggle() ? 'Sound off' : 'Sound on';
});

const isTouchOnly = () => matchMedia('(hover: none) and (pointer: coarse)').matches;

// ---------------------------------------------------------------------------
// Attract mode: a robot plays in the background of menus. On the home screen
// it is one from the chosen game; elsewhere a scripted Meta-World arm.
let attractOn = false;
let stopDemo = null; // set while a game from src/other plays there
let attractTask = null;
async function startAttract(taskId = null) {
  if (attractOn && attractTask === taskId) return;
  // The background demo downloads a scene; skip it on slow or metered connections.
  const net = navigator.connection;
  if (net?.saveData || /2g|3g/.test(net?.effectiveType ?? '')) return;
  // ...and when the player has asked for less motion.
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  attractOn = true;
  attractTask = taskId;
  const stale = () => !attractOn || attractTask !== taskId;
  const ids = ['pick-place-v3', 'basketball-v3', 'door-open-v3', 'push-v3', 'drawer-open-v3', 'faucet-open-v3'];
  try {
    const id = taskId ?? ids[Math.floor(Math.random() * ids.length)];
    if (otherTaskById(id)) {
      const stop = await startDemo(otherTaskById(id), $stage, demoArea, () => S.getSetting('retro', true));
      if (stale()) return stop();
      endDemo();
      stopRunner();
      stopDemo = stop;
      return;
    }
    const env = await getEnv(id);
    if (stale()) return;
    if (env.suite === 'dmc') {
      const ck = bestCkpt(id);
      env.policy = ck ? await loadPolicy(id, ck.step) : null;
      if (stale()) return;
      env.setLevel('hard');
    }
    const begin = () => {
      env.reset(newSeed());
      setupScene(ensureRenderer(), env);
      placeRobot();
      renderer.setInset(null);
      if (env.suite === 'metaworld') renderer.setCamera('Side');
      if (env.suite === 'maze') renderer.setCamera('Above'); // a new maze each episode, seen from above
    };
    endDemo();
    begin();
    stopRunner();
    runner = new EpisodeRunner({
      env, renderer, input, speed: { dmc: 1, maze: 1.5 }[env.suite] ?? 0.5, autopilot: true,
      onEnd: () => setTimeout(() => { if (!stale() && runner) { if (env.suite === 'maze') begin(); else env.reset(newSeed()); runner.play(); } }, 900),
    });
    runner.play();
  } catch (e) {
    console.warn('attract mode failed', e);
  }
}
function stopAttract() {
  attractOn = false;
  attractTask = null;
  renderer?.setShift(0);
  stopRunner();
  endDemo();
}
function endDemo() { stopDemo?.(); stopDemo = null; }
/** The window beside the menu's card, or all of it when there's no room beside it. */
function demoArea() {
  const card = wideHome.matches && $app.querySelector('.io-card')?.getBoundingClientRect();
  const x = card ? card.right : 0;
  return { x, w: innerWidth - x };
}

// ---------------------------------------------------------------------------
// Router
const routes = {
  '': homeScreen,
  arcade: arcadeScreen,
  task: taskScreen,
  play: playScreen,
  show: homeScreen, // the old game show's links land on the home screen
  daily: dailyScreen,
  about: aboutScreen,
};
let cancelEpisode = null; // set while an episode is on screen
let lastPlayed = null; // the task you played last: going again gets the short countdown
function route() {
  stopListening?.();
  // Navigating away (e.g. the Back button) abandons the episode: no result
  // screen pops up later, and its key/touch handlers are removed.
  cancelEpisode?.();
  renderer?.setShift(0);
  const [, name = '', arg] = location.hash.split('/');
  input.enabled = true;
  (routes[name] ?? homeScreen)(arg && decodeURIComponent(arg));
}
window.addEventListener('hashchange', route);

/** 1ST, 2ND, 3RD, 4TH, 11TH, 21ST... */
const ordinal = (n) => `${n}${(n % 100 > 10 && n % 100 < 14) ? 'TH' : { 1: 'ST', 2: 'ND', 3: 'RD' }[n % 10] ?? 'TH'}`;

// ---------------------------------------------------------------------------
// Home: pick a game, press Enter. The game's trained robot plays behind the card.
const wideHome = matchMedia('(min-width: 1000px)');
/** Wide screens: the menu's card sits left and the game's robot walks on the right. */
const placeRobot = () => renderer?.setShift(wideHome.matches && $app.querySelector('.io-home') ? 0.22 : 0);
wideHome.addEventListener('change', () => { if (attractOn) placeRobot(); });
/** The task a game starts. */
const taskOf = (g) => anyTaskById(g.id);
/** Your points in every home-screen game, the total and its title. */
const mySheet = () => scoreSheet(S.getBest, POLICIES);
function homeScreen() {
  let game = gameById(S.getSetting('game')) ?? GAMES[0];
  const sheet = mySheet();
  setScreen(`<section class="screen clear io-home">
    <div class="io-card">
      <div class="io-scores" id="io-scores"></div>
      <h1 class="io-title">Are you smarter than a <span>Robot?</span></h1>
      ${homeLine(sheet)}
      <div class="io-games" role="radiogroup" aria-label="Game">${GAMES.map((g, i) => `<button class="io-game" role="radio" aria-checked="false" tabindex="-1" data-game="${g.id}"><b>${esc(g.name)}</b><span>${sheet.games[i].points === null ? esc(g.body) : pointsHTML(sheet.games[i].points)}</span></button>`).join('')}</div>
      <div class="io-level" id="io-level"></div>
      <div class="io-keys" id="io-keys"></div>
      <div class="io-go">
        <button class="btn big" id="play"><span class="io-start">${isTouchOnly() ? 'Tap to start' : 'Press Enter'}</span></button>
        <button class="btn ghost" id="train" title="Practice with the picture tricks some robots train with. Nothing is saved.">Train</button>
        <label class="io-player">Player <input class="io-name" id="name" maxlength="16" placeholder="your name" autocomplete="off" spellcheck="false" value="${esc(S.getSetting('name', ''))}"></label>
      </div>
    </div>
    <nav class="io-links" aria-label="More">${dailyLink()}<a href="#/arcade">All ${TASKS.length} games</a>${LB.isOn() ? '<a href="#" id="board" aria-haspopup="dialog">Leaderboard</a>' : ''}<a href="#/about">About</a><a href="#" data-mute>${sfx.muted ? 'Sound off' : 'Sound on'}</a><a href="#" data-retro>${S.getSetting('retro', true) ? 'Pixels on' : 'Pixels off'}</a></nav>
  </section>`);
  const task = () => taskOf(game);
  const update = () => {
    const t = task();
    $app.querySelectorAll('[data-game]').forEach((b) => {
      const g = gameById(b.dataset.game);
      const on = g === game;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    const lv = $app.querySelector('#io-level');
    lv.innerHTML = `<p class="small">${esc(game.goal)}.</p><p class="small muted">${esc(game.note ?? '')}</p>`;
    const km = KEYS.getKeyMap(t);
    $app.querySelector('#io-keys').innerHTML = t.suite === 'maze'
      ? `<span>${keycaps(['ArrowUp'], km)} roll forward</span><span>${keycaps(['ArrowLeft'], km)}${keycaps(['ArrowRight'], km)} turn</span>`
      : controlsAt(t, game.level).map((c) => (c.toggle
        ? `<span>${keycaps([c.toggle[0]], km)} ${esc(c.label.replace(/\s*\(toggle\)/i, ''))}</span>`
        : `<span>${(c.neg.length ? pairKeys(c) : [c.pos[0]]).map((k) => keycaps([k], km)).join('')} ${esc(c.label)}</span>`)).join('') + (t.suite === 'other' ? '' : '<span><kbd>Shift</kbd> small moves</span>');
    const mine = S.getBest(resultKey(t, game.level));
    const board = robotBoard(t.id, POLICIES);
    const top = topRobot(board);
    $app.querySelector('#io-scores').innerHTML = `<div><span>1UP</span><b class="you">${mine ? num(t, runScore(mine, stepsOf(t.id))) : '0'}</b></div><div><span>Hi-score</span><b class="bot">${num(t, top.value)}</b> <small>${esc(top.name)}</small></div>`;
    startAttract(t.id);
    placeRobot();
  };
  const pick = (g) => {
    if (g === game) return;
    game = g;
    S.setSetting('game', game.id);
    sfx.click();
    update();
  };
  const tiles = [...$app.querySelectorAll('[data-game]')];
  tiles.forEach((b) => b.addEventListener('click', () => pick(gameById(b.dataset.game))));
  const name = $app.querySelector('#name');
  const play = (how = ioPlay) => {
    S.setSetting('name', name.value.trim().slice(0, 16));
    how(task());
  };
  // the arrows move the cursor around the menu from anywhere on the page, Enter
  // starts: on the window, because a click on a blank spot takes the focus away
  const COLS = 3;
  const home = $app.querySelector('.io-home');
  const onKeys = (e) => {
    if (!home.isConnected) return removeEventListener('keydown', onKeys);
    if (e.metaKey || e.ctrlKey || e.altKey || $app.querySelector('.modal')) return;
    if (e.key === 'Enter') {
      if (e.target.closest?.('a, .seg, .tt-home, #train')) return; // those have their own Enter
      e.preventDefault();
      if (!e.repeat) play();
      return;
    }
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLS, ArrowDown: COLS }[e.key];
    if (!d || e.target === name) return;
    e.preventDefault();
    const n = GAMES.length;
    pick(GAMES[(GAMES.indexOf(game) + d + n) % n]);
    tiles[GAMES.indexOf(game)].focus({ preventScroll: true });
  };
  addEventListener('keydown', onKeys);
  $app.querySelector('#play').addEventListener('click', () => play());
  $app.querySelector('#train').addEventListener('click', () => play(trainRun));
  $app.querySelector('#total')?.addEventListener('click', () => openScoreCard($app, sheet, { asDialog, share: (b) => shareResult(b, shareText(sheet)) }));
  $app.querySelector('#board')?.addEventListener('click', (e) => { e.preventDefault(); openBoard($app, sheet, { asDialog }); });
  update();
  tiles[GAMES.indexOf(game)].focus({ preventScroll: true });
  LB.send(sheet); // anything not sent yet, such as a game played while offline
  if (signedIn) openBoard($app, sheet, { asDialog, failed: signedIn === 'failed' });
  signedIn = null;
}

/**
 * After a maze run: the whole maze from (almost) straight above, fitted into
 * the screen beside the result card (under it on narrow screens), with the
 * path you rolled and a ring where you found each ball.
 */
let unReveal = null;
function revealMaze(task, trail) {
  const r3 = ensureRenderer();
  const sheet = $app.querySelector('.modal .sheet');
  if (!sheet || !r3.physics?.data) return;
  sheet.parentElement.classList.add('reveal');
  r3.setSquare(false);
  const marks = trail?.path.length ? r3.addHelper(trailMarks(trail.path, trail.finds), () => {}) : null;
  // metres across, outer walls included, plus 15%: the tilt makes the near side
  // bigger and the wall tops are closer to the camera than the floor
  const arena = 2 * (task.size + 2) * 1.15;
  const tilt = 0.18; // radians off vertical, so the walls still look like walls
  let fitting = false;
  const fit = () => {
    if (fitting) return;
    fitting = true;
    const W = innerWidth, H = innerHeight, box = sheet.getBoundingClientRect();
    const side = wideHome.matches;
    const a = side ? { x0: box.right, x1: W, y0: 0, y1: H } : { x0: 0, x1: W, y0: 0, y1: Math.max(box.top, H * 0.3) };
    const px = Math.max(120, Math.min(a.x1 - a.x0, a.y1 - a.y0) - 32);
    const d = (arena * H) / (2 * Math.tan((45 * Math.PI) / 360) * px);
    r3.setShift(((a.x0 + a.x1) / 2 - W / 2) / W, ((a.y0 + a.y1) / 2 - H / 2) / H);
    r3.setCamera({ pos: [0, -d * Math.sin(tilt), d * Math.cos(tilt)], target: [0, 0, 0], fov: 45, far: d + 100 });
    r3.sync(); // the headlight follows the camera
    r3.render();
    fitting = false;
  };
  r3.onResize = fit; // resizing clears the canvas: draw it again
  // draw the path in over a couple of seconds (at once if you'd rather not have motion)
  let raf = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (marks && !still) {
    const t0 = performance.now(), ms = Math.min(2600, 900 + 6 * trail.path.length);
    const grow = (now) => {
      const f = (now - t0) / ms;
      marks.userData.show(1 - (1 - Math.min(1, f)) ** 2); // eases out
      r3.render();
      raf = f < 1 ? requestAnimationFrame(grow) : 0;
    };
    marks.userData.show(0);
    raf = requestAnimationFrame(grow);
  }
  fit();
  unReveal = () => { cancelAnimationFrame(raf); r3.onResize = null; unReveal = null; };
}

/** Where the maze leaderboard's numbers come from. */
const mazeAboutHTML = (task) => `<p class="small">The scores are from the Memory Maze paper (Pasukonis, Lillicrap &amp; Hafner, 2022). Each robot trained for 100 million steps${task.extra ? ' (one IMPALA run went on to 400 million)' : ''}, and its score is the average of five training runs. The oracle is handed the map and always takes the shortest path, so it shows the best score possible. The human score is one player's average over ten runs, recorded in the benchmark's own player app (six moves a second by default, as here). The random robot was measured on this site.</p>
  ${task.part ? '<p class="small">This round is the first quarter of the benchmark\'s episode, so everyone\'s score is cut to a quarter to match. That probably flatters the robots a little: they start out not knowing the maze, just like you. The full-length maze is under All games.</p>' : ''}<p class="small muted">Robots do well on small mazes, but they forget. On 11×11 and bigger, the human beats every robot by a wide margin.</p>`;

/** What `lastPlayed` remembers: training has its own first countdown, which explains it. */
const playedKey = (task, train) => (train ? `${task.id}:train` : task.id);
const TRAIN_HOW = 'Nothing counts here. The picture gets cropped, covered, recoloured and flipped, the way some robots train.';

// Train mode: episode after episode with the picture changing under you
// (game/augment.js). Nothing is saved; the card in between shows your scores
// in this sitting as a learning curve.
let course = null; // {id, scores, steps}
async function trainRun(task) {
  if (course?.id !== task.id) course = { id: task.id, scores: [], steps: 0 };
  const game = gameById(task.id), board = robotBoard(task.id, POLICIES), title = game.name, maze = task.suite === 'maze';
  // in the maze the colours are the game, so they stay
  const train = { square: maze, still: matchMedia('(prefers-reduced-motion: reduce)').matches, list: maze ? AUGMENTS.filter((a) => !a.color) : AUGMENTS };
  const r = task.suite === 'other' ? await runOther(task, board, null, train)
    : await playEpisode({ task, speed: game.speed ?? defaultSpeed(task), steps: game.steps, title, allowRestart: true, level: game.level, start: game.start, board, player: S.getSetting('name', '') || 'You', train });
  if (!r) return homeScreen();
  course.scores.push(runScore(r, stepsOf(task.id)));
  course.steps += maze ? task.steps : r.steps;
  const { scores, steps } = course, you = scores.at(-1), top = Math.max(...scores), fmt = (v) => num(task, v);
  if (you === top && scores.length > 1) sfx.solved();
  setScreen(`<div class="modal"><div class="sheet io-result">
    <div class="eyebrow">Training: ${esc(title)}</div>
    <h2 class="good">Episode ${scores.length}</h2>
    <p class="io-you">${maze ? 'Balls found' : 'Score'} <b>${fmt(you)}</b>${top > you ? ` <span class="tt-best">best ${fmt(top)}</span>` : ''}</p>
    ${trainingCurve(scores, board, fmt)}
    <p class="small muted">${practiceLine(steps, board)}</p>
    <div class="row io-next"><button class="btn big" id="again">Next episode</button><button class="btn ghost" id="real">Play for real</button><button class="btn ghost" id="home">Games</button></div>
  </div></div>`);
  const shown = performance.now(); // still mashing keys from the game, as in ioResult
  $app.querySelector('.modal').addEventListener('click', (e) => { if (performance.now() - shown < 500) e.stopPropagation(); }, true);
  $app.querySelector('#again').addEventListener('click', () => trainRun(task));
  $app.querySelector('#real').addEventListener('click', () => ioPlay(task));
  $app.querySelector('#home').addEventListener('click', homeScreen);
  $app.querySelector('#again').focus();
}

/** One of the games in src/other: they have their own player. */
function runOther(task, board, best, train = null) {
  stopAttract();
  const quick = lastPlayed === playedKey(task, train);
  lastPlayed = playedKey(task, train);
  return playOther(task, {
    $app, input, sfx, esc, board, best, quick, train, how: train ? TRAIN_HOW : undefined, setScreen, loadFailed, asDialog,
    player: S.getSetting('name', '') || 'You', fmt: (v) => num(task, v), retro: S.getSetting('retro', true),
    keysHTML: task.controls.map((c) => `<span class="k">${c.neg.length ? pairKeys(c).map((k) => keycaps([k])).join('') : keycaps([c.pos[0]])} ${esc(c.label)}</span>`).join(''),
    touch: () => touchSeen,
    onCancel: (fn) => { cancelEpisode = fn && (() => { cancelEpisode = null; fn(); }); },
  });
}

/** Playing from the arcade's Other tab, not the home screen? */
const inOtherTab = () => location.hash.startsWith('#/play/');

/** A home-screen run: the benchmark's own episode, with a live leaderboard of robots. Also the mazes and the "Other" games. */
async function ioPlay(task) {
  const game = gameById(task.id), level = game?.level;
  const board = robotBoard(task.id, POLICIES);
  const other = task.suite === 'other';
  const title = other ? task.name : game?.name ?? `Maze ${task.size}×${task.size}`;
  const best = S.getBest(resultKey(task, level)), prev = best ? runScore(best, stepsOf(task.id)) : 0;
  const before = mySheet();
  const r = other ? await runOther(task, board, best && prev) : await playEpisode({ task, speed: game?.speed ?? defaultSpeed(task), steps: game?.steps, title, allowRestart: true, level, start: game?.start, board, player: S.getSetting('name', '') || 'You', myBest: prev > 0 ? prev : null });
  if (!r) return inOtherTab() ? goArcade('other') : homeScreen();
  afterRun({ task, board, title, r, before });
}

/** Save a home-screen run, make a show of a new title, then the result. `before`: your sheet from before the run. */
async function afterRun({ task, board, title, r, before }) {
  const key = resultKey(task, r.level), first = !S.getBest(key);
  const pb = S.recordResult(key, r) && !first; // your first score is no record
  const now = mySheet();
  LB.send(now);
  const all = now.played === GAMES.length && before.played < GAMES.length; // the last of the six: the verdict, new or not
  if (now.title.at > before.title.at || all) await showTitle(now.title, { setScreen, sfx, touch: isTouchOnly() });
  ioResult({ task, board, title, r, pb, before: before.total, fresh: first ? 'first' : true });
}

/** Roll a number up from 0, like an arcade bonus count. */
function countUp(el, to, fmt) {
  if (!(to > 0) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const t0 = performance.now(), ms = 700;
  const step = (now) => {
    if (!el.isConnected) return;
    const f = Math.min(1, (now - t0) / ms);
    el.textContent = fmt(f < 1 ? Math.floor(to * f) : to);
    if (f < 1) requestAnimationFrame(step);
  };
  el.textContent = fmt(0);
  requestAnimationFrame(step);
}

/** The home-screen result card; `fresh` is false when you come back to it from watching the replay. */
function ioResult({ task, board, title, r, pb, before, fresh }) {
  const maze = task.suite === 'maze', arm = task.suite === 'metaworld', other = task.suite === 'other', tab = inOtherTab();
  const key = resultKey(task, r.level);
  const you = runScore(r, stepsOf(task.id));
  const beaten = board.filter((b) => b.value < you).length;
  const robotsBeaten = board.filter((b) => b.value < you && !b.human).length;
  const next = [...board].reverse().find((b) => b.value >= you);
  const aim = nextGoal(board, you, task.step ?? (maze ? 5 : 100));
  // some scores have decimals (a maze is a whole number of balls against published averages): "1.4 more" reads fine
  const least = maze ? 0.1 : 10 ** -(task.digits ?? 0);
  const toGo = aim && num(task, Math.max(least, least === 1 ? Math.ceil(aim.value - you) : aim.value - you));
  pb = pb && you > Math.min(0, board.at(-1).value); // a first run that scores nothing is still your "best", but no cause to cheer
  if (fresh && !next) sfx.win();
  else if (fresh && pb) sfx.solved();
  const canReplay = !maze && r.tape?.length > 0;
  const rank = board.length - beaten + 1;
  const placed = fresh === 'first' && robotsBeaten > 0 && rank <= board.length / 2; // a good first go: say so (it can't be a "new best")
  const best = runScore(S.getBest(key) ?? { score: 0 }, stepsOf(task.id));
  const sheet = mySheet();
  const after = tab ? nextOther(task) : gameById(nextGame(sheet, task.id)?.id);
  const goOn = after && !tab && S.getBest(resultKey(taskOf(after), after.level)) === null; // on your first way round, the big button goes on to the next game
  setScreen(`<div class="modal"><div class="sheet io-result">
    <div class="eyebrow">${esc(title)}</div>
    <h2 class="${next && !pb && !placed ? '' : 'good'}">${!next ? 'You win!' : pb ? 'New best!' : placed ? `${ordinal(rank)} place` : 'Game over'}</h2>
    <p class="io-you">${maze ? 'Balls found' : 'Score'} <b id="count">${num(task, you)}</b>${arm ? ` <span class="tt-best">${r.success ? `solved in ${r.successStep} steps` : 'not solved in time'}</span>` : ''}${num(task, best) !== num(task, you) && best > you ? ` <span class="tt-best">best ${num(task, best)}</span>` : ''}</p>
    <div class="hs">
      <div class="hs-row head"><span>Rank</span><span>Name</span><span>${maze ? 'Balls' : 'Score'}</span></div>
      ${boardRows(board, you, S.getSetting('name', '') || 'You', 7, 1).map((row) => (row.gap
        ? '<div class="hs-row gap" aria-hidden="true">·····</div>'
        : `<div class="hs-row${row.you ? ' you' : ''}${row.human ? ' human' : ''}"><span>${ordinal(row.rank)}</span><span>${esc(row.name)}</span><b>${num(task, row.value)}</b></div>`)).join('')}
    </div>
    <p class="io-line">${aim ? `<b class="you">${toGo}</b> more to ${aim.name ? `pass <b class="${aim.human ? '' : 'bot'}">${esc(aim.name)}</b>` : `reach <b class="gold">${num(task, aim.value)}</b>`}` : '<b class="gold">You beat every robot on the board.</b>'}</p>
    ${gameById(task.id) ? resultTotal(sheet, before, fresh) : ''}
    <div class="row io-next">${goOn ? `<button class="btn big" id="next">Next: ${esc(after.name)}</button><button class="btn ghost" id="again">Play again</button>` : `<button class="btn big" id="again">Play again</button>${after ? `<button class="btn ghost" id="next">Next: ${esc(after.name)}</button>` : ''}`}<button class="btn ghost" id="home">Games</button></div>
    ${maze && r.trail?.path.length > 1 ? '<p class="small muted io-trail">On the map: your path, <span class="trail-a">pale blue</span> at the start to <span class="gold">gold</span> at the end, with a ring where you found each ball.</p>' : ''}
    <div class="io-extra"><details class="io-more"><summary>How the robots compare</summary>${gameById(task.id)?.about ? `<p class="small">${esc(gameById(task.id).about)}</p>` : ''}${maze ? mazeAboutHTML(task) : other ? `<p class="small">${esc(task.about)}</p><p class="small muted">Scores: <a href="${task.source[1]}" target="_blank" rel="noopener">${esc(task.source[0])}</a></p>` : equivHTML(task, r)}</details>${canReplay ? '<button class="linkish" id="watch">Replay</button>' : ''}<button class="linkish" id="share">Copy result</button></div>
  </div></div>`);
  if (fresh) countUp($app.querySelector('#count'), you, (v) => num(task, v));
  if (maze) revealMaze(task, r.trail);
  const again = $app.querySelector('#again');
  // still mashing keys from the game: the first moment's presses don't start another run
  const shown = performance.now();
  if (fresh) $app.querySelector('.modal').addEventListener('click', (e) => { if (performance.now() - shown < 500) e.stopPropagation(); }, true);
  again.addEventListener('click', () => ioPlay(task));
  $app.querySelector('#next')?.addEventListener('click', () => {
    if (tab) { location.hash = `#/play/${after.id}`; return; }
    S.setSetting('game', after.id);
    ioPlay(taskOf(after));
  });
  $app.querySelector('#share').addEventListener('click', (e) => {
    const place = `#${rank} of ${board.length + 1}`;
    const text = `${place} on ${title} in Smarter than a Robot?: ${maze ? `${num(task, you)} ball${you === 1 ? '' : 's'}` : arm && r.success ? `solved in ${r.successStep} steps` : `${num(task, you)} points`}${robotsBeaten ? `, ahead of ${robotsBeaten} robot${robotsBeaten === 1 ? '' : 's'}` : ''}. ${next ? `Next up: ${next.name} (${num(task, next.value)}).` : 'Every robot beaten.'}`;
    shareResult(e.currentTarget, text);
  });
  $app.querySelector('#watch')?.addEventListener('click', async () => {
    // the run you just played: same start, same inputs, same physics
    await playEpisode({ task, speed: r.speed, seed: r.seed, title: `${title} · your run`, replay: { actions: Float32Array.from(r.tape), n: r.nInputs, level: r.level } });
    ioResult({ task, board, title, r, pb, before, fresh: false });
  });
  $app.querySelector('#home').addEventListener('click', () => (tab ? goArcade('other') : location.hash === '#/' || location.hash === '' ? homeScreen() : (location.hash = '#/')));
  (goOn ? $app.querySelector('#next') : again).focus();
}

/** #/play/<id>: an "Other" game, straight away. */
function playScreen(id) {
  const task = taskById(id);
  if (task?.suite === 'other') ioPlay(task);
  else arcadeScreen('other');
}

// ---------------------------------------------------------------------------
// Arcade: one tab per benchmark suite, tasks grouped inside each tab.
function arcadeCard(t) {
  const lv = ['hard', 'medium', 'easy'].find((l) => S.getBest(resultKey(t, l)));
  const mine = lv ? S.getBest(resultKey(t, lv)) : null;
  const best = B.best(t.id);
  const ex = B.expert(t.id);
  let bot = '';
  if (t.suite === 'other') bot = `Best robot <span class="bot">${num(t, t.board[0].value)}</span>`;
  else if (t.suite === 'dmc') bot = best ? `Best robot <span class="bot">${Math.round(best.value)}</span>` : `Random <span class="bot">${Math.round(B.randomScore(t.id))}</span>`;
  else bot = ex ? `Expert <span class="bot">${ex.medianSteps} steps</span>` : '';
  let you = '<span class="muted">not played</span>';
  if (mine) you = t.suite === 'other' ? `You <span class="you">${num(t, mine.score)}</span>` : t.suite === 'dmc' ? `You <span class="you">${Math.round(mine.score)}</span>${lv && lv !== 'hard' ? ` <span class="muted">(${lv})</span>` : ''}` : mine.success ? `You <span class="you">${mine.successStep} steps</span>` : '<span class="muted">not solved yet</span>';
  return `<a class="card${mine ? ' played' : ''}" href="#/${t.suite === 'other' ? 'play' : 'task'}/${encodeURIComponent(t.id)}">
    <div class="meta">${pips(t.difficulty)}${mine ? '<span class="tick" aria-label="played">✓</span>' : ''}</div>
    <h3>${esc(t.name)}</h3>
    <div class="blurb">${esc(t.blurb)}</div>
    <div class="meta"><span>${you}</span><span>${bot}</span></div>
  </a>`;
}

function arcadePanel(suiteId) {
  const suite = suiteById(suiteId);
  return `<p class="suite-about">${esc(suite.about)}</p>
    ${groupTasks(suiteId, TASKS).map((g, i) => `<section class="task-group" aria-labelledby="grp-${i}">
      <h3 id="grp-${i}">${esc(g.name)} <span class="count">${g.tasks.length}</span></h3>
      <div class="grid">${g.tasks.map(arcadeCard).join('')}</div>
    </section>`).join('')}`;
}

function arcadeScreen(arg) {
  startAttract();
  let tab = suiteById(arg) ? arg : S.getSetting('arcadeTab', 'dmc');
  if (!suiteById(tab)) tab = 'dmc';
  const played = (id) => TASKS.filter((t) => t.suite === id && S.getBest(t.id)).length;
  const total = (id) => TASKS.filter((t) => t.suite === id).length;
  const tabBtn = (s) => `<button role="tab" id="tab-${s.id}" class="suite-tab ${s.id}" data-tab="${s.id}" aria-controls="arcade-panel">
      <span class="st-name">${esc(s.name)}</span>
      <span class="st-sub">${esc(s.sub)}</span>
      <span class="st-prog"><span class="bar"><i style="width:${(100 * played(s.id)) / total(s.id)}%"></i></span>${played(s.id)} of ${total(s.id)} played</span>
    </button>`;
  setScreen(`${topbar('arcade')}<section class="screen"><div class="wrap">
    <h2>Arcade</h2>
    <p class="muted">Pick a benchmark, then any task in it. Play as often as you like.</p>
    <section class="maze-row" aria-labelledby="maze-h"><div><h3 id="maze-h">Memory Maze</h3><p class="small muted">Find the ball that matches the border, over and over. The maze never changes, so remember it. The smallest takes ${mazeMinutes(mazeTaskById(mazeId(MAZE_SIZES[0])))} minutes, the biggest ${mazeMinutes(mazeTaskById(mazeId(MAZE_SIZES.at(-1))))}.</p></div>
      <div class="row">${MAZE_SIZES.map((n) => `<button class="btn ghost small" data-size="${n}">${n}×${n}</button>`).join('')}</div></section>
    <div class="suite-tabs" role="tablist" aria-label="Benchmarks">${SUITES.map(tabBtn).join('')}</div>
    <div id="arcade-panel" role="tabpanel"></div>
  </div></section>`);
  $app.querySelectorAll('[data-size]').forEach((b) => b.addEventListener('click', () => ioPlay(mazeTaskById(mazeId(+b.dataset.size)))));
  const tabs = [...$app.querySelectorAll('[role=tab]')];
  const panel = $app.querySelector('#arcade-panel');
  const select = (id, focus = false) => {
    tab = id;
    S.setSetting('arcadeTab', id);
    for (const b of tabs) {
      const on = b.dataset.tab === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    panel.setAttribute('aria-labelledby', `tab-${id}`);
    panel.innerHTML = arcadePanel(id);
    // Scrolled down past the (sticky) tabs: start the new list at its top.
    const bar = $app.querySelector('.suite-tabs');
    const top = $app.scrollTop + panel.getBoundingClientRect().top - $app.getBoundingClientRect().top - bar.offsetHeight;
    if ($app.scrollTop > top) $app.scrollTop = top;
    // Keep the tab in the address so Back from a task returns to it.
    if (location.hash !== `#/arcade/${id}`) history.replaceState(null, '', `#/arcade/${id}`);
  };
  select(tab);
  for (const b of tabs) {
    b.addEventListener('click', () => select(b.dataset.tab));
    b.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(b);
      const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault();
      select(tabs[(j + tabs.length) % tabs.length].dataset.tab, true);
    });
  }
}

/** Go to the arcade on a suite's tab. */
function goArcade(suite) {
  const h = `#/arcade/${suite}`;
  if (location.hash === h) arcadeScreen(suite);
  else location.hash = h;
}

// ---------------------------------------------------------------------------
// Task page
function taskScreen(id) {
  const task = taskById(id);
  if (!task) return arcadeScreen();
  if (task.suite === 'other') return playScreen(id);
  startAttract();
  const methods = B.METHOD_IDS.filter((m) => B.curve(id, m));
  let method = S.getSetting('method', 'tdmpc2');
  if (!methods.includes(method)) method = methods[0];
  let step = Math.min(S.getSetting('step', 100000), method ? B.maxStep(id, method) : 0);
  let speed = S.getSetting(`speed:${task.suite}`, defaultSpeed(task));
  let level = levelOf(task, savedLevel());
  const mine = S.getBest(resultKey(task, level));
  const ex = B.expert(id);
  const bestLine = (b) => (b ? `Your best${assistable(task) ? ` on ${level}` : ''}: <span class="you">${task.suite === 'dmc' ? Math.round(b.score) : b.success ? `solved in ${b.successStep} steps` : 'not solved yet'}</span> (${b.attempts} ${b.attempts === 1 ? 'try' : 'tries'})` : '');

  const robotLine = () => {
    if (!method) return `<p>No published RL curves for this task. Random policy scores <span class="bot">${Math.round(B.randomScore(id))}</span>.</p>`;
    const v = B.scoreAt(id, method, step);
    return task.suite === 'dmc'
      ? `<div class="big-number robot-score">${Math.round(v)}</div><div class="muted small">${B.METHODS[method].name} after ${B.fmtSteps(step)} steps</div>`
      : `<div class="big-number robot-score">${Math.round(v * 100)}%</div><div class="muted small">success rate, ${B.METHODS[method].name} after ${B.fmtSteps(step)} steps</div>`;
  };

  const stillUp = setScreen(`${topbar('arcade')}<section class="screen"><div class="wrap">
    <p><a class="back" href="#/arcade/${task.suite}">← ${suiteName(task.suite)} benchmarks</a></p>
    <div class="task-layout">
      <div>
        <div class="row"><span class="badge ${task.suite}">${suiteName(task.suite)}</span>${pips(task.difficulty)}<code class="muted small">${esc(id)}</code></div>
        <h2 style="margin:10px 0 8px">${esc(task.name)}</h2>
        <p class="muted">${esc(task.blurb)}</p>
        ${tipHTML(id)}
        <div class="panel"><h3>How you're scored</h3>${task.episodic
          ? `<p>The benchmark's own episode: ${WINDOW.toLocaleString('en-US')} control steps (${episodeSeconds(task)} s of simulated time), each paying a reward between 0 and 1 from the original dm_control reward function. Your score is the total, out of 1000, the number RL papers report. Steps before you reach the target score nothing, so be quick.</p>`
          : task.suite === 'dmc'
          ? `<p>No time limit. Every control step pays a reward between 0 and 1 from the original dm_control reward function, and your score is your best ${WINDOW.toLocaleString('en-US')} steps in a row (${episodeSeconds(task)} s of simulated time), out of 1000: the same length as the robots' episodes, so it's the number RL papers report. Beat the robot and the run ends; or press <kbd>Esc</kbd> and End whenever you like.</p>`
          : `<p>You have 500 steps (6.25 s of simulated time) to satisfy Meta-World's success check. The scripted expert policy needs a median of <b>${ex?.medianSteps ?? '?'}</b> steps. A random policy solves it ${Math.round((B.randomScore(id) ?? 0) * 100)}% of the time.</p>`}
          <p id="mybest">${bestLine(mine)}</p>
        </div>
        ${controlsPanel(task)}
      </div>
      <div>
        <div class="panel">
          <h3>Your robot opponent</h3>
          ${methods.length ? `<div class="field"><label for="m">Algorithm</label><select id="m">${methods.map((m) => `<option value="${m}" ${m === method ? 'selected' : ''}>${B.METHODS[m].name} (${B.METHODS[m].year})</option>`).join('')}</select></div>
          <div class="field"><label for="s">Training steps: <span id="slab">${B.fmtSteps(step)}</span></label><input id="s" type="range" min="0" max="${B.maxStep(id, method)}" step="50000" value="${step}"></div>` : ''}
          <div id="robot">${robotLine()}</div>
          <div id="chart">${learningChart(id, { suite: task.suite, opponent: method ? { step, value: B.scoreAt(id, method, step) } : null })}</div>
        </div>
        <div class="panel">
          <div class="field"><label>Speed</label><div class="seg" id="speed">${[0.25, 0.5, 1].map((s) => `<button data-speed="${s}" class="${s === speed ? 'on' : ''}">${s === 1 ? 'Real time' : s + '×'}</button>`).join('')}</div></div>
          <p class="small muted">Speed only changes how fast time passes for you. The benchmark is identical either way, and scores are counted in control steps.</p>
          ${assistable(task) ? ctrlModeHTML(level, task) : ''}
          ${task.suite === 'metaworld' ? `<div class="field"><label>Mode</label><div class="seg" id="mode"><button data-mode="timed" class="on" aria-pressed="true">Timed</button><button data-mode="practice" aria-pressed="false">Practice</button></div></div>
          <p class="small muted" id="modenote">${MODE_NOTE.timed}</p>` : ''}
          ${isTouchOnly() ? '<p class="notice">You will need a keyboard or a gamepad to play.</p>' : ''}
          <div class="row"><button class="btn big" id="play">Play</button>${task.suite === 'metaworld' ? '<button class="btn robot" id="watch">Watch the robot</button>' : ''}<button class="btn ghost" id="replay" ${S.getRun(resultKey(task, level)) ? '' : 'hidden'}>Watch your best run</button></div>
        </div>
        ${task.suite === 'dmc' && POLICIES[id] ? `<div class="panel"><h3>Watch a robot learn</h3>
          <p class="small muted">SAC agents trained for this site on the same benchmark (stable-baselines3, CPU). Pick how much practice it gets, then watch it play live in your browser.</p>
          ${Math.max(...POLICIES[id].map((c) => c.eval_return)) < 50 ? `<p class="small"><b>Spoiler:</b> this robot never figured it out (best score ${Math.round(Math.max(...POLICIES[id].map((c) => c.eval_return)))} after ${B.fmtSteps(POLICIES[id].at(-1).step)} steps). Watch what failure looks like, then show it how it's done.</p>` : ''}
          <div class="field"><label for="ck">Checkpoint</label><select id="ck">${POLICIES[id].map((c) => `<option value="${c.step}">${B.fmtSteps(c.step)} steps (scored ${Math.round(c.eval_return)})</option>`).join('')}</select></div>
          <button class="btn robot" id="watchdmc">Watch it play</button></div>` : ''}
      </div>
    </div>
  </div></section>`);

  const refresh = () => {
    $app.querySelector('#robot').innerHTML = robotLine();
    $app.querySelector('#chart').innerHTML = learningChart(id, { suite: task.suite, opponent: method ? { step, value: B.scoreAt(id, method, step) } : null });
    const lab = $app.querySelector('#slab');
    if (lab) lab.textContent = B.fmtSteps(step);
  };
  $app.querySelector('#m')?.addEventListener('change', (e) => {
    method = e.target.value;
    S.setSetting('method', method);
    const s = $app.querySelector('#s');
    s.max = B.maxStep(id, method);
    step = Math.min(step, +s.max);
    s.value = step;
    refresh();
  });
  $app.querySelector('#s')?.addEventListener('input', (e) => { step = +e.target.value; S.setSetting('step', step); refresh(); });
  $app.querySelectorAll('[data-speed]').forEach((b) => b.addEventListener('click', () => {
    speed = +b.dataset.speed;
    S.setSetting(`speed:${task.suite}`, speed);
    $app.querySelectorAll('[data-speed]').forEach((x) => x.classList.toggle('on', x === b));
  }));
  const opponent = () => (method ? { method, step, value: B.scoreAt(id, method, step) } : null);
  let practice = false;
  $app.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    practice = b.dataset.mode === 'practice';
    $app.querySelectorAll('[data-mode]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    $app.querySelector('#modenote').textContent = MODE_NOTE[b.dataset.mode];
    $app.querySelector('#play').textContent = practice ? 'Start practice' : 'Play';
  }));
  wireCtrlMode((l) => {
    level = levelOf(task, l);
    const panel = $app.querySelector('[data-controls]');
    if (panel) renderControlsPanel(panel, false);
    $app.querySelector('#mybest').innerHTML = bestLine(S.getBest(resultKey(task, level)));
    $app.querySelector('#replay').hidden = !S.getRun(resultKey(task, level));
  }, task);
  $app.querySelector('#play').addEventListener('click', () => (practice ? arcadePractice(task, speed, opponent()) : arcadePlay(task, speed, opponent(), level)));
  $app.querySelector('#watchdmc')?.addEventListener('click', async () => {
    const st = +$app.querySelector('#ck').value;
    try {
      const env = await getEnv(id);
      env.policy = await loadPolicy(id, st);
    } catch (e) {
      if (stillUp()) loadFailed(task.name, e).then(() => taskScreen(id));
      return;
    }
    if (!stillUp()) return; // you left the page, or pressed twice
    const r = await playEpisode({ task, speed: 1, autopilot: true, title: `${task.name} · SAC @ ${B.fmtSteps(st)}` });
    if (r) showResult({ task, r: { ...r, autopilot: true }, opponent: null, mark: { step: st, value: r.score, label: `This robot (SAC trained here, ${B.fmtSteps(st)})` }, buttons: [{ label: 'Back to benchmark', primary: true, on: () => taskScreen(id) }, { label: 'Play it yourself', on: () => arcadePlay(task, speed, opponent(), level) }] });
    else taskScreen(id);
  });
  $app.querySelector('#replay')?.addEventListener('click', async () => {
    const run = S.getRun(resultKey(task, level));
    if (!run) return;
    const r = await playEpisode({ task, speed: run.speed ?? defaultSpeed(task), replay: { actions: run.actions, n: run.n, endless: run.endless, level: run.level }, seed: run.seed, title: `${task.name} · your best run` });
    const same = !r || (task.suite === 'dmc' ? Math.abs(r.score - run.score) < 1e-6 : r.success === run.success && r.successStep === run.successStep);
    if (same) return taskScreen(id);
    setScreen(`<div class="modal"><div class="sheet"><h2>The replay came out different</h2>
      <p class="muted">Recorded: ${task.suite === 'dmc' ? Math.round(run.score) : run.success ? `solved in ${run.successStep} steps` : 'not solved'}. Replayed: ${task.suite === 'dmc' ? Math.round(r.score) : r.success ? `solved in ${r.successStep} steps` : 'not solved'}. The physics engine or the site changed since you recorded it, so the same inputs no longer give the same result.</p>
      <button class="btn" id="ok">Back to benchmark</button></div></div>`);
    $app.querySelector('#ok').addEventListener('click', () => taskScreen(id));
  });
  $app.querySelector('#watch')?.addEventListener('click', async () => {
    await playEpisode({ task, speed, autopilot: true, title: `${task.name} · robot demo`, opponent: null });
    taskScreen(id);
  });
}

function episodeSeconds(task) {
  const dt = { cartpole: 0.01, pendulum: 0.02, point_mass: 0.02, reacher: 0.02, ball_in_cup: 0.02, finger: 0.02, acrobot: 0.01, cheetah: 0.01, walker: 0.025, hopper: 0.02, humanoid: 0.025 }[task.domain] ?? 0.02;
  return Math.round(dt * task.horizon);
}

async function arcadePlay(task, speed, opponent, level = 'hard') {
  stopAttract();
  level = levelOf(task, level);
  // DMC: no time limit (best 1000 steps in a row), except reach-and-hold tasks; Meta-World keeps its 500-step benchmark
  const r = await playEpisode({ task, speed, opponent, title: task.name, allowRestart: true, endless: task.suite === 'dmc' && !task.episodic, level, myBest: S.getBest(resultKey(task, level))?.score ?? null, bank: (x) => S.recordResult(resultKey(task, level), x) });
  if (!r) return taskScreen(task.id);
  const pb = S.recordResult(resultKey(task, level), r);
  showResult({
    task, r, opponent, pb,
    buttons: [
      { label: 'Play again', primary: true, on: () => arcadePlay(task, speed, opponent, level) },
      { label: 'Back to benchmark', on: () => taskScreen(task.id) },
      { label: 'All benchmarks', on: () => goArcade(task.suite) },
    ],
  });
}

const MODE_NOTE = {
  timed: 'The real benchmark: 500 steps, and your best run is saved.',
  practice: 'No step limit and a live distance-to-goal readout. Practice runs don\'t count toward your best and aren\'t saved as replays.',
};

/** Meta-World practice: no step limit, nothing recorded. */
async function arcadePractice(task, speed, opponent) {
  stopAttract();
  const r = await playEpisode({ task, speed, title: `${task.name} · practice`, allowRestart: true, practice: true });
  if (!r) return taskScreen(task.id);
  showResult({
    task, r, opponent: null, verdict: { win: null },
    header: '<p class="notice small">Practice run: it doesn\'t count toward your best and isn\'t saved as a replay.</p>',
    buttons: [
      { label: 'Practice again', primary: true, on: () => arcadePractice(task, speed, opponent) },
      { label: 'Play for real', on: () => arcadePlay(task, speed, opponent) },
      { label: 'Back to benchmark', on: () => taskScreen(task.id) },
    ],
  });
}

/** A Meta-World task's distance-to-goal, for the practice HUD. */
const fmtDist = (d, unit) => (unit === 'rad' ? `${((Math.max(0, d) * 180) / Math.PI).toFixed(1)}°` : `${(Math.max(0, d) * 100).toFixed(1)} cm`);

/**
 * A seed for one of the benchmark's own random starts, tried first with no
 * input at all. 'loose' (Ball catch): not one of the 1 in 5 that drop the ball
 * straight into the cup, which would hand you a win. 'standing' (Walker): one
 * of the 1 in 3 that land on their feet.
 */
function pickSeed(env, start) {
  const idle = new Array(env.nInputs).fill(0);
  const secs = start === 'loose' ? 3 : 1.5;
  let seed = newSeed();
  for (let tries = 0; tries < 60; tries++, seed = newSeed()) {
    env.reset(seed);
    let good = true;
    for (let t = 0, n = Math.round(secs / env.controlDt); t < n && good; t++) {
      env.step(idle);
      if (start === 'loose') good = env.lastReward === 0;
      else if (t > n / 2) good = env.p.xpos('torso')[2] > 1 && env.p.xmat('torso', 'zz') > 0.7;
    }
    if (good) break;
  }
  return seed;
}

// ---------------------------------------------------------------------------
// Playing an episode
/**
 * Loads the task, shows the HUD, counts down, runs one episode.
 * Resolves with {suite, score, success, successStep, steps, seed} or null if quit.
 */
async function playEpisode({ task, speed, steps = null, autopilot = false, opponent = null, title, allowRestart = false, seed: fixedSeed = null, replay = null, practice = false, endless = false, level = 'hard', start = null, board = null, player = 'You', myBest = null, bank = null, train = null }) {
  // `replay` = {actions: Float32Array, n, endless, level}: play back recorded inputs (your best run)
  // `practice` (Meta-World): no step limit, distance readout, nothing recorded
  // `endless` (DMC): no time limit; the score is your best WINDOW steps in a
  //   row, and the run ends once that beats the target (or when you end it)
  // `level` (DMC legged bodies): 'easy' | 'medium' | 'hard', see DmcEnv.setLevel
  // `start`: 'loose' | 'standing', which random starts you can get (pickSeed)
  // `steps` (Meta-World): how many you get, if not the benchmark's 500
  // `board`: robots [{name, value}], best first, shown as a live leaderboard
  // `myBest`: your best score so far, shown on that board as "Your best"
  // `train`: Train mode, options for game/augment.js
  // `bank(result)`: saves a no-time-limit run you walk away from (restart, quit)
  //   if it was your best: its score is as real as one you End
  if (replay) {
    autopilot = true;
    endless = !!replay.endless;
    level = replay.level ?? 'hard';
    steps = replay.actions.length / replay.n;
  }
  stopAttract();
  input.enabled = true;
  const stillUp = setScreen(`<div class="loading"><div><div class="spinner"></div><div class="display">Loading ${esc(title)}…</div></div></div>`, { playing: true });
  const left = new Promise(() => {}); // you left the page while it loaded: no result, ever
  let env;
  try {
    ensureRenderer();
    env = await getEnv(task.id);
  } catch (e) {
    return stillUp() ? loadFailed(title, e) : left;
  }
  if (!stillUp()) return left;
  const goalValue = opponent?.value ?? null;
  endless = endless && env.suite === 'dmc';
  env.setSteps?.(steps);
  env.setPractice?.(practice);
  env.setLevel?.(level);
  env.setEndless?.(endless, replay ? replay.actions.length / replay.n : Infinity);
  if (env.suite === 'dmc') env.goal = endless && !replay ? goalValue : null;
  const seed = fixedSeed ?? (start ? pickSeed(env, start) : newSeed());
  env.reset(seed);
  const r3 = ensureRenderer();
  setupScene(r3, env);
  input.setControls(env.controls ?? env.task.controls);
  const keyMap = KEYS.getKeyMap(task);
  input.setRemap(keyMap);
  // R restarts at once, unless this game plays with R
  const playKeys = (env.controls ?? env.task.controls).flatMap((c) => [...(c.neg ?? []), ...(c.pos ?? []), ...(c.toggle ?? [])]);
  const quickRestart = allowRestart && !replay && !autopilot && !playKeys.includes('KeyR') && !('KeyR' in keyMap);

  const isMw = env.suite === 'metaworld';
  const isMaze = env.suite === 'maze';
  const noLimit = practice || endless;
  if (replay || autopilot) board = null;
  const keys = controlsAt(task, env.level).map((c) => c.toggle
    ? `<span class="k">${keycaps(c.toggle, keyMap)} ${esc(c.label)}</span>`
    : `<span class="k">${c.neg.length ? pairKeys(c).map((k) => keycaps([k], keyMap)).join('') : keycaps([c.pos[0]], keyMap)} ${esc(c.label)}</span>`).join('');

  setScreen(`<div class="hud">
    <div class="hud-top">
      <div class="hud-box hud-title">${board ? '' : `<span class="badge ${task.suite}">${suiteName(task.suite)}</span>`}<span class="name">${esc(title)}</span>${practice ? '<span class="you small">NOT RECORDED</span>' : replay ? '<span class="you small">REPLAY</span>' : autopilot ? '<span class="bot small">ROBOT DRIVING</span>' : ''}${train ? '<span class="you small" id="aug"></span>' : env.assist ? `<span class="you small">${env.level.toUpperCase()} CONTROLS</span>` : ''}</div>
      <div class="hud-box hud-time"><div class="row" style="justify-content:space-between"><span class="small muted">${noLimit ? 'NO TIME LIMIT' : 'TIME'}</span><span class="small" id="tlabel"></span></div>${noLimit ? '' : '<div class="bar"><i id="tbar"></i></div>'}</div>
      <div class="hud-box hud-score">${isMw
        ? `<div class="line"><span>GOAL</span><div class="bar goal"><i id="gbar"></i></div><span class="num" id="gnum">0%</span></div>
           ${board ? '<div class="line"><span class="you">SCORE</span><span></span><span class="num" id="ynum">0</span></div>' : `<div class="line"><span>STEPS</span><div class="bar you"><i id="sbar"></i>${B.expert(task.id) ? `<span class="mark" style="left:${(B.expert(task.id).medianSteps / env.horizon) * 100}%" title="Robot expert median"></span>` : ''}</div><span class="num" id="snum">0</span></div>`}
           ${practice ? `<div class="line"><span>TO GOAL</span><span class="dist" id="dnum"></span><span></span></div>` : ''}
           <div class="line"><span>GRIP</span><span class="grip" id="grip">OPEN</span><span></span></div>`
        : isMaze
          ? `<div class="line"><span class="you">FOUND</span><span></span><span class="num" id="ynum">0</span></div>
           <div class="line maze-find"><span>FIND</span><span class="maze-ball"><i id="mswatch"></i><b id="mname"></b></span><span></span></div>
           <div class="small muted">Its colour is on the border too</div>`
        : endless
          ? `<div class="line"><span class="you">BEST</span><div class="bar you"><i id="ybar"></i>${goalValue !== null ? `<span class="mark" style="left:${goalValue / 10}%" title="The robot's score"></span>` : ''}</div><span class="num" id="ynum">0</span></div>
           <div class="line"><span>NOW</span><div class="bar"><i id="wbar"></i></div><span class="num" id="wnum">0</span></div>
           <div class="small muted">${goalValue !== null ? `Beat <b class="bot">${Math.round(goalValue)}</b> over any ${WINDOW.toLocaleString('en-US')} steps in a row` : `Score: your best ${WINDOW.toLocaleString('en-US')} steps in a row`}</div>`
          : `<div class="line">${autopilot && !replay ? '<span class="bot">ROBOT</span>' : '<span class="you">YOU</span>'}<div class="bar ${autopilot && !replay ? 'bot' : 'you'}"><i id="ybar"></i>${goalValue !== null ? `<span class="mark" style="left:${goalValue / 10}%"></span>` : ''}</div><span class="num" id="ynum">0</span></div>
           ${goalValue !== null ? `<div class="line"><span class="bot">ROBOT</span><div class="bar bot"><i id="rbar"></i></div><span class="num" id="rnum">0</span></div><div class="small muted">Robot bar = its pace toward ${Math.round(goalValue)}</div>` : ''}`}
      </div>
    </div>
    ${board ? '<div class="hud-box hud-board" id="board"></div>' : ''}
    <div class="hud-bottom">
      <div class="hud-box hud-keys">${replay ? '<span class="k">Replaying your recorded inputs: same seed, same physics, same result.</span>' : autopilot ? `<span class="k">Sit back. ${isMw ? 'This is Meta-World\'s scripted expert.' : 'A SAC agent trained for this site is driving.'}</span>` : keys}</div>
      <div class="row" style="align-items:flex-end">${isMw || isMaze || board ? '' : '<div class="reward-meter" title="reward this step"><i id="rmeter"></i></div>'}
        <div class="hud-box hud-hint"><kbd>Esc</kbd> ${endless && !autopilot ? 'end' : 'pause'}${quickRestart ? ' · <kbd>R</kbd> restart' : ''}${isMaze ? '' : ' · <kbd>C</kbd> camera'}${isMw ? ' · <kbd>V</kbd> side view' : ''}${speed === 1 || isMaze ? '' : `<br/>speed ${speed}×`}</div></div>
    </div>
  </div><div id="overlay"></div>`, { playing: true });

  const $ = (sel) => $app.querySelector(sel);
  // Keep the Meta-World side-view inset in the free space between the HUD
  // boxes: top-right normally, left of the screen with touch controls.
  const placeInset = () => {
    if (!isMw) return;
    const top = ($('.hud-top')?.getBoundingClientRect().bottom ?? 140) + 10;
    const lower = $('.tcluster.left') ?? $('.hud-keys');
    const bottom = lower ? innerHeight - lower.getBoundingClientRect().top + 10 : 16;
    r3.insetLayout = { side: unTouch || board ? 'left' : 'right', top, bottom }; // the board has the right
  };
  addEventListener('resize', placeInset);
  // Maze on a wide screen: the view is a centred square, so the HUD moves into
  // the columns beside it (title, clock and score left; the board right)
  const fitSides = () => {
    if (!isMaze) return;
    const side = (innerWidth - Math.min(innerWidth, innerHeight)) / 2;
    $('.hud').classList.toggle('maze-sides', side >= 190);
    $('.hud').style.setProperty('--side', `${Math.floor(side)}px`);
  };
  fitSides();
  addEventListener('resize', fitSides);
  let unTouch = null;
  const addTouch = () => {
    if (unTouch || autopilot) return;
    $('.hud').classList.add('touch-mode');
    unTouch = mountTouchControls($('.hud'), input, env.controls ?? env.task.controls, { metaworld: isMw, camera: !isMaze, fine: !isMaze });
    placeInset();
  };
  if (touchSeen || prefersTouch()) addTouch();
  placeInset();
  const onFirstTouch = (e) => { if (e.pointerType === 'touch') addTouch(); };
  window.addEventListener('pointerdown', onFirstTouch);
  // live leaderboard: redrawn when your score changes; a toast for each robot you pass
  let shownBest = -1;
  let passed = 0;
  let pbShown = false;
  const boardEl = $('#board');
  if (boardEl) boardEl.style.top = `${($('.hud-top')?.getBoundingClientRect().bottom ?? 110) + 10}px`;
  // your best so far rides along on the board, but isn't a robot to pass
  const shownBoard = board && myBest !== null ? [...board, { name: 'Your best', value: myBest, mine: true }].sort((a, b) => b.value - a.value) : board;
  /** Redraw the board; returns true if it showed a toast (a robot passed, or your best). */
  const drawBoard = (best, falling = false) => {
    const v = num(task, best);
    if (v === shownBest) return false;
    shownBest = v;
    boardEl.innerHTML = '<div class="small muted">HIGH SCORES</div>' + boardRows(shownBoard, best, player).map((row) => (row.gap
      ? '<div class="brow gap" aria-hidden="true">⋯</div>'
      : `<div class="brow${row.you ? ' you' : ''}${row.human ? ' human' : ''}${row.mine ? ' mine' : ''}"><span>${esc(row.name)}</span><b>${num(task, row.value)}</b></div>`)).join('');
    const below = board.filter((b) => b.value < best).length;
    if (!acted || falling) { passed = below; return false; } // standing there isn't passing anyone
    const pass = below > passed;
    const pb = !pbShown && myBest !== null && best > myBest;
    if (pb) pbShown = true;
    if (pass || pb) {
      const msg = pass ? (below < board.length ? `Passed ${board[board.length - below].name}` : 'Top of the board!') : '';
      toast(msg && pb ? `${msg} · new best!` : msg || 'New best!');
      sfx.tick();
    }
    passed = below;
    return pass || pb;
  };
  const toast = (text) => {
    const ov = $('#overlay');
    ov.querySelector('.toast')?.remove();
    ov.style.setProperty('--under-hud', `${Math.max(92, $app.querySelector('.hud-top').getBoundingClientRect().bottom + 6)}px`); // clear of the score on a phone
    ov.insertAdjacentHTML('beforeend', `<div class="toast" role="status">${esc(text)}</div>`);
    const t = ov.lastElementChild;
    setTimeout(() => t.remove(), 1900);
  };
  // small rewards along the way: a rising blip for every 100 points, and a
  // call when you get to the target or lose it (Park)
  let acted = isMaze; // have you touched the controls yet?
  let hundreds = 0;
  let holding = false;
  let heldAt = -Infinity;
  const juice = (e, score, toasted) => {
    const h = Math.floor(score / 100);
    if (h > hundreds) {
      hundreds = h;
      sfx.points(h);
      els.ynum.classList.remove('pop');
      void els.ynum.offsetWidth; // restart the animation
      els.ynum.classList.add('pop');
      if (!toasted && acted) { toast(`${h * 100}!`); toasted = true; }
    }
    const on = e.lastReward > 0.5;
    if (on === holding) return;
    holding = on;
    const now = performance.now();
    if (now - heldAt < 400) return; // bouncing in and out
    heldAt = now;
    if (on) sfx.solved();
    else sfx.drop();
    if (!toasted) toast(on ? 'Got it! Hold on' : 'Lost it!');
  };
  let shownFalls = 0;
  let caught = 0;
  let shownColor = null;
  let shownRet = 0;
  // maze: where you rolled and where you found each ball, drawn on the map afterwards
  const trail = isMaze && !autopilot ? { path: [], finds: [] } : null;
  const notePose = () => {
    const { x, y } = env.pose();
    const last = trail.path.at(-1);
    if (!last || Math.hypot(x - last[0], y - last[1]) > 0.2) trail.path.push([x, y]);
    return { x, y };
  };
  if (trail) notePose();
  const els = { mswatch: $('#mswatch'), mname: $('#mname'), tbar: $('#tbar'), tlabel: $('#tlabel'), ybar: $('#ybar'), ynum: $('#ynum'), wbar: $('#wbar'), wnum: $('#wnum'), rbar: $('#rbar'), rnum: $('#rnum'), gbar: $('#gbar'), gnum: $('#gnum'), sbar: $('#sbar'), snum: $('#snum'), dnum: $('#dnum'), grip: $('#grip'), rmeter: $('#rmeter') };
  const overlay = $('#overlay');
  let lastT = -1;
  let bannerShown = false;
  const updateHud = (e) => {
    if (e.t === lastT) return;
    lastT = e.t;
    acted ||= !!runner?.lastAction?.some((v) => v);
    const frac = Math.min(1, e.t / e.horizon);
    if (noLimit) els.tlabel.textContent = `${(e.t * e.controlDt / speed).toFixed(1)} s`;
    else {
      els.tbar.style.width = `${frac * 100}%`;
      els.tlabel.textContent = `${((e.horizon - e.t) * e.controlDt / speed).toFixed(1)} s left`;
    }
    if (els.dnum) {
      const thr = e.task.threshold ?? 0;
      els.dnum.innerHTML = `${fmtDist(e.dist, e.task.unit)} <span class="muted">need ${thr > 0 ? '≤ ' + fmtDist(thr, e.task.unit) : '0'}</span>`;
      els.dnum.classList.toggle('ok', e.dist <= thr);
    }
    if (isMw) {
      els.gbar.style.width = `${e.progress * 100}%`;
      els.gnum.textContent = `${Math.round(e.progress * 100)}%`;
      if (board) { // what solving it right now would score: it only goes down
        const s = e.success ? runScore({ suite: e.suite, success: true, successStep: e.successStep }, e.horizon) : Math.max(0, e.horizon - e.t);
        els.ynum.textContent = s;
        drawBoard(s, true);
      } else {
        els.sbar.style.width = `${frac * 100}%`;
        els.snum.textContent = e.t;
      }
      const closed = (runner?.lastAction?.[3] ?? -1) > 0;
      els.grip.textContent = closed ? 'CLOSED' : 'OPEN';
      els.grip.classList.toggle('closed', closed);
      if (e.success && !bannerShown) {
        bannerShown = true;
        if (!autopilot) sfx.solved();
        overlay.insertAdjacentHTML('beforeend', `<div class="banner">SOLVED IN ${e.successStep} STEPS!</div>`);
      }
    } else if (isMaze) {
      els.ynum.textContent = e.ret;
      const at = trail ? notePose() : null;
      const passedOne = board ? drawBoard(e.ret) : false;
      if (e.ret > shownRet) {
        shownRet = e.ret;
        if (at && shownColor) trail.finds.push({ ...at, rgb: shownColor.rgb, i: trail.path.length - 1 }); // the ball you just found
        if (!passedOne) { toast(e.ret % 5 ? '+1' : `${e.ret} balls!`); sfx.points(e.ret); }
      }
      const col = e.targetColor;
      if (col !== shownColor) {
        shownColor = col;
        r3.setBorder(col.rgb);
        els.mswatch.style.background = `rgb(${col.rgb.map((v) => Math.round(v * 255)).join(',')})`;
        els.mname.textContent = col.name;
      }
    } else if (endless) {
      els.ybar.style.width = `${e.best / 10}%`;
      els.ynum.textContent = Math.round(e.best);
      els.wbar.style.width = `${e.windowRet / 10}%`;
      els.wnum.textContent = Math.round(e.windowRet);
      if (els.rmeter) els.rmeter.style.height = `${e.lastReward * 100}%`;
      if (e.falls > shownFalls) {
        shownFalls = e.falls;
        if (!autopilot) toast('Back on your feet');
      }
    } else {
      els.ybar.style.width = `${e.ret / 10}%`;
      els.ynum.textContent = Math.round(e.ret);
      if (els.rbar) {
        els.rbar.style.width = `${(goalValue * frac) / 10}%`;
        els.rnum.textContent = Math.round(goalValue * frac);
      }
      if (els.rmeter) els.rmeter.style.height = `${e.lastReward * 100}%`;
      if (board) juice(e, e.ret, drawBoard(e.ret));
      if (start === 'loose' && runner) { // the ball is in the cup and staying there: no need to watch that in slow motion
        caught = e.lastReward > 0.5 ? caught + 1 : 0;
        runner.speed = caught > 25 ? 2 : speed;
      }
    }
  };

  return new Promise((resolve) => {
    let paused = false;
    let ended = false; // time's up, the result is half a second away
    let finished = false;
    const unTrain = train && augment(r3.renderer.domElement, { ...train, rng: new Rng(seed + 2), tag: $('#aug'), waiting: () => paused || ended || !runner?.running });
    const unKey = input.onKey((code) => {
      if (ended) return; // a late R would throw the score away
      if (code === 'KeyC' && !isMaze) r3.cycleCamera(); // the maze is played first person, like the benchmark
      if (code === 'KeyV' && isMw) r3.setInset(r3.inset ? null : setupInsetDef());
      if (code === 'Escape' && runner && !finished) togglePause();
      if (code === 'KeyR' && quickRestart && !paused && !finished) restart();
    });
    const setupInsetDef = () => ({ name: 'Side', pos: [1.05, 0.68, 0.38], target: [0, 0.68, 0.12], fov: 42 });
    const onHide = () => { if (document.hidden && runner && !paused && !ended && !finished) togglePause(); }; // the countdown waits too
    document.addEventListener('visibilitychange', onHide);
    const cleanup = () => {
      cancelEpisode = null;
      unKey();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pointerdown', onFirstTouch);
      removeEventListener('resize', placeInset);
      removeEventListener('resize', fitSides);
      unTouch?.();
      unTrain?.();
      r3.insetLayout = null;
      env.setSteps?.(null);
      env.setPractice?.(false);
      env.setLevel?.('hard');
      env.setEndless?.(false);
      if (env.suite === 'dmc') env.goal = null;
      input.setRemap(null);
    };
    const done = (val) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(val);
    };
    const resultOf = (e) => ({ suite: e.suite, score: e.score, ret: e.ret, success: !!e.success, successStep: e.successStep ?? null, steps: e.t, seed, speed, autopilot, endless, level: e.level ?? 'hard', tape: run.tape, nInputs: env.nInputs, trail });
    const bankRun = () => {
      if (!bank || !endless || autopilot || finished || !(env.best > (myBest ?? 0))) return;
      bank(resultOf(env));
      myBest = env.best;
    };
    cancelEpisode = () => {
      if (finished) return;
      bankRun();
      finished = true;
      stopRunner();
      cleanup();
    };
    const restart = () => {
      bankRun();
      stopRunner();
      cleanup();
      finished = true;
      playEpisode({ task, speed, steps, autopilot, opponent, title, allowRestart, seed: fixedSeed, replay, practice, endless, level, start, board, player, myBest, bank, train }).then(resolve);
    };
    let focusBeforePause = null;
    const togglePause = () => {
      paused = !paused;
      runner.pause(paused);
      if (paused) {
        focusBeforePause = document.activeElement;
        const canEnd = endless && !autopilot;
        overlay.innerHTML = `<div class="modal"><div class="sheet"><h2>Paused</h2><p class="muted">${canEnd ? `The benchmark is frozen. <b>End</b> scores your best ${WINDOW.toLocaleString('en-US')} steps so far (${Math.round(env.best)}).` : 'The benchmark is frozen mid-episode.'}</p><div class="row">
          <button class="btn" id="resume">Resume</button>${canEnd ? '<button class="btn ghost" id="end">End</button>' : ''}${allowRestart ? '<button class="btn ghost" id="restart">Restart</button>' : ''}<button class="btn ghost" id="quit">Quit</button></div></div></div>`;
        overlay.querySelector('#resume').onclick = togglePause;
        overlay.querySelector('#end')?.addEventListener('click', () => { overlay.innerHTML = ''; paused = false; env.finish(); runner.finish(); });
        overlay.querySelector('#restart')?.addEventListener('click', restart);
        overlay.querySelector('#quit').onclick = () => { bankRun(); stopRunner(); done(null); };
        asDialog(overlay.querySelector('.modal'));
        overlay.querySelector('#resume').focus();
      } else {
        overlay.innerHTML = '';
        // back to where you were (a touch button), or nowhere so keys drive the robot
        if (focusBeforePause?.isConnected && focusBeforePause !== document.body) focusBeforePause.focus();
        else document.activeElement?.blur?.();
      }
    };

    stopRunner();
    const run = (runner = new EpisodeRunner({
      env, renderer: r3, input, speed, autopilot,
      record: !autopilot && !practice && !isMaze, // maze runs aren't kept for replay
      // past the end of the tape (the replay diverged): no input
      replay: replay && ((t) => (t < replay.actions.length / replay.n ? Array.from(replay.actions.subarray(t * replay.n, (t + 1) * replay.n)) : new Array(replay.n).fill(0))),
      onFrame: updateHud,
      onEnd: (e) => {
        ended = true;
        const beat = endless && e.goal !== null && e.best > e.goal;
        if (beat) {
          sfx.solved();
          overlay.insertAdjacentHTML('beforeend', '<div class="banner">YOU BEAT THE ROBOT!</div>');
        }
        setTimeout(() => {
          stopRunner();
          if (trail) notePose();
          done(resultOf(e));
        }, (isMw && e.success) || beat ? 1300 : 500);
      },
    }));
    runner.show();
    // countdown: 3-2-1 with the goal the first time, just READY? when you go again
    const game = board && gameById(task.id);
    const goal = board && (isMaze ? MAZE_GOAL : game?.goal);
    const quick = autopilot || lastPlayed === playedKey(task, train);
    lastPlayed = autopilot ? null : playedKey(task, train);
    let n = quick ? 1 : 3;
    const tick = () => {
      if (finished) return;
      if (paused) return void setTimeout(tick, 150); // the pause menu is up: hold the countdown, don't draw over it
      if (n === 0) {
        sfx.go();
        overlay.innerHTML = '<div class="countdown"><span>GO!</span></div>';
        setTimeout(() => { if (overlay.querySelector('.countdown')) overlay.innerHTML = ''; }, 700);
        runner.play();
        return;
      }
      overlay.innerHTML = `<div class="countdown"><span>${quick ? 'Ready?' : n}</span>${goal ? `<p>${esc(goal)}</p>` : ''}${game?.note && !quick ? `<p class="how">${esc(train ? TRAIN_HOW : game.note)}</p>` : ''}</div>`;
      sfx.tick();
      n--;
      setTimeout(tick, quick ? 650 : 800);
    };
    tick();
  });
}

// ---------------------------------------------------------------------------
// Results
function verdictFor(task, r, opponent, target) {
  if (task.suite === 'dmc') {
    const goal = target ?? opponent?.value;
    if (goal === undefined || goal === null) return { win: null };
    return { win: r.score > goal, goal };
  }
  return { win: r.success };
}

function equivHTML(task, r) {
  if (task.suite === 'dmc') {
    const eq = B.equivalents(task.id, r.score);
    if (!eq.length) return '';
    const rand = B.randomScore(task.id);
    const lines = eq.map(({ method, steps, final }) => {
      const name = `<b>${B.METHODS[method].name}</b>`;
      if (steps === null) return `<div>${name} never reached ${Math.round(r.score)} (it tops out at ${Math.round(final)}). <span class="you">You beat it outright.</span></div>`;
      if (steps === 0) return `<div>${name} matched you before training even started.</div>`;
      return `<div>${name} needed <span class="bot">${B.fmtSteps(steps)}</span> practice steps to score this.</div>`;
    });
    return `<div class="equivs">${r.score < rand ? `<div class="muted">A random policy averages ${Math.round(rand)} here. Keep at it!</div>` : ''}${lines.join('')}</div>`;
  }
  const ex = B.expert(task.id);
  const lines = [];
  if (r.success && ex) {
    lines.push(r.successStep <= ex.medianSteps
      ? `<div><span class="you">Faster than the scripted expert!</span> It needs ${ex.medianSteps} steps (median).</div>`
      : `<div>The scripted expert needs ${ex.medianSteps} steps (median). You took ${r.successStep}.</div>`);
  }
  for (const m of B.METHOD_IDS) {
    if (!B.curve(task.id, m)) continue;
    const s = B.stepsToReach(task.id, m, 0.5);
    lines.push(`<div><b>${B.METHODS[m].name}</b> ${s === null ? 'never got to a 50% success rate' : `needed <span class="bot">${B.fmtSteps(s)}</span> steps to solve this half the time`}.</div>`);
  }
  return `<div class="equivs">${lines.join('')}</div>`;
}

function showResult({ task, r, opponent, pb, buttons, verdict: forced, target, header = '', mark = null }) {
  input.enabled = true;
  const v = forced ?? verdictFor(task, r, opponent, target);
  const isMw = task.suite === 'metaworld';
  const yours = isMw ? (r.success ? `Solved in ${r.successStep}` : 'Not solved') : Math.round(r.score);
  let botTxt = '';
  if (opponent) botTxt = isMw ? `${Math.round(opponent.value * 100)}% success` : Math.round(opponent.value);
  const title = r.autopilot
    ? `<div class="verdict" style="color:var(--robot)">${isMw ? (r.success ? `Robot solved it in ${r.successStep} steps` : 'Even the robot missed this one') : `The robot scored ${Math.round(r.score)}`}</div>`
    : v.win === null ? `<div class="verdict">${isMw ? (r.success ? 'Solved!' : 'Time!') : `You scored ${Math.round(r.score)}`}</div>`
    : `<div class="verdict ${v.win ? 'win' : 'lose'}">${v.win ? 'You beat the robot!' : 'The robot wins this one'}</div>`;
  const humanLine = isMw ? (r.success ? 1 : 0) : r.score;
  if (!r.autopilot && v.win === true) sfx.win();
  else if (!r.autopilot && v.win === false) sfx.lose();
  setScreen(`<div class="modal"><div class="sheet">
    ${header}
    <div class="row" style="justify-content:space-between"><span class="row" style="gap:6px"><span class="badge ${task.suite}">${suiteName(task.suite)}</span>${r.level && r.level !== 'hard' ? `<span class="badge assisted">${LEVEL_NAME[r.level]} controls</span>` : ''}</span>${pb && !r.autopilot ? '<span class="badge" style="background:var(--gold);color:#1b1300">New personal best</span>' : ''}</div>
    ${title}
    ${r.autopilot ? '' : `<div class="versus">
      <div class="side"><div class="who you">You</div><div class="big-number you">${yours}</div>${isMw ? `<div class="small muted">${r.steps} steps used</div>` : `<div class="small muted">${r.endless ? `best ${WINDOW.toLocaleString('en-US')} steps in a row` : 'out of 1000'}</div>`}</div>
      <div class="vs">VS</div>
      <div class="side"><div class="who bot">${opponent ? `${B.METHODS[opponent.method].name} @ ${B.fmtSteps(opponent.step)}` : 'Robot'}</div><div class="big-number bot">${botTxt || '—'}</div>${v.goal !== undefined && !isMw ? `<div class="small muted">target ${Math.round(v.goal)}</div>` : ''}</div>
    </div>`}
    ${r.autopilot ? '' : equivHTML(task, r)}
    ${learningChart(task.id, { suite: task.suite, human: r.autopilot ? null : humanLine, opponent: opponent ? { step: opponent.step, value: opponent.value } : null, mark })}
    <div class="row" style="margin-top:16px">${buttons.map((b, i) => `<button class="btn ${b.primary ? '' : 'ghost'}" data-b="${i}">${esc(b.label)}</button>`).join('')}</div>
  </div></div>`, { playing: false });
  $app.querySelectorAll('[data-b]').forEach((el) => el.addEventListener('click', () => buttons[+el.dataset.b].on()));
  $app.querySelector('[data-b]')?.focus();
}

// ---------------------------------------------------------------------------
// Daily challenge
function dailyOpponent(task) {
  // DMC: the published SAC agent at 100K steps (or the first method with a
  // curve). Meta-World: SAC at 1M steps, plus the scripted expert's pace.
  const step = task.suite === 'dmc' ? 100000 : 1000000;
  const method = ['sac', 'tdmpc2', 'dreamerv3', 'tdmpc'].find((m) => B.curve(task.id, m));
  if (!method) {
    // no published curve (point mass): our own SAC, last checkpoint up to 200K
    const ck = (POLICIES[task.id] ?? []).filter((c) => c.step <= 200000).at(-1);
    return ck ? { method: 'sac-here', step: ck.step, value: ck.eval_return, name: `${B.METHODS['sac-here'].name} @ ${B.fmtSteps(ck.step)}` } : null;
  }
  return { method, step, value: B.scoreAt(task.id, method, step), name: `${B.METHODS[method].name} @ ${B.fmtSteps(step)}`, expertSteps: B.expert(task.id)?.medianSteps };
}

/** The home screen's link to the daily challenge: today's task, and a dot until you've played it. */
function dailyLink() {
  const d = DAILY.daily();
  const t = taskById(d.taskId);
  const played = !!S.getDaily(d.key);
  return `<a href="#/daily" class="io-daily${played ? '' : ' new'}">Daily: ${esc(t?.name ?? 'challenge')}${played ? ' <span aria-label="played">✓</span>' : '<span class="sr-only"> (not played yet)</span>'}</a>`;
}

const untilTomorrow = () => {
  const m = Math.ceil(DAILY.msUntilTomorrow() / 60000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};

/** Share a result with the site's link: the phone's share sheet, or copied for pasting (button `b` says so). */
async function shareResult(b, text) {
  const url = `${location.origin}${location.pathname}`;
  if (navigator.share && isTouchOnly()) {
    try { await navigator.share({ text, url }); return; } catch (err) { if (err?.name === 'AbortError') return; }
  }
  b.textContent = (await copyText(`${text}${text.includes('\n') ? '\n' : ' '}${url}`)) ? 'Copied!' : 'Copy failed';
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
    return ok;
  }
}

function dailyShare(d, task) {
  const rec = S.getDaily(d.key);
  if (!rec) return '';
  const opp = dailyOpponent(task);
  return DAILY.shareText({
    n: d.n, taskName: task.name, suite: task.suite, best: rec.best, tries: rec.tries,
    opponent: opp && { value: opp.value, name: opp.name, expertSteps: opp.expertSteps },
    url: `${location.origin}${location.pathname}#/daily`,
  });
}

function dailyScreen() {
  startAttract();
  const d = DAILY.daily();
  const task = taskById(d.taskId);
  const rec = S.getDaily(d.key);
  const opp = dailyOpponent(task);
  const isMw = task.suite === 'metaworld';
  const streak = S.dailyStreak(d.key, DAILY.prevKey);
  const bestTxt = !rec ? '' : isMw
    ? (rec.best.success ? `solved in <span class="you">${rec.best.successStep}</span> steps` : 'not solved yet')
    : `<span class="you">${Math.round(rec.best.score)}</span> / 1000`;
  const goal = !opp ? '' : isMw
    ? `Solve it inside 500 steps. The scripted expert takes ${opp.expertSteps ?? '?'} steps; ${esc(opp.name)} solves it ${Math.round(opp.value * 100)}% of the time.`
    : `Beat <b class="bot">${Math.round(opp.value)}</b>, what ${esc(opp.name)} scores.`;
  const share = dailyShare(d, task);
  setScreen(`${topbar('daily')}<section class="screen"><div class="wrap daily-layout">
    <div class="round-card">
      <div class="eyebrow">DAILY CHALLENGE #${d.n} · ${d.key}</div>
      <h2>${esc(task.name)}</h2>
      <div class="row"><span class="badge ${task.suite}">${suiteName(task.suite)}</span>${pips(task.difficulty)}</div>
      <p class="muted" style="margin:0">${esc(task.blurb)}</p>
      ${tipHTML(task.id)}
      <div class="panel"><h3>Today's rules</h3>
        <p>Everyone gets the same benchmark and the same starting state today, so scores compare directly. Play as many times as you like; your best counts.</p>
        <p>${goal}</p>
        <p class="small muted">Speed: ${defaultSpeed(task) === 1 ? 'real time' : `${defaultSpeed(task)}×`} · next challenge in ${untilTomorrow()}${streak > 1 ? ` · ${streak}-day streak` : ''}</p>
      </div>
      ${rec ? `<div class="panel"><h3>Your best today</h3><p style="margin:0 0 10px">${bestTxt} · ${rec.tries} ${rec.tries === 1 ? 'try' : 'tries'}</p><pre class="share" id="share">${esc(share)}</pre></div>` : ''}
      <div class="row">
        <button class="btn big" id="play">${rec ? 'Try again' : 'Play today\'s challenge'}</button>
        ${rec ? '<button class="btn ghost big" id="copy">Copy result</button>' : ''}
      </div>
    </div>
    ${controlsPanel(task)}
  </div></section>`);
  $app.querySelector('#play').addEventListener('click', () => dailyPlay(d, task));
  $app.querySelector('#copy')?.addEventListener('click', async (e) => {
    const ok = await copyText(share);
    e.target.textContent = ok ? 'Copied!' : 'Select and copy above';
  });
}

async function dailyPlay(d, task) {
  if (DAILY.daily().key !== d.key) return dailyScreen(); // the day rolled over
  const opp = dailyOpponent(task);
  const r = await playEpisode({ task, speed: defaultSpeed(task), opponent: opp, title: `Daily #${d.n} · ${task.name}`, seed: d.seed });
  if (!r) return dailyScreen();
  S.recordResult(task.id, r);
  const pb = S.recordDaily(d.key, r);
  const share = dailyShare(d, task);
  showResult({
    task, r, opponent: opp, pb,
    header: `<div class="eyebrow">DAILY CHALLENGE #${d.n}</div>`,
    buttons: [
      { label: 'Copy result', primary: true, on: async () => {
        const ok = await copyText(share);
        const b = $app.querySelector('[data-b="0"]');
        if (b) b.textContent = ok ? 'Copied!' : 'Copy failed';
      } },
      { label: 'Try again', on: () => dailyPlay(d, task) },
      { label: 'Back', on: () => dailyScreen() },
    ],
  });
}

// ---------------------------------------------------------------------------
// About
function aboutScreen() {
  startAttract();
  setScreen(`${topbar('about')}<section class="screen"><div class="wrap prose">
    <h2>What you're actually playing</h2>
    <p>Every benchmark here is the real thing, not a look-alike:</p>
    <ul>
      <li><b>Physics:</b> the official MuJoCo ${'4.0.1'} WebAssembly build, the same engine and version the Python benchmarks use.</li>
      <li><b>Models:</b> the original MJCF files from <code>dm_control</code> and <code>metaworld</code> (v3), including the Sawyer meshes and textures.</li>
      <li><b>Rewards and success checks:</b> ported line by line and tested against rollouts recorded from Python. The DMC rewards match to ~1e-15, and the Meta-World success checks fire on the exact same step.</li>
      <li><b>Episode length:</b> DMC episodes are 1000 control steps, so scores are on the same 0–1000 scale as RL papers. Meta-World episodes are 500 steps. On the menu, two games differ: Coffee gives you 1600 steps, and the maze is the first quarter of an episode.</li>
    </ul>
    <p>The six games under <b>Other</b> aren't MuJoCo worlds, so they're ported from their original source code (SlimeVolleyGym, Gymnasium and Procgen) and tested against it. Slime Volleyball plays out exactly the same. Lunar Lander and Car Racing use planck, a JavaScript version of the Box2D physics engine, and follow the original closely. The Procgen games have the same rules but make up their own levels; played the same way, they average the same scores and lengths as the originals.</p>
    <h2>The robots</h2>
    <ul>
      ${B.METHOD_IDS.map((m) => `<li><b>${B.METHODS[m].name}</b> (${B.METHODS[m].year}): ${esc(B.METHODS[m].blurb)}</li>`).join('')}
      <li><b>Scripted expert</b> (Meta-World): the hand-written policies that ship with Meta-World. They run live in your browser when you press "Watch the robot".</li>
      <li><b>SAC robots trained for this site:</b> for ${Object.keys(POLICIES).length} DeepMind Control tasks, SAC agents were trained on the real dm_control tasks and saved at several training budgets (10K to 1M steps). Watch one play live from any of those task pages. Their scores are averaged over 10 episodes, measured in this browser port, and they are on the leaderboards because their early checkpoints are real (the published curves jump straight from 0 to 100K steps).</li>
      <li><b>Random policy</b> and <b>do nothing</b> baselines, measured with this exact port.</li>
    </ul>
    <p>Learning curves are the mean over three seeds from the <a href="${B.SOURCE_URL}" target="_blank" rel="noopener">TD-MPC2 results release</a>, evaluated every 100K environment steps. Scores between checkpoints are linearly interpolated.</p>
    <h2>Is it fair?</h2>
    <p>Mostly. You see pixels from a nicer camera, while state-based agents see joint angles. You get to read the rules first, while the robots learn from reward alone. The robots, for their part, never get tired and don't need a countdown. Slowing the clock down (Meta-World runs at half speed) doesn't change the benchmark: it counts control steps, not seconds.</p>
    <p>The six games on the menu are benchmarks too: one episode each, with the benchmark's own physics and rules, at most 40 seconds or so (a minute for Slime). A few things are different for you, and "How the robots compare" on each result says so. Walker has simpler controls that help you balance, and always starts on its feet. In Car Racing the wheel turns gradually, less at speed, and the gas stops short of full speed, because keys are all or nothing. Slime shows you where to stand, because the robots are told exactly where the ball is and how fast it's going. Ball catch never starts with the ball falling into the cup by itself. Coffee gives you more steps than the robots got, and turns "solved" into a score: the steps left on the clock. The maze is a quarter as long, so the robots' scores there are cut to a quarter too. The titles your total earns are real models, at the sizes their makers published. The daily challenge uses the same random seed for everyone, so all players start from the identical state.</p>
    <h2>Train mode</h2>
    <p>Robots start every practice run from a new random state, and so do you. Some that learn from pictures also have those pictures changed while they train, so they don't get hung up on where things are or what colour they are. Train mode does that to you, with nine of the ten tricks from <a href="https://arxiv.org/abs/2004.14990" target="_blank" rel="noopener">Reinforcement Learning with Augmented Data</a> (2020). TD-MPC2 uses a random shift when it learns from pictures. Car Racing also gets new colours every run, which is an option in the benchmark itself.</p>
    <p>Many robots on these boards never saw a picture: for DeepMind Control and Meta-World they were given the joint angles and positions as numbers, so they had no use for this. Training runs aren't saved and don't count towards your total.</p>
    <h2>Credits</h2>
    <p>MuJoCo, dm_control and LabMaze (Apache-2.0, Google DeepMind) · Meta-World (MIT, Farama Foundation) · Memory Maze (MIT, J. Pasukonis) · SlimeVolleyGym (Apache-2.0, D. Ha) · Gymnasium (MIT, Farama Foundation) · Procgen (MIT, OpenAI) with pictures by Kenney, rh0 and others (CC0) · planck (MIT) · learning curves from TD-MPC2 (MIT, N. Hansen et al.) · three.js (MIT).</p>
  </div></section>`);
}

if (import.meta.env?.DEV) {
  window.__app = {
    get runner() { return runner; },
    get renderer() { return renderer; },
  };
}
// The policy index is tiny; wait for it so pages know which robots exist.
policyIndex().then((ix) => { POLICIES = ix; }).finally(route);
