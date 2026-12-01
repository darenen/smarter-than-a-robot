// Meta-World v3 tasks: reset_model / success / object observations ported
// from metaworld/envs/sawyer_*_v3.py, and the scripted expert policies from
// metaworld/policies/sawyer_*_v3_policy.py.
//
// `evaluate` returns { success, d } where d is the quantity the success test
// thresholds (used for the HUD progress bar).

import { scipyQuat } from './sawyer.js';

// ---- small vector helpers (numpy-equivalent arithmetic) -----------------------
const add = (a, b) => a.map((x, i) => x + b[i]);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const mul = (a, b) => a.map((x, i) => x * b[i]);
const norm = (v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
const dist = (a, b) => norm(sub(a, b));
const dist2 = (a, b) => norm([a[0] - b[0], a[1] - b[1]]);
const move = (from, to, p) => to.map((x, i) => p * (x - from[i]));

const HAND = (o) => o.slice(0, 3);
const OBJ = (o) => o.slice(4, 7);
const GOAL = (o) => o.slice(36, 39);
const farXY = (rv, d) => dist2(rv.slice(0, 2), rv.slice(3, 5)) >= d;

const geomQuat = (env, g) => scipyQuat(env.p.geomXmat9(g));
const bodyQuatScipy = (env, b) => scipyQuat(env.p.xmat9(b));
const zeros4 = () => [0, 0, 0, 0];

// Policy helper matching metaworld.policies.Action
const action = (delta, grab) => [...delta, grab];

// ------------------------------------------------------------------------------
const reach = {
  id: 'reach-v3', name: 'Reach', difficulty: 1,
  blurb: 'Move the gripper to the floating red goal. That\'s it.',
  valid: (rv) => farXY(rv, 0.15),
  reset(env) {
    env.resetHand();
    env.targetPos = env.rv.slice(3, 6);
    env.objInitPos = env.rv.slice(0, 3);
    env.setObjXyz(env.objInitPos);
    env.setSitePos('goal', env.targetPos);
  },
  posObjects: (env) => env.p.xpos('obj'),
  quatObjects: (env) => geomQuat(env, 'objGeom'),
  evaluate(env) {
    const d = dist(env.tcpCenter(), env.targetPos);
    return { success: d <= 0.05, d };
  },
  threshold: 0.05,
  policy: (o) => action(move(HAND(o), GOAL(o), 5.0), 0.0),
};

const push = {
  id: 'push-v3', name: 'Push', difficulty: 2,
  blurb: 'Shove the puck onto the green target. You don\'t need to grab it.',
  valid: (rv) => farXY(rv, 0.15),
  reset(env) {
    env.resetHand();
    const z = env.p.xpos('obj')[2];
    env.targetPos = [env.rv[3], env.rv[4], z];
    env.objInitPos = [env.rv[0], env.rv[1], z];
    env.setObjXyz(env.objInitPos);
    env.setSitePos('goal', env.targetPos);
  },
  posObjects: (env) => env.p.xpos('obj'),
  quatObjects: (env) => geomQuat(env, 'objGeom'),
  evaluate(env, o) {
    const d = dist(OBJ(o), env.targetPos);
    return { success: d <= 0.05, d };
  },
  threshold: 0.05,
  policy(o) {
    const cur = HAND(o), puck = add(OBJ(o), [-0.005, 0, 0]), goal = GOAL(o);
    let to;
    if (dist2(cur, puck) > 0.02) to = add(puck, [0, 0, 0.2]);
    else if (Math.abs(cur[2] - puck[2]) > 0.04) to = add(puck, [0, 0, 0.03]);
    else to = goal;
    const p0 = OBJ(o);
    const grab = dist2(cur, p0) > 0.02 || Math.abs(cur[2] - p0[2]) > 0.1 ? 0.0 : 0.6;
    return action(move(cur, to, 10.0), grab);
  },
};

const pickPlace = {
  id: 'pick-place-v3', name: 'Pick & Place', difficulty: 4,
  blurb: 'Grab the puck, lift it, and hold it at the floating goal.',
  valid: (rv) => farXY(rv, 0.15),
  reset(env) {
    env.resetHand();
    env.targetPos = env.rv.slice(3, 6);
    env.objInitPos = env.rv.slice(0, 3);
    env.initTcp = env.tcpCenter();
    env.setObjXyz(env.objInitPos);
    env.setSitePos('goal', env.targetPos);
  },
  posObjects: (env) => env.p.xpos('obj'),
  quatObjects: (env) => geomQuat(env, 'objGeom'),
  evaluate(env, o) {
    const d = dist(OBJ(o), env.targetPos);
    return { success: d <= 0.07, d };
  },
  threshold: 0.07,
  policy(o) {
    const cur = HAND(o), puck = add(OBJ(o), [-0.005, 0, 0]), goal = GOAL(o), sep = o[3];
    let to;
    if (dist2(cur, puck) > 0.02) to = add(puck, [0, 0, 0.1]);
    else if (Math.abs(cur[2] - puck[2]) > 0.05 && puck[2] < 0.04) to = add(puck, [0, 0, 0.03]);
    else if (sep > 0.73) to = cur;
    else to = goal;
    const grab = dist(cur, OBJ(o)) < 0.07 ? 1.0 : 0.0;
    return action(move(cur, to, 10.0), grab);
  },
};

const buttonPressTopdown = {
  id: 'button-press-topdown-v3', name: 'Button Press', difficulty: 1,
  blurb: 'Press the button down from above.',
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.setBodyPos('box', env.objInitPos);
    env.p.forward();
    env.targetPos = env.p.siteXpos('hole');
  },
  setObjXyz(env, pos) {
    env.data.qpos[9] = pos; env.data.qvel[9] = 0; env.p.forward();
  },
  posObjects: (env) => add(env.p.xpos('button'), [0, 0, 0.193]),
  quatObjects: (env) => env.p.xquat('button'),
  evaluate(env, o) {
    const d = Math.abs(env.targetPos[2] - o[6]);
    return { success: d <= 0.024, d };
  },
  threshold: 0.024,
  policy(o) {
    const cur = HAND(o), btn = OBJ(o);
    const to = dist2(cur, btn) > 0.04 ? add(btn, [0, 0, 0.1]) : btn;
    return action(move(cur, to, 25.0), 1.0);
  },
};

