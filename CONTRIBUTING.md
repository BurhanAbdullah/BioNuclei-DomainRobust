# Contributing to BioNuclei

Thank you for helping. This file says how to set up, what every change must pass, and the rules that keep the science honest.

## Set up

```bash
python -m venv .venv && . .venv/bin/activate     # Windows: .venv\Scripts\activate
make install-dev                                 # or the commands inside the Makefile
make test
```

No GPU is needed for anything in this repository.

## Every pull request

- One topic per pull request, on a feature branch. No force pushes to shared branches.
- `make test` passes: ruff, the Python tests, the Node tests and, where Chrome is installed, the browser tests.
- Never delete or loosen an existing test. If behaviour changes on purpose, change the test and say why in the pull request.
- New modules have docstrings (ruff enforces this for modules listed in `pyproject.toml`).
- The description has three lines: what changed, how it was tested, what it does not prove yet.
- After editing anything in `docs/assets/`, run `make stamp` so browsers load the new files.

## Science rules

- Every number in docs, the site or a paper must come from code and a retained artifact. No hand-typed results.
- The frozen 2-D model, protocol and E1 to E7 results are read-only. New experiments are E8 onward in new folders.
- Features validated only on synthetic data are labelled Experimental.
- No clinical claims. No "best" or "state of the art" without a retained benchmark that supports it.
- Report negative results.

## Data and privacy

- Never commit images that identify a person, or any data you do not have the right to share.
- Never add telemetry that sends image data or file names anywhere.

## Licences

Contributions are under the MIT licence of this repository. Before adding a dataset, library, model or font, check its licence and record it in `docs/LICENSES_AND_THIRD_PARTY.md`.

## Security problems

Do not open a public issue. Follow `SECURITY.md`.
