# Are You Smarter Than a Robot?

A game show where the questions are robot-learning benchmarks. Instead of
answering trivia, you take the controls of real **DeepMind Control Suite** and
**Meta-World** tasks with your keyboard or gamepad, and your score is compared
with reinforcement-learning agents (TD-MPC2, DreamerV3, SAC, TD-MPC) and
Meta-World's scripted expert on the exact same task.

![Title screen](docs/screenshots/title.jpg)

| A game show round | Meta-World Pick & Place, side view inset |
|---|---|
| ![Round 7: Push, against SAC at 1M steps](docs/screenshots/show-round.jpg) | ![Sawyer arm carrying the puck to the goal](docs/screenshots/metaworld.jpg) |
| **Watch a robot learn: SAC walker at 500K steps** | **Results, on the published learning curves** |
| ![SAC walker trained for this site](docs/screenshots/dmc-robot.jpg) | ![Results chart with TD-MPC2, DreamerV3, SAC and TD-MPC curves](docs/screenshots/results.jpg) |

<img src="docs/screenshots/phone.jpg" width="200" align="right" alt="Phone layout with a stick, grip and up/down buttons">

On phones and tablets the game shows on-screen controls (right): a stick for
the arm, a grip button, up/down, and pause/camera/side view/fine buttons.

## Modes

