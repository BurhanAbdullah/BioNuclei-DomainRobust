"""Single molecules, regions, image quality and batch in Image Studio, in a real browser."""
from __future__ import annotations

import csv
import json

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, page, saved, segment, shown  # noqa: E402, F401


def tool(page, card):  # noqa: F811
    page.click(f"#studioSteps a[href='#{card}']")


def rows(page, button):  # noqa: F811
    return list(csv.DictReader(saved(page, button).splitlines()))


def test_single_molecules_on_a_simulated_movie_recover_the_known_answers(page):  # noqa: F811
    open_sample(page)
    tool(page, "moleculeCard")
    page.click("#molDemo")
    page.wait_for_selector("#molBody:not([hidden])")
    assert page.input_value("#molPx") == "0.1" and page.input_value("#molDt") == "20"
    page.click("#molPreview")
    page.wait_for_function("/\\d+ found in frame 1/.test(document.getElementById('molPreviewMsg').textContent)")
    page.click("#molRun")
    page.wait_for_selector("#molResults:not([hidden])", timeout=90000)
    record = json.loads(saved(page, "[data-mol='json']"))
    s = record["summary"]
    assert record["status"] == "Experimental" and record["image"]["synthetic"] is True and record["units"]["diffusion"] == "µm²/s"
    assert s["populations"] == 2
    assert s["slow_diffusion_coefficient"] == pytest.approx(0.05, rel=0.3) and s["fast_diffusion_coefficient"] == pytest.approx(1.0, rel=0.2)
    points = rows(page, "[data-mol='points']")
    assert len(points) == s["localisations"] and float(points[0]["x_um"]) == pytest.approx(float(points[0]["x_px"]) * 0.1, abs=1e-4)
    assert len(rows(page, "[data-mol='tracks']")) == s["tracks"] and len(rows(page, "[data-mol='msd']")) == 10
    drawn = "(() => { const c = document.getElementById('overlayCanvas'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v); })()"
    assert page.evaluate(drawn)
    page.uncheck("#molShow")
    page.wait_for_timeout(100)
    assert not page.evaluate(drawn)
    # Another image: nothing from the movie is shown or saved as if it belonged to it.
    tool(page, "openCard")
    page.click("#studioSample")
    page.wait_for_function("document.getElementById('barImage').textContent.startsWith('BBBC')")
    tool(page, "moleculeCard")
    page.click("[data-mol='tracks']")
    assert "another image" in page.inner_text("#studioMsg")


def test_regions_measure_the_pixels_under_the_shape(page, server):  # noqa: F811
    from pathlib import Path

    img = tifffile.imread(Path(__file__).resolve().parents[2] / "docs/assets/showcase/sample_bbbc039.tif").astype(float)
    open_sample(page)
    tool(page, "regionCard")
    page.click("#regionMount summary")
    for sel, v in (("#rgX0", 100), ("#rgY0", 50), ("#rgX1", 199), ("#rgY1", 99)):
        page.fill(sel, str(v))
    page.click("#rgAdd")
    page.click("[data-draw='line']")
    b = page.locator("#studioCanvas").bounding_box()
    page.mouse.move(b["x"] + 40, b["y"] + 40)
    page.mouse.down()
    page.mouse.move(b["x"] + 240, b["y"] + 120, steps=5)
    page.mouse.up()
    page.keyboard.press("Escape")
    assert page.locator("#rgPlot polyline").count() == 1
    box, line = rows(page, "#rgCsv")
    v = img[50:100, 100:200]
    assert int(box["pixels"]) == 5000 and float(box["mean"]) == pytest.approx(v.mean(), abs=1e-5) and float(box["sd"]) == pytest.approx(v.std(ddof=1), abs=1e-5)
    assert line["shape"] == "line" and len(rows(page, "#rgProfile")) == round(float(line["length_px"])) + 1
    shapes = saved(page, "#rgJson")
    page.click("#rgClear")
    assert not page.is_visible("#rgTable")
    page.set_input_files("#rgLoad", {"name": "r.json", "mimeType": "application/json", "buffer": shapes.encode()})
    page.wait_for_selector("#rgTable tr[data-id='2']")
    page.set_input_files("#rgLoad", {"name": "bad.json", "mimeType": "application/json", "buffer": b'{"kind":"regions","regions":[{"type":"<img src=x onerror=alert(1)>"}, null]}'})
    page.wait_for_function("document.getElementById('studioMsg').textContent.startsWith('0 of 2')")


