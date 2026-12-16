#!/usr/bin/env python3
"""Compare Image Studio with independent references on thousands of random inputs.

    python scripts/validate_studio_random.py                     # full run, writes the record
    python scripts/validate_studio_random.py --scale 0.02        # quick run
    python scripts/validate_studio_random.py --only tiff,stats

Exact checks: the Studio's JavaScript against SciPy, scikit-image, NumPy, tifffile and Python's csv.
Every case must agree. Damaged files and random sentences must never crash the code.
Accuracy on synthetic images (segmentation, foci) is measured and recorded, not judged: it says how the
tools do on images we drew, nothing about real ones. Seeds are fixed, so a failing case can be repeated.
"""
from __future__ import annotations

import argparse
import base64
import csv
import io
import json
import platform
import subprocess
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import scipy
import skimage
import tifffile
from scipy import ndimage as ndi
from scipy import stats as sps
from scipy.spatial import cKDTree
from skimage.feature import graycomatrix, graycoprops
from skimage.measure import perimeter, regionprops

ROOT = Path(__file__).resolve().parents[1]
RECORD = ROOT / "docs" / "validation" / "studio_random.json"
CODES = {"float64": "f8", "float32": "f4", "int32": "i4", "uint8": "u1", "uint16": "u2"}


def b64(a: np.ndarray) -> list[str]:
    return [CODES[a.dtype.name], base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()]


def arr(v, shape=None) -> np.ndarray:
    a = np.frombuffer(base64.b64decode(v[1]), dtype={v_: k for k, v_ in CODES.items()}[v[0]])
    return a if shape is None else a.reshape(shape)


