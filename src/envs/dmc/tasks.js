// DeepMind Control Suite tasks, ported from dm_control/suite/*.py.
// Each task: how to initialize an episode, the per-step reward (in [0, 1]),
// how many physics substeps make one control step, and a human control map.
//
// Episodes are 1000 control steps, so returns are in [0, 1000] exactly like
// the numbers reported in papers.

import { tolerance } from '../../core/rewards.js';
import { randomizeLimitedAndRotationalJoints } from '../../core/randomizers.js';

const PI = Math.PI;

// ---- shared helpers ----------------------------------------------------------
const smallControlQuadratic = (p) => {
  const c = p.control();
  return c.map((u) => tolerance(u, { margin: 1, valueAtMargin: 0, sigmoid: 'quadratic' }));
};
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

/** Repeat randomization until there is no contact (finger, humanoid, ...). */
function randomizeUntilNoContact(p, rng, maxAttempts = 1000) {
  for (let i = 0; i < maxAttempts; i++) {
    randomizeLimitedAndRotationalJoints(p, rng);
    p.forward();
    if (p.data.ncon === 0) return;
  }
  throw new Error('Could not find a collision-free state');
}

// ---- key helpers for control maps --------------------------------------------
// Each control entry drives one actuator: keys that push it to -1 / +1, plus
// an optional gamepad axis (`invert` when the stick's + direction should act
// like the `neg` keys).  Labels are what the HUD shows.
const ctl = (label, neg, pos, pad, invert = false) => ({ label, neg, pos, pad, invert });

// ---- tasks -------------------------------------------------------------------
function cartpole(swingUp) {
  return {
    domain: 'cartpole',
    nSubSteps: 1,
    init(p, rng) {
      const nv = p.model.nv;
      if (swingUp) {
        p.setQpos('slider', 0.01 * rng.randn());
        p.setQpos('hinge_1', PI + 0.01 * rng.randn());
        for (let i = 2; i < nv; i++) p.data.qpos[i] = 0.1 * rng.randn();
      } else {
        p.setQpos('slider', rng.uniform(-0.1, 0.1));
        for (let i = 1; i < nv; i++) p.data.qpos[i] = rng.uniform(-0.034, 0.034);
      }
      for (let i = 0; i < nv; i++) p.data.qvel[i] = 0.01 * rng.randn();
    },
    reward(p) {
      const xmat = p.data.xmat;
      // bodies 2.. are the poles; 'zz' is element 8 of each 3x3.
      const cosines = [];
      for (let b = 2; b < p.model.nbody; b++) cosines.push(xmat[b * 9 + 8]);
      const upright = mean(cosines.map((c) => (c + 1) / 2));
      const centered = (1 + tolerance(p.qpos('slider'), { margin: 2 })) / 2;
      const smallControl = (4 + smallControlQuadratic(p)[0]) / 5;
      const angVel = Array.from(p.data.qvel).slice(1);
      const smallVelocity = (1 + Math.min(...angVel.map((w) => tolerance(w, { margin: 5 })))) / 2;
      return upright * smallControl * smallVelocity * centered;
    },
    controls: [ctl('Push cart', ['ArrowLeft', 'KeyA'], ['ArrowRight', 'KeyD'], 'lx')],
  };
}

const pendulumSwingup = {
  domain: 'pendulum',
  nSubSteps: 1,
  init(p, rng) {
    p.setQpos('hinge', rng.uniform(-PI, PI));
  },
  reward(p) {
    return tolerance(p.xmat('pole', 'zz'), { bounds: [Math.cos((8 * PI) / 180), 1] });
  },
  controls: [ctl('Torque', ['ArrowRight', 'KeyD'], ['ArrowLeft', 'KeyA'], 'lx', true)],
};

