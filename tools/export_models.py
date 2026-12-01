"""Export the real DeepMind Control Suite and Meta-World models for the browser.

Run with a Python env that has mujoco==4.0.1 (matching @mujoco/mujoco in
package.json), dm_control and metaworld installed:

    python tools/export_models.py

Writes:
  public/models/dmc/<domain>.xml          flattened MJCF (includes resolved)
  public/models/mw/<task>.xml             flattened MJCF referencing assets/
  public/models/mw/assets/*               meshes + textures used by those XMLs
  public/models/mw/manifest.json          per-task asset list + env constants
  tools/testvectors/*.json                 reference rollouts used by node tests
  src/data/expert_stats.json               scripted-expert + random-policy stats
"""
import json
import os
import pickle
import shutil
import sys
import warnings

import numpy as np
import mujoco

warnings.filterwarnings("ignore")

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_DMC = os.path.join(ROOT, "public/models/dmc")
OUT_MW = os.path.join(ROOT, "public/models/mw")
OUT_MW_ASSETS = os.path.join(OUT_MW, "assets")
OUT_TV = os.path.join(ROOT, "tools/testvectors")
OUT_DATA = os.path.join(ROOT, "src/data")
for d in (OUT_DMC, OUT_MW_ASSETS, OUT_TV, OUT_DATA):
    os.makedirs(d, exist_ok=True)

DMC_TASKS = [
    ("cartpole", "balance"), ("cartpole", "swingup"),
    ("pendulum", "swingup"),
    ("point_mass", "easy"),
    ("reacher", "easy"), ("reacher", "hard"),
    ("ball_in_cup", "catch"),
    ("finger", "spin"), ("finger", "turn_easy"),
    ("acrobot", "swingup"),
    ("cheetah", "run"),
    ("walker", "stand"), ("walker", "walk"), ("walker", "run"),
    ("hopper", "stand"), ("hopper", "hop"),
    ("humanoid", "stand"),
]

MW_TASKS = [
    "reach-v3", "button-press-topdown-v3", "drawer-close-v3", "drawer-open-v3",
    "door-open-v3", "window-open-v3", "push-v3", "pick-place-v3",
    "faucet-open-v3", "coffee-push-v3", "basketball-v3", "peg-insert-side-v3",
    "sweep-into-v3", "plate-slide-v3", "lever-pull-v3", "handle-press-v3",
    "hammer-v3", "assembly-v3", "soccer-v3", "dial-turn-v3", "shelf-place-v3",
]


def export_dmc():
    from dm_control import suite
    done = set()
    vectors = {}
    for domain, task in DMC_TASKS:
        module = getattr(suite, domain)
        if domain not in done:
            xml, assets = module.get_model_and_assets()
            import tempfile
            with tempfile.TemporaryDirectory() as td:
                os.makedirs(os.path.join(td, "common"))
                for k, v in assets.items():
                    with open(os.path.join(td, k), "wb") as f:
                        f.write(v if isinstance(v, bytes) else v.encode())
                with open(os.path.join(td, "model.xml"), "wb") as f:
                    f.write(xml if isinstance(xml, bytes) else xml.encode())
                spec = mujoco.MjSpec.from_file(os.path.join(td, "model.xml"))
                out = spec.to_xml()
            path = os.path.join(OUT_DMC, f"{domain}.xml")
            with open(path, "w") as f:
                f.write(out)
            # sanity: flattened XML compiles to the same sized model
            m2 = mujoco.MjModel.from_xml_string(out)
            env = suite.load(domain, task)
            m1 = env.physics.model.ptr
            assert (m1.nq, m1.nv, m1.nu, m1.ngeom, m1.nbody) == (m2.nq, m2.nv, m2.nu, m2.ngeom, m2.nbody), domain
            print(f"dmc {domain}: {len(out)//1024} KB  nq={m2.nq} nu={m2.nu} dt={m2.opt.timestep}")
            done.add(domain)

        # Reference rollout: initial state + random actions + rewards.
        env = suite.load(domain, task, task_kwargs={"random": 0})
        ts = env.reset()
        phys = env.physics
        rng = np.random.RandomState(1)
        spec_a = env.action_spec()
        init = {
            "qpos": phys.data.qpos.tolist(),
            "qvel": phys.data.qvel.tolist(),
            "act": phys.data.act.tolist(),
            "time": float(phys.data.time),
        }
        model_mods = {}
        if domain == "reacher":
            model_mods["geom_size_target0"] = float(phys.named.model.geom_size["target", 0])
            model_mods["geom_pos_target"] = phys.named.model.geom_pos["target"].tolist()
        if domain == "finger":
            model_mods["site_pos_target"] = phys.named.model.site_pos["target"].tolist()
            model_mods["site_size_target0"] = float(phys.named.model.site_size["target", 0])
            model_mods["dof_damping_hinge"] = float(np.ravel(phys.named.model.dof_damping["hinge"])[0])
        actions, rewards = [], []
        for t in range(300):
            a = rng.uniform(spec_a.minimum, spec_a.maximum)
            ts = env.step(a)
            actions.append(a.tolist())
            rewards.append(float(ts.reward))
        vectors[f"{domain}-{task}"] = {
            "init": init, "model_mods": model_mods, "actions": actions,
            "rewards": rewards, "n_sub_steps": env._n_sub_steps,
            "control_timestep": env.control_timestep(),
        }
    with open(os.path.join(OUT_TV, "dmc.json"), "w") as f:
        json.dump(vectors, f)


def _policy_name(name):
    return "Sawyer" + "".join(w.capitalize() for w in name.replace("-v3", "").split("-")) + "V3Policy"