class Studio:
    def __init__(self):
        self.p = subprocess.Popen(["node", "--import", "./tests/js/register.mjs", "tests/js/random_worker.mjs"], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.ops = json.loads(self.p.stdout.readline())["ops"]
        self.ms = 0.0

    def __call__(self, op: str, **kw):
        self.p.stdin.write(json.dumps({"op": op, **kw}) + "\n")
        self.p.stdin.flush()
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError("the Studio process stopped")
        out = json.loads(line)
        self.ms = out["ms"]
        if "error" in out:
            raise RuntimeError(out["error"])
        return out["result"]


def near(name, got, want, rtol=1e-6, atol=1e-6):
    if not np.allclose(np.asarray(got, float), np.asarray(want, float), rtol=rtol, atol=atol, equal_nan=True):
        raise AssertionError(f"{name}: got {np.ravel(got)[:4]}, expected {np.ravel(want)[:4]}")


def same(name, got, want):
    if got != want:
        raise AssertionError(f"{name}: got {str(got)[:120]}, expected {str(want)[:120]}")


def blobs(rng, h, w):
    f = ndi.gaussian_filter(rng.random((h, w)), rng.uniform(0.8, 4))
    return f > np.quantile(f, rng.uniform(0.2, 0.9))


def size(rng, lo=3, hi=90):
    return int(rng.integers(lo, hi)), int(rng.integers(lo, hi))


# ---------- exact checks ----------
def shape(s, rng):
    h, w = size(rng, 8, 80)
    lab, n = ndi.label(blobs(rng, h, w), np.ones((3, 3)))
    plane = rng.integers(0, 60000, (h, w)).astype(np.float64)
    rows = s("measure", labels=b64(lab.astype(np.int32)), count=n, w=w, h=h, plane=b64(plane))
    props = regionprops(lab, plane)
    same("objects", len(rows), len(props))
    for r, p in zip(rows, props):
        same("area", r["area_px"], int(p.area))
        near("centroid", [r["centroid_y"], r["centroid_x"]], p.centroid, atol=6e-4)
        near("perimeter", r["perimeter_px"], perimeter(p.image, 4), atol=6e-5)
        near("intensity", [r["mean_c"], r["max_c"], r["integrated_c"], r["std_c"]], [p.intensity_mean, p.intensity_max, plane[lab == p.label].sum(), plane[lab == p.label].std()], rtol=1e-7, atol=2e-2)
        same("box", [r["bbox_y0"], r["bbox_x0"], r["bbox_y1"] + 1, r["bbox_x1"] + 1], list(map(int, p.bbox)))
        # scikit-image adds 1/12 for the size of a pixel, the Studio does not, so compare with the plain moments.
        yy, xx = np.nonzero(lab == p.label)
        ev = np.sort(np.linalg.eigvalsh(np.cov(np.vstack([xx, yy]), bias=True)))[::-1] if len(xx) > 1 else np.zeros(2)
        near("axes", [r["major_axis_length_px"], r["minor_axis_length_px"]], 4 * np.sqrt(np.clip(ev, 0, None)), atol=1e-3)
        if p.area > 2 and min(p.image.shape) > 1:
            near("convex area", r["convex_area_px"], p.area_convex, atol=0.5)


def components(s, rng):
    h, w = size(rng)
    m = rng.random((h, w)) < rng.uniform(0.05, 0.95)
    r = s("label", mask=b64(m.astype(np.uint8)), w=w, h=h)
    want, n = ndi.label(m, np.ones((3, 3)))
    same("count", r["count"], n)
    same("labels", bool((arr(r["labels"], (h, w)) == want).all()), True)


def filters(s, rng):
    h, w = size(rng, 5, 70)
    p = rng.normal(500, 200, (h, w))
    sigma, lap = float(rng.uniform(0.5, 6)), bool(rng.random() < 0.5)
    got = arr(s("gaussian", plane=b64(p), w=w, h=h, sigma=sigma, laplace=lap), (h, w))
    near("filter", got, (ndi.gaussian_laplace if lap else ndi.gaussian_filter)(p, sigma), rtol=1e-6, atol=1e-6)


def distance(s, rng):
    h, w = size(rng)
    m = blobs(rng, h, w)
    m[rng.integers(h), rng.integers(w)] = False
    near("distance", arr(s("distance", mask=b64(m.astype(np.uint8)), w=w, h=h), (h, w)), ndi.distance_transform_edt(m), atol=1e-9)


def opening(s, rng):
    h, w = size(rng, 8, 70)
    p, k = rng.integers(0, 65535, (h, w)).astype(np.float32), int(2 * rng.integers(1, 10) + 1)
    near("opening", arr(s("opening", plane=b64(p), w=w, h=h, size=k), (h, w)), ndi.grey_opening(p, size=(k, k)), atol=0)


def texture(s, rng):
    h, w = size(rng, 4, 40)
    q = rng.integers(0, 32, (h, w)).astype(np.uint8)
    r = s("glcm", q=b64(q), mask=b64(np.ones((h, w), np.uint8)), w=w, h=h, levels=32)
    g = graycomatrix(q, [1], [0, np.pi / 4, np.pi / 2, 3 * np.pi / 4], 32, symmetric=True, normed=True)
    for k in ("contrast", "dissimilarity", "homogeneity", "energy", "correlation", "ASM"):
        near(k, r[k], graycoprops(g, k).mean(), atol=1e-9)


def groups(s, rng):
    a, b = (np.round(rng.normal(rng.uniform(-1, 1), rng.uniform(0.2, 3), rng.integers(3, 60)), int(rng.integers(0, 6))) for _ in "ab")
    if a.std() == 0 or b.std() == 0:
        a, b = a + np.arange(len(a)), b + np.arange(len(b))
    r = s("stats", a=a.tolist(), b=b.tolist())
    t, u = sps.ttest_ind(a, b, equal_var=False), sps.mannwhitneyu(a, b, alternative="two-sided", method="asymptotic", use_continuity=True)
    near("welch", [r["welch"]["t"], r["welch"]["p"]], [t.statistic, t.pvalue], rtol=1e-6, atol=1e-12)
    near("mann-whitney", [r["mwu"]["U"], r["mwu"]["p"]], [u.statistic, u.pvalue], rtol=1e-5, atol=1e-9)
    n = len(a) + len(b)
    sp = np.sqrt(((len(a) - 1) * a.var(ddof=1) + (len(b) - 1) * b.var(ddof=1)) / (n - 2))
    near("hedges", r["g"], (a.mean() - b.mean()) / sp * (1 - 3 / (4 * n - 9)), rtol=1e-9)


def random_tiff(rng):
    h, w = size(rng, 2, 60)
    pages = int(rng.integers(1, 7))
    dt = [np.uint8, np.uint16, np.float32][rng.integers(3)]
    a = (rng.random((pages, h, w)) * (255 if dt is np.uint8 else 65535)).astype(dt)
    comp = [None, "lzw", "zlib", "packbits"][rng.integers(4)]
    kw = {"byteorder": "<>"[rng.integers(2)], "compression": comp, "photometric": "minisblack", "rowsperstrip": int(rng.integers(1, h + 1)), "metadata": None}
    if comp in ("lzw", "zlib") and dt is not np.float32 and rng.random() < 0.5:
        kw["predictor"] = True
    buf = io.BytesIO()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        tifffile.imwrite(buf, a, **kw)
    return a, buf.getvalue(), kw


def tiff(s, rng):
    a, raw, kw = random_tiff(rng)
    r = s("tiff", file=base64.b64encode(raw).decode(), write=True)
    same(f"type {kw}", r["dtype"], a.dtype.name)
    got = np.stack([arr(p, a.shape[1:]) for p in r["planes"]])
    same(f"pixels {a.shape} {a.dtype} {kw}", bool(got.shape == a.shape and (got == a).all()), True)
    back = tifffile.imread(io.BytesIO(base64.b64decode(r["again"])))
    same("written file", bool((back.reshape(a.shape) == a).all()), True)


def damaged(s, rng):
    _, raw, _ = random_tiff(rng)
    raw = bytearray(raw)
    kind = rng.integers(4)
    if kind == 0:
        raw = raw[: int(rng.integers(0, len(raw)))]
    elif kind == 1:
        for _ in range(int(rng.integers(1, 30))):
            raw[rng.integers(len(raw))] = rng.integers(256)
    elif kind == 2:  # the header and tag tables, where a wrong number does most harm
        at = int.from_bytes(raw[4:8], "little" if raw[:2] == b"II" else "big") % len(raw)
        for _ in range(int(rng.integers(1, 12))):
            raw[(at + int(rng.integers(0, 180))) % len(raw)] = rng.integers(256)
    else:
        raw = bytearray(b"II*\0" + rng.bytes(int(rng.integers(0, 400))))
    r = s("damaged", file=base64.b64encode(bytes(raw)).decode())
    if r["ok"]:
        same("opened planes match their size", set(r["sizes"]), {r["width"] * r["height"]})
    else:
        same(f"refused with a reason, not a crash ({r['message']} {r.get('stack', '')[:200]})", r["typed"], True)
    if s.ms > 5000:
        raise AssertionError(f"took {s.ms:.0f} ms")


ALPHABET = list('abcXYZ019 ,;"\'\n\r\t=+-@|') + ["é", "µ", "核", "<b>"]


def table(s, rng):
    cols = [f"c{i}" for i in range(rng.integers(1, 6))]
    rows = [{c: ("".join(rng.choice(ALPHABET, rng.integers(0, 12))) if rng.random() < 0.6 else round(float(rng.normal(0, 1e4)), 4)) for c in cols} for _ in range(rng.integers(1, 8))]
    got = list(csv.reader(io.StringIO(s("csv", rows=rows, columns=cols), newline="")))
    same("header", got[0], cols)
    if len(cols) == 1:  # a lone empty cell is a blank line, which csv readers skip
        got = [got[0]] + [g or [""] for g in got[1:]]
    same("rows", len(got) - 1, len(rows))
    for g, r in zip(got[1:], rows):
        for c, v in zip(g, r.values()):
            if isinstance(v, str):
                same("cell", c, v)
            else:
                near("number", float(c), v, atol=1e-6)


WORDS = ("count segment outline measure nuclei nucleus cells spots foci chromatin track over time in channel 1 2 3 9 larger than 800 px um2 smaller not and or with the "
         "trained model locally upload never save table results summary saturated quality image delete everything analyse this again min area 40 edge diameter 3.5 sensitivity "
         "cancer diagnose mitochondria 3-D crop <script>alert(1)</script> '; DROP TABLE -- ‮ 核 \x00 ??? 1e999 -5").split(" ")


def sentences(s, rng):
    text = " ".join(rng.choice(WORDS, rng.integers(0, 14)))
    channels = [["DAPI"], ["DAPI", "53BP1"], ["Channel 1", "Channel 2", "Channel 3"], [""]][rng.integers(4)]
    ctx = {"channels": channels, "sizeT": int(rng.integers(1, 4)), "pixelSize": [None, 0.3][rng.integers(2)], "model": None, "nuclei": [None, {"count": 12}][rng.integers(2)], "results": bool(rng.integers(2))}
    r = s("assistant", text=text, ctx=ctx)
    same("same words, same plan", r["plan"], r["again"])
    if not r["plan"]["steps"] and not r["plan"]["notes"]:
        raise AssertionError(f"no plan and no explanation for {text!r}")
    for st in r["plan"]["steps"] + r["agent"]["steps"]:
        c = st["args"].get("channel")
        if c is not None and not 0 <= c < len(channels):
            raise AssertionError(f"channel {c} of {len(channels)} for {text!r}")
    same(f"agentic mode never uploads: {text!r}", any(st["args"].get("model") for st in r["agent"]["steps"]), False)
    if "trained" not in text and "model" not in text:
        same(f"no upload unless asked: {text!r}", any(st["args"].get("model") for st in r["plan"]["steps"]), False)


def spatial(s, rng):
    xy, rad = rng.uniform(0, 500, (int(rng.integers(2, 300)), 2)), float(rng.uniform(5, 120))
    r, t = s("spatial", points=[{"x": x, "y": y} for x, y in xy.tolist()], area=250000, radius=rad), cKDTree(xy)
    near("nearest", r["nearest"], t.query(xy, k=2)[0][:, 1], atol=1e-9)
    same("pairs", {tuple(p) for p in r["pairs"]}, t.query_pairs(rad))


def gates(s, rng):
    a, b = rng.normal(0, 1, (2, int(rng.integers(1, 200)))).round(int(rng.integers(0, 4)))
    gx, gy = float(rng.choice(a)), float(rng.choice(b))
    r = s("classify", rows=[{"a": x, "b": y} for x, y in zip(a.tolist(), b.tolist())], gates={"x": "a", "y": "b", "gateX": gx, "gateY": gy})
    same("counts", r["counts"], [int(v.sum()) for v in ((a >= gx) & (b >= gy), (a < gx) & (b >= gy), (a < gx) & (b < gy), (a >= gx) & (b < gy))])


# ---------- accuracy on synthetic images, recorded and not judged ----------
def field(rng, touching):
    h = w = 256
    yy, xx = np.mgrid[:h, :w]
    truth, img, n = np.zeros((h, w), np.int32), np.zeros((h, w)), 0
    for _ in range(int(rng.integers(5, 40))):
        cy, cx, a, b, th = rng.uniform(16, 240), rng.uniform(16, 240), rng.uniform(8, 14), rng.uniform(7, 11), rng.uniform(0, np.pi)
        u, v = (xx - cx) * np.cos(th) + (yy - cy) * np.sin(th), -(xx - cx) * np.sin(th) + (yy - cy) * np.cos(th)
        m = (u / a) ** 2 + (v / b) ** 2 <= 1
        if (truth[m] > 0).any() or (not touching and (truth[ndi.binary_dilation(m, iterations=3)] > 0).any()):
            continue
        n += 1
        truth[m] = n
        img[m] = rng.uniform(400, 1400)
    img = ndi.gaussian_filter(img, 1.2) + 200
    return np.clip(rng.poisson(img) + rng.normal(0, rng.uniform(5, 60), img.shape), 0, 65535).astype(np.float64), truth, n


def f1(pred, truth):
    if not pred.max() or not truth.max():
        return 0.0
    hit = np.histogram2d(truth.ravel(), pred.ravel(), bins=[np.arange(truth.max() + 2), np.arange(pred.max() + 2)])[0]
    inter = hit[1:, 1:]
    iou = inter / (hit.sum(1)[1:, None] + hit.sum(0)[None, 1:] - inter)
    return 2 * int((iou > 0.5).sum()) / (truth.max() + pred.max())


def segmentation(s, rng, touching):
    img, truth, n = field(rng, touching)
    r = s("segment", plane=b64(img), w=256, h=256)
    lab = arr(r["labels"], (256, 256))
    same("labels run 1 to count", sorted(set(np.unique(lab).tolist()) - {0}), list(range(1, r["count"] + 1)))
    return {"f1_iou50": f1(lab, truth), "count_error": abs(r["count"] - n) / n}


def foci(s, rng):
    h = w = 200
    img, truth = np.full((h, w), 100.0), []
    for _ in range(int(rng.integers(5, 60))):
        x, y = rng.uniform(6, 194, 2)
        if all(np.hypot(x - t["x"], y - t["y"]) > 5 for t in truth):
            truth.append({"x": x, "y": y})
    yy, xx = np.mgrid[:h, :w]
    noise = float(rng.uniform(3, 20))
    for t in truth:
        img += rng.uniform(3, 25) * noise * np.exp(-((xx - t["x"]) ** 2 + (yy - t["y"]) ** 2) / (2 * 1.3**2))
    r = s("foci", plane=b64(img + rng.normal(0, noise, (h, w))), w=w, h=h, options={"method": "log", "diameter": 3.5, "sensitivity": 5}, truth=truth, dist=2)
    return {"f1": r["f1"], "recall": r["recall"], "precision": r["precision"]}


EXACT = {  # name: (function, cases, reference)
    "shape": (shape, 400, "scikit-image and NumPy"), "components": (components, 1000, "SciPy"), "filters": (filters, 1000, "SciPy"), "distance": (distance, 1000, "SciPy"),
    "opening": (opening, 500, "SciPy"), "texture": (texture, 500, "scikit-image"), "groups": (groups, 1500, "SciPy"), "tiff": (tiff, 1500, "tifffile, read and written back"),
    "damaged": (damaged, 3000, "opens with the right size, or refuses with a reason"), "table": (table, 1000, "Python csv"), "sentences": (sentences, 4000, "assistant rules: no crash, no unasked upload"),
    "spatial": (spatial, 1000, "SciPy"), "gates": (gates, 1000, "NumPy"),
}
MEASURED = {"nuclei_apart": (lambda s, r: segmentation(s, r, False), 400), "nuclei_touching": (lambda s, r: segmentation(s, r, True), 400), "foci": (foci, 400)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--scale", type=float, default=1.0)
    ap.add_argument("--only", default="")
    ap.add_argument("--seed", type=int, default=20261216)
    ap.add_argument("--out", type=Path, default=None, help=f"default {RECORD.relative_to(ROOT)} for a full run, nothing for a part run")
    args = ap.parse_args(argv)
    only, s = set(filter(None, args.only.split(","))), Studio()
    needs = {"spatial": "spatial", "gates": "classify"}
    exact, measured, bad, t0 = {}, {}, 0, time.time()
    for i, (name, (fn, n, ref)) in enumerate(EXACT.items()):
        if (only and name not in only) or (name in needs and needs[name] not in s.ops):
            continue
        n, fails, t = max(1, round(n * args.scale)), [], time.time()
        for k in range(n):
            try:
                fn(s, np.random.default_rng([args.seed, i, k]))
            except (AssertionError, RuntimeError) as e:
                fails.append({"case": k, "problem": str(e)[:400]})
        bad += len(fails)
        exact[name] = {"cases": n, "agree": n - len(fails), "reference": ref, "seconds": round(time.time() - t, 1), "failures": fails[:10]}
        print(f"{name:12} {n - len(fails):5}/{n:<5} {ref}  {time.time() - t:.1f} s", *[f"\n   case {f['case']}: {f['problem']}" for f in fails[:4]], flush=True)
    for i, (name, (fn, n)) in enumerate(MEASURED.items()):
        if only and name not in only:
            continue
        got = [fn(s, np.random.default_rng([args.seed, 100 + i, k])) for k in range(max(1, round(n * args.scale)))]
        measured[name] = {"images": len(got), **{k: {q: round(float(np.quantile([g[k] for g in got], p)), 4) for q, p in (("p5", 0.05), ("median", 0.5), ("p95", 0.95))} for k in got[0]}}
        print(name, json.dumps(measured[name]), flush=True)
    total = sum(v["cases"] for v in exact.values())
    print(f"{total - bad} of {total} random cases agree, {time.time() - t0:.0f} s")
    out = args.out or (RECORD if args.scale == 1 and not only else None)
    if out:
        out.write_text(json.dumps({
            "what": "Image Studio's own JavaScript on random inputs, against independent references", "seed": args.seed, "cases": total, "agree": total - bad, "exact": exact,
            "measured_on_synthetic_images": measured, "limits": ["Inputs are random or drawn, not real microscopy.", "Agreement with SciPy or scikit-image shows the arithmetic is right, not that a measurement is biologically valid.", "Accuracy figures describe these synthetic images only."],
            "versions": {"python": platform.python_version(), "numpy": np.__version__, "scipy": scipy.__version__, "scikit-image": skimage.__version__, "tifffile": tifffile.__version__, "node": subprocess.check_output(["node", "--version"], text=True).strip()},
            "seconds": round(time.time() - t0)}, indent=2) + "\n", encoding="utf-8")
        print("wrote", out)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