const pointMassEasy = {
  domain: 'point_mass',
  nSubSteps: 1,
  init(p, rng) {
    randomizeLimitedAndRotationalJoints(p, rng);
  },
  reward(p) {
    const targetSize = p.model.geom_size[p.id('geom', 'target') * 3];
    const d = Math.hypot(...[0, 1, 2].map((k) => p.geomXpos('target')[k] - p.geomXpos('pointmass')[k]));
    const near = tolerance(d, { bounds: [0, targetSize], margin: targetSize });
    const smallControl = (mean(smallControlQuadratic(p)) + 4) / 5;
    return near * smallControl;
  },
  controls: [
    ctl('Left / right', ['ArrowLeft', 'KeyA'], ['ArrowRight', 'KeyD'], 'lx'),
    ctl('Down / up', ['ArrowDown', 'KeyS'], ['ArrowUp', 'KeyW'], 'ly'),
  ],
};

function reacher(targetSize) {
  return {
    domain: 'reacher',
    nSubSteps: 1,
    init(p, rng) {
      const tid = p.id('geom', 'target');
      p.model.geom_size[tid * 3] = targetSize;
      randomizeLimitedAndRotationalJoints(p, rng);
      const angle = rng.uniform(0, 2 * PI);
      const radius = rng.uniform(0.05, 0.2);
      p.model.geom_pos[tid * 3] = radius * Math.sin(angle);
      p.model.geom_pos[tid * 3 + 1] = radius * Math.cos(angle);
    },
    reward(p) {
      const gs = p.model.geom_size;
      const radii = gs[p.id('geom', 'target') * 3] + gs[p.id('geom', 'finger') * 3];
      const t = p.geomXpos('target');
      const f = p.geomXpos('finger');
      return tolerance(Math.hypot(t[0] - f[0], t[1] - f[1]), { bounds: [0, radii] });
    },
    controls: [
      ctl('Shoulder', ['ArrowRight', 'KeyD'], ['ArrowLeft', 'KeyA'], 'lx', true),
      ctl('Wrist', ['ArrowDown', 'KeyS'], ['ArrowUp', 'KeyW'], 'rx', true),
    ],
  };
}

const ballInCupCatch = {
  domain: 'ball_in_cup',
  nSubSteps: 10,
  init(p, rng) {
    for (let i = 0; i < 1000; i++) {
      p.setQpos('ball_x', rng.uniform(-0.2, 0.2));
      p.setQpos('ball_z', rng.uniform(0.2, 0.5));
      p.forward();
      if (p.data.ncon === 0) break;
    }
  },
  reward(p) {
    const t = p.siteXpos('target');
    const b = p.xpos('ball');
    const sid = p.id('site', 'target');
    const ss = p.model.site_size;
    const ballSize = p.model.geom_size[p.id('geom', 'ball') * 3];
    const inX = Math.abs(t[0] - b[0]) < ss[sid * 3] - ballSize;
    const inZ = Math.abs(t[2] - b[2]) < ss[sid * 3 + 2] - ballSize;
    return inX && inZ ? 1 : 0;
  },
  controls: [
    ctl('Cup left / right', ['ArrowLeft', 'KeyA'], ['ArrowRight', 'KeyD'], 'lx'),
    ctl('Cup down / up', ['ArrowDown', 'KeyS'], ['ArrowUp', 'KeyW'], 'ly'),
  ],
};

function fingerInitCommon(p, rng) {
  randomizeUntilNoContact(p, rng);
}

const fingerSpin = {
  domain: 'finger',
  nSubSteps: 2,
  init(p, rng) {
    const m = p.model;
    m.site_rgba[p.id('site', 'target') * 4 + 3] = 0;
    m.site_rgba[p.id('site', 'tip') * 4 + 3] = 0;
    m.dof_damping[p.dofAdr('hinge')] = 0.03;
    fingerInitCommon(p, rng);
  },
  reward(p) {
    return p.sensor('hinge_velocity')[0] <= -15 ? 1 : 0;
  },
  controls: [
    ctl('Base joint', ['ArrowLeft', 'KeyA'], ['ArrowRight', 'KeyD'], 'lx'),
    ctl('Tip joint', ['ArrowDown', 'KeyS'], ['ArrowUp', 'KeyW'], 'rx'),
  ],
};

