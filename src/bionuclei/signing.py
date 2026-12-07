"""Ed25519 signatures for result bundles.

A bundle is a directory (or a zip with a ``results/`` folder) of result files. The
signer writes ``signature.json`` next to them. It holds a manifest with the SHA-256 of
every signed file, the signing key's ID, and an Ed25519 signature over the canonical
JSON of that manifest.

Anyone with the published public key can check that the files are exactly the ones the
official BioNuclei server produced. A signature proves origin and integrity. It says
nothing about whether the measurements are scientifically right.

Uses the ``cryptography`` package (Ed25519 from OpenSSL). No cryptography is invented here.
"""
from __future__ import annotations

import base64
import hashlib
import json
import zipfile
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

SIGNATURE_NAME = "signature.json"
FORMAT = "bionuclei-bundle-signature/1"


def _crypto():
    try:
        from cryptography.exceptions import InvalidSignature
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric.ed25519 import (
            Ed25519PrivateKey,
            Ed25519PublicKey,
        )
    except ImportError as exc:  # pragma: no cover - depends on the environment
        raise RuntimeError("Signing needs the 'cryptography' package. Install it with: pip install cryptography") from exc
    return Ed25519PrivateKey, Ed25519PublicKey, serialization, InvalidSignature


def _b64decode(value: str) -> bytes:
    value = value.strip()
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def generate_keypair() -> tuple[str, str]:
    """Return (private key, public key), both as unpadded URL-safe base64 of the raw 32 bytes."""
    Ed25519PrivateKey, _, serialization, _ = _crypto()
    private = Ed25519PrivateKey.generate()
    raw_private = private.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
    raw_public = private.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return _b64encode(raw_private), _b64encode(raw_public)


def key_id(public_key_b64: str) -> str:
    """Short fingerprint of a public key: the first 16 hex digits of its SHA-256."""
    return hashlib.sha256(_b64decode(public_key_b64)).hexdigest()[:16]


def public_key_from_private(private_key_b64: str) -> str:
    """Derive the public key that matches a private key."""
    Ed25519PrivateKey, _, serialization, _ = _crypto()
    private = Ed25519PrivateKey.from_private_bytes(_b64decode(private_key_b64))
    return _b64encode(private.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw))


def _canonical(manifest: dict) -> bytes:
    return json.dumps(manifest, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()


def sign_files(directory: Path, names: Iterable[str], private_key_b64: str, *, signer: str = "BioNuclei analysis server") -> Path:
    """Sign the named files that exist in ``directory`` and write ``signature.json`` there."""
    Ed25519PrivateKey, _, _, _ = _crypto()
    directory = Path(directory)
    files = {}
    for name in sorted(set(names)):
        if name == SIGNATURE_NAME or "/" in name or "\\" in name:
            continue
        path = directory / name
        if path.is_file() and not path.is_symlink():
            files[name] = hashlib.sha256(path.read_bytes()).hexdigest()
    if not files:
        raise ValueError("No files to sign")
    public = public_key_from_private(private_key_b64)
    manifest = {
        "format": FORMAT,
        "signer": signer,
        "key_id": key_id(public),
        "signed_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "files": files,
    }
    signature = Ed25519PrivateKey.from_private_bytes(_b64decode(private_key_b64)).sign(_canonical(manifest))
    out = directory / SIGNATURE_NAME
    out.write_text(json.dumps({"manifest": manifest, "signature": _b64encode(signature)}, indent=2, sort_keys=True) + "\n")
    return out


@dataclass
class Verification:
    """Outcome of verify_bundle: valid only when the problem list is empty."""

    valid: bool
    key_id: str | None = None
    signed_at: str | None = None
    files: list[str] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)


def _read_bundle(bundle: Path) -> dict[str, bytes]:
    bundle = Path(bundle)
    if bundle.is_dir():
        root = bundle / "results" if (bundle / "results" / SIGNATURE_NAME).is_file() else bundle
        return {p.name: p.read_bytes() for p in root.iterdir() if p.is_file() and not p.is_symlink()}
    with zipfile.ZipFile(bundle) as zf:
        out = {}
        for info in zf.infolist():
            if info.is_dir():
                continue
            name = info.filename
            folder, _, base = name.rpartition("/")
            if folder in ("", "results") and base:
                out[base] = zf.read(info)
        return out


def verify_bundle(bundle: Path, public_key_b64: str) -> Verification:
    """Check a bundle directory or zip against a public key. Never raises for a bad bundle."""
    _, Ed25519PublicKey, _, InvalidSignature = _crypto()
    try:
        contents = _read_bundle(bundle)
    except (OSError, zipfile.BadZipFile) as exc:
        return Verification(False, problems=[f"Cannot read the bundle: {exc}"])
    if SIGNATURE_NAME not in contents:
        return Verification(False, problems=[f"No {SIGNATURE_NAME} in the bundle. It was not signed."])
    try:
        document = json.loads(contents[SIGNATURE_NAME])
        manifest = document["manifest"]
        signature = _b64decode(document["signature"])
        files = dict(manifest["files"])
    except (ValueError, KeyError, TypeError) as exc:
        return Verification(False, problems=[f"{SIGNATURE_NAME} is malformed: {exc}"])
    result = Verification(False, key_id=manifest.get("key_id"), signed_at=manifest.get("signed_at"), files=sorted(files))
    if manifest.get("format") != FORMAT:
        result.problems.append(f"Unknown signature format {manifest.get('format')!r}.")
    if manifest.get("key_id") != key_id(public_key_b64):
        result.problems.append("The bundle was signed with a different key than the one given.")
    try:
        Ed25519PublicKey.from_public_bytes(_b64decode(public_key_b64)).verify(signature, _canonical(manifest))
    except (InvalidSignature, ValueError):
        result.problems.append("The signature does not match the manifest. The manifest was changed or the key is wrong.")
    for name, digest in files.items():
        if name not in contents:
            result.problems.append(f"{name} is listed in the manifest but missing from the bundle.")
        elif hashlib.sha256(contents[name]).hexdigest() != digest:
            result.problems.append(f"{name} was changed after signing.")
    unsigned = sorted(set(contents) - set(files) - {SIGNATURE_NAME})
    if unsigned:
        result.problems.append("Files present but not covered by the signature: " + ", ".join(unsigned))
    result.valid = not result.problems
    return result
