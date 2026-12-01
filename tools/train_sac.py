"""Train SAC on a DeepMind Control task and export actor checkpoints for the browser.

    python tools/train_sac.py cartpole-swingup 300000 25000 100000 300000

Writes public/policies/<task>.json:
  { task, obs_dim, act_dim, hidden, checkpoints: [{step, eval_return, layers:[{w,b,shape}]}] }
Weights are float16, base64-encoded, row-major [out, in]. The deterministic
action is tanh(mu(relu(relu(x W1^T + b1) W2^T + b2))).
Also writes tools/testvectors/obs-<task>.json for checking the JS observation port.
"""
import base64
import json
import os
import sys
import time

import numpy as np
import gymnasium as gym
from gymnasium import spaces
import torch
from stable_baselines3 import SAC
from stable_baselines3.common.callbacks import BaseCallback
from dm_control import suite

torch.set_num_threads(1)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
DOMAIN_TASK = {
    "cartpole-swingup": ("cartpole", "swingup"),
    "cartpole-balance": ("cartpole", "balance"),
    "pendulum-swingup": ("pendulum", "swingup"),
    "reacher-easy": ("reacher", "easy"),
    "reacher-hard": ("reacher", "hard"),
    "cup-catch": ("ball_in_cup", "catch"),
    "finger-spin": ("finger", "spin"),
    "cheetah-run": ("cheetah", "run"),
    "walker-stand": ("walker", "stand"),
    "walker-walk": ("walker", "walk"),
    "hopper-stand": ("hopper", "stand"),
    "point_mass-easy": ("point_mass", "easy"),
    "walker-run": ("walker", "run"),
    "hopper-hop": ("hopper", "hop"),
    "acrobot-swingup": ("acrobot", "swingup"),
    "finger-turn-easy": ("finger", "turn_easy"),
}


def flat(obs):
    return np.concatenate([np.asarray(v, dtype=np.float64).ravel() for v in obs.values()]).astype(np.float32)


class DMCEnv(gym.Env):
    def __init__(self, task_id, seed=0):
        d, t = DOMAIN_TASK[task_id]
        self.env = suite.load(d, t, task_kwargs={"random": seed})
        spec = self.env.action_spec()
        ts = self.env.reset()
        n = flat(ts.observation).shape[0]
        self.observation_space = spaces.Box(-np.inf, np.inf, (n,), np.float32)
        self.action_space = spaces.Box(spec.minimum.astype(np.float32), spec.maximum.astype(np.float32), dtype=np.float32)

    def reset(self, seed=None, options=None):
        ts = self.env.reset()
        return flat(ts.observation), {}

    def step(self, a):
        ts = self.env.step(a)
        return flat(ts.observation), float(ts.reward), False, ts.last(), {}


def evaluate(model, task_id, episodes=5):
    env = DMCEnv(task_id, seed=12345)
    rets = []
    for _ in range(episodes):
        o, _ = env.reset()
        done, ret = False, 0.0
        while not done:
            a, _ = model.predict(o, deterministic=True)
            o, r, _, done, _ = env.step(a)
            ret += r
        rets.append(ret)
    return float(np.mean(rets))


def export_actor(model):
    a = model.actor
    lin = [m for m in a.latent_pi if isinstance(m, torch.nn.Linear)] + [a.mu]
    layers = []
    for m in lin:
        w = m.weight.detach().cpu().numpy().astype(np.float16)
        b = m.bias.detach().cpu().numpy().astype(np.float16)
        layers.append({
            "shape": list(w.shape),
            "w": base64.b64encode(w.tobytes()).decode(),
            "b": base64.b64encode(b.tobytes()).decode(),
        })
    return layers


class Checkpointer(BaseCallback):
    def __init__(self, task_id, ckpts, out):
        super().__init__()
        self.task_id, self.ckpts, self.out = task_id, sorted(ckpts), out
        self.done = set()
        self.t0 = time.time()

    def _on_step(self):
        n = self.num_timesteps
        for c in self.ckpts:
            if n >= c and c not in self.done:
                self.done.add(c)
                ret = evaluate(self.model, self.task_id)
                self.out["checkpoints"].append({"step": c, "eval_return": round(ret, 1), "layers": export_actor(self.model)})
                write(self.task_id, self.out)
                print(f"[{self.task_id}] step {c} eval {ret:.1f} ({time.time() - self.t0:.0f}s)", flush=True)
        return True


def write(task_id, out):
    os.makedirs(os.path.join(ROOT, "public/policies"), exist_ok=True)
    with open(os.path.join(ROOT, f"public/policies/{task_id}.json"), "w") as f:
        json.dump(out, f)


def obs_vectors(task_id):
    d, t = DOMAIN_TASK[task_id]
    env = suite.load(d, t, task_kwargs={"random": 3})
    rng = np.random.RandomState(0)
    samples = []
    for ep in range(3):
        ts = env.reset()
        spec = env.action_spec()
        for k in range(rng.randint(5, 60)):
            ts = env.step(rng.uniform(spec.minimum, spec.maximum))
        p = env.physics
        mods = {}
        if d == "reacher":
            mods["geom_pos_target"] = p.named.model.geom_pos["target"].tolist()
            mods["geom_size_target0"] = float(p.named.model.geom_size["target", 0])
        if d == "finger":
            mods["site_pos_target"] = p.named.model.site_pos["target"].tolist()
        samples.append({"qpos": p.data.qpos.tolist(), "qvel": p.data.qvel.tolist(), "act": p.data.act.tolist(),
                        "time": float(p.data.time), "mods": mods, "obs": flat(ts.observation).tolist(),
                        "keys": list(ts.observation.keys())})
    os.makedirs(os.path.join(ROOT, "tools/testvectors"), exist_ok=True)
    with open(os.path.join(ROOT, f"tools/testvectors/obs-{task_id}.json"), "w") as f:
        json.dump(samples, f)


def main():
    task_id = sys.argv[1]
    total = int(sys.argv[2])
    ckpts = [int(x) for x in sys.argv[3:]] or [total]
    obs_vectors(task_id)
    env = DMCEnv(task_id, seed=0)
    out = {"task": task_id, "algo": "SAC (stable-baselines3, trained for this site)",
           "obs_dim": int(env.observation_space.shape[0]), "act_dim": int(env.action_space.shape[0]),
           "hidden": [256, 256], "checkpoints": []}
    model = SAC("MlpPolicy", env, learning_starts=5000, batch_size=256, buffer_size=1_000_000,
                learning_rate=3e-4, policy_kwargs={"net_arch": [256, 256]}, verbose=0, seed=0, device="cpu")
    model.learn(total_timesteps=total, callback=Checkpointer(task_id, ckpts, out))
    print(f"[{task_id}] done", flush=True)


if __name__ == "__main__":
    main()