function fingerTurn(targetRadius) {
  return {
    domain: 'finger',
    nSubSteps: 2,
    init(p, rng) {
      const targetAngle = rng.uniform(-PI, PI);
      p.kinematics();
      const anchor = p.xanchor('hinge');
      const gs = p.model.geom_size;
      const c1 = p.id('geom', 'cap1') * 3;
      const radius = gs[c1] + gs[c1 + 1] + gs[c1 + 2];
      const sid = p.id('site', 'target');
      p.model.site_pos[sid * 3] = anchor[0] + radius * Math.sin(targetAngle);
      p.model.site_pos[sid * 3 + 2] = anchor[2] + radius * Math.cos(targetAngle);
      p.model.site_size[sid * 3] = targetRadius;
      fingerInitCommon(p, rng);
    },
    reward(p) {
      const tip = p.sensor('tip');
      const target = p.sensor('target');
      const spinner = p.sensor('spinner');
      const tx = target[0] - spinner[0] - (tip[0] - spinner[0]);
      const tz = target[2] - spinner[2] - (tip[2] - spinner[2]);
      const d = Math.hypot(tx, tz) - p.model.site_size[p.id('site', 'target') * 3];
      return d <= 0 ? 1 : 0;
    },
    controls: fingerSpin.controls,
  };
}

const acrobotSwingup = {
  domain: 'acrobot',
  nSubSteps: 1,
  init(p, rng) {
    p.setQpos('shoulder', rng.uniform(-PI, PI));
    p.setQpos('elbow', rng.uniform(-PI, PI));
  },
  reward(p) {
    const r = p.model.site_size[p.id('site', 'target') * 3];
    const t = p.siteXpos('target');
    const tip = p.siteXpos('tip');
    const d = Math.hypot(t[0] - tip[0], t[1] - tip[1], t[2] - tip[2]);
    return tolerance(d, { bounds: [0, r], margin: 1 });
  },
  controls: [ctl('Elbow torque', ['ArrowRight', 'KeyD'], ['ArrowLeft', 'KeyA'], 'lx', true)],
};

// `assist: true`: easy and medium controls are offered (DmcEnv.setLevel).
// `balance` (easy only): per joint index, gains on [torso pitch, pitch rate,
// centre of mass ahead of `foot`, forward speed] added to its target angle.
// Tuned in tools/sim_levels.mjs: enough to stop a tip, not enough to walk.
// `easy` (optional): easy's own, shorter key map. Each entry's `on.pos` /
// `on.neg` gives the angle (rad, from neutral) it asks of each joint index at
// a full press (joints left out stay at neutral); `steady` is easy's
// training wheels (DmcEnv._steady). Tuned in tools/sim_easy.mjs and
// tools/sim_fun.mjs so that many simple left/right rhythms move the body.
const easyCtl = (label, neg, pos, pad, invert, on) => ({ ...ctl(label, neg, pos, pad, invert), on });
const cheetahRun = {
  domain: 'cheetah',
  // easy/medium endless play respawns a cheetah that has flipped over
  fallen: (p) => Math.cos(p.qpos('rooty')) < 0,
  assist: true,
  // easy settings tuned with tools/sim_fun.mjs --search
  balance: { gains: { 0: [-1.54, -0.46] } },
  easy: {
    steady: { kp: 220, kd: 22 },
    controls: [
      easyCtl('Back leg: back / forward', ['KeyA'], ['KeyQ'], 'ly', true, { pos: { 0: -0.45, 1: -0.68, 2: -0.6 }, neg: { 0: 0.65, 1: -0.74, 2: 0.61 } }),
      easyCtl('Front leg: back / forward', ['KeyJ'], ['KeyU'], 'ry', true, { pos: { 3: -0.53, 4: -0.35, 5: -0.65 }, neg: { 3: -0.18, 4: -0.87, 5: 0.39 } }),
    ],
  },
  nSubSteps: 1,
  init(p, rng) {
    const m = p.model;
    for (let j = 0; j < m.njnt; j++) {
      if (m.jnt_limited[j]) p.data.qpos[m.jnt_qposadr[j]] = rng.uniform(m.jnt_range[2 * j], m.jnt_range[2 * j + 1]);
    }
    p.stepLegacy(200);
    p.data.time = 0;
  },
  reward(p) {
    return tolerance(p.sensor('torso_subtreelinvel')[0], {
      bounds: [10, Infinity], margin: 10, valueAtMargin: 0, sigmoid: 'linear',
    });
  },
  controls: [
    ctl('Back thigh: forward / back', ['KeyA'], ['KeyQ'], 'ly', true),
    ctl('Back shin: forward / back', ['KeyS'], ['KeyW'], 'lx'),
    ctl('Back foot: forward / back', ['KeyD'], ['KeyE'], 'lt'),
    ctl('Front thigh: forward / back', ['KeyJ'], ['KeyU'], 'ry', true),
    ctl('Front shin: forward / back', ['KeyK'], ['KeyI'], 'rx'),
    ctl('Front foot: forward / back', ['KeyL'], ['KeyO'], 'rt'),
  ],
};

