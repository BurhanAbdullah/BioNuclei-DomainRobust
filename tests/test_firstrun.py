"""First-run tools: model registry, hash-checked download, doctor, demo and plain CLI errors."""
from __future__ import annotations

import hashlib
import os
import subprocess
import sys
from pathlib import Path

import pytest

from bionuclei import firstrun

RELEASED_SHA256 = "7209a6990514380804210292ac208b0f3b0b0a054338a145e1916044762d7c92"


def _cli(*args, env=None):
    return subprocess.run([sys.executable, "-m", "bionuclei.cli", *args], capture_output=True, text=True, check=False, env={**os.environ, **(env or {})})


def test_registry_describes_the_released_checkpoint():
    reg = firstrun.registry()
    entry = reg["models"][reg["default"]]
    assert entry["sha256"] == RELEASED_SHA256
    assert entry["url"].startswith("https://github.com/BurhanAbdullah/BioNuclei-DomainRobust/releases/download/")
    for field in ("name", "licence", "intended_domain", "known_limits"):
        assert entry[field]


@pytest.fixture
def fake_release(tmp_path, monkeypatch):
    payload = b"pretend checkpoint bytes"
    source = tmp_path / "release.pt"
    source.write_bytes(payload)
    reg = {"default": "m", "models": {"m": {"name": "test model", "url": source.as_uri(), "sha256": hashlib.sha256(payload).hexdigest(), "filename": "m.pt"}}}
    monkeypatch.setattr(firstrun, "registry", lambda: reg)
    monkeypatch.setenv("BIONUCLEI_CACHE", str(tmp_path / "cache"))
    return reg, payload


def test_download_is_hash_checked_and_cached(fake_release, tmp_path):
    _, payload = fake_release
    path = firstrun.ensure_checkpoint(quiet=True)
    assert path.read_bytes() == payload
    (tmp_path / "release.pt").unlink()
    assert firstrun.ensure_checkpoint(quiet=True) == path, "a good cached copy is reused without the network"


def test_a_corrupted_download_is_refused_and_not_kept(fake_release, tmp_path):
    reg, _ = fake_release
    reg["models"]["m"]["sha256"] = "0" * 64
    with pytest.raises(firstrun.ChecksumError):
        firstrun.ensure_checkpoint(quiet=True)
    assert not list((tmp_path / "cache").glob("*")), "no partial or bad file may stay in the cache"


def test_a_tampered_cached_copy_is_replaced(fake_release, tmp_path):
    _, payload = fake_release
    path = firstrun.ensure_checkpoint(quiet=True)
    path.write_bytes(b"tampered")
    assert firstrun.ensure_checkpoint(quiet=True).read_bytes() == payload


def test_doctor_reports_every_check_and_passes_here(tmp_path):
    result = _cli("doctor", env={"BIONUCLEI_CACHE": str(tmp_path / "cache")})
    assert result.returncode == 0, result.stdout + result.stderr
    for label in ("Python", "package torch", "CPU cores", "Memory", "Model checkpoint"):
        assert label in result.stdout
    assert "Ready to run BioNuclei." in result.stdout


def test_synthetic_sample_is_labelled_synthetic(tmp_path):
    import tifffile

    path = firstrun.synthetic_sample(tmp_path / "s.tif")
    with tifffile.TiffFile(path) as tif:
        assert '"bionuclei_sample": "synthetic"' in tif.pages[0].description
        assert tif.pages[0].shape == (256, 256)


def test_predict_gives_plain_errors(tmp_path):
    missing = _cli("predict", "--input", str(tmp_path / "nope.tif"), "--output", str(tmp_path / "o"), "--checkpoint", str(tmp_path / "x.pt"))
    assert missing.returncode == 2 and "Input not found" in missing.stdout
    image = tmp_path / "photo.tif"
    image.write_bytes(b"\x89PNG\r\n\x1a\n" + b"0" * 64)
    no_ckpt = _cli("predict", "--input", str(image), "--output", str(tmp_path / "o"), "--checkpoint", str(tmp_path / "x.pt"))
    assert no_ckpt.returncode == 2 and "Checkpoint not found" in no_ckpt.stdout


CHECKPOINT = Path(os.getenv("BIONUCLEI_CHECKPOINT", "/tmp/ckpt/bionuclei_bbbc039.pt"))


@pytest.mark.skipif(not CHECKPOINT.is_file(), reason="released checkpoint not available on this machine")
def test_demo_runs_end_to_end_on_cpu(tmp_path):
    result = _cli("demo", "--output", str(tmp_path / "demo"), "--checkpoint", str(CHECKPOINT))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Found" in result.stdout and "synthetic" in result.stdout
    for name in ("segmentation_mask.tif", "measurements.csv", "results.json", "provenance.json"):
        assert (tmp_path / "demo" / "results" / name).is_file()
    unreadable = tmp_path / "bad.tif"
    unreadable.write_bytes(b"II*\x00" + b"\xff" * 32)
    bad = _cli("predict", "--input", str(unreadable), "--output", str(tmp_path / "o2"), "--checkpoint", str(CHECKPOINT))
    assert bad.returncode == 2 and "Cannot" in bad.stdout, bad.stdout + bad.stderr