def test_quality_warns_about_a_saturated_image(page, tmp_path):  # noqa: F811
    a = np.clip(np.random.default_rng(0).normal(2000, 900, (200, 220)), 0, 4095).astype(np.uint16)
    tifffile.imwrite(tmp_path / "sat.tif", a)
    page.set_input_files("#studioFile", str(tmp_path / "sat.tif"))
    page.wait_for_selector("#presetBar:not([hidden])")
    tool(page, "inspCard")
    page.click("#qcRun")
    assert "highest value the camera can record" in page.inner_text("#qcOut")
    row = rows(page, "#qcCsv")[0]
    assert float(row["saturated_percent"]) == pytest.approx(100 * (a == 4095).mean(), abs=1e-5)


def test_batch_measures_files_compares_groups_and_reports_a_bad_file(page, tmp_path):  # noqa: F811
    rng, yy, xx = np.random.default_rng(1), *np.mgrid[:200, :200]
    files = []
    for group, radius in (("control", 9), ("treated", 13)):
        for k in range(3):
            img = np.full((200, 200), 200.0)
            for cy in (40, 100, 160):
                for cx in (40, 100, 160):
                    img[(yy - cy) ** 2 + (xx - cx) ** 2 <= radius**2] = 1500
            files.append(tmp_path / f"{group}_{k}.tif")
            tifffile.imwrite(files[-1], rng.normal(img, 20).clip(0).astype(np.uint16))
    files.append(tmp_path / "=broken.tif")
    files[-1].write_bytes(b"II*\0 not an image")
    open_sample(page)
    tool(page, "batchCard")
    page.set_input_files("#baFiles", [str(f) for f in files])
    page.click("#baRun")
    page.wait_for_selector("#baOut:not([hidden])", timeout=60000)
    assert "6 of 7 files measured" in page.inner_text("#baSay") and "=broken.tif" in page.inner_text("#baErrors")
    out = rows(page, "[data-ba='files']")
    assert [int(r["nuclei"]) for r in out] == [9] * 6
    assert all(float(r["median_area_px"]) == pytest.approx(np.pi * (9 if "control" in r["file"] else 13) ** 2, rel=0.12) for r in out)
    assert len(rows(page, "[data-ba='nuclei']")) == 54
    page.fill("#baA", "control")
    page.fill("#baB", "treated")
    page.click("#baCompare")
    said = page.inner_text("#baCmp")
    assert "control (3)" in said and "treated (3)" in said and "not corrected" in said
    record = json.loads(saved(page, "[data-ba='json']"))
    assert record["measured"] == 6 and len(record["errors"]) == 1 and record["settings"]["segmentation"]["minArea"] == 80


def test_assistant_tracks_single_molecules_after_approval(server, browser):  # noqa: F811
    p = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block")
    p.goto(f"{server}/bionuclei-studio2.html")
    p.wait_for_selector("#asText")
    assert p.locator("a.st-version.is-current em").inner_text() == "Available"
    p.click("#studioSample")
    p.wait_for_selector("#presetBar:not([hidden])")
    p.click("#molDemo")
    p.wait_for_selector("#molBody:not([hidden])")
    p.check("input[name=asMode][value=assisted]")
    p.fill("#asText", "Track single molecules and give the diffusion coefficient")
    p.click("#asPlanBtn")
    assert "Track single molecules" in p.inner_text("#asPlan") and not p.is_visible("#molResults")
    p.click("#asRun")
    p.wait_for_selector("#asSummary:visible", timeout=90000)
    said = p.inner_text("#asSummary")
    assert "Diffusion coefficient" in said and "simulated movie" in said and "Experimental" in said
    p.close()
