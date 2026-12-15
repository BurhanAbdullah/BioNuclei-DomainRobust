"""Studio workstation layer: app bar chips, grouped rail, viewer tools, collapsible panels,
scale bar and keyboard shortcuts. Images here are the public sample or synthetic."""
from __future__ import annotations

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


def open_sample(page, server, width=1440, height=900):
    page.set_viewport_size({"width": width, "height": height})
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    page.click("#studioSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)


def test_model_chip_reports_only_a_real_check_and_lab_scripts_stay_off(server, browser):
    page = browser.new_page(service_workers="block")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    open_sample(page, server)
    chip = page.locator("#chipModel")
    assert chip.get_attribute("data-state") == "unchecked"
    assert chip.inner_text() == "Trained model: not checked"
    assert "Local processing" in page.inner_text("#chipLocal")
    # The Lab analyzer layers are not loaded on the Studio page.
    srcs = page.eval_on_selector_all("script[src]", "s => s.map(x => x.getAttribute('src'))")
    assert not [s for s in srcs if "bionuclei-progress" in s or "bionuclei-ui-guard" in s], srcs
    # Planned tools are marked and have no link.
    planned = page.locator("#studioSteps li.is-planned")
    assert planned.count() == 2
    assert page.locator("#studioSteps li.is-planned a").count() == 0
    assert not errors, errors


def test_viewer_tools_and_keyboard_shortcuts(server, browser):
    page = browser.new_page(service_workers="block")
    open_sample(page, server)
    page.click("#zoomActual")
    assert page.inner_text("#zoomLevel") == "100%"
    page.click("#fitView")
    fit = page.inner_text("#zoomLevel")
    page.keyboard.press("1")
    assert page.inner_text("#zoomLevel") == "100%"
    page.keyboard.press("f")
    assert page.inner_text("#zoomLevel") == fit
    page.keyboard.press("o")
    assert page.get_attribute("#overlayToggle", "aria-pressed") == "false"
    assert "st-no-overlays" in page.get_attribute("#canvasWrap", "class")
    page.keyboard.press("o")
    assert page.get_attribute("#overlayToggle", "aria-pressed") == "true"
    page.keyboard.press("c")
    assert page.get_attribute("#cropMode", "aria-pressed") == "true"
    page.keyboard.press("c")
    page.keyboard.press("?")
    assert page.is_visible("#keysDialog")
    page.click("#keysClose")
    assert not page.is_visible("#keysDialog")
    # Typing in a field does not trigger shortcuts.
    page.fill("#cropW", "")
    page.type("#cropW", "1")
    assert page.inner_text("#zoomLevel") == fit


def test_panels_collapse_and_the_rail_remembers(server, browser):
    page = browser.new_page(service_workers="block")
    open_sample(page, server)
    toggle = page.locator("#procCard > .st-collapse")
    assert toggle.get_attribute("aria-expanded") == "true"
    toggle.click()
    assert "is-collapsed" in page.get_attribute("#procCard", "class")
    assert not page.is_visible("#cropApply")
    # Reaching a collapsed panel from the rail opens it.
    page.click("#studioSteps a[href='#procCard']")
    assert page.is_visible("#cropApply")
    # Rail collapse is remembered across reloads (layout preference only).
    page.click("#railToggle")
    assert "st-rail-collapsed" in page.get_attribute("body", "class")
    page.reload(wait_until="networkidle")
    assert "st-rail-collapsed" in page.get_attribute("body", "class")
    stored = page.evaluate("localStorage.getItem('bionuclei.studio.layout.v1')")
    assert "railCollapsed" in stored and "data" not in stored.lower()
    page.click("#railToggle")


def test_scale_bar_follows_calibration_and_zoom(server, browser, tmp_path):
    img = tmp_path / "calibrated.tif"
    rng = np.random.default_rng(0)
    tifffile.imwrite(img, rng.integers(100, 4000, (256, 320), dtype=np.uint16), imagej=True,
                     resolution=(2.0, 2.0), metadata={"unit": "micron"})  # 0.5 um per pixel
    page = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 900})
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)
    page.wait_for_selector("#scaleBar:not([hidden])", timeout=10000)
    page.click("#zoomActual")
    label = page.inner_text("#scaleBar span")
    width = page.eval_on_selector("#scaleBar i", "e => e.getBoundingClientRect().width")
    um = float(label.split()[0])
    assert label.endswith("µm")
    assert width == pytest.approx(um / 0.5, abs=1.5), "at 1:1 one image pixel is one screen pixel"
    # The sample image has no calibration, so no bar.
    page.click("#studioSample")
    page.wait_for_function("document.getElementById('barImage').textContent.includes('BBBC039')")
    assert not page.is_visible("#scaleBar")


def test_wide_layout_gives_the_viewer_most_of_the_screen(server, browser):
    page = browser.new_page(service_workers="block")
    open_sample(page, server, 1920, 1080)
    viewer = page.locator("#viewerCard").bounding_box()
    assert viewer["width"] > 1100 and viewer["height"] > 900
    tools = page.locator("#channelsCard").bounding_box()
    assert tools["x"] > viewer["x"] + viewer["width"]
