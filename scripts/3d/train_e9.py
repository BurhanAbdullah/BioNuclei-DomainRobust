#!/usr/bin/env python3
"""E9: train the small 3-D Boundary U-Net on BBBC050 training embryos (CPU only).

Model selection uses the validation embryos only (mean object F1, E8 metrics).
Test embryos and NIS3D are never read here.

Usage:
  python scripts/3d/train_e9.py --data data/3d/bbbc050 --out outputs/e9 --steps 6000 --max-minutes 240
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import resource
import sys
import time
from pathlib import Path

import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src"))

from bionuclei.three_d.data import iter_bbbc050  # noqa: E402
from bionuclei.three_d.metrics import instance_scores  # noqa: E402
from bionuclei.three_d.model import BoundaryUNet3D, instances, normalise, predict_probabilities, targets  # noqa: E402


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def sample_patch(rng, vols, patch):
    i = int(rng.integers(len(vols)))
    img, tgt = vols[i]
    if rng.random() < 0.67 and (tgt > 0).any():
        zz, yy, xx = np.nonzero(tgt)
        k = int(rng.integers(len(zz)))
        centre = (zz[k], yy[k], xx[k])
    else:
        centre = tuple(int(rng.integers(n)) for n in img.shape)
    sl = []
    for c, p, n in zip(centre, patch, img.shape):
        s = int(np.clip(c - p // 2, 0, max(0, n - p)))
        sl.append(slice(s, s + p))
    x, y = img[tuple(sl)], tgt[tuple(sl)]
    if rng.random() < 0.5:
        x, y = x[:, :, ::-1], y[:, :, ::-1]
    if rng.random() < 0.5:
        x, y = x[:, ::-1], y[:, ::-1]
    if rng.random() < 0.5:
        x, y = x[::-1], y[::-1]
    k = int(rng.integers(4))
    x, y = np.rot90(x, k, axes=(1, 2)), np.rot90(y, k, axes=(1, 2))
    x = np.clip(x * rng.uniform(0.7, 1.3) + rng.uniform(-0.1, 0.1), 0, None) ** rng.uniform(0.7, 1.4)
    x = x + rng.normal(0, rng.uniform(0, 0.05), x.shape)
    return np.ascontiguousarray(x, dtype=np.float32), np.ascontiguousarray(y)


def validate(model, val):
    f1 = []
    for img, lab in val:
        pred = instances(predict_probabilities(model, img))
        f1.append(instance_scores(lab, pred)["f1"])
    model.train()
    return float(np.mean(f1))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--steps", type=int, default=6000)
    ap.add_argument("--max-minutes", type=float, default=240)
    ap.add_argument("--patch", type=int, nargs=3, default=[32, 96, 96])
    ap.add_argument("--batch", type=int, default=2)
    ap.add_argument("--width", type=int, default=16)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--validate-every", type=int, default=500)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)
    started = time.time()

    train = [(normalise(v.image), targets(v.labels)) for v in iter_bbbc050(args.data, "train")]
    val = [(normalise(v.image), v.labels) for v in iter_bbbc050(args.data, "validation")]
    model = BoundaryUNet3D(args.width)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=args.lr, total_steps=args.steps, pct_start=0.05)
    loss_fn = nn.CrossEntropyLoss(weight=torch.tensor([1.0, 1.0, 3.0]))
    log = (args.out / "train_log.jsonl").open("w")
    best, best_step, step, running = -1.0, 0, 0, []

    def save(name, f1):
        torch.save({"model": model.state_dict(), "width": args.width, "step": step, "validation_mean_f1": f1,
                    "args": {k: (str(v) if isinstance(v, Path) else v) for k, v in vars(args).items()}}, args.out / name)

    stopped = "steps"
    while step < args.steps:
        if (time.time() - started) / 60 > args.max_minutes:
            stopped = "time limit"
            break
        xs, ys = zip(*(sample_patch(rng, train, args.patch) for _ in range(args.batch)))
        x = torch.from_numpy(np.stack(xs))[:, None]
        y = torch.from_numpy(np.stack(ys))
        opt.zero_grad()
        loss = loss_fn(model(x), y)
        loss.backward()
        opt.step()
        sched.step()
        step += 1
        running.append(float(loss))
        if step % args.validate_every == 0 or step == args.steps:
            f1 = validate(model, val)
            entry = {"step": step, "loss": float(np.mean(running)), "validation_mean_f1": f1,
                     "minutes": round((time.time() - started) / 60, 2)}
            running = []
            if f1 > best:
                best, best_step = f1, step
                save("best.pt", f1)
            log.write(json.dumps(entry) + "\n")
            log.flush()
            print(json.dumps(entry), flush=True)
    save("last.pt", None)
    if best < 0:
        save("best.pt", validate(model, val))
    run = {
        "finished": True, "stopped_by": stopped, "steps_done": step, "best_step": best_step,
        "best_validation_mean_f1": best, "wall_clock_min": round((time.time() - started) / 60, 2),
        "peak_rss_mb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024),
        "torch_threads": torch.get_num_threads(), "cpu_count": os.cpu_count(), "torch": torch.__version__,
        "cuda_available": torch.cuda.is_available(), "machine": platform.platform(),
        "parameters": sum(p.numel() for p in model.parameters()),
        "best_pt_sha256": sha256(args.out / "best.pt"), "args": {k: str(v) for k, v in vars(args).items()},
    }
    (args.out / "run.json").write_text(json.dumps(run, indent=1))
    print(json.dumps(run, indent=1))


if __name__ == "__main__":
    main()