function walker(moveSpeed) {
  return {
    domain: 'walker',
    assist: true,
    // easy/medium endless play respawns a walker that is down (not on Get up,
    // where getting up is the game)
    fallen: moveSpeed > 0 ? (p) => p.xpos('torso')[2] < 0.6 : undefined,
    // tuned with tools/sim_fun.mjs --search: no falls for simple rhythms
    balance: { gains: { 0: [0.57, -0.13, 0, 0.51], 3: [0.57, -0.13, 0, 0.51], 1: [-0.33, 0, 0, -0.69], 4: [-0.33, 0, 0, -0.69] } },
    easy: {
      // training wheels: firm when walking. On Get up each new key press also
      // shoves the torso off the floor: without that, most ways of using the
      // keys scored no more than lying there. With it, pumping the legs stands
      // up in 10 to 13 of 15 starts for most patterns, and holding one key
      // still scores about the same as nothing (tools/sim_getup.mjs)
      steady: moveSpeed > 0 ? { kp: 270, kd: 27 } : { kp: 120, kd: 12, lift: 350 },
      controls: [
        easyCtl('Right leg: back / forward', ['KeyA'], ['KeyQ'], 'ly', true, { pos: { 0: 0.83, 1: -0.66 }, neg: { 0: -0.07, 1: -0.01 } }),
        easyCtl('Left leg: back / forward', ['KeyJ'], ['KeyU'], 'ry', true, { pos: { 3: 0.83, 4: -0.66 }, neg: { 3: -0.07, 4: -0.01 } }),
      ],
    },
    nSubSteps: 10,
    init(p, rng) {
      randomizeLimitedAndRotationalJoints(p, rng);
    },
    reward(p) {
      const standing = tolerance(p.xpos('torso')[2], { bounds: [1.2, Infinity], margin: 0.6 });
      const upright = (1 + p.xmat('torso', 'zz')) / 2;
      const stand = (3 * standing + upright) / 4;
      if (moveSpeed === 0) return stand;
      const move = tolerance(p.sensor('torso_subtreelinvel')[0], {
        bounds: [moveSpeed, Infinity], margin: moveSpeed / 2, valueAtMargin: 0.5, sigmoid: 'linear',
      });
      return (stand * (5 * move + 1)) / 6;
    },
    controls: [
      ctl('Right hip: back / forward', ['KeyA'], ['KeyQ'], 'ly', true),
      ctl('Right knee: bend / straighten', ['KeyS'], ['KeyW'], 'lx'),
      ctl('Right ankle: toes down / toes up', ['KeyD'], ['KeyE'], 'lt'),
      ctl('Left hip: back / forward', ['KeyJ'], ['KeyU'], 'ry', true),
      ctl('Left knee: bend / straighten', ['KeyK'], ['KeyI'], 'rx'),
      ctl('Left ankle: toes down / toes up', ['KeyL'], ['KeyO'], 'rt'),
    ],
  };
}

