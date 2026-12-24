# Are You Smarter Than a Robot?

Six arcade games of about 20 seconds each, built on real robot-learning
benchmarks (**DeepMind Control Suite** and **Meta-World**). Knock down walking
robots, outrun them, dodge them, work a claw machine, and climb a high-score
table of real robots. Your total over all six says what size of AI model you
are. The original benchmarks, **Memory Maze** included, are all there to play too. It looks like an old
arcade machine: pixel type, and the 3D view drawn at about 300 lines (the
**Pixels** link on the menu turns that off).

![Home: pick a game, the game's trained robot plays on the right](docs/screenshots/title.jpg)

| Knockdown: stop the trained walkers before they reach you | Meta-World Pick & Place, side view inset |
|---|---|
| ![Knockdown with the live high-score board](docs/screenshots/play.jpg) | ![Sawyer arm carrying the puck to the goal](docs/screenshots/metaworld.jpg) |
| **Watch a robot learn: SAC walker at 500K steps** | **Your total over all six games is a title** |
| ![SAC walker trained for this site](docs/screenshots/dmc-robot.jpg) | ![You are a 175B model, straight out of 2020](docs/screenshots/results.jpg) |

<img src="docs/screenshots/phone.jpg" width="200" align="right" alt="Phone layout with a stick, grip and up/down buttons">

On phones and tablets the game shows on-screen controls (right): a stick for
the arm, a grip button, up/down, and pause/camera/side view/fine buttons.

## Modes

- **Knockdown (home screen):** trained walkers and runners come at you down
  five lanes; click or tap one to fire a ball at it. A robot that stays up is
  the trained policy catching its balance, so go for the head. Walkers pay 10,
  runners 30, and one that gets past you costs 10.
- **Race (home screen):** run DeepMind's walker against three trained ones. Tap
  left, right, left, right: each tap plays half a stride of the best runner's
  own gait, so rhythm wins and mashing trips you up. You also get a small push
  while you're in stride, or no person would keep up.
- **Claw (home screen):** Meta-World's basketball task as an arcade claw
  machine. You aim, an autopilot does the drop, the grip and the lift. As many
  balls as you can in 20 seconds.
- **Freeze (home screen):** a robot moves, time stops, and you tap where the
  orange dot will be one second later. Four rounds, from a sliding puck to a
  whole robot in motion, with a small robot guessing next to you. The robots to beat
  are small neural networks trained on this physics (`tools/train_freeze.mjs`)
  and two simple rules.
- **Chase (home screen):** grab coins while real trained robots hunt you. Each
  hunter is a SAC agent trained for this site to drive a ball to the middle of
  the point-mass arena; here it is told that you are the middle. Two robots
  that touch crash, and each crash makes coins worth more (up to three times)
  until you're caught. Being caught costs 3 points.
- **Park (home screen):** DeepMind Control's point mass: steer a sliding ball
  onto a target and hold it there. The benchmark's own 1,000-step episode, so
  getting there fast is the whole game.
- **Memory Maze (All games):** DeepMind's Memory Maze in first person. Roll a
  ball through a random maze and touch the coloured ball shown on the border;
  each catch scores 1 and asks for another colour. The maze stays the same for
  the whole run, so remembering where things are is the game. Four sizes
  (9×9 to 15×15, about 3 to 11 minutes). The leaderboard is the paper's:
  Dreamer, Dreamer (TBTT) and IMPALA after 100M steps, an oracle that reads the
  map, and the average human. Robots win on 9×9; from 11×11 up, the human
  average beats every robot. Afterwards the result card shows the whole maze
  from above with your path drawn in (pale blue at the start to gold at the
  end) and a ring where you found each ball. On phones: turn buttons under
  the left thumb, a big forward button under the right.
- **Total score and title (home screen):** each of the six games pays 0 to
  100 points for your best score in it: the random robot is 0, the best robot
  on that game's board is 100. The total, out of 600, says what size of AI
  model you are, from *Untrained* through *a 1.5B model, straight out of 2019*
  to *Human*. Every step is a real model with the size its makers published
  (sources in `src/game/rating.js`). Click your title for a score card you can
  copy and share.
- **While you play (home screen):** a high-score board lists the robots, and a
  call-out tells you when you pass one. **R** restarts, **Esc** pauses.
  Afterwards you see your place in the table, the points you gained, how far
  the next title is, and a button for the next game. **Copy result** copies a
  line to share. Every board number is measured with the game's own rules
  (`node tools/sim_<game>.mjs`) or is a published success rate; "How the
  robots compare" on each result says which.
- **Daily challenge:** one benchmark a day with the same random seed for
  everyone, so every player starts from the identical state. Play as often as
  you like; your best counts, and **Copy result** gives a spoiler-free line to
  share (score vs the robot, tries, a score bar).
- **Arcade:** all 38 benchmarks, with a tab for each suite (DeepMind Control,
  Meta-World) and the tasks grouped by what the robot has to do. DeepMind
  Control tasks have no time limit (best 1,000 steps in a row), except the
  reach-and-hold ones (ball in cup, reacher, point mass, finger turn), which
  keep the benchmark's 1,000-step episode: with no time limit you could reach
  the target once and wait out a perfect score. The walker,
  hopper and cheetah can be played on Easy, Medium or Hard, with separate bests
  and replays. Balance, Catch, Walk, Sprint and Get up used to be on the home
  screen; they live here now, because tapping two keys in rhythm felt the same
  in all of them. Pick any algorithm and slide its training
  budget to choose your opponent, set the speed, or watch the Meta-World
  expert do it. Meta-World tasks also have a **Practice** mode: no 500-step
  limit and a live distance-to-goal readout, and practice runs aren't
  recorded.
- **Difficulty** (walker, hopper, cheetah): **Hard** is the real benchmark:
  raw motor control, the same torques the robots learn with, from the task's
  random start; let go and a joint goes limp. On **Medium** a held key swings
  its joint toward that end of its range (Shift: about a third of the way) and
  letting go springs it back straight. **Easy** has one key pair per leg on the
  walker and cheetah (each swings a whole leg), balance help, and training
  wheels: a torque on the torso toward upright that fades out once the body
  tips past about 40 degrees, so a big stumble still falls. On Easy and Medium,
  Walk, Run and Sprint start on your feet, and a fall puts you back up where
  you fell a second later. Get up keeps its random start, since getting up is
  the game; on Easy every new key press shoves the body up off the floor, so
  pumping the legs gets you standing (`node tools/sim_getup.mjs`). The acrobot and humanoid only have Hard.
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
    schedule and share line, saved bests, replays and score history, key
    bindings, touch button names, the arcade's task groups, the home
    leaderboards and the maze generator. `tools/test_rating.mjs` checks the
    total and the titles, and `tools/test_<game>.mjs` each of the five arcade
    games.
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

**Memory Maze (4):** 9×9, 11×11, 13×13 and 15×15, on the home screen. Rebuilt
from the memory-maze and dm_control source: LabMaze's generator ported to
JavaScript, the same rolling-ball walker, 5 ms physics at 4 Hz control, the six
discrete actions and the touch rule. Played at six moves a second, like the
benchmark's human player app. `node tools/sim_maze.mjs` measures the random
robot on each size.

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

## Tuning the games

The home-screen games are listed in `src/game/games.js`, which also builds
each benchmark's robot leaderboard from the learning curves and
`public/policies/index.json`. The five arcade games live in `src/play`: one
shell (`host.js`, whose header says how to add a game) and, for each game, its
menu entry (`<game>.info.js`), its rules with no picture (`<game>.logic.js`)
and its picture (`<game>.js`). The same rules run in the browser and in
`node tools/sim_<game>.mjs`, which plays them with robots and with simple
simulated players (doing nothing, mashing, a beginner, a practised one). A game
only stays if practice clearly beats mashing.

`node tools/sim_fun.mjs walker-walk [--level easy]` does the same for the
walking benchmarks (no time limit, respawns):
doing nothing, 48 two-leg rhythms (how fast you alternate, how long you hold,
Shift or not, whether the other leg pushes back) and random key mashing, and
prints the score spread and falls per minute. With `--search N` it tries
random Easy settings (balance gains, the cheetah's leg keys, training-wheel
strength) and ranks them by how well the rhythms do; `--near JSON` searches
around one. The settings in `src/envs/dmc/tasks.js` came from it. On Walk
(Easy) the rhythms have a median of 409 with no falls, standing still scores
167 and the best robots are near 980, so a beginner passes a handful of robots
in the first minute and the rest take practice. `tools/sim_easy.mjs` searches
the walker and cheetah leg keys alone.

To check that a benchmark is humanly possible on Hard, two scripts drive the
robots the way a keyboard player would (each axis off, held, or held with
Shift, and 150 ms reaction lag at the chosen game speed):

```bash
node tools/sim_human.mjs --speed 0.5 push-v3   # Meta-World scripted expert
node tools/sim_human_dmc.mjs walker-walk       # DMC, with the SAC robots
node tools/sim_simple_dmc.mjs hopper-stand     # DMC, simple strategies (held keys, pumping)
```

`sim_simple_dmc.mjs` covers the tasks whose robots can't be played through
keys (acrobot's SAC never learns it; the humanoid uses five combined inputs).
`node tools/sim_assist.mjs` measures what pressing nothing scores at each
level, `node tools/sim_levels.mjs` compares the levels with a simple
simulated player, and `sim_human_dmc.mjs --level easy` drives the SAC robots
through a level's keys.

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
src/envs/maze/   Memory Maze: LabMaze generator port, MJCF builder, env
src/render/      three.js renderer built straight from MjModel arrays
src/game/        episode runner, baselines, home-screen games and leaderboards, total score and titles, daily challenge, local storage
src/play/        the five arcade games and the shell they share
src/ui/          learning-curve chart, touch controls, sound
tools/           model export, parity tests, baseline builder, raw learning curves
```

## Credits

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the models, data and
libraries this project redistributes.
