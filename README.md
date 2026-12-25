# Are You Smarter Than a Robot?

Play six real AI benchmarks from the **DeepMind Control Suite**,
**Meta-World**, **Gymnasium**, **SlimeVolleyGym** and **Memory Maze**, and climb
a high-score table of the robots trained on them. Your total over all six says
what size of AI model you are. Many more benchmarks are under **All games**. It
looks like an old arcade machine: pixel type, and the 3D view drawn at about 300
lines (the **Pixels** link on the menu turns that off).

![Home: pick one of six benchmarks, with its robot on the right](docs/screenshots/title.jpg)

| Walker, with the live high-score board | Meta-World Pick & Place, side view inset |
|---|---|
| ![DeepMind's walker mid-stride next to the high-score board](docs/screenshots/play.jpg) | ![Sawyer arm carrying the puck to the goal](docs/screenshots/metaworld.jpg) |
| **Watch a robot learn: SAC walker at 500K steps** | **Your total over all six games is a title** |
| ![SAC walker trained for this site](docs/screenshots/dmc-robot.jpg) | ![You are a 671B model, straight out of 2024](docs/screenshots/results.jpg) |

<img src="docs/screenshots/phone.jpg" width="200" align="right" alt="Phone layout with a stick, grip and up/down buttons">

On phones and tablets the game shows on-screen controls (right): a stick for
the arm, a grip button, up/down, and pause/camera/side view/fine buttons.

## Modes

The home screen has six benchmarks, about 40 seconds each at most (Slime can go
to a minute). All six take three to four minutes together.

- **Car Racing** (Gymnasium): drive one lap of a new track. The whole road is
  worth 1,000 points and every step costs a tenth of one. The keys get some
  help: the wheel turns gradually, and the gas stops short of full speed. The board has World
  Models (2018), the forerunner of Dreamer.
- **Coffee** (Meta-World, coffee push): slide the mug under the coffee machine
  with a robot arm. You get 1,600 steps, because the benchmark's own 500 are
  over in 12 seconds.
- **Walker** (DeepMind Control, walker walk): one key pair per leg and some help
  with balance (the Easy controls below). The benchmark drops the walker in a
  random pose; here you always get one of the starts that lands on its feet,
  about one in three. It runs at 0.7 speed.
- **Ball catch** (DeepMind Control, ball in cup): flick a ball on a string into
  a cup. It runs at half speed until you catch the ball. About one start in five
  drops the ball in by itself, and you never get those.
- **Slime** (SlimeVolleyGym, slime volleyball): volleyball against the
  benchmark's own 120-parameter neural network, five lives each, one minute at
  most. A yellow mark shows where to stand (the robots are told exactly where
  the ball is and how fast it's going). The score is points won minus points lost, so it runs from -5 to 5.
- **Maze** (Memory Maze 9×9, the first quarter of an episode): roll a ball through a random maze in first person
  and touch the coloured ball shown on the border; each catch scores 1 and asks
  for another colour. The maze stays the same for the whole run, so remembering
  where things are is the game. The leaderboard is the paper's: Dreamer,
  Dreamer (TBTT) and IMPALA after 100M steps, an oracle that reads the map, and
  the average human, with every score cut to a quarter to match. Afterwards the
  result card shows the maze from above with
  your path drawn in (pale blue at the start to gold at the end) and a ring
  where you found each ball. The full-length maze and bigger ones (up to 15×15,
  about 11 minutes) are under All games; from 11×11 up, the human average beats every robot.

**Arm scores.** Meta-World only says whether a task was solved. Here a solved
run scores the steps that were left out of 1,600, and an unsolved one scores 0.
Papers report how often a robot solves a task, not how fast, so each robot on
the board gets its published success rate times the scripted expert's score.

- **Train (home screen):** play any of the six again and again while the picture
  changes under you: cropped, shifted, covered, recoloured, flipped. Some robots
  that learn from pictures train this way. These are nine of the ten tricks from
  [RAD](https://arxiv.org/abs/2004.14990), and Car Racing also gets new colours
  each run, the benchmark's own `domain_randomize` option. After each episode you
  see your own learning curve. Nothing is saved, and it doesn't count towards
  your total. The tricks are in `src/game/augment.js`.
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
  line to share. "How the robots compare" on each result says where the board
  numbers come from and what is different for you.
- **Daily challenge:** one benchmark a day with the same random seed for
  everyone, so every player starts from the identical state. Play as often as
  you like; your best counts, and **Copy result** gives a spoiler-free line to
  share (score vs the robot, tries, a score bar).
- **Arcade:** all 44 benchmarks, with a tab for each suite (DeepMind Control,
  Meta-World, Other) and the tasks grouped by what the robot has to do. The
  six under **Other** start as soon as you pick one, with a live high-score
  board like the home screen's (see [Other](#other-6) below). DeepMind
  Control tasks have no time limit (best 1,000 steps in a row), except the
  reach-and-hold ones (ball in cup, reacher, point mass, finger turn), which
  keep the benchmark's 1,000-step episode: with no time limit you could reach
  the target once and wait out a perfect score. The walker,
  hopper and cheetah can be played on Easy, Medium or Hard, with separate bests
  and replays. Pick any algorithm and slide its training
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
    total and the titles.
- The six games under Other are ports of the original source, too, and
  `node tools/test_other.mjs` compares them with it: recorded runs replayed
  through the port (Slime Volleyball matches exactly, Car Racing to a tenth of
  a point), and average scores under fixed ways of playing (Lunar Lander,
  BigFish, StarPilot, Chaser).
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

**Memory Maze (4):** 9×9, 11×11, 13×13 and 15×15. The 9×9 is on the home screen. Rebuilt
from the memory-maze and dm_control source: LabMaze's generator ported to
JavaScript, the same rolling-ball walker, 5 ms physics at 4 Hz control, the six
discrete actions and the touch rule. Played at six moves a second, like the
benchmark's human player app. `node tools/sim_maze.mjs` measures the random
robot on each size.

**Meta-World v3 (21):** reach, button-press-topdown, drawer open/close, door
open, window open, push, pick-place, faucet open, coffee push, basketball,
peg-insert-side, sweep-into, plate slide, lever pull, handle press, hammer,
assembly, soccer, dial turn, shelf place.

<a id="other-6"></a>
**Other (6):** games that aren't MuJoCo worlds. The rules are ported from the
originals; robot scores are published averages, linked from each result.

![The six games: Slime Volleyball, Lunar Lander, Car Racing, BigFish, StarPilot and Chaser](docs/screenshots/other.jpg)

- **Slime Volleyball** (SlimeVolleyGym): five lives each, against the
  benchmark's own 120-parameter neural network. The score is points won minus
  points lost.
- **Lunar Lander** (Gymnasium, `LunarLander-v3`): four actions, no wind. It
  runs at half speed. Landing well is about 200.
- **Car Racing** (Gymnasium, `CarRacing-v3`): a new track every time, 1,000
  steps, also at half speed.
- **BigFish**, **StarPilot** and **Chaser** (Procgen, hard mode): 15 steps a
  second, the benchmark's own speed for people. They draw different random
  numbers than the C++ games, so the levels are new ones of the same kind.
  BigFish has a darker background here so the fish stand out, and Chaser has a
  plain floor.

Lunar Lander and Car Racing run on [planck](https://github.com/piqnt/planck.js),
a JavaScript port of the Box2D engine the originals use, so long runs drift
from the Python versions by a hair.

## Controls

| | Keys |
|---|---|
| DMC tasks | Shown per task. Usually arrows / WASD, and QWOP-style pairs (Q/A, W/S, E/D, U/J, I/K, O/L) for the legged robots |
| Meta-World arm | WASD or arrows move (camera-relative), Q/E down/up, Space toggles the gripper |
| Other games | Arrows, plus Space in StarPilot to fire (A fires backwards). R restarts |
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

`npm run build` produces a static site in `dist/` (about 36 MB, mostly the
MuJoCo WASM, the Meta-World meshes and the trained robots). `.github/workflows/deploy.yml` publishes
it to GitHub Pages on every push to `main` once Pages is set to
"GitHub Actions" in the repo settings. The link-preview image in `index.html`
(`og:image`) points at the GitHub Pages URL; change it if you host elsewhere.

## Leaderboard

Players can sign in with GitHub and see who has the most points. It's a separate,
tiny server: one Cloudflare Worker (`server/worker.js`, no packages) and one
database table. Cloudflare because its free plan stops for the day when it's
over the limit and never sends a bill. Without the server the game is the same,
minus the **Leaderboard** link.

- It keeps a player's GitHub id, username, total and the time, one row each.
  **Remove me** deletes the row.
- It asks GitHub for no permissions, uses GitHub's token once to read the
  username, and throws it away.
- Scores can be faked. Nobody can change someone else's, or put any text on the
  page except their GitHub username.

Try it on your own machine, with a pretend GitHub (nothing to install):

```bash
npm run leaderboard
```

```bash
VITE_LEADERBOARD_URL=http://localhost:8787 npm run dev
```

`npm run dev` has to be on port 5173 for this; otherwise start the first one with
`GAME_URLS=http://localhost:<port>/`. `tools/test_leaderboard.mjs` attacks the
server and is part of `npm test`.

**Putting it online** (once; everything here is free, and don't add a card):

1. Make a Cloudflare account. In `server/`, run `npm ci --ignore-scripts`, then
   `npx wrangler login`, then `npm run deploy`. That makes the database, and
   prints the server's address, `https://robot-leaderboard.<you>.workers.dev`.
   Commit the database id it adds to `wrangler.jsonc`; it isn't a secret.
2. Run `npm run table` to make the table.
3. On GitHub: Settings → Developer settings → OAuth Apps → New OAuth App.
   Homepage `https://darenen.github.io/smarter-than-a-robot/`, callback
   `https://robot-leaderboard.<you>.workers.dev/callback`, device flow off. Then
   generate a client secret.
4. Still in `server/`, run each of these and paste the value when it asks:
   `npx wrangler secret put GITHUB_CLIENT_ID`,
   `npx wrangler secret put GITHUB_CLIENT_SECRET`, and
   `openssl rand -hex 32 | npx wrangler secret put SIGNING_KEY` (that one makes its own).
5. In this repository on GitHub: Settings → Secrets and variables → Actions →
   Variables → New variable, `LEADERBOARD_URL`, the server's address. The next
   deploy of the site has the leaderboard.

If the site moves, change `GAME_URLS` in `server/wrangler.jsonc` and deploy the
server again. A new `SIGNING_KEY` signs everyone out. To take someone off the
list: `npx wrangler d1 execute robot-leaderboard --remote --command "DELETE FROM players WHERE name = 'their-name'"`.
If the six games on the menu change, change `GAME_IDS` in `server/worker.js` too
(the test fails until you do).

## Tuning the games

The home-screen games are listed in `src/game/games.js`, which also builds
each benchmark's robot leaderboard from the learning curves and
`public/policies/index.json`. To put another benchmark on the menu, add its
task id there with a name, a goal and a one-line tip.

`node tools/sim_fun.mjs walker-walk [--level easy]` plays the walking
benchmarks (no time limit, respawns) with simple simulated players:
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

The Other games' recordings come from `tools/record_other.py`, the Procgen
averages from `tools/procgen_averages.py`, and the picture sheets in
`public/other/` from `tools/pack_art.py`; each says what it needs at the top.

## Project layout

```
src/core/        MuJoCo loader, physics wrapper (dm_control + gymnasium stepping), rewards, RNG
src/envs/dmc/    DeepMind Control tasks (init, reward, control maps)
src/envs/metaworld/  Sawyer env, 21 tasks + scripted experts, controls/cameras
src/envs/maze/   Memory Maze: LabMaze generator port, MJCF builder, env
src/other/       the six games under Other: rules and picture in one file each, and their shared player
src/render/      three.js renderer built straight from MjModel arrays
src/game/        episode runner, Train mode's picture tricks, baselines, home-screen games and leaderboards, total score and titles, daily challenge, local storage
src/ui/          learning-curve chart, touch controls, sound
server/          the leaderboard's server (Cloudflare Worker), and a local stand-in for it
tools/           model export, parity tests, baseline builder, raw learning curves
```

## Credits

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the models, data and
libraries this project redistributes.
