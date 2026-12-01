# Are You Smarter Than a Robot?

A game show where the questions are robot-learning benchmarks. Instead of
answering trivia, you take the controls of real **DeepMind Control Suite** and
**Meta-World** tasks with your keyboard or gamepad, and your score is compared
with what reinforcement-learning agents (TD-MPC2, DreamerV3, SAC, TD-MPC) and
Meta-World's scripted expert achieve on the exact same task.

> 🚧 Work in progress.

## What makes it "real"

- Physics runs in the browser on the official MuJoCo 4.0.1 WebAssembly build
  (`@mujoco/mujoco`), the same version as the Python `mujoco` package.
- Models are the original `dm_control` and Meta-World MJCF files, flattened by
  `tools/export_models.py`.
- Rewards, resets and step semantics are ported line by line.
  `node tools/test_dmc.mjs` replays rollouts recorded from Python and checks
  that every per-step reward matches.
- Episodes are 1000 control steps for DMC (scores 0–1000, same scale as papers)
  and 500 steps for Meta-World (success / steps-to-success).
- Robot opponents use published learning curves from the TD-MPC2 results
  release, plus Meta-World scripted-expert and random-policy stats measured with
  `tools/export_models.py`.

## Benchmarks

**DeepMind Control:** cartpole balance/swing-up, pendulum swing-up, point mass,
reacher easy/hard, ball-in-cup, finger spin/turn, acrobot, cheetah run,
walker stand/walk/run, hopper stand/hop, humanoid stand.

**Meta-World (v3):** reach, button-press-topdown, drawer open/close, door open,
window open, push, pick-place, faucet open, coffee push, basketball,
peg-insert-side, sweep-into, plate slide, lever pull, handle press, hammer,
assembly, soccer, dial turn, shelf place.

## Running locally

```bash
npm install
npm run dev
```

## Regenerating models and test vectors

Needs Python with `mujoco==4.0.1`, `dm_control` and `metaworld`:

```bash
python tools/export_models.py
node tools/test_dmc.mjs
```

## Credits

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the models, data and
libraries this project redistributes.
