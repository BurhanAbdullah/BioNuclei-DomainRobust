"""Browser test of the Organelles step of Image Studio (multi-channel, 2-D, 3-D, time).

All images are SYNTHETIC and written here with fixed seeds: a 2-D time-lapse of moving
puncta (lysosomes), a 3-D Z-stack of mitochondria-like shapes, a fibre pattern, and a
two-channel time-lapse with lysosomes in one channel and mitochondria in the other. The
page must analyse them in the tab, offer the exports, and send no request with image
data anywhere.
"""
from __future__ import annotations

import csv
import io
import json

import numpy as np
import pytest
import tifffile

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

H, W = 96, 128
MOVERS = [(20, 15, 1.5, 0), (50, 15, 1.5, 0.3), (80, 100, -1.5, 0), (25, 100, 0, 0), (60, 64, 0, 0), (80, 40, 0, 0)]


def lysosome_frames(T=20, seed=1):
    """Six puncta: three move 1.5 px per frame in straight lines, three jitter in place."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:H, 0:W]
    frames = []
    for t in range(T):
        img = np.full((H, W), 100.0)
        for (y0, x0, vx, vy) in MOVERS:
            x, y = x0 + vx * t, y0 + vy * t
            if vx == 0 and vy == 0:
                x += rng.normal(0, 0.3)
                y += rng.normal(0, 0.3)
            img += 700 * np.exp(-((yy - y) ** 2 + (xx - x) ** 2) / (2 * 1.3**2))
        frames.append(rng.poisson(img))
    return np.array(frames, dtype=np.uint16)


def lysosome_movie(path, T=20):
    tifffile.imwrite(path, lysosome_frames(T)[:, None, None], imagej=True, resolution=(10, 10), metadata={"axes": "TZCYX", "unit": "um"})


def mito_plane():
    """Mitochondria channel: one long rod passing under the jittering lysosome at (25, 100)."""
    img = np.full((H, W), 60.0)
    img[24:27, 70:126] = 900
    img[70:73, 5:30] = 900
    return img


def two_channel_movie(path, T=8):
    lyso = lysosome_frames(T)
    mito = np.random.default_rng(5).poisson(np.broadcast_to(mito_plane(), (T, H, W))).astype(np.uint16)
    data = np.stack([lyso, mito], axis=1)  # T C Y X
    # OME-TIFF carries the channel names the Studio reads
    tifffile.imwrite(path, data, ome=True, metadata={"axes": "TCYX", "PhysicalSizeX": 0.1, "PhysicalSizeY": 0.1, "PhysicalSizeXUnit": "µm", "PhysicalSizeYUnit": "µm", "Channel": {"Name": ["LAMP1", "TOM20"]}})


def mito_stack(path):
    """A Z-stack with one rod, one ring (donut) and one punctum in the middle planes."""
    d, h, w = 9, 80, 120
    z, y, x = np.mgrid[0:d, 0:h, 0:w]
    vol = np.full((d, h, w), 60.0)
    rod = (np.abs(y - 20) <= 1.6) & (x >= 10) & (x <= 50) & (np.abs(z - 4) <= 1.6)
    ring = (np.abs(np.hypot(x - 85, y - 40) - 10) <= 1.6) & (np.abs(z - 4) <= 1.6)
    ball = np.hypot(np.hypot(x - 25, y - 60), z - 4) <= 2.2
    vol[rod | ring | ball] = 900
    vol = np.random.default_rng(2).poisson(vol)
    tifffile.imwrite(path, vol.astype(np.uint16)[None, :, None], imagej=True, resolution=(10, 10), metadata={"axes": "TZCYX", "unit": "um", "spacing": 0.1})


def fibres(path):
    yy, xx = np.mgrid[0:128, 0:128]
    img = np.full((128, 128), 80.0)
    for k in range(-7, 8):
        # lines at 30 degrees counter-clockwise from x, with y pointing up
        dist = np.abs((xx - 64) * np.sin(np.radians(30)) + (yy - 64) * np.cos(np.radians(30)) - 8 * k)
        img += 700 * np.exp(-dist**2 / (2 * 0.9**2)) * (np.hypot(xx - 64, yy - 64) < 58)
    tifffile.imwrite(path, np.random.default_rng(3).poisson(img).astype(np.uint16), imagej=True, resolution=(10, 10), metadata={"unit": "um"})


def open_page(server, browser, img):
    page = browser.new_page(viewport={"width": 1280, "height": 1000}, accept_downloads=True)
    errors, external = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("request", lambda r: r.url.startswith(server) or r.url.startswith(("data:", "blob:")) or external.append(r.url))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_selector("#orgBody:not([hidden])", timeout=15000)
    return page, errors, external


def only(page, *mods):
    for k in ["lysosome", "mito", "cristae", "er", "golgi", "cyto"]:
        page.set_checked(f"#on-{k}", k in mods)


def summary(page) -> dict:
    return dict(zip(page.locator("#orgSummary dt").all_inner_texts(), page.locator("#orgSummary dd").all_inner_texts()))


def run_and_wait(page):
    page.click("#orgRun")
    page.wait_for_selector("#orgResults:not([hidden])", timeout=120000)
    page.wait_for_function("!document.getElementById('orgRun').disabled", timeout=120000)


def download(page, selector):
    with page.expect_download() as dl:
        page.click(selector)
    return open(dl.value.path()).read()


def test_lysosome_tracking_2d_time_series(server, browser, tmp_path):
    img = tmp_path / "lyso.tif"
    lysosome_movie(img)
    page, errors, external = open_page(server, browser, img)
    only(page, "lysosome")
    assert page.is_checked("#orgAllT")
    page.fill("#orgDt", "2")
    page.click("[data-mod=lysosome] summary")
    page.fill("#lysosome-mint", "10")
    run_and_wait(page)
    s = summary(page)
    assert s["tracks"] == "6", s
    assert s["Dimensions"].startswith("2-D + time")
    rows = list(csv.DictReader(io.StringIO(download(page, "[data-csv=tracks]"))))
    speeds = sorted(float(r["mean_speed"]) for r in rows)
    # three movers at 1.5 px per 2 s = 0.75 px/s = 0.075 um/s with 0.1 um pixels
    assert all(abs(v - 0.075) / 0.075 < 0.15 for v in speeds[-3:]), speeds
    assert all(v < 0.04 for v in speeds[:3]), speeds
    assert sum(r["motion_class"] == "directed" for r in rows) == 3
    meta = json.loads(download(page, "#orgJson"))
    assert meta["status"] == "Experimental" and meta["analysis"]["frame_interval_s"] == 2
    assert not errors, errors
    assert not external, external
    page.close()


def test_two_channels_are_switched_on_by_name_and_compared(server, browser, tmp_path):
    img = tmp_path / "two.ome.tif"
    two_channel_movie(img)
    page, errors, external = open_page(server, browser, img)
    # LAMP1 and TOM20 switch on lysosomes and mitochondria with the right channels
    assert page.is_checked("#on-lysosome") and page.is_checked("#on-mito")
    assert not page.is_checked("#on-er") and not page.is_checked("#on-cyto")
    assert page.input_value("#ch-lysosome") == "0" and page.input_value("#ch-mito") == "1"
    page.click("[data-mod=lysosome] summary")
    page.fill("#lysosome-mint", "5")
    page.set_checked("#orgProx", True)
    page.fill("#orgProxD", "0.3")
    run_and_wait(page)
    tabs = page.locator("#orgTabs [data-tab]").all_inner_texts()
    assert tabs == ["Lysosomes", "Mitochondria", "Proximity"], tabs
    page.click("[data-tab=mito]")
    s = summary(page)
    assert s["Channel"].startswith("2.") and s["count rod"] == "2", s
    page.click("[data-tab=proximity]")
    rows = list(csv.DictReader(io.StringIO(download(page, "[data-csv=proximity]"))))
    lm = [r for r in rows if r["from"] == "Lysosomes" and r["to"] == "Mitochondria"]
    assert len(lm) == 8
    # one of six lysosomes sits on a rod in every frame
    assert all(abs(float(r["fraction_within"]) - 1 / 6) < 0.01 for r in lm), [r["fraction_within"] for r in lm]
    meta = json.loads(download(page, "#orgJson"))
    assert set(meta["modules"]) == {"lysosome", "mito"} and meta["modules"]["mito"]["channel_name"] == "TOM20"
    assert not errors, errors
    assert not external, external
    page.close()


def test_mitochondria_in_3d(server, browser, tmp_path):
    img = tmp_path / "mito.tif"
    mito_stack(img)
    page, errors, external = open_page(server, browser, img)
    only(page, "mito")
    page.set_checked("#org3d", True)
    run_and_wait(page)
    s = summary(page)
    assert s["Dimensions"] == "3-D", s
    assert (s["count rod"], s["count donut"], s["count punctate"]) == ("1", "1", "1"), s
    page.set_checked("#show-mito", False)
    assert not errors, errors
    assert not external, external
    page.close()


def test_cytoskeleton_orientation_2d(server, browser, tmp_path):
    img = tmp_path / "fibres.tif"
    fibres(img)
    page, errors, external = open_page(server, browser, img)
    assert not page.is_checked("#on-cyto")  # unnamed channel: nothing is switched on by itself
    assert page.is_disabled("#orgRun")
    only(page, "cyto")
    page.click("[data-mod=cyto] summary")
    page.select_option("#cyto-region", "all")
    run_and_wait(page)
    s = summary(page)
    assert abs(float(s["main direction deg"]) - 30) < 4, s
    assert float(s["order parameter"]) > 0.85, s
    assert not errors, errors
    assert not external, external
    page.close()


def test_batch_of_25_files_with_one_bad_file(server, browser, tmp_path):
    """The batch switch runs the switched-on modules on many files in one go. A file that is
    not a TIFF is listed under Problems and does not stop the batch."""
    first = tmp_path / "plate_00.ome.tif"
    two_channel_movie(first, T=6)
    files = [first]
    for i in range(1, 25):
        f = tmp_path / f"plate_{i:02d}.ome.tif"
        two_channel_movie(f, T=6)
        files.append(f)
    bad = tmp_path / "notes.tif"
    bad.write_text("not an image")
    page, errors, external = open_page(server, browser, first)
    assert page.is_checked("#on-lysosome") and page.is_checked("#on-mito")
    page.click("[data-mod=lysosome] summary")
    page.fill("#lysosome-mint", "5")
    page.set_checked("#orgProx", True)
    page.set_checked("#orgBatch", True)
    assert page.is_disabled("#orgRun")  # no files yet
    page.set_input_files("#orgBatchFiles", [str(f) for f in files] + [str(bad)])
    assert "26 files" in page.inner_text("#orgRun")
    page.click("#orgRun")
    page.wait_for_function("document.querySelector('#orgSummary dd') && document.querySelector('#orgSummary dd').textContent.includes('of 26')", timeout=300000)
    s = summary(page)
    assert s["Batch"] == "25 of 26 file(s) analysed", s
    tabs = page.locator("#orgTabs [data-tab]").all_inner_texts()
    assert tabs == ["Lysosomes", "Mitochondria", "Proximity", "Problems (1)"], tabs
    rows = list(csv.DictReader(io.StringIO(download(page, "[data-csv=per_file]"))))
    assert len(rows) == 25 and {r["tracks"] for r in rows} == {"6"}, rows[:2]
    page.click("[data-tab=mito]")
    rows = list(csv.DictReader(io.StringIO(download(page, "[data-csv=per_file]"))))
    assert len(rows) == 25 and {r["count_rod"] for r in rows} == {"2"} and {r["channel_name"] for r in rows} == {"TOM20"}
    page.click("[data-tab=problems]")
    problems = list(csv.DictReader(io.StringIO(download(page, "[data-csv=problems]"))))
    assert [p["file"] for p in problems] == ["notes.tif"]
    meta = json.loads(download(page, "#orgJson"))
    assert meta["files"] == 26 and meta["analysed"] == 25
    assert not [e for e in errors if "notes.tif" not in e], errors
    assert not external, external
    page.close()