const drawerClose = {
  id: 'drawer-close-v3', name: 'Drawer Close', difficulty: 1,
  blurb: 'The drawer is open. Push it shut.',
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.setBodyPos('drawer', env.objInitPos);
    env.targetPos = add(env.objInitPos, [0, -0.16, 0.09]);
    env.setObjXyz(-0.15);
    env.objInitPos = drawerClose.posObjects(env);
    env.setSitePos('goal', env.targetPos);
  },
  setObjXyz(env, pos) {
    env.data.qpos[9] = pos; env.p.forward();
  },
  posObjects: (env) => add(env.p.xpos('drawer_link'), [0, -0.16, 0.05]),
  quatObjects: () => zeros4(),
  evaluate(env, o) {
    const d = dist(OBJ(o), env.targetPos);
    return { success: d <= 0.05 + 0.015, d };
  },
  threshold: 0.065,
  policy(o) {
    const cur = HAND(o), dr = add(OBJ(o), [0, 0, -0.02]);
    let to;
    if (cur[1] > dr[1]) {
      to = cur[2] < dr[2] + 0.23 ? [cur[0], cur[1], dr[2] + 0.5] : add(dr, [0, -0.075, 0.23]);
    } else if (Math.abs(cur[2] - dr[2]) > 0.04) to = add(dr, [0, -0.075, 0]);
    else to = dr;
    return action(move(cur, to, 25.0), 1.0);
  },
};

