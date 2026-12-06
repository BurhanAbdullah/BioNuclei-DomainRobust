"""M1 server hardening: headers, rate limits, body size, malformed and oversized uploads."""
from __future__ import annotations

import io
import random
import struct

import numpy as np
import pytest
import tifffile
from fastapi import FastAPI
from fastapi.testclient import TestClient

from webapp.security import SECURITY_HEADERS, RateLimitMiddleware, Rule, TokenBuckets


@pytest.fixture
def community(tmp_path, monkeypatch):
    import webapp.community as module

    monkeypatch.setattr(module, "JOB_ROOT", tmp_path / "jobs")
    monkeypatch.setattr(module, "DB_PATH", tmp_path / "jobs" / "jobs.sqlite3")
    module.JOB_ROOT.mkdir(parents=True, exist_ok=True)
    return module


def _tiff(array, **kwargs) -> bytes:
    buf = io.BytesIO()
    tifffile.imwrite(buf, array, **kwargs)
    return buf.getvalue()


# ---------- headers ----------

@pytest.mark.parametrize("module_name", ["webapp.community_app", "webapp.app"])
def test_every_response_carries_strict_security_headers(module_name):
    import importlib

    app = importlib.import_module(module_name).app
    response = TestClient(app).get("/health")
    for name, value in SECURITY_HEADERS.items():
        assert response.headers.get(name) == value, name
    assert "frame-ancestors 'none'" in response.headers["content-security-policy"]


def test_refusals_still_carry_cors_headers_so_the_page_can_show_them(monkeypatch):
    from webapp.community_app import app

    monkeypatch.setenv("BIONUCLEI_TRUST_PROXY", "1")
    client = TestClient(app)
    origin = "https://burhanabdullah.github.io"
    codes = [client.post("/guest-session", headers={"Origin": origin, "X-Forwarded-For": "203.0.113.77"}) for _ in range(30)]
    refused = [r for r in codes if r.status_code == 429]
    assert refused, "guest sessions from one address were never limited"
    assert refused[0].headers.get("access-control-allow-origin") in (origin, "*")
    assert int(refused[0].headers["retry-after"]) >= 1


# ---------- rate limiting ----------

def _limited_app(rule: Rule, buckets: TokenBuckets) -> TestClient:
    app = FastAPI()

    @app.post("/analyze")
    def analyze():
        return {"ok": True}

    app.add_middleware(RateLimitMiddleware, rules={"/analyze": rule, "*": Rule(1000, 1000)}, buckets=buckets)
    return TestClient(app)


def test_rate_limit_allows_a_burst_then_refuses_with_retry_after():
    client = _limited_app(Rule(capacity=3, per_minute=6), TokenBuckets())
    codes = [client.post("/analyze").status_code for _ in range(5)]
    assert codes == [200, 200, 200, 429, 429]


def test_token_bucket_refills_over_time_and_keys_are_independent():
    buckets = TokenBuckets()
    rule = Rule(capacity=2, per_minute=60)  # one token per second
    key_a, key_b = ("198.51.100.1", "/analyze"), ("198.51.100.2", "/analyze")
    assert buckets.take(key_a, rule, now=0.0) == 0
    assert buckets.take(key_a, rule, now=0.0) == 0
    wait = buckets.take(key_a, rule, now=0.0)
    assert wait == pytest.approx(1.0)
    assert buckets.take(key_b, rule, now=0.0) == 0, "another address shares no budget"
    assert buckets.take(key_a, rule, now=1.01) == 0, "one second later a token is back"


def test_on_render_visitors_are_told_apart_without_extra_settings(monkeypatch):
    monkeypatch.delenv("BIONUCLEI_TRUST_PROXY", raising=False)
    monkeypatch.setenv("RENDER", "true")
    client = _limited_app(Rule(capacity=1, per_minute=1), TokenBuckets())
    assert client.post("/analyze", headers={"X-Forwarded-For": "203.0.113.20"}).status_code == 200
    assert client.post("/analyze", headers={"X-Forwarded-For": "203.0.113.21"}).status_code == 200, "a second visitor has its own budget"
    assert client.post("/analyze", headers={"X-Forwarded-For": "203.0.113.20"}).status_code == 429
    monkeypatch.setenv("BIONUCLEI_TRUST_PROXY", "0")
    assert _limited_app(Rule(1, 1), TokenBuckets()).post("/analyze", headers={"X-Forwarded-For": "203.0.113.30"}).status_code == 200


