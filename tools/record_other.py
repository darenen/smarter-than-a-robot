"""Record runs of the original Slime Volleyball, Lunar Lander and Car Racing for
tools/test_other.mjs: the random numbers they drew, the actions, what happened.

    pip install gymnasium==1.4.0 box2d pygame-ce numpy
    python tools/record_other.py <slimevolley.py>     # from github.com/hardmaru/slimevolleygym

Writes tools/testvectors/other.json.
"""
import json, os, sys, types
import numpy as np
import gymnasium as gym
import gymnasium.envs.box2d.car_racing as cr
from gymnasium.envs.box2d.lunar_lander import heuristic


class Tape:
    """Stands in for numpy's generator and remembers every number it hands out."""
    def __init__(self, seed): self.r, self.log = np.random.default_rng(seed), []
    def uniform(self, low=0., high=1., size=None):
        u = self.r.random(size)
        self.log += np.atleast_1d(u).tolist()
        return low + (high - low) * u


rd = lambda a: np.round(np.asarray(a, float), 5).tolist()
fine = lambda log: [round(u, 12) for u in log]


def slime(path, seed=2):
    # the file imports an old gym only to register itself: give it empty stand-ins
    names = ['gym', 'gym.spaces', 'gym.utils', 'gym.utils.seeding', 'gym.envs', 'gym.envs.registration', 'gym.error', 'cv2']
    old = {n: sys.modules.get(n) for n in names}
    new = {n: types.ModuleType(n) for n in names}
    for n in names[1:-1]:
        parent, _, leaf = n.rpartition('.')
        setattr(new[parent], leaf, new[n])
    new['gym.envs.registration'].register = lambda **k: None
    sys.modules.update(new)
    ns = {}
    exec(compile(open(path).read().split('\nclass SlimeVolleyEnv')[0], path, 'exec'), ns)
    for n, m in old.items():
        if m is None: del sys.modules[n]
        else: sys.modules[n] = m
    tape = Tape(seed)
    g, left, right = ns['Game'](np_random=tape), ns['BaselinePolicy'](), ns['BaselinePolicy']()
    dice, acts, trace, score, t = np.random.default_rng(seed + 50), [], [], 0, 0
    while t < 3000 and g.agent_left.life > 0 and g.agent_right.life > 0:
        t += 1
        a = left.predict(g.agent_left.getObservation())
        b = right.predict(g.agent_right.getObservation())
        if dice.random() >= .8: b = [int(x) for x in dice.integers(0, 2, 3)]  # a clumsy right-hand player
        acts.append(b[0] + 2 * b[1] + 4 * b[2])
        g.agent_left.setAction(a)
        g.agent_right.setAction(b)
        score += g.step()
        if t % 100 == 25: trace.append(np.round([g.ball.x, g.ball.y, g.agent_left.x, g.agent_right.y, g.agent_right.x], 6).tolist())
    # every digit: rounding errors grow with each bounce
    return dict(uniforms=tape.log, actions=''.join(map(str, acts)), score=score, trace=trace)


def lander(seed, pilot):
    env = gym.make('LunarLander-v3').unwrapped
    env._np_random = Tape(seed)
    s, _ = env.reset()
    dice, acts, trace, score, done = np.random.default_rng(seed), [], [], 0, False
    while not done and len(acts) < 1000:
        a = int(heuristic(env, s)) if pilot else int(dice.integers(0, 4)) if len(acts) % 5 == 0 else acts[-1]
        s, r, done, _, _ = env.step(a)
        acts.append(a)
        score += r
        trace.append(rd(s[:6]))
    return dict(uniforms=fine(env._np_random.log), actions=''.join(map(str, acts)), score=round(score, 2), landed=bool(r == 100), trace=trace[::20])


def car(seed):
    cr.CarRacing._render = lambda self, mode: None
    env = gym.make('CarRacing-v3').unwrapped
    env._np_random = Tape(seed)
    env.reset()
    acts, trace, score, done = [], [], 0, False
    while not done and len(acts) < 1000:
        # steer for a point a few tiles ahead
        p, tr = np.array(env.car.hull.position), np.array([q[2:4] for q in env.track])
        q = tr[(int(np.argmin(((tr - p) ** 2).sum(1))) + 5) % len(tr)] - p
        ahead = (np.arctan2(q[1], q[0]) - np.pi / 2 - env.car.hull.angle + np.pi) % (2 * np.pi) - np.pi
        v, turn = np.hypot(*env.car.hull.linearVelocity), min(1, abs(ahead))
        a = [float(np.round(np.clip(-ahead * 2, -1, 1), 3)), 0.5 if v < 45 - 40 * turn else 0., 0.4 if v > 60 - 60 * turn else 0.]
        _, r, done, _, _ = env.step(np.array(a))
        if len(acts) % 100 == 0: trace.append(rd([*env.car.hull.position, env.car.hull.angle, env.tile_visited_count]))
        acts.append(a)
        score += r
    return dict(uniforms=fine(env._np_random.log), actions=acts, tiles=len(env.track), visited=env.tile_visited_count, score=round(score, 2), trace=trace)


out = dict(slime=slime(sys.argv[1]), lander=[lander(0, True), lander(4, False)], car=car(1))
json.dump(out, open(os.path.join(os.path.dirname(__file__), 'testvectors', 'other.json'), 'w'), separators=(',', ':'))
print({k: v['score'] if k != 'lander' else [x['score'] for x in v] for k, v in out.items()})
