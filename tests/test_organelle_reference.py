"""Cross-validate the organelle analysis core (docs/assets/studio/organelle-core.js)
against SciPy, scikit-image and NumPy on the same inputs, in 2-D and 3-D, with
isotropic and anisotropic voxels. All inputs are synthetic and generated here with
fixed seeds."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from scipy import ndimage
from skimage import measure, morphology

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "tests" / "js" / "organelle_cli.mjs"
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is required for Image Studio tests")


def run(op: str, vol: np.ndarray, spacing=(1.0, 1.0, 1.0), tmp: Path | None = None, args: dict | None = None, as_json=False):
    """vol is (Z, Y, X) or (Y, X). spacing is (sx, sy, sz)."""
    v = vol if vol.ndim == 3 else vol[None]
    d, h, w = v.shape
    src, out = tmp / f"{op}_in.bin", tmp / f"{op}_out.bin"
    np.ascontiguousarray(v, dtype="<f8").tofile(src)
    cmd = [NODE, "--import", "./tests/js/register.mjs", str(CLI), op, str(src), str(w), str(h), str(d), *map(str, spacing), str(out)]
    if args is not None:
        cmd.append(json.dumps(args))
    done = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=300)
    assert done.returncode == 0, done.stderr[-3000:]
    if as_json:
        return json.loads(out.read_text())
    return np.fromfile(out, dtype="<f8").reshape(v.shape if vol.ndim == 3 else (h, w))


def blobs(shape, seed, n=12, r=(3, 8)):
    rng = np.random.default_rng(seed)
    grid = np.indices(shape).astype(float)
    m = np.zeros(shape, bool)
    for _ in range(n):
        c = [rng.uniform(min(r[1], s / 2 - 1), max(s - r[1], s / 2 + 1)) for s in shape]
        rad = rng.uniform(*r)
        m |= sum((g - cc) ** 2 for g, cc in zip(grid, c)) <= rad**2
    return m


@pytest.mark.parametrize("shape,spacing", [((48, 64), (1, 1, 1)), ((12, 40, 48), (1, 1, 1)), ((10, 36, 40), (0.1, 0.1, 0.3))])
def test_gaussian_derivatives_equal_scipy(tmp_path, shape, spacing):
    rng = np.random.default_rng(1)
    img = ndimage.gaussian_filter(rng.normal(size=shape), 1.5)
    three = len(shape) == 3
    sig_xy = 1.7
    sx, sy, sz = spacing
    sig = [sig_xy, sig_xy * sx / sy, sig_xy * sx / sz if three else 0]
    for orders in ([0, 0, 0], [1, 0, 0], [0, 2, 0], [1, 1, 0]) + (([0, 0, 2], [1, 0, 1]) if three else ()):
        js = run("derivative", img, spacing, tmp_path, {"sigmas": sig, "orders": orders})
        if three:
            ref = ndimage.gaussian_filter(img, sigma=(sig[2], sig[1], sig[0]), order=(orders[2], orders[1], orders[0]), mode="reflect", truncate=4)
        else:
            ref = ndimage.gaussian_filter(img, sigma=(sig[1], sig[0]), order=(orders[1], orders[0]), mode="reflect", truncate=4)
        np.testing.assert_allclose(js, ref, rtol=1e-9, atol=1e-12, err_msg=f"orders {orders}")


@pytest.mark.parametrize("shape,spacing", [((60, 70), (1, 1, 1)), ((14, 40, 50), (1, 1, 1)), ((14, 40, 50), (0.1, 0.1, 0.35))])
def test_distance_transform_equals_scipy(tmp_path, shape, spacing):
    m = blobs(shape, 2)
    js = run("edt", m.astype(float), spacing, tmp_path)
    sampling = (spacing[2], spacing[1], spacing[0]) if len(shape) == 3 else (spacing[1], spacing[0])
    # scipy treats the outside as background; pad with foreground to match the Studio convention
    padded = np.pad(m, 1, constant_values=True)
    ref = ndimage.distance_transform_edt(padded, sampling=sampling)[tuple(slice(1, -1) for _ in shape)]
    np.testing.assert_allclose(js, ref, rtol=1e-9, atol=1e-9)


@pytest.mark.parametrize("shape,touch", [((70, 80), False), ((30, 40, 44), False), ((70, 80), True), ((30, 40, 44), True)])
def test_opening_equals_skimage(tmp_path, shape, touch):
    m = np.zeros(shape, bool)
    inner = tuple(slice(6, s - 6) for s in shape)
    m[inner] = blobs(tuple(s - 12 for s in shape), 3, n=10, r=(2, 7))
    if touch:  # objects cut by the image border: the outside counts as background
        m = blobs(shape, 8, n=14, r=(2, 8))
    r = 3
    js = run("open", m.astype(float), (1, 1, 1), tmp_path, {"r": r}) > 0.5
    fp = morphology.disk(r) if len(shape) == 2 else morphology.ball(r)
    ref = ndimage.binary_opening(m, structure=fp)
    assert np.array_equal(js, ref), f"{np.sum(js != ref)} voxels differ"


@pytest.mark.parametrize("shape", [(60, 60), (20, 40, 40)])
def test_fill_holes_equals_scipy(tmp_path, shape):
    m = blobs(shape, 4, n=6, r=(6, 12))
    hole = blobs(shape, 5, n=10, r=(1, 3))
    m = m & ~(hole & ndimage.binary_erosion(m, iterations=3))
    js = run("fill", m.astype(float), (1, 1, 1), tmp_path) > 0.5
    ref = ndimage.binary_fill_holes(m)
    assert np.array_equal(js, ref)


@pytest.mark.parametrize("shape", [(80, 90), (20, 50, 50)])
def test_labels_equal_scipy_full_connectivity(tmp_path, shape):
    rng = np.random.default_rng(6)
    m = rng.random(shape) > 0.8
    out = run("label", m.astype(float), (1, 1, 1), tmp_path, as_json=True)
    ref, n = ndimage.label(m, structure=np.ones((3,) * len(shape)))
    assert out["count"] == n
    js = np.array(out["labels"]).reshape(ref.shape if len(shape) == 3 else (1, *shape)).squeeze()
    # same partition (labels may be numbered differently in 3-D)
    pairs = set(zip(js[m].tolist(), ref[m].tolist()))
    assert len(pairs) == n


def test_hessian_eigenvalues_equal_numpy(tmp_path):
    rng = np.random.default_rng(7)
    for shape in [(40, 44), (14, 30, 32)]:
        img = ndimage.gaussian_filter(rng.normal(size=shape), 2)
        at = rng.integers(0, img.size, 25).tolist()
        js = run("hessian-eig", img, (1, 1, 1), tmp_path, {"sigma": 1.5, "at": at}, as_json=True)
        s = 1.5
        if len(shape) == 2:
            d = lambda oy, ox: ndimage.gaussian_filter(img, s, order=(oy, ox), mode="reflect") * s * s
            H = np.stack([np.stack([d(0, 2), d(1, 1)], -1), np.stack([d(1, 1), d(2, 0)], -1)], -2)
            for k, i in enumerate(at):
                ev = np.linalg.eigvalsh(H.reshape(-1, 2, 2)[i])
                np.testing.assert_allclose(sorted(js[k], key=abs), sorted(ev, key=abs), rtol=1e-7, atol=1e-10)
        else:
            d = lambda oz, oy, ox: ndimage.gaussian_filter(img, s, order=(oz, oy, ox), mode="reflect") * s * s
            xx, yy, zz, xy, yz, xz = d(0, 0, 2), d(0, 2, 0), d(2, 0, 0), d(0, 1, 1), d(1, 1, 0), d(1, 0, 1)
            for k, i in enumerate(at):
                M = np.array([[xx.flat[i], xy.flat[i], xz.flat[i]], [xy.flat[i], yy.flat[i], yz.flat[i]], [xz.flat[i], yz.flat[i], zz.flat[i]]])
                np.testing.assert_allclose(sorted(js[k]), sorted(np.linalg.eigvalsh(M)), rtol=1e-7, atol=1e-9)


def test_skeleton_matches_skimage_2d(tmp_path):
    """2-D thinning is Zhang-Suen plus removal of staircase corners. skimage.morphology.skeletonize
    uses a lookup-table variant of Zhang's method, so pixels can differ slightly: the two skeletons
    must lie within one pixel of each other and have the same number of pieces and holes."""
    m = np.zeros((90, 110), bool)
    rr = np.indices(m.shape)
    for (cy, cx, r0, r1) in [(30, 30, 10, 15), (60, 80, 0, 12)]:
        dist = np.hypot(rr[0] - cy, rr[1] - cx)
        m |= (dist >= r0) & (dist <= r1)
    m[70:76, 5:60] = True
    js = run("skeleton", m.astype(float), (1, 1, 1), tmp_path) > 0.5
    ref = morphology.skeletonize(m)
    assert js.sum() > 0
    near_ref = ndimage.binary_dilation(ref, np.ones((3, 3)))
    near_js = ndimage.binary_dilation(js, np.ones((3, 3)))
    assert (js & ~near_ref).sum() == 0 and (ref & ~near_js).sum() <= 2
    assert ndimage.label(js, np.ones((3, 3)))[1] == ndimage.label(ref, np.ones((3, 3)))[1]
    assert measure.euler_number(js, connectivity=2) == measure.euler_number(ref, connectivity=2)
    assert js.sum() <= ref.sum()  # corners removed, never more pixels


def test_skeleton_3d_preserves_topology_like_skimage(tmp_path):
    """3-D thinning differs from skimage's Lee et al. (1994) in detail. Both must keep the number of
    pieces and the Euler number (tunnels) of a solid torus, a bent tube and a ball."""
    z, y, x = np.indices((24, 60, 70))
    m = (np.hypot(np.hypot(x - 20, y - 30) - 12, z - 12) <= 3.5)
    m |= (np.abs(y - 20) <= 2.5) & (np.abs(z - 12) <= 2.5) & (x >= 40) & (x <= 64)
    m |= (np.abs(x - 64) <= 2.5) & (np.abs(z - 12) <= 2.5) & (y >= 20) & (y <= 50)
    m |= np.hypot(np.hypot(x - 50, y - 45), z - 12) <= 5
    js = run("skeleton", m.astype(float), (1, 1, 1), tmp_path) > 0.5
    ref = morphology.skeletonize(m) > 0
    s26 = np.ones((3, 3, 3))
    assert ndimage.label(js, s26)[1] == ndimage.label(ref, s26)[1] == ndimage.label(m, s26)[1]
    assert measure.euler_number(js, connectivity=3) == measure.euler_number(ref, connectivity=3) == measure.euler_number(m, connectivity=3)
    # one voxel thin: no 2 x 2 x 2 block fully set
    blocks = js[:-1, :-1, :-1] & js[1:, :-1, :-1] & js[:-1, 1:, :-1] & js[:-1, :-1, 1:] & js[1:, 1:, :-1] & js[1:, :-1, 1:] & js[:-1, 1:, 1:] & js[1:, 1:, 1:]
    assert not blocks.any()


def test_shapes_equal_skimage_regionprops_2d(tmp_path):
    m = np.zeros((80, 90), bool)
    yy, xx = np.indices(m.shape)
    for (cy, cx, a, b, th) in [(25, 25, 14, 6, 0.4), (55, 60, 10, 4, -1.0), (60, 20, 7, 7, 0)]:
        u = (xx - cx) * np.cos(th) + (yy - cy) * np.sin(th)
        v = -(xx - cx) * np.sin(th) + (yy - cy) * np.cos(th)
        m |= (u / a) ** 2 + (v / b) ** 2 <= 1
    js = run("shapes", m.astype(float), (1, 1, 1), tmp_path, as_json=True)
    lab = measure.label(m, connectivity=2)
    props = measure.regionprops(lab)
    for p, j in zip(props, js):
        assert p.area == j["voxels"]
        np.testing.assert_allclose([j["cy"], j["cx"]], p.centroid, atol=1e-9)
        np.testing.assert_allclose(j["major"], p.axis_major_length, rtol=1e-6)
        np.testing.assert_allclose(j["minor"], p.axis_minor_length, rtol=1e-6)
