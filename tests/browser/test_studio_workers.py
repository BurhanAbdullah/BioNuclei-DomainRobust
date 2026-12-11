"""Heavy Studio work runs in a Web Worker: the page stays responsive and Cancel stops it."""
from __future__ import annotations

import time

import numpy as np
import pytest
import tifffile

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser as _browser_fixture, server as _server_fixture  # noqa: E402, F401  (fixtures)


def _big_image(path, size=1536):
    rng = np.random.default_rng(3)
    yy, xx = np.mgrid[:size, :size]
    img = 300 + 0.2 * xx + rng.normal(0, 20, (size, size))
    for _ in range(60):
        cy, cx = rng.integers(40, size - 40, 2)
        img += ((yy - cy) ** 2 + (xx - cx) ** 2 < 400) * 2500
    tifffile.imwrite(path, img.clip(0, 65535).astype(np.uint16))


def test_background_subtraction_keeps_the_page_responsive_and_can_be_cancelled(server, browser, tmp_path):
    img = tmp_path / "big.tif"
    _big_image(img)
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_function("document.getElementById('studioCanvas').width === 1536", timeout=60000)

    # A large rolling ball on 1536 x 1536 takes many seconds. It must not freeze the page.
    page.select_option("#bgMethod", "rolling_ball")
    page.fill("#bgSize", "45")
    page.click("#bgApply")
    page.wait_for_selector("#studioCancel:not([hidden])", timeout=10000)
    worst = 0.0
    for _ in range(5):
        t0 = time.perf_counter()
        page.evaluate("1 + 1")
        worst = max(worst, time.perf_counter() - t0)
        time.sleep(0.2)
    assert worst < 1.0, f"the page stopped responding for {worst:.1f} s while the background was computed"
    assert page.is_visible("#studioCancel")

    page.click("#studioCancel")
    page.wait_for_function("/Cancelled/.test(document.getElementById('studioMsg').textContent)", timeout=10000)
    assert page.is_hidden("#studioCancel")
    assert "No operations" in page.inner_text("#historyList"), "a cancelled operation must not change the image or the history"

    # The same operation, small enough to finish, then completes and is recorded.
    page.fill("#bgSize", "5")
    page.click("#bgApply")
    page.wait_for_function("!/No operations/.test(document.getElementById('historyList').textContent)", timeout=120000)
    assert "background" in page.inner_text("#historyList").lower()
    assert not errors, errors
