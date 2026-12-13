"""First-run tour and the Experimental labels on the analysis cards."""
from __future__ import annotations

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


def test_tour_walks_every_area_and_closes_with_escape(server, browser):
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    assert page.locator(".st-tour").count() == 0, "the tour never opens by itself"
    page.click("#tourStart")
    dialog = page.locator(".st-tour[role=dialog]")
    seen = []
    for _ in range(10):
        seen.append(page.inner_text("#tourTitle"))
        label = page.locator(".st-tour .ws-label").text_content()
        assert page.locator(".st-tour-target").count() == 1
        assert page.evaluate("document.activeElement.closest('.st-tour') !== null"), "focus stays in the tour panel"
        total = label.split(" of ")[1]
        if label == f"Tour {total} of {total}":
            break
        if page.locator(".st-tour >> text=Open the sample and continue").count():
            # Before an image is open only the first area is visible. The tour offers the sample.
            assert len(seen) == 1 and "appear once an image is open" in page.inner_text(".st-tour")
            page.click(".st-tour >> text=Open the sample and continue")
            page.wait_for_function("document.getElementById('tourTitle')?.textContent === 'Look at it'", timeout=60000)
            continue
        page.click(".st-tour >> text=Next")
    assert seen == ["Open an image", "Look at it", "Preprocess", "Measure", "Organelles", "3-D", "Export"]
    page.click(".st-tour >> text=Back")
    assert page.inner_text("#tourTitle") == "3-D"
    page.keyboard.press("Escape")
    assert dialog.count() == 0 and page.locator(".st-tour-target").count() == 0
    assert page.evaluate("document.activeElement.id") == "tourStart", "focus returns to the button"
    assert not errors, errors


def test_analysis_cards_say_experimental_and_explain_what_results_mean(server, browser):
    page = browser.new_page()
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    for card in ("#morphCard", "#fociCard", "#chromatinCard", "#organellesCard"):
        assert page.locator(f"{card} .st-exp").inner_text() == "Experimental"
        meaning = page.locator(f"{card} .st-meaning")
        assert "synthetic" in meaning.inner_text().lower() and "not for clinical use" in meaning.inner_text().lower()