const drawerOpen = {
  id: 'drawer-open-v3', name: 'Drawer Open', difficulty: 2,
  blurb: 'Hook the handle and pull the drawer open 20 cm.',
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.setBodyPos('drawer', env.objInitPos);
    env.targetPos = add(env.objInitPos, [0, -0.16 - 0.2, 0.09]);
    env.setSitePos('goal', env.targetPos);
  },
  posObjects: (env) => add(env.p.xpos('drawer_link'), [0, -0.16, 0]),
  quatObjects: (env) => env.p.xquat('drawer_link'),
  evaluate(env, o) {
    const d = dist(OBJ(o), env.targetPos);
    return { success: d <= 0.03, d };
  },
  threshold: 0.03,
  policy(o) {
    const cur = HAND(o), dr = add(OBJ(o), [0, 0, -0.02]);
    let delta;
    if (dist2(cur, dr) > 0.06) delta = move(cur, add(dr, [0, 0, 0.3]), 4.0);
    else if (Math.abs(cur[2] - dr[2]) > 0.04) delta = move(cur, dr, 4.0);
    else delta = move(cur, add(dr, [0, -0.06, 0]), 50.0);
    return action(delta, -1.0);
  },
};

const doorOpen = {
  id: 'door-open-v3', name: 'Door Open', difficulty: 3,
  blurb: 'Grab the door handle and swing the door open.',
  setup(env) {
    env.doorQ = env.p.qposAdr('doorjoint');
    env.doorV = env.p.dofAdr('doorjoint');
  },
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.targetPos = add(env.objInitPos, [-0.3, -0.45, 0]);
    env.setBodyPos('door', env.objInitPos);
    env.setSitePos('goal', env.targetPos);
    env.setObjXyz(0);
  },
  setObjXyz(env, pos) {
    env.data.qpos[env.doorQ] = pos; env.data.qvel[env.doorV] = 0; env.p.forward();
  },
  posObjects: (env) => env.p.geomXpos('handle'),
  quatObjects: (env) => geomQuat(env, 'handle'),
  evaluate(env, o) {
    const d = Math.abs(o[4] - env.targetPos[0]);
    return { success: d <= 0.08, d };
  },
  threshold: 0.08,
  policy(o) {
    const cur = HAND(o), door = OBJ(o);
    door[0] -= 0.05;
    let to;
    if (dist2(cur, door) > 0.12) to = add(door, [0.06, 0.02, 0.2]);
    else if (Math.abs(cur[2] - door[2]) > 0.04) to = add(door, [0.06, 0.02, 0]);
    else to = door;
    return action(move(cur, to, 25.0), 1.0);
  },
};

const windowOpen = {
  id: 'window-open-v3', name: 'Window Open', difficulty: 2,
  blurb: 'Slide the window open sideways using its handle.',
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.targetPos = add(env.objInitPos, [0.2, 0, 0]);
    env.setBodyPos('window', env.objInitPos);
    env.data.qpos[env.p.qposAdr('window_slide')] = 0;
    env.setSitePos('goal', env.targetPos);
  },
  posObjects: (env) => env.p.siteXpos('handleOpenStart'),
  quatObjects: () => zeros4(),
  evaluate(env) {
    const d = Math.abs(env.p.siteXpos('handleOpenStart')[0] - env.targetPos[0]);
    return { success: d <= 0.05, d };
  },
  threshold: 0.05,
  policy(o) {
    const cur = HAND(o), w = add(OBJ(o), [-0.03, -0.03, -0.08]);
    let to;
    if (dist2(cur, w) > 0.04) to = add(w, [0, 0, 0.3]);
    else if (Math.abs(cur[2] - w[2]) > 0.02) to = w;
    else to = add(w, [0.1, 0, 0]);
    return action(move(cur, to, 25.0), 1.0);
  },
};

