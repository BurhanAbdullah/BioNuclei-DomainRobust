"""Encryption at rest for transient analysis results.

Every job gets its own random 256-bit key. That key is stored in the jobs table only in
wrapped form: encrypted with AES-256-GCM under a master key. Result files and the stored
upload name are encrypted with the job key, also AES-256-GCM, with a fresh 96-bit nonce
per file and the job ID and file name bound in as associated data, so a file cannot be
swapped between jobs or names without detection.

The master key is ``BIONUCLEI_DATA_KEY`` when it is set (URL-safe base64 of 32 bytes,
see ``scripts/make_storage_secrets.py``). Without it, a random key is created in memory
when the process starts. That key is never written anywhere, so results from before a
restart can no longer be read. Results only live for a short time, so that is acceptable,
and it means files on the disk alone are useless.

Deleting a job's row deletes its wrapped key, so any file left behind becomes unreadable.

Uses the ``cryptography`` package (AES-GCM from OpenSSL). No cryptography is invented here.
"""
from __future__ import annotations

import base64
import os
import threading

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

FILE_MAGIC = b"BNE1"
NAME_PREFIX = "enc1:"
_NONCE = 12
_process_key: bytes | None = None
_lock = threading.Lock()


class SealedDataError(RuntimeError):
    """Encrypted data cannot be opened: the key is gone, wrong, or the data was changed."""


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode()


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text.encode())


def master_key() -> bytes:
    """Return the configured master key, or a per-process random key when none is configured."""
    raw = os.getenv("BIONUCLEI_DATA_KEY", "").strip()
    if raw:
        from bionuclei.storage import _decode_key

        return _decode_key(raw)
    global _process_key
    with _lock:
        if _process_key is None:
            _process_key = AESGCM.generate_key(bit_length=256)
        return _process_key


def master_key_source() -> str:
    """Say where the master key comes from, without revealing it."""
    return "BIONUCLEI_DATA_KEY" if os.getenv("BIONUCLEI_DATA_KEY", "").strip() else "process memory (lost on restart)"


def new_job_key(job_id: str) -> tuple[bytes, str]:
    """Return a fresh job key and its wrapped form for the database."""
    key = AESGCM.generate_key(bit_length=256)
    nonce = os.urandom(_NONCE)
    wrapped = nonce + AESGCM(master_key()).encrypt(nonce, key, b"bionuclei-job-key:" + job_id.encode())
    return key, "v1:" + _b64e(wrapped)


def unwrap_job_key(job_id: str, wrapped: str | None) -> bytes:
    """Recover a job key from the database. Raises SealedDataError when it cannot be opened."""
    if not wrapped or not wrapped.startswith("v1:"):
        raise SealedDataError("This job has no encryption key.")
    blob = _b64d(wrapped[3:])
    try:
        return AESGCM(master_key()).decrypt(blob[:_NONCE], blob[_NONCE:], b"bionuclei-job-key:" + job_id.encode())
    except (InvalidTag, ValueError) as exc:
        raise SealedDataError("The results can no longer be decrypted, for example after a server restart.") from exc


def _aad(job_id: str, name: str) -> bytes:
    return f"bionuclei-result:{job_id}/{name}".encode()


def seal_bytes(key: bytes, job_id: str, name: str, data: bytes) -> bytes:
    """Encrypt data for one named file of one job: magic, nonce, then ciphertext with tag."""
    nonce = os.urandom(_NONCE)
    return FILE_MAGIC + nonce + AESGCM(key).encrypt(nonce, data, _aad(job_id, name))


def open_bytes(key: bytes, job_id: str, name: str, blob: bytes) -> bytes:
    """Decrypt what seal_bytes wrote. Raises SealedDataError on any mismatch or change."""
    if not blob.startswith(FILE_MAGIC):
        raise SealedDataError(f"{name} is not an encrypted BioNuclei result.")
    body = blob[len(FILE_MAGIC):]
    try:
        return AESGCM(key).decrypt(body[:_NONCE], body[_NONCE:], _aad(job_id, name))
    except (InvalidTag, ValueError) as exc:
        raise SealedDataError(f"{name} failed its integrity check.") from exc


def seal_file_in_place(key: bytes, job_id: str, path) -> None:
    """Replace a plaintext file with its encrypted form. The plaintext is overwritten, not kept beside it."""
    data = path.read_bytes()
    tmp = path.with_name(path.name + ".sealing")
    tmp.write_bytes(seal_bytes(key, job_id, path.name, data))
    os.replace(tmp, path)


def seal_name(key: bytes, job_id: str, name: str | None) -> str | None:
    """Encrypt the uploaded file name for the jobs table."""
    if name is None:
        return None
    return NAME_PREFIX + _b64e(seal_bytes(key, job_id, "input_name", name.encode()))


def open_name(key: bytes | None, job_id: str, stored: str | None) -> str | None:
    """Decrypt a stored upload name. Rows written before encryption hold plain text and are returned as is."""
    if stored is None or not stored.startswith(NAME_PREFIX):
        return stored
    if key is None:
        return None
    try:
        return open_bytes(key, job_id, "input_name", _b64d(stored[len(NAME_PREFIX):])).decode()
    except SealedDataError:
        return None
