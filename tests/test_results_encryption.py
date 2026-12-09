"""Results and upload names are encrypted at rest with a per-job key."""
from __future__ import annotations

import base64
import io
import os
import sqlite3
import zipfile

import numpy as np
import pytest
import tifffile

from webapp import job_crypto


@pytest.fixture
def community(tmp_path, monkeypatch):
    import webapp.community as module

    monkeypatch.setattr(module, "JOB_ROOT", tmp_path / "jobs")
    monkeypatch.setattr(module, "DB_PATH", tmp_path / "jobs" / "jobs.sqlite3")
    monkeypatch.setattr(module, "_run_in_slot", lambda *args, **kwargs: None)
    module.JOB_ROOT.mkdir(parents=True, exist_ok=True)
    monkeypatch.delenv("BIONUCLEI_DATA_KEY", raising=False)
    return module


def _tiff() -> bytes:
    buf = io.BytesIO()
    tifffile.imwrite(buf, np.zeros((16, 16), np.uint16))
    return buf.getvalue()


def _completed_job(community, user="alice", name="patient_042_slide.tif"):
    job_id = community.create_job(_tiff(), name, user, False, "auto")
    results = community.JOB_ROOT / job_id / "results"
    results.mkdir(parents=True, exist_ok=True)
    # write_bytes, not write_text: text mode would turn \n into \r\n on Windows.
    (results / "results.json").write_bytes(b'{"n_instances": 22, "source_filename": "patient_042_slide.tif"}\n')
    (results / "nuclei_analysis.csv").write_bytes(b"label,area\n1,120\n")
    community._seal_results(job_id, results)
    community._set_job(job_id, status="completed")
    return job_id, results


def test_seal_and_open_round_trip_and_bind_job_and_name():
    key = os.urandom(32)
    blob = job_crypto.seal_bytes(key, "job-a", "results.json", b"secret")
    assert blob.startswith(job_crypto.FILE_MAGIC) and b"secret" not in blob
    assert job_crypto.open_bytes(key, "job-a", "results.json", blob) == b"secret"
    for job, name in [("job-b", "results.json"), ("job-a", "measurements.csv")]:
        with pytest.raises(job_crypto.SealedDataError):
            job_crypto.open_bytes(key, job, name, blob)
    tampered = bytearray(blob)
    tampered[-1] ^= 1
    with pytest.raises(job_crypto.SealedDataError):
        job_crypto.open_bytes(key, "job-a", "results.json", bytes(tampered))


def test_results_are_ciphertext_on_disk_and_plain_through_the_api_functions(community):
    job_id, results = _completed_job(community)
    for path in results.iterdir():
        raw = path.read_bytes()
        assert raw.startswith(b"BNE1")
        assert b"n_instances" not in raw and b"label,area" not in raw
    assert b'"n_instances": 22' in community.read_result(job_id, "alice", "results.json")
    archive = zipfile.ZipFile(io.BytesIO(community.read_archive(job_id, "alice")))
    assert archive.read("results/nuclei_analysis.csv") == b"label,area\n1,120\n"
    assert not (community.JOB_ROOT / f"{job_id}.zip").exists(), "no plaintext zip may be written"


def test_upload_name_is_encrypted_in_the_database(community):
    job_id, _ = _completed_job(community)
    raw = sqlite3.connect(community.DB_PATH).execute("SELECT input_name, data_key FROM jobs WHERE id=?", (job_id,)).fetchone()
    assert raw[0].startswith("enc1:") and "patient_042" not in raw[0]
    assert raw[1].startswith("v1:")
    assert community.get_job(job_id, "alice")["input_name"] == "patient_042_slide.tif"


def test_another_user_cannot_read_and_a_lost_master_key_makes_results_unreadable(community, monkeypatch):
    job_id, _ = _completed_job(community)
    with pytest.raises(FileNotFoundError):
        community.read_result(job_id, "mallory", "results.json")
    # A restart without BIONUCLEI_DATA_KEY creates a new process key: old results cannot be opened.
    monkeypatch.setattr(job_crypto, "_process_key", os.urandom(32))
    with pytest.raises(FileNotFoundError, match="no longer available"):
        community.read_result(job_id, "alice", "results.json")
    assert community.get_job(job_id, "alice")["input_name"] is None


def test_configured_master_key_survives_a_restart(community, monkeypatch):
    monkeypatch.setenv("BIONUCLEI_DATA_KEY", base64.urlsafe_b64encode(os.urandom(32)).decode())
    job_id, _ = _completed_job(community)
    monkeypatch.setattr(job_crypto, "_process_key", os.urandom(32))
    assert b"n_instances" in community.read_result(job_id, "alice", "results.json")
    assert job_crypto.master_key_source() == "BIONUCLEI_DATA_KEY"


def test_deleting_a_job_destroys_its_key(community):
    job_id, results = _completed_job(community)
    assert community.delete_job(job_id, "alice")
    assert sqlite3.connect(community.DB_PATH).execute("SELECT COUNT(*) FROM jobs WHERE id=?", (job_id,)).fetchone()[0] == 0
    assert not results.exists()