const faucetOpen = {
  id: 'faucet-open-v3', name: 'Faucet Open', difficulty: 2,
  blurb: 'Rotate the faucet handle open.',
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.setBodyPos('faucetBase', env.objInitPos);
    env.targetPos = add(env.objInitPos, [0.175, 0, 0.125]);
    env.setSitePos('goal_open', env.targetPos);
  },
  posObjects: (env) => add(env.p.siteXpos('handleStartOpen'), [0, 0, -0.01]),
  quatObjects: (env) => env.p.xquat('faucetBase'),
  evaluate(env, o) {
    const d = dist(add(OBJ(o), [-0.04, 0, 0.03]), env.targetPos);
    return { success: d <= 0.07, d };
  },
  threshold: 0.07,
  policy(o) {
    const cur = HAND(o), f = add(OBJ(o), [-0.04, 0, 0.03]);
    let to;
    if (dist2(cur, f) > 0.04) to = add(f, [0, 0, 0.1]);
    else if (Math.abs(cur[2] - f[2]) > 0.04) to = f;
    else to = add(f, [0.1, 0.05, 0]);
    return action(move(cur, to, 25.0), 1.0);
  },
};

const coffeePush = {
  id: 'coffee-push-v3', name: 'Coffee Push', difficulty: 3,
  blurb: 'Slide the mug under the coffee machine without tipping it.',
  valid: (rv) => farXY(rv, 0.15),
  reset(env) {
    env.resetHand();
    const mugInit = env.rv.slice(0, 3), mugGoal = env.rv.slice(3, 6);
    env.setObjXyz(mugInit);
    env.objInitPos = mugInit;
    env.setBodyPos('coffee_machine', add(mugGoal, [0, 0.22, 0]));
    env.targetPos = mugGoal;
    env.setSitePos('mug_goal', env.targetPos);
  },
  // Faithful to Meta-World v3, which writes qpos[0:3] here.
  setObjXyz(env, pos) {
    const d = env.data;
    for (let k = 0; k < 3; k++) d.qpos[k] = pos[k];
    for (let k = 9; k < 15 && k < env.model.nv; k++) d.qvel[k] = 0;
    env.p.forward();
  },
  posObjects: (env) => env.p.xpos('obj'),
  quatObjects: (env) => geomQuat(env, 'mug'),
  evaluate(env, o) {
    const d = dist(OBJ(o), env.targetPos);
    return { success: d <= 0.07, d };
  },
  threshold: 0.07,
  policy(o) {
    const cur = HAND(o), mug = add(OBJ(o), [0.01, 0, 0.05]), goal = o.slice(36, 38);
    let to;
    if (dist2(cur, mug) > 0.06) to = add(mug, [0, 0, 0.2]);
    else if (Math.abs(cur[2] - mug[2]) > 0.02) to = mug;
    else to = [goal[0], goal[1], 0.1];
    const grab = dist2(cur, mug) > 0.06 || Math.abs(cur[2] - mug[2]) > 0.1 ? -1.0 : 0.5;
    return action(move(cur, to, 10.0), grab);
  },
};

const basketball = {
  id: 'basketball-v3', name: 'Basketball', difficulty: 4,
  blurb: 'Pick up the ball and dunk it through the hoop.',
  valid: (rv) => farXY(rv, 0.15),
  reset(env) {
    env.resetHand();
    env.objInitPos = [env.rv[0], env.rv[1], Math.fround(0.03)];
    env.setBodyPos('basket_goal', env.rv.slice(3, 6));
    env.setObjXyz(env.objInitPos);
    // Meta-World aliases _target_pos to the (sameframe) goal site's xpos.
    env.targetPos = env.p.siteXpos('goal');
  },
  posObjects: (env) => env.p.xpos('bsktball'),
  quatObjects: (env) => env.p.xquat('bsktball'),
  evaluate(env, o) {
    const t = [env.targetPos[0], env.targetPos[1], 0.3];
    const d = norm(mul(sub(OBJ(o), t), [1, 1, 2]));
    return { success: d <= 0.08, d };
  },
  threshold: 0.08,
  policy(o) {
    const cur = HAND(o), ball = add(OBJ(o), [0, 0, 0.01]), hoop = [o[36], 0.875, 0.35];
    let to;
    if (dist2(cur, ball) > 0.04) to = add(ball, [0, 0, 0.3]);
    else if (Math.abs(cur[2] - ball[2]) > 0.025) to = ball;
    else if (Math.abs(ball[2] - hoop[2]) > 0.025) to = [cur[0], cur[1], hoop[2]];
    else to = hoop;
    const b0 = OBJ(o);
    const grab = dist2(cur, b0) > 0.04 || Math.abs(cur[2] - b0[2]) > 0.15 ? -1.0 : 0.6;
    return action(move(cur, to, 25.0), grab);
  },
};

