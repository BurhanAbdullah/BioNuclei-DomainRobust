"""Server protections: decoded-size limit, queue caps and run slots."""
from __future__ import annotations

import io
import threading
import time

import numpy as np
import pytest
import tifffile
from fastapi.testclient import TestClient


@pytest.fixture
def community(tmp_path, monkeypatch):
    import webapp.community as module

    monkeypatch.setattr(module, "JOB_ROOT", tmp_path / "jobs")
    monkeypatch.setattr(module, "DB_PATH", tmp_path / "jobs" / "jobs.sqlite3")
    module.JOB_ROOT.mkdir(parents=True, exist_ok=True)
    return module


def _tiff(shape, compression=None) -> bytes:
    buf = io.BytesIO()
    tifffile.imwrite(buf, np.zeros(shape, np.uint16), compression=compression)
    return buf.getvalue()


def _active(module, user_id, n):
    with module.DB_LOCK, module._db() as conn:
        for i in range(n):
            now = module._now().isoformat()
            conn.execute(
                "INSERT INTO jobs(id,status,created_at,updated_at,expires_at,user_id,input_name,retained_copy,research_consent,algorithm_profile,analysis_modules) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (f"{user_id}-{i}", "running", now, now, now, user_id, "x.tif", 0, 0, "auto", "nuclei"),
            )
        conn.commit()


def test_compressed_tiff_that_expands_too_far_is_refused_before_decoding(community, monkeypatch):
    monkeypatch.setattr(community, "MAX_DECODED_BYTES", 10 * 2**20)
    bomb = _tiff((4000, 4000), compression="zlib")  # 32 MiB of pixels in a file of a few kilobytes
    assert len(bomb) < 200_000
    started = []
    monkeypatch.setattr(community.threading, "Thread", lambda *a, **k: started.append(1))
    with pytest.raises(ValueError, match="once decoded"):
        community.create_job(bomb, "bomb.tif", "guest:a", False, "auto")
    assert not started and not any(p.is_dir() for p in community.JOB_ROOT.iterdir()), "no job folder may be written and no worker started"


def test_per_user_and_total_caps(community, monkeypatch):
    monkeypatch.setattr(community, "MAX_ACTIVE_JOBS_PER_USER", 2)
    monkeypatch.setattr(community, "MAX_ACTIVE_JOBS", 3)
    _active(community, "guest:a", 2)
    with pytest.raises(community.ServerBusyError, match="already have 2"):
        community.create_job(_tiff((64, 64)), "a.tif", "guest:a", False, "auto")
    _active(community, "guest:b", 1)
    with pytest.raises(community.ServerBusyError, match="busy"):
        community.create_job(_tiff((64, 64)), "c.tif", "guest:c", False, "auto")


def test_busy_server_answers_429_with_retry_after(community, monkeypatch):
    import webapp.community_app as community_app
    from types import SimpleNamespace

    monkeypatch.setattr(community, "MAX_ACTIVE_JOBS_PER_USER", 1)
    _active(community, "guest:busy", 1)
    monkeypatch.setattr(community_app, "authenticate_optional", lambda _r: SimpleNamespace(id="guest:busy", email=None, guest=True))
    with TestClient(community_app.app) as client:
        r = client.post("/analyze", files={"image": ("a.tif", _tiff((64, 64)), "image/tiff")}, data={"analysis_modules": "nuclei"})
    assert r.status_code == 429, r.text
    assert r.headers.get("retry-after") == "60"
    assert "Wait for one to finish" in r.json()["detail"]


def test_run_slots_limit_concurrent_analyses(community, monkeypatch):
    monkeypatch.setattr(community, "_RUN_SLOTS", threading.BoundedSemaphore(2))
    running, peak, lock = [0], [0], threading.Lock()

    def fake_run(*_a, **_k):
        with lock:
            running[0] += 1; peak[0] = max(peak[0], running[0])
        time.sleep(0.15)
        with lock:
            running[0] -= 1

    monkeypatch.setattr(community, "_run", fake_run)
    threads = [threading.Thread(target=community._run_in_slot) for _ in range(6)]
    for t in threads: t.start()
    for t in threads: t.join()
    assert peak[0] == 2
