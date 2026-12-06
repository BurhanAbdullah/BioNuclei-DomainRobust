# Signed result bundles

The analysis server can sign every result bundle with an Ed25519 key. Anyone can then check that a bundle is exactly what the official server produced.

A valid signature proves origin and that no file changed since signing. It does not prove the measurements are scientifically correct.

## Check a bundle

```bash
bionuclei verify bionuclei-results.zip --public-key docs/keys/bionuclei-results.pub
```

Exit code 0 means valid. Exit code 1 lists every problem: a changed file, a missing file, an extra unsigned file, an edited manifest, or a different key.

## What is signed

`signature.json` holds the SHA-256 of every result file in the bundle, the key ID, the signing time, and the Ed25519 signature over the canonical JSON of that list. The uploaded image is never part of the bundle.

## Turning it on (maintainer)

1. Run `python scripts/make_signing_key.py` on your own computer. It prints the private and public key and writes nothing to disk.
2. Put `BIONUCLEI_SIGNING_KEY` in the Render environment and in your password manager. Never commit it.
3. Commit the public key as `docs/keys/bionuclei-results.pub` so users can find it.

Until step 2 is done, bundles are produced unsigned, as before.

## Rotating the key

Generate a new pair, replace the Render variable, and add the new public key next to the old one with the date of the change. Keep old public keys so older bundles stay verifiable.