function hopper(hopping) {
  return {
    domain: 'hopper',
    assist: true,
    balance: {
      foot: 'foot',
      gains: { 0: [0.54, 0.23, 1.47, -0.6], 1: [-1.88, 0.09, -1.18, 0], 2: [0, 0.18, 0, 0], 3: [1.47, 0.49, 3.98, -0.08] },
    },
    nSubSteps: 4,
    init(p, rng) {
      randomizeLimitedAndRotationalJoints(p, rng);
    },
    reward(p) {
      const height = p.xipos('torso')[2] - p.xipos('foot')[2];
      const standing = tolerance(height, { bounds: [0.6, 2] });
      if (hopping) {
        const hop = tolerance(p.sensor('torso_subtreelinvel')[0], {
          bounds: [2, Infinity], margin: 1, valueAtMargin: 0.5, sigmoid: 'linear',
        });
        return standing * hop;
      }
      const smallControl = (mean(smallControlQuadratic(p)) + 4) / 5;
      return standing * smallControl;
    },
    controls: [
      ctl('Waist: lean back / lean forward', ['KeyA'], ['KeyQ'], 'ly', true),
      ctl('Hip: forward / back', ['KeyS'], ['KeyW'], 'lx'),
      ctl('Knee: straighten / bend', ['KeyD'], ['KeyE'], 'ry', true),
      ctl('Ankle: toes up / toes down', ['KeyF'], ['KeyR'], 'rx'),
    ],
  };
}

// Humanoid: 21 actuators is not keyboard-playable joint by joint, so the
// human drives a handful of "synergies" (whole-body poses) that map onto the
// real 21-D action space. The benchmark itself is unchanged.
const humanoidStand = {
  domain: 'humanoid',
  nSubSteps: 5,
  init(p, rng) {
    randomizeUntilNoContact(p, rng);
  },
  reward(p) {
    const standing = tolerance(p.xpos('head')[2], { bounds: [1.4, Infinity], margin: 1.4 / 4 });
    const upright = tolerance(p.xmat('torso', 'zz'), { bounds: [0.9, Infinity], sigmoid: 'linear', margin: 1.9, valueAtMargin: 0 });
    const smallControl = (4 + mean(smallControlQuadratic(p))) / 5;
    const v = p.sensor('torso_subtreelinvel');
    const dontMove = mean([tolerance(v[0], { margin: 2 }), tolerance(v[1], { margin: 2 })]);
    return smallControl * standing * upright * dontMove;
  },
  synergies: true,
  controls: [
    ctl('Legs: tuck / extend', ['KeyS'], ['KeyW'], 'ly', true),
    ctl('Lean back / forward', ['KeyQ'], ['KeyE'], 'lx'),
    ctl('Hips: close / spread', ['KeyA'], ['KeyD'], 'rx'),
    ctl('Arms: down / up', ['KeyK'], ['KeyI'], 'ry', true),
    ctl('Twist', ['KeyJ'], ['KeyL'], 'lt'),
  ],
  // 5 synergy inputs -> 21 actuators (order from humanoid.xml)
  mapAction(u) {
    const [legs, lean, spread, arms, twist] = u;
    const a = new Array(21).fill(0);
    a[0] = lean * 0.8; // abdomen_y
    a[1] = twist * 0.6; // abdomen_z
    a[2] = 0; // abdomen_x
    // right leg: hip_x, hip_z, hip_y, knee, ankle_x, ankle_y
    a[3] = -spread * 0.6; a[4] = 0; a[5] = legs * -0.7 + lean * 0.3; a[6] = legs * -1; a[7] = 0; a[8] = legs * 0.5;
    a[9] = spread * 0.6; a[10] = 0; a[11] = legs * -0.7 + lean * 0.3; a[12] = legs * -1; a[13] = 0; a[14] = legs * 0.5;
    // arms
    a[15] = arms; a[16] = -arms; a[17] = -0.3 * arms;
    a[18] = arms; a[19] = -arms; a[20] = -0.3 * arms;
    return a.map((x) => Math.max(-1, Math.min(1, x)));
  },
};

// ---- registry ----------------------------------------------------------------
const T = (id, name, base, meta) => ({ id, suite: 'dmc', name, ...base, ...meta });
// `episodic: true`: a fixed target to reach and hold. With no time limit you
// could reach it once and wait out a perfect 1,000 steps, so these keep the
// benchmark's own episode: 1,000 steps, and reaching the target fast is the game.