const pegInsertSide = {
  id: 'peg-insert-side-v3', name: 'Peg Insert', difficulty: 5,
  blurb: 'Pick up the peg and slide it sideways into the hole in the box.',
  valid: (rv) => farXY(rv, 0.1),
  reset(env) {
    env.resetHand();
    const peg = env.rv.slice(0, 3), box = env.rv.slice(3, 6);
    env.objInitPos = peg;
    env.setObjXyz(peg);
    env.setBodyPos('box', box);
    env.targetPos = add(box, [0.03, 0, 0.13]);
    env.setSitePos('goal', env.targetPos);
  },
  posObjects: (env) => env.p.siteXpos('pegGrasp'),
  quatObjects: (env) => {
    const i = env.p.id('site', 'pegGrasp') * 9;
    return scipyQuat(Array.from(env.data.site_xmat.subarray(i, i + 9)));
  },
  evaluate(env) {
    const d = norm(mul(sub(env.p.siteXpos('pegHead'), env.targetPos), [1, 2, 2]));
    return { success: d <= 0.07, d };
  },
  threshold: 0.07,
  policy(o) {
    const cur = HAND(o), peg = OBJ(o), goal = GOAL(o), hole = [-0.35, goal[1], 0.16];
    let to;
    if (dist2(cur, peg) > 0.04) to = add(peg, [0, 0, 0.3]);
    else if (Math.abs(cur[2] - peg[2]) > 0.03) to = peg;
    else if (norm([peg[1] - goal[1], peg[2] - goal[2]]) > 0.03) to = add(hole, [0.4, 0, 0]);
    else to = hole;
    const grab = dist2(cur, peg) > 0.04 || Math.abs(cur[2] - peg[2]) > 0.15 ? -1.0 : 0.6;
    return action(move(cur, to, 25.0), grab);
  },
};

const SWEEP_GOAL = [0.0, 0.84, 0.02];
const sweepInto = {
  id: 'sweep-into-v3', name: 'Sweep Into', difficulty: 3,
  blurb: 'Push the cube into the hole in the table.',
  valid: (rv) => dist2(rv, SWEEP_GOAL) >= 0.15,
  reset(env) {
    env.resetHand();
    env.targetPos = [...SWEEP_GOAL];
    const z = env.p.xpos('obj')[2];
    env.objInitPos = [env.rv[0], env.rv[1], z];
    env.setObjXyz(env.objInitPos);
    env.setSitePos('goal', env.targetPos);
  },
  posObjects: (env) => env.p.xpos('obj'),
  quatObjects: (env) => geomQuat(env, 'objGeom'),
  evaluate(env, o) {
    const obj = OBJ(o);
    const d = dist(obj, [env.targetPos[0], env.targetPos[1], obj[2]]);
    return { success: d <= 0.05, d };
  },
  threshold: 0.05,
  policy(o) {
    const cur = HAND(o), cube = add(OBJ(o), [-0.005, 0, 0.01]), goal = GOAL(o);
    let to;
    if (dist2(cur, cube) > 0.04) to = add(cube, [0, 0, 0.3]);
    else if (Math.abs(cur[2] - cube[2]) > 0.04) to = cube;
    else to = goal;
    const c0 = OBJ(o);
    const grab = dist2(cur, c0) > 0.04 || Math.abs(cur[2] - c0[2]) > 0.15 ? -1.0 : 0.7;
    return action(move(cur, to, 25.0), grab);
  },
};