- **Game show:** 10 rounds plus a final, from $1,000 to $1,000,000, all on
  the DMC bodies (walker, cheetah, acrobot, humanoid), where every
  joint is on your keys. Each round pits you against a real checkpoint
  (algorithm + training steps): a published one, or one of the SAC agents
  trained for this site, and you must beat its episode return. The robots get
  stronger as you climb. There's no time limit: your score is your best 1,000
  steps in a row (the length of the robot's episode), and the round ends once
  that beats the robot. Pick a difficulty for the walker and cheetah (see
  **Difficulty** below); where an easier level would let you win by standing
  still, you face a stronger robot. Clearing round 5 banks $25,000, and you can walk away
  before any round. Lifelines: **Slow-Mo** (half speed), **Peek** (watch a
  trained robot play the round first) and **Second Chance** (retry a lost
  round). Meta-World tasks are in the arcade and the daily challenge.
- **Daily challenge:** one benchmark a day with the same random seed for
  everyone, so every player starts from the identical state. Play as often as
  you like; your best counts, and **Copy result** gives a spoiler-free line to
  share (score vs the robot, tries, a score bar).
- **Arcade:** all 38 benchmarks, with a tab for each suite (DeepMind Control,
  Meta-World) and the tasks grouped by what the robot has to do. DeepMind
  Control tasks have no time limit (best 1,000 steps in a row), and the walker,
  hopper and cheetah can be played on Easy, Medium or Hard, with separate bests
  and replays. Pick any algorithm and slide its training
  budget to choose your opponent, set the speed, or watch the Meta-World
  expert do it. Meta-World tasks also have a **Practice** mode: no 500-step
  limit and a live distance-to-goal readout, and practice runs aren't
  recorded.
- **Difficulty** (walker, hopper, cheetah): **Hard** is raw motor control,
  the same torques the robots learn with; let go and a joint goes limp. On
  **Medium** a held key swings its joint toward that end of its range (Shift:
  about a third of the way) and letting go springs it back straight, so a body
  that is up stays up. **Easy** adds balance help: while the body is roughly
  upright, its hips (and the hopper's ankle) lean it back toward upright. The
  acrobot and humanoid only have Hard.
- **Results:** every result tells you how many training steps each algorithm
  needed to match you, plotted on its learning curve.
- **Replays:** your best run on each benchmark is saved (seed + inputs, a few
  KB) and can be watched again. The physics is deterministic, so a replay
  reproduces the score exactly.
- **Watch a robot learn:** for 12 DMC tasks there are SAC agents trained for
  this site (`tools/train_sac.py`) saved at several budgets (10K to 1M steps).
  Pick a checkpoint and watch it play live. The Meta-World scripted experts
  run live too.

## What makes it "real"

- Physics runs in the browser on the official MuJoCo 4.0.1 WebAssembly build
  (`@mujoco/mujoco`), the same version as the Python `mujoco` package.
- Models are the original `dm_control` and Meta-World (v3) MJCF files,
  flattened by `tools/export_models.py`, with the original meshes and textures.
- Rewards, resets, success checks and step semantics are ported line by line,
  with tests against rollouts recorded from Python:
  - `node tools/test_dmc.mjs`: per-step DMC rewards match dm_control (to ~1e-15
    on non-contact tasks. On contact-rich ones they're exact until WASM-vs-native
    floating-point noise grows chaotically).
  - `node tools/test_mw.mjs`: for all 21 Meta-World tasks, the reset state, the
    step at which success fires, and the ported scripted expert's success step
    all match Python exactly.
  - `node tools/test_game.mjs`: the game logic with no physics in it: the daily
    schedule and share line, saved bests and replays, key bindings, touch
    button names, and the arcade's task groups.
- DMC episodes are 1000 control steps, so scores sit on the same 0–1000 scale
  papers report. Meta-World episodes are 500 steps.
- Robot opponents use the published learning curves from the
  [TD-MPC2 results release](https://github.com/nicklashansen/tdmpc2/tree/main/results)
  (mean of 3 seeds, evaluated every 100K steps), plus random-policy and
  do-nothing scores measured with this port, and Meta-World scripted-expert
  stats measured with `tools/export_models.py`.

## Benchmarks

**DeepMind Control (17):** cartpole balance/swing-up, pendulum swing-up, point
mass, reacher easy/hard, ball-in-cup, finger spin/turn, acrobot, cheetah run,
walker stand/walk/run, hopper stand/hop, humanoid stand (5 whole-body
synergies drive its 21 motors).

**Meta-World v3 (21):** reach, button-press-topdown, drawer open/close, door
open, window open, push, pick-place, faucet open, coffee push, basketball,
peg-insert-side, sweep-into, plate slide, lever pull, handle press, hammer,
assembly, soccer, dial turn, shelf place.

## Controls

| | Keys |
|---|---|
| DMC tasks | Shown per task. Usually arrows / WASD, and QWOP-style pairs (Q/A, W/S, E/D, U/J, I/K, O/L) for the legged robots |
| Meta-World arm | WASD or arrows move (camera-relative), Q/E down/up, Space toggles the gripper |
| Everywhere | Shift for fine control, C to switch camera, V for the side-view inset (Meta-World), Esc to pause |
| Your own keys | **Change keys** on any Controls panel rebinds them (saved per robot: one set for the arm, one per DMC domain). Scoring is unchanged: a rebound key just presses the original one |
| Gamepad | Sticks and triggers, and A toggles the gripper |
| Phone / tablet | On-screen controls: a stick for the arm (and other 2D tasks), a pair of buttons per motor, a grip button, plus pause, camera and a hold-to-slow "Fine" button. They press the same virtual keys as the keyboard, so scores are comparable |

## Running locally

```bash
npm install
npm run dev
```

`sandbox.html?task=<id>&play` is a bare page for poking at a single task
(`&auto` lets the Meta-World expert drive, `&speed=0.5`).

## Deploying

`npm run build` produces a static site in `dist/` (about 25 MB, mostly the
MuJoCo WASM and Meta-World meshes). `.github/workflows/deploy.yml` publishes
it to GitHub Pages on every push to `main` once Pages is set to
"GitHub Actions" in the repo settings. The link-preview image in `index.html`
(`og:image`) points at the GitHub Pages URL; change it if you host elsewhere.

## Tuning the show

Rounds live in `src/game/show.js`. Each round is a task plus an
`(algorithm, training step)` checkpoint, and the target score is read from the
learning curve (or, for `sac-here`, from `public/policies/index.json`). Keep
DMC targets above the task's `random` and `idleMax` scores in
`src/data/baselines.json` so that doing nothing can't win.

To check that a round is humanly possible, two scripts drive the robots the
way a keyboard player would (each axis off, held, or held with Shift, and
150 ms reaction lag at the chosen game speed):

```bash
node tools/sim_human.mjs --speed 0.5 push-v3   # Meta-World scripted expert
node tools/sim_human_dmc.mjs walker-walk       # DMC, with the SAC robots
node tools/sim_simple_dmc.mjs hopper-stand     # DMC, simple strategies (held keys, pumping)
```

`sim_simple_dmc.mjs` covers the tasks whose robots can't be played through
keys (acrobot's SAC never learns it; the humanoid uses five combined inputs).

For Easy and Medium, `node tools/sim_assist.mjs` measures what pressing
nothing scores at each level (best of 30 random starts, and long
no-time-limit runs). Those maxima are `IDLE_MAX` in `src/game/show.js`, and
`STILL` is what a walker scores standing still once it is up; `npm test`
checks every Easy and Medium target beats them. `node tools/sim_levels.mjs`
plays each level with a simple simulated player (a gait, a hop or a get-up
move as target joint angles, 150 ms lag) and searches its settings, to compare
the levels: on Walker Walk its best is 718 on Easy and 192 on Medium.
`sim_human_dmc.mjs --level easy` drives the SAC robots through a level's keys.

## Regenerating models, test vectors and baselines

Needs Python with `mujoco==4.0.1`, `dm_control` and `metaworld`:

```bash
python tools/export_models.py
node tools/build_baselines.mjs
npm test

# robots (SAC, CPU, stable-baselines3): task, total steps, checkpoints
python tools/train_sac.py walker-walk 1000000 50000 200000 500000 1000000
node tools/build_policy_index.mjs   # re-scores every checkpoint in the JS port
node tools/test_obs.mjs             # JS observations vs dm_control
```

## Project layout

```
src/core/        MuJoCo loader, physics wrapper (dm_control + gymnasium stepping), rewards, RNG
src/envs/dmc/    DeepMind Control tasks (init, reward, control maps)
src/envs/metaworld/  Sawyer env, 21 tasks + scripted experts, controls/cameras
src/render/      three.js renderer built straight from MjModel arrays
src/game/        episode runner, baselines, show rules, daily challenge, local storage
src/ui/          learning-curve chart, touch controls, sound
tools/           model export, parity tests, baseline builder, raw learning curves
```

## Credits

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the models, data and
libraries this project redistributes.