export const DMC_TASKS = [
  T('cartpole-balance', 'Cartpole Balance', cartpole(false), {
    blurb: 'Keep the pole upright and the cart centred for 10 seconds.',
    difficulty: 1, horizon: 1000, camera: 'fixed',
  }),
  T('cartpole-swingup', 'Cartpole Swing-up', cartpole(true), {
    blurb: 'The pole starts hanging down. Pump the cart to swing it up, then balance it.',
    difficulty: 2, horizon: 1000, camera: 'fixed',
  }),
  T('pendulum-swingup', 'Pendulum Swing-up', pendulumSwingup, {
    blurb: 'The motor is too weak to lift the pole directly. Rock it back and forth, then hold it within 8° of vertical.',
    difficulty: 3, horizon: 1000, camera: 'fixed',
  }),
  T('point_mass-easy', 'Point Mass', pointMassEasy, {
    blurb: 'Drive the ball onto the target and keep it there. Small controls score a little more.',
    difficulty: 1, horizon: 1000, camera: 'fixed', episodic: true,
  }),
  T('reacher-easy', 'Reacher Easy', reacher(0.05), {
    blurb: 'Two-link arm. Put the fingertip on the (big) target and hold it.',
    difficulty: 1, horizon: 1000, camera: 'fixed', episodic: true,
  }),
  T('reacher-hard', 'Reacher Hard', reacher(0.015), {
    blurb: 'Same arm, tiny target. Precision torque control.',
    difficulty: 3, horizon: 1000, camera: 'fixed', episodic: true,
  }),
  T('cup-catch', 'Ball in Cup', ballInCupCatch, {
    blurb: 'A ball on a string hangs from a cup. Swing the cup to catch the ball inside it.',
    difficulty: 2, horizon: 1000, camera: 'cam0', episodic: true,
  }),
  T('finger-spin', 'Finger Spin', fingerSpin, {
    blurb: 'Flick the free-spinning hinge with the finger. You score every step it spins fast enough (clockwise).',
    difficulty: 2, horizon: 1000, camera: 'cam0',
  }),
  T('finger-turn-easy', 'Finger Turn', fingerTurn(0.07), {
    blurb: 'Rotate the hinge until its tip touches the red target, then hold it there.',
    difficulty: 3, horizon: 1000, camera: 'cam0', episodic: true,
  }),
  T('acrobot-swingup', 'Acrobot Swing-up', acrobotSwingup, {
    blurb: 'Only the elbow has a motor. Pump energy into the double pendulum until the tip reaches the target overhead.',
    difficulty: 5, horizon: 1000, camera: 'fixed',
  }),
  T('cheetah-run', 'Cheetah Run', cheetahRun, {
    blurb: 'Six joints, six key pairs. Make the cheetah run right as fast as you can (10 m/s for full marks).',
    difficulty: 4, horizon: 1000, camera: 'side',
  }),
  T('walker-stand', 'Walker Stand', walker(0), {
    blurb: 'The walker starts in a random pose. Get it standing tall and upright.',
    difficulty: 3, horizon: 1000, camera: 'side',
  }),
  T('walker-walk', 'Walker Walk', walker(1), {
    blurb: 'Stand up, then walk to the right at 1 m/s or more.',
    difficulty: 4, horizon: 1000, camera: 'side',
  }),
  T('walker-run', 'Walker Run', walker(8), {
    blurb: 'Stand up, then run right at 8 m/s. Good luck.',
    difficulty: 5, horizon: 1000, camera: 'side',
  }),
  T('hopper-stand', 'Hopper Stand', hopper(false), {
    blurb: 'A one-legged hopper. Get the torso high above the foot and stay balanced.',
    difficulty: 4, horizon: 1000, camera: 'cam0',
  }),
  T('hopper-hop', 'Hopper Hop', hopper(true), {
    blurb: 'Stay tall AND hop right at 2 m/s. One of the hardest tasks in the suite.',
    difficulty: 5, horizon: 1000, camera: 'cam0',
  }),
  T('humanoid-stand', 'Humanoid Stand', humanoidStand, {
    blurb: '21 motors driven through 5 whole-body synergies. Get up and stand still with your head above 1.4 m.',
    difficulty: 5, horizon: 1000, camera: 'side',
  }),
];
