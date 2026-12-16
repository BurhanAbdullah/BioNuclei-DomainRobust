"""The in-page assistant and the Tracking panel, in a real browser, with nothing installed."""
from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


@pytest.fixture
def page(server, browser):  # noqa: F811
    p = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 900})
    p.bad = []
    p.sent = []
    p.on("pageerror", lambda e: p.bad.append(str(e)))
    p.on("request", lambda r: p.sent.append(r.url) if not r.url.startswith((server, "blob:", "data:")) else None)
    p.goto(f"{server}/bionuclei-studio2.html", wait_until="networkidle")
    yield p
    assert not p.bad, p.bad


def sample(page):
    page.click("#asSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)


def plan(page, text):
    page.fill("#asText", text)
    page.click("#asPlanBtn")
    page.wait_for_selector("#asPlan:visible", timeout=20000)


def finish(page):
    page.wait_for_selector("#asPlanBtn:not([disabled])", timeout=90000)
    page.wait_for_selector("#asSummary:visible", timeout=5000)
    return page.inner_text("#asSummary")


def ask(page, text):
    plan(page, text)
    if page.is_visible("#asRun"):
        page.click("#asRun")
    return finish(page)


def test_assistant_works_without_a_runtime_and_runs_only_after_approval(page):
    assert "Open an image first" in page.inner_text("#asProgress")
    sample(page)
    plan(page, "Count the nuclei and measure them")
    page.wait_for_selector("#asRun:visible")
    assert page.locator("#morphTable tbody tr").count() == 0, "a plan runs nothing"
    page.click("#asDecline")
    assert "Nothing ran" in page.inner_text("#asProgress")
    assert page.locator("#morphTable tbody tr").count() == 0
    said = ask(page, "Count the nuclei and measure them")
    objects = page.evaluate("[...document.querySelectorAll('#morphSummary dt')].find(d => d.textContent === 'Objects').nextElementSibling.textContent")
    assert f"{objects} nuclei outlined" in said and "not machine learning" in said, "the summary repeats the table's count"
    assert "touch the image edge" in said and "Experimental" in said
    with page.expect_download() as d:
        page.click("#asRecord")
    record = json.loads(Path(d.value.path()).read_text())
    assert record["uploaded"] is False and [s["step"] for s in record["steps"]] == ["inspect", "nuclei"]
    assert record["image"]["sha256"] and record["parameters"]["nuclei"]
    assert page.sent == [], "nothing leaves the page"


def test_assistant_filters_saves_counts_spots_and_reads_back(page):
    sample(page)
    ask(page, "Count the nuclei and measure them")
    said = ask(page, "Show nuclei larger than 800 px")
    shown = page.locator("#morphTable tbody tr").count()
    assert f"{shown} of 135 rows match" in said and 0 < shown < 135
    plan(page, "save the table of nuclei larger than 800 px")
    with page.expect_download() as d:
        page.click("#asRun")
    rows = list(csv.DictReader(open(d.value.path())))
    assert len(rows) == shown and all(float(r["area_px"]) > 800 for r in rows)
    said = ask(page, "Count spots in each nucleus")
    assert "spots per nucleus" in said and "chromatin texture, not foci" in said
    assert "bright domain" in ask(page, "measure the chromatin")
    said = ask(page, "summarise the results")
    assert all(t in said for t in ("nuclei outlined", "spots per nucleus", "bright domain"))


def test_assistant_drops_a_plan_when_the_image_changes(page, tmp_path):
    sample(page)
    plan(page, "Count the nuclei")
    page.wait_for_selector("#asRun:visible")
    tifffile.imwrite(tmp_path / "b.tif", np.full((60, 80), 7, np.uint16))
    page.set_input_files("#studioFile", str(tmp_path / "b.tif"))
    page.wait_for_selector("#asRun", state="hidden")
    assert "plan was cleared" in page.inner_text("#asProgress")
    said = ask(page, "is the image saturated?")
    assert "Every pixel has the same value" in said


def test_trained_model_needs_approval_that_names_the_upload(page):
    sample(page)
    page.select_option("#asModel", "bionuclei-unet")
    plan(page, "Count the nuclei")
    page.wait_for_selector("#asRun:visible")
    assert "upload this plane" in page.inner_text("#asRun") and "uploads this plane" in page.inner_text("#asPlan")
    assert page.sent == [], "planning sends nothing"
    plan(page, "Count the nuclei, do not upload anything")
    page.wait_for_selector("#asRun:visible")
    assert page.inner_text("#asRun") == "Approve and run"


def test_tracking_panel_follows_a_synthetic_movie_and_exports(page):
    sample(page)
    assert page.is_visible("#trkNone") and not page.is_visible("#trkRun")
    page.click("#trkDemo")
    page.wait_for_selector("#trkRun:visible")
    assert "not microscopy data" in page.inner_text("#studioMsg")
    said = ask(page, "Track the nuclei over time")
    assert "22 tracks over 24 frames" in said and "4 division candidates" in said and "synthetic time-lapse" in said
    assert page.locator("#trkTable tbody tr").count() == 22
    with page.expect_download() as d:
        page.click("[data-save=json]")
    record = json.loads(Path(d.value.path()).read_text())
    assert record["status"] == "Experimental" and record["image"]["synthetic"] is True and len(record["tracks"]) == 22
    with page.expect_download() as d:
        page.click("[data-save=labels]")
    assert tifffile.imread(d.value.path()).shape == (24, 240, 320)
    assert page.locator("#lyList").inner_text().count("Tracks") == 1, "tracks are a layer that can be hidden"


def pink(page):
    """Pixels drawn in the spot colour."""
    return page.evaluate("""() => { const c = document.getElementById('overlayCanvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 120 && d[i + 2] > 180) n++; return n; }""")


def test_spots_of_one_image_are_never_drawn_or_counted_on_another(page, tmp_path):
    sample(page)
    page.click("#fociRun")
    page.wait_for_selector("#fociResults:not([hidden])", timeout=60000)
    before = pink(page)
    spots = page.inner_text("#fociSummary")
    assert before > 1000
    y, x = np.mgrid[:520, :696]
    tifffile.imwrite(tmp_path / "other.tif", (200 + 3000 * (np.hypot(y - 260, x - 348) < 40)).astype(np.uint16))
    page.set_input_files("#studioFile", str(tmp_path / "other.tif"))
    page.wait_for_selector("#fociStale:not([hidden])", state="attached", timeout=20000)
    assert pink(page) == 0, "circles from the first image must not sit on the second"
    page.click("#morphRun")
    page.wait_for_selector("#morphResults:not([hidden])", timeout=60000)
    assert page.inner_text("#fociSummary") == spots, "spots of the first image are not matched to nuclei of the second"
