// Arcade layout: one tab per benchmark suite, and inside each tab the tasks
// grouped by what the robot has to do. Kept free of DOM and physics so the
// grouping can be unit-tested (tools/test_game.mjs).

export const SUITES = [
  {
    id: 'dmc',
    name: 'DeepMind Control',
    short: 'DMC',
    sub: 'Balance, reach and run',
    about: 'Continuous-control classics from the DeepMind Control Suite. Each episode is scored out of 1000: the more of its 1000 steps you spend doing the task well, the higher you score.',
    groups: [
      ['Swing and balance', ['cartpole-balance', 'cartpole-swingup', 'pendulum-swingup', 'acrobot-swingup']],
      ['Reach and spin', ['point_mass-easy', 'reacher-easy', 'reacher-hard', 'cup-catch', 'finger-spin', 'finger-turn-easy']],
      ['Walk, hop and run', ['walker-stand', 'walker-walk', 'walker-run', 'hopper-stand', 'hopper-hop', 'cheetah-run', 'humanoid-stand']],
    ],
  },
  {
    id: 'metaworld',
    name: 'Meta-World',
    short: 'Meta-World',
    sub: 'One robot arm, many jobs',
    about: 'A Sawyer robot arm and a table of objects, from the Meta-World benchmark. You solve a task or you don\'t, within 500 steps, and fewer steps is better.',
    groups: [
      ['Reach, press and turn', ['reach-v3', 'button-press-topdown-v3', 'handle-press-v3', 'dial-turn-v3', 'lever-pull-v3']],
      ['Open and close', ['drawer-close-v3', 'drawer-open-v3', 'window-open-v3', 'faucet-open-v3', 'door-open-v3']],
      ['Push and slide', ['push-v3', 'plate-slide-v3', 'coffee-push-v3', 'sweep-into-v3', 'soccer-v3']],
      ['Pick up and place', ['pick-place-v3', 'basketball-v3', 'shelf-place-v3', 'peg-insert-side-v3', 'hammer-v3', 'assembly-v3']],
    ],
  },
  {
    id: 'other',
    name: 'Other',
    short: 'Other',
    sub: 'Six more classics',
    about: 'Famous games from other robot benchmarks: SlimeVolleyGym, Gymnasium and Procgen. Pick one and it starts. Each keeps its own scoring.',
    groups: [
      ['Sports and vehicles', ['slime-volley', 'lunar-lander', 'car-racing']],
      ['Procgen', ['bigfish', 'starpilot', 'chaser']],
    ],
  },
];

export const suiteById = (id) => SUITES.find((s) => s.id === id);

/**
 * The suite's tasks as [{name, tasks}] groups, in the order listed above.
 * A task missing from the lists still shows up, in a last "More" group.
 */
export function groupTasks(suiteId, tasks) {
  const suite = suiteById(suiteId);
  const mine = tasks.filter((t) => t.suite === suiteId);
  const byId = new Map(mine.map((t) => [t.id, t]));
  const used = new Set();
  const groups = (suite?.groups ?? []).map(([name, ids]) => ({
    name,
    tasks: ids.filter((id) => byId.has(id) && !used.has(id)).map((id) => (used.add(id), byId.get(id))),
  }));
  const rest = mine.filter((t) => !used.has(t.id));
  if (rest.length) groups.push({ name: 'More', tasks: rest });
  return groups.filter((g) => g.tasks.length);
}