const plateSlide = {
  id: 'plate-slide-v3', name: 'Plate Slide', difficulty: 2,
  blurb: 'Slide the hockey puck into the goal net.',
  reset(env) {
    env.resetHand();
    env.initTcp = env.tcpCenter();
    env.objInitPos = env.rv.slice(0, 3);
    env.targetPos = env.rv.slice(3, 6);
    env.setBodyPos('puck_goal', env.targetPos);
    env.setObjXyz([0, 0]);
    env.setSitePos('goal', env.targetPos);
  },
  setObjXyz(env, pos) {
    env.data.qpos[9] = pos[0]; env.data.qpos[10] = pos[1]; env.p.forward();
  },
  posObjects: (env) => env.p.geomXpos('puck'),
  quatObjects: (env) => geomQuat(env, 'puck'),
  evaluate(env, o) {
    const d = dist(OBJ(o), env.targetPos);
    return { success: d <= 0.07, d };
  },
  threshold: 0.07,
  policy(o) {
    const cur = HAND(o), puck = add(OBJ(o), [0, -0.055, 0.03]);
    let to;
    if (!(dist2(cur, puck) <= 0.03)) to = add(puck, [0, 0, 0.1]);
    else if (Math.abs(cur[2] - puck[2]) > 0.04) to = puck;
    else to = [o[36], 0.9, puck[2]];
    return action(move(cur, to, 10.0), -1.0);
  },
};

const leverPull = {
  id: 'lever-pull-v3', name: 'Lever Pull', difficulty: 3,
  blurb: 'Get under the lever and lift it until it points straight up.',
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.setBodyPos('lever', env.objInitPos);
    env.targetPos = add(env.objInitPos, [0.12, 0, 0.25 + 0.2]);
    env.setSitePos('goal', env.targetPos);
  },
  posObjects: (env) => env.p.siteXpos('leverStart'),
  quatObjects: (env) => geomQuat(env, 'objGeom'),
  evaluate(env) {
    const angle = -env.p.qpos('LeverAxis');
    const d = Math.abs(angle - Math.PI / 2);
    return { success: d <= Math.PI / 24, d };
  },
  threshold: Math.PI / 24,
  unit: 'rad',
  policy(o) {
    const cur = HAND(o), lev = add(OBJ(o), [0, -0.055, 0]);
    let to;
    if (dist2(cur, lev) > 0.02) to = add(lev, [0, 0, -0.1]);
    else if (Math.abs(cur[2] - lev[2]) > 0.02) to = lev;
    else to = add(lev, [0, 0.08, 0.02]);
    return action(move(cur, to, 25.0), 1.0);
  },
};

const handlePress = {
  id: 'handle-press-v3', name: 'Handle Press', difficulty: 1,
  blurb: 'Push the handle all the way down.',
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.setBodyPos('box', env.objInitPos);
    env.setObjXyz(-0.001);
    env.targetPos = env.p.siteXpos('goalPress');
  },
  setObjXyz(env, pos) {
    env.data.qpos[9] = pos; env.data.qvel[9] = 0; env.p.forward();
  },
  posObjects: (env) => env.p.siteXpos('handleStart'),
  quatObjects: () => zeros4(),
  evaluate(env) {
    const d = Math.abs(env.p.siteXpos('handleStart')[2] - env.targetPos[2]);
    return { success: d <= 0.02, d };
  },
  threshold: 0.02,
  policy(o) {
    const cur = HAND(o), btn = add(OBJ(o), [0, -0.02, 0]);
    const to = dist2(cur, btn) > 0.02 ? add(btn, [0, 0, 0.2]) : add(btn, [0, 0, -0.5]);
    return action(move(cur, to, 25.0), -1.0);
  },
};

