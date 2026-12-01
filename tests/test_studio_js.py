"""Run the Image Studio JavaScript unit tests (node --test) as part of pytest,
so the existing CI job covers them without a separate workflow."""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is required for Image Studio tests")
def test_image_studio_javascript_unit_tests_pass():
    files = sorted(str(p) for p in (ROOT / "tests" / "js").glob("*.test.mjs"))
    assert files, "no JavaScript test files found"
    done = subprocess.run(["node", "--import", "./tests/js/register.mjs", "--test", *files], cwd=ROOT, capture_output=True, text=True, timeout=600)
    summary = "\n".join(line for line in done.stdout.splitlines() if line.startswith(("# tests", "# pass", "# fail", "not ok")))
    assert done.returncode == 0, f"{summary}\n{done.stdout[-4000:]}\n{done.stderr[-2000:]}"