def test_forwarded_header_is_ignored_unless_the_proxy_is_trusted(monkeypatch):
    monkeypatch.delenv("BIONUCLEI_TRUST_PROXY", raising=False)
    monkeypatch.delenv("RENDER", raising=False)
    client = _limited_app(Rule(capacity=1, per_minute=1), TokenBuckets())
    assert client.post("/analyze", headers={"X-Forwarded-For": "192.0.2.1"}).status_code == 200
    # A client that changes the header on every request must not get a fresh budget.
    assert client.post("/analyze", headers={"X-Forwarded-For": "192.0.2.2"}).status_code == 429


def test_with_a_trusted_proxy_only_the_address_it_appended_counts(monkeypatch):
    monkeypatch.setenv("BIONUCLEI_TRUST_PROXY", "1")
    client = _limited_app(Rule(capacity=1, per_minute=1), TokenBuckets())
    assert client.post("/analyze", headers={"X-Forwarded-For": "192.0.2.10, 203.0.113.5"}).status_code == 200
    # Forging a new first entry does not help: the proxy-added last entry is the same.
    assert client.post("/analyze", headers={"X-Forwarded-For": "192.0.2.11, 203.0.113.5"}).status_code == 429


# ---------- body size ----------

def test_declared_oversized_body_is_refused_before_it_is_read():
    from webapp.community_app import app

    response = TestClient(app).post(
        "/analyze",
        headers={"Content-Length": str(10 * 2**30), "Content-Type": "multipart/form-data; boundary=x"},
        content=b"--x--\r\n",
    )
    assert response.status_code == 413


# ---------- malformed and hostile uploads ----------

def test_truncated_and_corrupted_tiffs_fail_with_a_plain_message_not_a_crash(community, monkeypatch):
    monkeypatch.setattr(community, "_run_in_slot", lambda *args, **kwargs: None)
    monkeypatch.setattr(community, "MAX_ACTIVE_JOBS", 10_000)
    good = _tiff(np.arange(64 * 64, dtype=np.uint16).reshape(64, 64))
    rng = random.Random(1234)
    samples = [good[:8], good[:40], good[: len(good) // 2]]
    for _ in range(40):
        mutated = bytearray(good)
        for _ in range(rng.randint(1, 12)):
            mutated[rng.randrange(4, min(len(mutated), 200))] = rng.randrange(256)
        samples.append(bytes(mutated))
    # A header that points the first IFD past the end of the file.
    samples.append(b"II*\x00" + struct.pack("<I", 10**9) + b"\x00" * 64)
    refused = 0
    for i, data in enumerate(samples):
        try:
            community.create_job(data, "fuzz.tif", f"fuzz-user-{i}", False, "auto")
        except ValueError:
            refused += 1
        # Any other exception type fails the test. Some mutations leave a readable TIFF,
        # which may be accepted and is then handled by the worker's own error path.
    assert refused >= 2, "files cut inside the header must be refused"


def test_too_many_pages_are_refused_before_decoding(community, monkeypatch):
    monkeypatch.setattr(community, "MAX_TIFF_PAGES", 10)
    data = _tiff(np.zeros((12, 8, 8), np.uint16))
    with pytest.raises(ValueError, match="pages"):
        community.create_job(data, "stack.tif", "pages-user", False, "auto")
    assert not [p for p in community.JOB_ROOT.iterdir() if p.is_dir()], "nothing may be written for a refused upload"


def test_oversized_plane_is_refused_before_decoding(community, monkeypatch):
    monkeypatch.setattr(community, "MAX_PLANE_PIXELS", 1000)
    data = _tiff(np.zeros((40, 40), np.uint16))
    with pytest.raises(ValueError, match="pixels"):
        community.create_job(data, "big.tif", "plane-user", False, "auto")


def test_file_name_cannot_choose_where_the_upload_is_written(community, tmp_path, monkeypatch):
    monkeypatch.setattr(community, "_run_in_slot", lambda *args, **kwargs: None)
    data = _tiff(np.zeros((16, 16), np.uint16))
    hostile = "../../../../escape.tif"
    try:
        community.create_job(data, hostile, "path-user", False, "auto")
    except ValueError:
        pass
    assert not (tmp_path / "escape.tif").exists()
    assert not list(tmp_path.parent.glob("escape.tif"))
    for path in community.JOB_ROOT.rglob("*"):
        assert path.resolve().is_relative_to(community.JOB_ROOT.resolve())