const hammer = {
  id: 'hammer-v3', name: 'Hammer', difficulty: 5,
  blurb: 'Pick up the hammer and drive the nail into the box.',
  reset(env) {
    env.resetHand();
    env.setBodyPos('box', [0.24, 0.85, 0.0]);
    env.targetPos = env.p.siteXpos('goal');
    env.objInitPos = env.rv.slice(0, 3);
    env.setObjXyz(env.objInitPos);
  },
  posObjects: (env) => [...env.p.xpos('hammer'), ...env.p.xpos('nail_link')],
  quatObjects: (env) => [...env.p.xquat('hammer'), ...env.p.xquat('nail_link')],
  evaluate(env) {
    const q = env.p.qpos('NailSlideJoint');
    return { success: q > 0.09, d: 0.09 - q };
  },
  threshold: 0,
  policy(o) {
    const cur = HAND(o), h = add(OBJ(o), [-0.04, 0, -0.01]);
    const goal = add([0.24, 0.71, 0.11], [-0.19, 0, 0.05]);
    let to;
    if (dist2(cur, h) > 0.04) to = add(h, [0, 0, 0.1]);
    else if (Math.abs(cur[2] - h[2]) > 0.05 && h[2] < 0.03) to = add(h, [0, 0, 0.03]);
    else if (norm([cur[0] - goal[0], cur[2] - goal[2]]) > 0.02) to = [goal[0], cur[1], goal[2]];
    else to = goal;
    const grab = dist2(cur, h) > 0.04 || Math.abs(cur[2] - h[2]) > 0.1 ? 0.0 : 0.8;
    return action(move(cur, to, 10.0), grab);
  },
};

const assembly = {
  id: 'assembly-v3', name: 'Assembly', difficulty: 5,
  blurb: 'Pick up the ring nut and drop it over the peg.',
  valid: (rv) => farXY(rv, 0.1),
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.targetPos = env.rv.slice(3, 6);
    env.setObjXyz(env.objInitPos);
    env.setBodyPos('peg', sub(env.targetPos, [0, 0, 0.05]));
    env.setSitePos('pegTop', env.targetPos);
  },
  posObjects: (env) => env.p.siteXpos('RoundNut-8'),
  quatObjects: (env) => env.p.xquat('RoundNut'),
  evaluate(env) {
    const e = sub(env.targetPos, env.p.siteXpos('RoundNut'));
    const radius = norm([e[0], e[1]]);
    return { success: radius < 0.02 && e[2] > 0, d: radius + Math.max(0, -e[2]) };
  },
  threshold: 0.02,
  policy(o) {
    const cur = HAND(o), w = add(OBJ(o), [-0.02, 0, 0]), peg = add(GOAL(o), [0.12, 0, 0.14]);
    let to;
    if (dist2(cur, w) > 0.02) to = add(w, [0, 0, 0.1]);
    else if (dist2(cur, peg) <= 0.02) to = add(peg, [0, 0, -0.2]);
    else if (Math.abs(cur[2] - w[2]) > 0.05) to = add(w, [0, 0, 0.03]);
    else if (Math.abs(cur[2] - peg[2]) > 0.04) to = [cur[0], cur[1], peg[2]];
    else to = peg;
    const grab = dist2(cur, w) > 0.02 || Math.abs(cur[2] - w[2]) > 0.12 ? 0.0 : 0.6;
    return action(move(cur, to, 10.0), grab);
  },
};

const soccer = {
  id: 'soccer-v3', name: 'Soccer', difficulty: 3,
  blurb: 'Dribble the ball into the goal.',
  valid: (rv) => farXY(rv, 0.15),
  reset(env) {
    env.resetHand();
    env.targetPos = env.rv.slice(3, 6);
    env.objInitPos = [env.rv[0], env.rv[1], 0.03];
    env.setBodyPos('goal_whole', env.targetPos);
    env.setObjXyz(env.objInitPos);
    env.setSitePos('goal', env.targetPos);
  },
  posObjects: (env) => env.p.xpos('soccer_ball'),
  quatObjects: (env) => bodyQuatScipy(env, 'soccer_ball'),
  evaluate(env, o) {
    // compute_reward hands back the *unscaled* distance for the success test.
    const d = dist(OBJ(o), env.targetPos);
    return { success: d <= 0.07, d };
  },
  threshold: 0.07,
  policy(o) {
    const cur = HAND(o), ball = add(OBJ(o), [0, 0, 0.03]), goal = GOAL(o);
    const desiredZ = dist2(cur, ball) < 0.02 ? 0.1 : 0.03;
    const off = 0.03;
    let push = add(ball, [0, -off, 0]);
    if (ball[0] - goal[0] < -0.05) push = add(ball, [-off, 0, 0]);
    else if (ball[0] - goal[0] > 0.05) push = add(ball, [off, 0, 0]);
    push[2] = desiredZ;
    const to = dist(cur, push) > 0.01 ? push : ball;
    return action(move(cur, to, 25.0), 1.0);
  },
};

