#!/usr/bin/env python3
"""E8: score the classical 3-D baseline under docs/validation/3d/E8_PROTOCOL.md.

Usage:
  python scripts/3d/run_e8.py --dataset bbbc050 --data data/3d/bbbc050 --out results/3d/E8
  python scripts/3d/run_e8.py --dataset nis3d   --data data/3d/nis3d   --out results/3d/E8
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import platform
import resource
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src"))

from bionuclei.three_d.classical import STUDIO_DEFAULTS, segment3d  # noqa: E402
from bionuclei.three_d.data import iter_bbbc050, iter_nis3d  # noqa: E402
from bionuclei.three_d.metrics import instance_scores, summarise  # noqa: E402

FIELDS = ["dataset", "split", "group", "volume", "method", "n_gt", "n_pred", "tp", "fp", "fn", "precision", "recall",
          "f1", "mean_matched_iou", "count_abs_error", "count_rel_error", "foreground_dice", "seconds", "note"]


def commit() -> str:
    try:
        return subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    except OSError:
        return "unknown"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", choices=["bbbc050", "nis3d"], required=True)
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=ROOT / "results/3d/E8")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    started = time.time()
    rows, summary = [], {}
    if args.dataset == "bbbc050":
        parts = [(s, iter_bbbc050(args.data, s)) for s in ("train", "validation", "test")]
    else:
        parts = [("nis3d", iter_nis3d(args.data))]
    for split, volumes in parts:
        scored, groups = [], []
        for v in volumes:
            row = {"dataset": args.dataset, "split": split, "group": v.group, "volume": v.name,
                   "method": "classical_3d", "note": v.note}
            if v.image.size == 0:
                rows.append(row)
                print(f"{v.name}: {v.note}", flush=True)
                continue
            t = time.time()
            pred, _ = segment3d(v.image, **STUDIO_DEFAULTS)
            s = instance_scores(v.labels, pred, v.ignore)
            row.update(s)
            row["seconds"] = round(time.time() - t, 2)
            rows.append(row)
            scored.append(s)
            groups.append(v.group)
            print(f"{split} {v.name}: F1 {s['f1']:.3f} gt {s['n_gt']} pred {s['n_pred']}", flush=True)
        if scored and args.dataset == "bbbc050":
            summary[split] = summarise(scored, groups)
        elif scored:
            summary[split] = {"per_sample": {r["volume"]: {k: r[k] for k in ("f1", "precision", "recall", "mean_matched_iou",
                              "count_rel_error", "foreground_dice", "n_gt", "n_pred")} for r in rows if "f1" in r and r["split"] == split}}
    stem = f"{args.dataset}"
    with (args.out / f"per_volume_{stem}.csv").open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    (args.out / f"summary_{stem}.json").write_text(json.dumps({"method": "classical_3d", "parameters": STUDIO_DEFAULTS,
                                                              "protocol": "docs/validation/3d/E8_PROTOCOL.md", **summary}, indent=1))
    peak_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    data_hashes = {}
    for z in sorted(args.data.glob("*.zip")):
        h = hashlib.md5()
        with z.open("rb") as fh:
            for b in iter(lambda: fh.read(1 << 20), b""):
                h.update(b)
        data_hashes[z.name] = h.hexdigest()
    (args.out / f"run_{stem}.json").write_text(json.dumps({
        "commit": commit(), "dataset": args.dataset, "data_md5": data_hashes,
        "wall_clock_s": round(time.time() - started, 1), "peak_rss_mb": round(peak_mb),
        "threads": os.cpu_count(), "python": platform.python_version(), "machine": platform.platform(),
    }, indent=1))
    print(f"done in {time.time() - started:.0f} s, peak {peak_mb:.0f} MB")


if __name__ == "__main__":
    main()
