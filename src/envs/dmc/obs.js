// DeepMind Control observations (dm_control get_observation, flattened in
// OrderedDict order). Needed to run the SAC policies trained for this site.

const qpos = (p) => Array.from(p.data.qpos);
const qvel = (p) => Array.from(p.data.qvel);
const xmatBody = (p, b, k) => p.data.xmat[b * 9 + k]; // k: xx=0 xz=2 zz=8
const s1 = (p, name) => p.sensor(name)[0];

export const OBS = {
  'cartpole-swingup': cartpole,
  'cartpole-balance': cartpole,
  'pendulum-swingup': (p) => [p.xmat('pole', 'zz'), p.xmat('pole', 'xz'), p.qvel('hinge')],
  'point_mass-easy': (p) => [...qpos(p), ...qvel(p)],
  'reacher-easy': reacher,
  'reacher-hard': reacher,
  'cup-catch': (p) => [...qpos(p), ...qvel(p)],
  'finger-spin': (p) => {
    const tip = p.sensor('tip'), sp = p.sensor('spinner');
    return [
      s1(p, 'proximal'), s1(p, 'distal'), tip[0] - sp[0], tip[2] - sp[2],
      s1(p, 'proximal_velocity'), s1(p, 'distal_velocity'), s1(p, 'hinge_velocity'),
      Math.log1p(s1(p, 'touchtop')), Math.log1p(s1(p, 'touchbottom')),
    ];
  },
  'walker-run': walker,
  'hopper-hop': (p) => OBS['hopper-stand'](p),
  'acrobot-swingup': (p) => [
    p.xmat('upper_arm', 'xz'), p.xmat('lower_arm', 'xz'), p.xmat('upper_arm', 'zz'), p.xmat('lower_arm', 'zz'), ...qvel(p),
  ],
  'finger-turn-easy': (p) => {
    const base = OBS['finger-spin'](p);
    const t = p.sensor('target'), sp = p.sensor('spinner'), tip = p.sensor('tip');
    const tx = t[0] - sp[0], tz = t[2] - sp[2];
    const dist = Math.hypot(tx - (tip[0] - sp[0]), tz - (tip[2] - sp[2])) - p.model.site_size[p.id('site', 'target') * 3];
    return [...base, tx, tz, dist];
  },
  'cheetah-run': (p) => [...qpos(p).slice(1), ...qvel(p)],
  'walker-stand': walker,
  'walker-walk': walker,
  'hopper-stand': (p) => [...qpos(p).slice(1), ...qvel(p), Math.log1p(s1(p, 'touch_toe')), Math.log1p(s1(p, 'touch_heel'))],
};

function cartpole(p) {
  const out = [p.qpos('slider')];
  for (let b = 2; b < p.model.nbody; b++) out.push(xmatBody(p, b, 8), xmatBody(p, b, 2));
  return [...out, ...qvel(p)];
}

function reacher(p) {
  const t = p.geomXpos('target'), f = p.geomXpos('finger');
  return [...qpos(p), t[0] - f[0], t[1] - f[1], ...qvel(p)];
}

function walker(p) {
  const o = [];
  for (let b = 1; b < p.model.nbody; b++) o.push(xmatBody(p, b, 0), xmatBody(p, b, 2));
  return [...o, p.xpos('torso')[2], ...qvel(p)];
}