const dialTurn = {
  id: 'dial-turn-v3', name: 'Dial Turn', difficulty: 2,
  blurb: 'Rotate the dial a quarter turn.',
  reset(env) {
    env.resetHand();
    env.objInitPos = env.rv.slice(0, 3);
    env.targetPos = add(env.rv, [0, 0.03, 0.03]);
    env.setBodyPos('dial', env.objInitPos);
    env.setSitePos('goal', env.targetPos);
  },
  posObjects(env) {
    const c = env.p.xpos('dial');
    const a = env.p.qpos('knob_Joint_1');
    return add(c, [Math.sin(a) * 0.05, -Math.cos(a) * 0.05, 0]);
  },
  quatObjects: (env) => env.p.xquat('dial'),
  evaluate(env) {
    const d = dist(dialTurn.posObjects(env), env.targetPos);
    return { success: d <= 0.07, d };
  },
  threshold: 0.07,
  policy(o) {
    const cur = HAND(o), dial = add(OBJ(o), [0.05, 0.02, 0.09]);
    let to;
    if (dist2(cur, dial) > 0.02) to = [dial[0], dial[1], 0.2];
    else if (Math.abs(cur[2] - dial[2]) > 0.02) to = dial;
    else to = add(dial, [-0.05, 0.005, 0]);
    return action(move(cur, to, 10.0), 1.0);
  },
};

const shelfPlace = {
  id: 'shelf-place-v3', name: 'Shelf Place', difficulty: 4,
  blurb: 'Pick up the block and put it on the shelf.',
  valid: (rv) => farXY(rv, 0.1),
  reset(env) {
    env.resetHand();
    const p = env.p;
    const bc = p.xpos('obj'), gx = p.geomXpos('objGeom');
    const adjZ = bc[2];
    void gx;
    const rv = env.rv;
    env.objInitPos = [rv[0], rv[1], adjZ];
    env.setBodyPos('shelf', [rv[3], rv[4], rv[5] - 0.3]);
    p.forward();
    const sid = p.id('site', 'goal') * 3, bid = p.id('body', 'shelf') * 3;
    env.targetPos = [0, 1, 2].map((k) => env.model.site_pos[sid + k] + env.model.body_pos[bid + k]);
    env.setObjXyz(env.objInitPos);
  },
  posObjects: (env) => env.p.xpos('obj'),
  quatObjects: (env) => geomQuat(env, 'objGeom'),
  evaluate(env, o) {
    const d = dist(OBJ(o), env.targetPos);
    return { success: d <= 0.07, d };
  },
  threshold: 0.07,
  policy(o) {
    const cur = HAND(o), blk = add(OBJ(o), [-0.005, 0, 0.015]), sx = o[36];
    let to;
    if (dist2(cur, blk) > 0.04) to = add(blk, [0, 0, 0.3]);
    else if (Math.abs(cur[2] - blk[2]) > 0.04) to = blk;
    else if (Math.abs(cur[0] - sx) > 0.02) to = [sx, cur[1], 0.3];
    else if (cur[2] < 0.3) to = add(cur, [0, 0, 0.3]);
    else to = add(cur, [0, 0.05, 0]);
    const b0 = OBJ(o);
    const grab = dist2(cur, b0) > 0.04 || Math.abs(cur[2] - b0[2]) > 0.15 ? -1.0 : 0.7;
    return action(move(cur, to, 25.0), grab);
  },
};

export const MW_TASKS = [
  reach, buttonPressTopdown, drawerClose, handlePress, plateSlide, drawerOpen,
  windowOpen, faucetOpen, dialTurn, push, doorOpen, coffeePush, leverPull,
  sweepInto, soccer, pickPlace, basketball, shelfPlace, pegInsertSide, hammer, assembly,
].map((t) => ({ suite: 'metaworld', horizon: 500, ...t }));
