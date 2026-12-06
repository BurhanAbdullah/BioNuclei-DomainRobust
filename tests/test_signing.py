"""Signed result bundles: sign, verify, and detect every kind of tampering."""
from __future__ import annotations

import json
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

pytest.importorskip("cryptography")

from bionuclei.signing import (
    SIGNATURE_NAME,
    generate_keypair,
    sign_files,
    verify_bundle,
)


@pytest.fixture
def keys():
    return generate_keypair()


@pytest.fixture
def bundle(tmp_path, keys):
    out = tmp_path / "results"
    out.mkdir()
    (out / "results.json").write_text('{"n_instances": 22}\n')
    (out / "measurements.csv").write_text("label,area\n1,120\n2,98\n")
    (out / "segmentation_mask.tif").write_bytes(bytes(range(256)) * 4)
    sign_files(out, ["results.json", "measurements.csv", "segmentation_mask.tif", "not_there.json"], keys[0])
    return out


def _zip(folder: Path, target: Path) -> Path:
    with zipfile.ZipFile(target, "w") as zf:
        for path in sorted(folder.iterdir()):
            zf.write(path, f"results/{path.name}")
    return target


def test_untouched_bundle_verifies_as_folder_and_zip(bundle, keys, tmp_path):
    report = verify_bundle(bundle, keys[1])
    assert report.valid, report.problems
    assert report.files == ["measurements.csv", "results.json", "segmentation_mask.tif"]
    assert verify_bundle(_zip(bundle, tmp_path / "b.zip"), keys[1]).valid


def test_a_changed_file_is_detected(bundle, keys):
    (bundle / "measurements.csv").write_text("label,area\n1,120\n2,99\n")
    report = verify_bundle(bundle, keys[1])
    assert not report.valid
    assert any("measurements.csv was changed" in p for p in report.problems)


def test_a_removed_or_added_file_is_detected(bundle, keys):
    (bundle / "results.json").unlink()
    (bundle / "extra.csv").write_text("x\n")
    problems = " ".join(verify_bundle(bundle, keys[1]).problems)
    assert "results.json is listed in the manifest but missing" in problems
    assert "not covered by the signature: extra.csv" in problems


def test_an_edited_manifest_is_detected(bundle, keys):
    document = json.loads((bundle / SIGNATURE_NAME).read_text())
    (bundle / "measurements.csv").write_text("forged\n")
    import hashlib

    document["manifest"]["files"]["measurements.csv"] = hashlib.sha256(b"forged\n").hexdigest()
    (bundle / SIGNATURE_NAME).write_text(json.dumps(document))
    report = verify_bundle(bundle, keys[1])
    assert not report.valid
    assert any("signature does not match" in p for p in report.problems)


def test_another_key_is_rejected(bundle):
    _, other_public = generate_keypair()
    report = verify_bundle(bundle, other_public)
    assert not report.valid
    assert any("different key" in p for p in report.problems)


def test_unsigned_and_garbage_bundles_fail_cleanly(tmp_path, keys):
    folder = tmp_path / "plain"
    folder.mkdir()
    (folder / "results.json").write_text("{}")
    assert "not signed" in verify_bundle(folder, keys[1]).problems[0]
    junk = tmp_path / "junk.zip"
    junk.write_bytes(b"not a zip")
    assert not verify_bundle(junk, keys[1]).valid


def test_server_signs_results_only_when_a_key_is_configured(tmp_path, keys, monkeypatch):
    from webapp import community

    out = tmp_path / "out"
    out.mkdir()
    (out / "results.json").write_text("{}")
    (out / "input.tif").write_bytes(b"the upload must never be signed or packaged")
    monkeypatch.delenv("BIONUCLEI_SIGNING_KEY", raising=False)
    assert community._sign_results(out) is False
    assert not (out / SIGNATURE_NAME).exists()
    monkeypatch.setenv("BIONUCLEI_SIGNING_KEY", keys[0])
    assert community._sign_results(out) is True
    manifest = json.loads((out / SIGNATURE_NAME).read_text())["manifest"]
    assert list(manifest["files"]) == ["results.json"]
    assert SIGNATURE_NAME in community._RESULT_ARTIFACTS


def test_cli_verify_exit_codes(bundle, keys, tmp_path):
    key_file = tmp_path / "pub.txt"
    key_file.write_text(keys[1] + "\n")
    cmd = [sys.executable, "-m", "bionuclei.cli", "verify", str(bundle), "--public-key", str(key_file)]
    ok = subprocess.run(cmd, capture_output=True, text=True, check=False)
    assert ok.returncode == 0 and "VALID" in ok.stdout
    (bundle / "results.json").write_text('{"n_instances": 23}\n')
    bad = subprocess.run(cmd, capture_output=True, text=True, check=False)
    assert bad.returncode == 1 and "results.json was changed" in bad.stdout