def _resolve(spec_dir, sub, f):
    for cand in (os.path.join(spec_dir, sub or "", f), os.path.join(spec_dir, f)):
        if os.path.exists(cand):
            return os.path.normpath(cand)
    raise FileNotFoundError(f)


def export_mw():
    import metaworld
    import metaworld.policies as P

    asset_names = {}  # abs path -> exported name
    manifest = {}
    stats = {}
    vectors = {}

    def export_asset(abspath):
        if abspath in asset_names:
            return asset_names[abspath]
        base = os.path.basename(abspath)
        name = base
        i = 1
        while name in asset_names.values():
            stem, ext = os.path.splitext(base)
            name = f"{stem}_{i}{ext}"
            i += 1
        shutil.copyfile(abspath, os.path.join(OUT_MW_ASSETS, name))
        asset_names[abspath] = name
        return name

    only = os.environ.get("MW_ONLY")
    for name in MW_TASKS:
        if only and name not in only.split(","):
            continue
        mt1 = metaworld.MT1(name, seed=0)
        env = mt1.train_classes[name]()
        xml_path = env.model_name
        spec = mujoco.MjSpec.from_file(xml_path)
        spec_dir = os.path.dirname(xml_path)
        used = []
        for mesh in spec.meshes:
            if mesh.file:
                p = _resolve(spec_dir, spec.meshdir, mesh.file)
                mesh.file = export_asset(p)
                used.append(mesh.file)
        for tex in spec.textures:
            if tex.file:
                p = _resolve(spec_dir, spec.texturedir, tex.file)
                tex.file = export_asset(p)
                used.append(tex.file)
            cf = list(tex.cubefiles)
            if any(cf):
                newcf = []
                for c in cf:
                    if c:
                        p = _resolve(spec_dir, spec.texturedir, c)
                        newcf.append(export_asset(p))
                        used.append(newcf[-1])
                    else:
                        newcf.append("")
                tex.cubefiles = newcf
        spec.meshdir = ""
        spec.texturedir = ""
        spec.assets = {n: open(os.path.join(OUT_MW_ASSETS, n), "rb").read() for n in set(used)}
        out = spec.to_xml()
        with open(os.path.join(OUT_MW, f"{name}.xml"), "w") as f:
            f.write(out)

        # Constants the JS port needs.
        rrs = env._random_reset_space
        manifest[name] = {
            "xml": f"{name}.xml",
            "assets": sorted(set(used)),
            "frame_skip": int(env.frame_skip),
            "hand_low": env.hand_low.tolist(),
            "hand_high": env.hand_high.tolist(),
            "mocap_low": env.mocap_low.tolist(),
            "mocap_high": env.mocap_high.tolist(),
            "action_scale": float(env.action_scale),
            "hand_init_pos": np.asarray(env.hand_init_pos).tolist(),
            "rand_low": rrs.low.tolist(),
            "rand_high": rrs.high.tolist(),
            "max_path_length": int(env.max_path_length),
            "goal_low": env.goal_space.low.tolist(),
            "goal_high": env.goal_space.high.tolist(),
        }

        # Verify the flattened XML compiles in this mujoco.
        mujoco.MjModel.from_xml_string(out, {n: open(os.path.join(OUT_MW_ASSETS, n), "rb").read() for n in set(used)})

        # Expert + test vectors.
        pol = P.ENV_POLICY_MAP[name]()
        steps = []
        tv = []
        for i, task in enumerate(mt1.train_tasks[:50]):
            env.set_task(task)
            obs, _ = env.reset()
            rand_vec = np.asarray(env._last_rand_vec).tolist()
            rec = {"rand_vec": rand_vec, "qpos0": env.data.qpos.tolist(),
                   "target_pos": np.asarray(env._target_pos).tolist(),
                   "obs0": obs.tolist(), "actions": [], "obs": []}
            s = None
            for t in range(env.max_path_length):
                a = pol.get_action(obs)
                obs, r, term, trunc, info = env.step(a)
                if i < 3:
                    rec["actions"].append(np.asarray(a).tolist())
                    rec["obs"].append(obs.tolist())
                if info["success"] and s is None:
                    s = t + 1
                    break
            steps.append(s)
            if i < 3:
                rec["success_step"] = s
                tv.append(rec)
        vectors[name] = tv
        ok = [s for s in steps if s is not None]

        # Random policy success rate.
        rng = np.random.RandomState(0)
        rsucc = 0
        for task in mt1.train_tasks[:20]:
            env.set_task(task)
            env.reset()
            for t in range(env.max_path_length):
                _, _, _, _, info = env.step(rng.uniform(-1, 1, 4))
                if info["success"]:
                    rsucc += 1
                    break
        stats[name] = {
            "expert_success_rate": len(ok) / len(steps),
            "expert_median_steps": float(np.median(ok)) if ok else None,
            "expert_best_steps": int(min(ok)) if ok else None,
            "expert_p90_steps": float(np.percentile(ok, 90)) if ok else None,
            "random_success_rate": rsucc / 20,
        }
        print(f"mw {name}: {len(out)//1024} KB assets={len(set(used))} expert={stats[name]}", flush=True)

    with open(os.path.join(OUT_MW, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    with open(os.path.join(OUT_TV, "mw.json"), "w") as f:
        json.dump(vectors, f)
    with open(os.path.join(OUT_DATA, "expert_stats.json"), "w") as f:
        json.dump(stats, f, indent=1)
    total = sum(os.path.getsize(os.path.join(OUT_MW_ASSETS, n)) for n in os.listdir(OUT_MW_ASSETS))
    print(f"mw assets total {total/1e6:.1f} MB in {len(os.listdir(OUT_MW_ASSETS))} files")


if __name__ == "__main__":
    which = sys.argv[1:] or ["dmc", "mw"]
    if "dmc" in which:
        export_dmc()
    if "mw" in which:
        export_mw()
