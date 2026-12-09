"""Whole-session save and reopen: the steps replay to identical pixels, a different image is refused."""
from __future__ import annotations

import json

import numpy as np
import pytest
import tifffile

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

def _apply_background(page, method, size):
    before = page.locator("#historyList li:not(.ws-muted)").count()
    page.select_option("#bgMethod", method)
    page.fill("#bgSize", str(size))
    page.click("#bgApply")
    page.wait_for_function(f"document.querySelectorAll('#historyList li:not(.ws-muted)').length >= {before} + 1", timeout=120000)


def _history(page):
    return [t.strip() for t in page.locator("#historyList li").all_inner_texts()]


def test_save_and_reopen_a_session(server, browser, tmp_path):
    page = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio.html")
    page.click("#studioSample")
    page.wait_for_function("!document.getElementById('studioWork').hidden", timeout=60000)
    _apply_background(page, "rolling_ball", 6)
    _apply_background(page, "gaussian", 8)
    steps_before = _history(page)
    assert len(steps_before) == 2
    with page.expect_download() as dl:
        page.click("#sessionSave")
    saved = tmp_path / "s.bionuclei-session.json"
    dl.value.save_as(saved)
    session = json.loads(saved.read_text())
    assert session["format"] == "bionuclei-studio-session/1" and len(session["history"]) == 2
    assert saved.stat().st_size < 20000, "the session must not contain pixels"
    final_id = session["history"][-1]["output_id"]

    # A fresh page: open the same sample, reopen the session.
    page.reload()
    page.click("#studioSample")
    page.wait_for_function("!document.getElementById('studioWork').hidden", timeout=60000)
    page.set_input_files("#sessionFile", str(saved))
    page.wait_for_function("/Session reopened/.test(document.getElementById('studioMsg').textContent)", timeout=180000)
    assert _history(page) == steps_before
    assert page.is_enabled("#undoBtn"), "every replayed step can be undone"
    # The replay itself checked every step against the saved pixel digests. Saving again gives the same final digest.
    with page.expect_download() as dl2:
        page.click("#sessionSave")
    again = tmp_path / "again.json"
    dl2.value.save_as(again)
    assert json.loads(again.read_text())["history"][-1]["output_id"] == final_id

    # A different image is refused, and the image on screen is not changed.
    other = tmp_path / "other.tif"
    tifffile.imwrite(other, (np.random.default_rng(1).random((64, 64)) * 3000).astype(np.uint16))
    page.set_input_files("#studioFile", str(other))
    page.wait_for_function("document.getElementById('studioCanvas').width === 64", timeout=30000)
    copy = tmp_path / "copy.bionuclei-session.json"
    copy.write_bytes(saved.read_bytes())
    page.set_input_files("#sessionFile", str(copy))
    page.wait_for_function("/not the one the session was saved from/.test(document.getElementById('studioMsg').textContent)", timeout=30000)
    assert "No operations" in page.inner_text("#historyList")
    assert not errors, errors
