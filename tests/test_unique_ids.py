"""Every id on a site page is unique. A duplicate makes labels, aria-labelledby and links point at the wrong element."""
from __future__ import annotations

import re
from collections import Counter
from pathlib import Path

import pytest

DOCS = Path(__file__).resolve().parents[1] / "docs"


@pytest.mark.parametrize("page", sorted(p.name for p in DOCS.glob("*.html")))
def test_ids_are_unique(page):
    html = (DOCS / page).read_text(encoding="utf-8")
    html = re.sub(r"<script\b.*?</script[^>]*>", "", html, flags=re.S | re.I)  # ids built inside scripts are not static ids
    dupes = {k: v for k, v in Counter(re.findall(r'\sid="([^"]+)"', html)).items() if v > 1}
    assert not dupes, f"{page} repeats ids: {dupes}"


@pytest.mark.parametrize("page", sorted(p.name for p in DOCS.glob("*.html")))
def test_aria_references_point_at_existing_ids(page):
    html = (DOCS / page).read_text(encoding="utf-8")
    ids = set(re.findall(r'\sid="([^"]+)"', html))
    missing = {ref for attr in re.findall(r'aria-(?:labelledby|describedby|controls)="([^"]+)"', html) for ref in attr.split() if ref not in ids}
    assert not missing, f"{page} refers to missing ids: {sorted(missing)}"
