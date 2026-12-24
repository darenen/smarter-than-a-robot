# Third-party notices

This project redistributes or is derived from the following works.

| Work | Used for | License |
| --- | --- | --- |
| [MuJoCo](https://github.com/google-deepmind/mujoco) (`@mujoco/mujoco`) | Physics engine (WebAssembly) | Apache-2.0, © DeepMind Technologies Limited |
| [dm_control](https://github.com/google-deepmind/dm_control) | Model files in `public/models/dmc/`, task reward/reset logic ported in `src/envs/dmc/` | Apache-2.0, © DeepMind Technologies Limited |
| [Meta-World](https://github.com/Farama-Foundation/Metaworld) | Model files, meshes and textures in `public/models/mw/`, task logic and scripted policies ported in `src/envs/metaworld/` | MIT, © Meta-World contributors / Farama Foundation |
| [TD-MPC2 results](https://github.com/nicklashansen/tdmpc2/tree/main/results) | Learning-curve CSVs in `tools/baselines/` (TD-MPC2, DreamerV3, SAC, TD-MPC) | MIT, © Nicklas Hansen |
| [Memory Maze](https://github.com/jurgisp/memory-maze) | Task, arena and walker setup ported in `src/envs/maze/maze.js`; published scores (Pasukonis, Lillicrap & Hafner 2022) on the maze leaderboard | MIT, © Jurgis Pasukonis |
| [LabMaze](https://github.com/google-deepmind/labmaze) | Maze generator ported in `src/envs/maze/labmaze.js`; style_01 wall and floor textures (downscaled) in `public/models/maze/` | Apache-2.0, © DeepMind Technologies Limited |
| dm_control locomotion | Maze arena, wall covering, rolling-ball walker and target sphere, ported in `src/envs/maze/` | Apache-2.0, © DeepMind Technologies Limited |
| [three.js](https://github.com/mrdoob/three.js) | Rendering | MIT |
| [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P) | Titles, scores and buttons, `src/fonts/PressStart2P.woff2` (Latin subset from Google Fonts) | OFL-1.1, © 2012 The Press Start 2P Project Authors (cody@zone38.net), with Reserved Font Name "Press Start 2P" |
| [VT323](https://fonts.google.com/specimen/VT323) | Reading text, `src/fonts/VT323.woff2` (Latin subset from Google Fonts) | OFL-1.1, © 2011 The VT323 Project Authors (peter.hull@oikoi.com) |

Full license texts:
- Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0
- MIT: https://opensource.org/licenses/MIT
- OFL-1.1: `src/fonts/OFL.txt`
