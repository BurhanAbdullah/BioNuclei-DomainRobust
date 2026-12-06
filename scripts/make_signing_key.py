#!/usr/bin/env python3
"""Generate the Ed25519 key that signs result bundles. Run once, locally.

Prints:
  BIONUCLEI_SIGNING_KEY  -> server environment (Render) and your password manager only
  public key             -> commit to docs/keys/bionuclei-results.pub and publish on the site

Nothing is written to disk. Never commit the private key.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from bionuclei.signing import generate_keypair, key_id

if __name__ == "__main__":
    private, public = generate_keypair()
    print("# Server (Render > Environment) and password manager only:")
    print(f"BIONUCLEI_SIGNING_KEY={private}")
    print("\n# Public key, safe to publish (docs/keys/bionuclei-results.pub):")
    print(public)
    print(f"# key id: {key_id(public)}")
