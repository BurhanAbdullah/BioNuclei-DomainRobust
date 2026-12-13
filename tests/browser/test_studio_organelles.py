"""Organelles step in the Studio: tracking on a synthetic time-lapse and shape on a synthetic
network, run in the page's Web Worker, with the right units from the file's calibration."""
from __future__ import annotations

import numpy as np
import pytest
import tifffile

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


def _movie(path):
    """Three spots: one moving 2 px per frame in x, one 1 px per frame diagonally, one still.
    0.1 µm pixels and 2 s between frames, so the fast one moves at 0.1 µm/s."""
    rng = np.random.default_rng(1)
    T, H, W = 10, 64, 96
    yy, xx = np.mgrid[:H, :W]
    frames = []
    for t in range(T):
        img = 100 + rng.normal(0, 4, (H, W))
        for x0, y0, vx, vy in ((10, 15, 2, 0), (20, 45, 1, -1), (75, 30, 0, 0)):
            img += 500 * np.exp(-((xx - x0 - vx * t) ** 2 + (yy - y0 - vy * t) ** 2) / (2 * 1.3 ** 2))
        frames.append(img)
    tifffile.imwrite(path, np.array(frames).clip(0, 65535).astype(np.uint16), imagej=True,
                     resolution=(10, 10), metadata={"axes": "TYX", "finterval": 2.0, "unit": "um"})


def _network(path):
    H, W = 80, 120
    yy, xx = np.mgrid[:H, :W]
    m = ((yy >= 10) & (yy < 13) & (xx >= 8) & (xx < 40))
    m |= ((yy >= 50) & (yy < 53) & (xx >= 8) & (xx < 50)) | ((xx >= 28) & (xx < 31) & (yy >= 35) & (yy < 70))
    r = np.hypot(xx - 90, yy - 40)
    m |= (r >= 7) & (r <= 10)
    img = 100 + 400 * m + np.random.default_rng(2).normal(0, 5, (H, W))
    tifffile.imwrite(path, img.clip(0, 65535).astype(np.uint16))


def _open(page, server, path):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(path))
    page.wait_for_selector("#orgBody:not([hidden])", timeout=60000)
    return errors


def test_tracking_finds_three_tracks_with_speeds_in_micrometres_per_second(server, browser, tmp_path):
    path = tmp_path / "movie.tif"
    _movie(path)
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = _open(page, server, path)
    assert page.input_value("#orgDt") == "2", "the frame interval must be read from the file"
    page.select_option("#orgKind", "lysosomes")
    assert page.input_value("#orgTime") == "all"
    page.fill("#orgDiam", "3")
    page.fill("#orgMaxD", "0.4")
    page.fill("#orgMinLen", "8")
    page.click("#orgRun")
    page.wait_for_selector("#orgResults:not([hidden])", timeout=60000)
    summary = page.inner_text("#orgSummary")
    assert "µm/s" in summary
    assert "Tracks\n3" in summary or "Tracks\t3" in summary, summary
    rows = page.eval_on_selector_all("#orgTable tbody tr", "rs => rs.map(r => [...r.cells].map(c => c.textContent))")
    speeds = sorted(float(r[4]) for r in rows)
    assert speeds[0] < 0.005 and abs(speeds[1] - 0.0707) < 0.01 and abs(speeds[2] - 0.1) < 0.012, speeds
    with page.expect_download() as dl:
        page.click("[data-x='points']")
    text = dl.value.path().read_text()
    assert text.splitlines()[0].startswith("image,") and len(text.splitlines()) == 31
    assert not errors, errors


def test_mitochondria_classes_on_a_synthetic_network(server, browser, tmp_path):
    path = tmp_path / "mito.tif"
    _network(path)
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = _open(page, server, path)
    page.select_option("#orgKind", "mitochondria")
    page.uncheck("#orgRidge")
    page.click("#orgRun")
    page.wait_for_selector("#orgResults:not([hidden])", timeout=60000)
    summary = page.inner_text("#orgSummary")
    for want in ("Objects\n3", "Class rod\n1", "Class network\n1", "Class ring\n1"):
        assert want in summary, summary
    assert page.is_disabled("#orgSpace option[value='3d']"), "3-D needs a Z stack"
    assert not errors, errors
