# Working rules for this repository

These rules apply to every session and every contributor, human or AI. They come from the maintainer's brief (December 2026).

## Hard rules

1. Evidence before claims. Every feature carries one status: Experimental, Tested or Validated. Foci counting, chromatin and morphology are validated on synthetic data only, so they stay Experimental until real annotated data exists. Learned 3-D and tracking work stays Experimental until its evidence is retained. No text in the product, docs or site may overstate this. No clinical claims. Keep the scientific boundary text. Report negative results. Never reuse 2-D numbers for 3-D. Do not use the words "best", "state of the art" or "world-class" unless a retained benchmark supports the exact claim.
2. The frozen 2-D model, checkpoints, evaluation protocol, retained evidence and E1 to E7 results are read-only. Do not edit numbers on the Results page. New science goes in new directories (`src/bionuclei/three_d/`, `configs/3d/`, `docs/validation/3d/`, `results/3d/`) as experiments E8 onward.
3. Feature branches and small pull requests. Never force-push, never rewrite history, never push to main directly. Run the full test suite (pytest, which includes the Node and browser tests) before each PR. Never remove or loosen an existing test.
4. Never invent benchmarks, customers, users, prices, certifications, results, endorsements or legal text. Decisions that belong to the maintainer (licence, pricing, legal wording, money, ownership) go in `docs/DECISIONS_NEEDED.md` with options and a recommendation.
5. No telemetry that sends image data anywhere. Any analytics must be opt-in and carry no image content or file names.
6. CPU only. No feature, test, CI job, hosting plan or release step may require a GPU. Record wall-clock time, peak memory and threads for compute-heavy steps in `docs/COMPUTE_BUDGET.md`. Never claim a training run that did not finish here or whose logs the maintainer did not supply. Stop and ask before anything that costs money.
7. Check the licence of every dataset, library, model and font before use and record it in `docs/LICENSES_AND_THIRD_PARTY.md`. Prefer optional dependencies over vendoring.
8. Do not add institutional names, logos or emails for IISc or IIT Hyderabad. Ownership, authorship and IP questions go in `docs/DECISIONS_NEEDED.md`.
9. Honesty over ambition. What cannot be done safely, cheaply or truthfully goes in `docs/LIMITATIONS.md`.

## Milestones

| Milestone | Scope |
|---|---|
| M0 | Audit: `docs/COMMERCIAL_READINESS.md`, `docs/3D_PLAN.md`, `docs/EXCELLENCE_SCORECARD.md`, STATUS.md matched to reality |
| M1 | Security and trust: threat model, headers, upload limits, encryption at rest, abuse control, logging, supply chain, SECURITY.md, trust pages |
| M1b | Protecting the project honestly: IP strategy, server-side premium logic, result signing, brand rules |
| M2 | Easy to install and use: packaging, `bionuclei doctor`, `demo`, `predict`, Studio usability, Web Workers, CPU performance |
| M3 | 2-D science gaps: foci validation plan, perinuclear ring, merge errors, uncertainty, fair comparison, model card, paper readiness |
| M4 | 3-D on CPU (E8 to E10): data scripts, baselines, a small CPU-trainable model, robustness, `predict3d` |
| M5 | Interoperability: CTC, OME-TIFF, OME-Zarr, napari, Fiji, optional tracking |
| M6 | Community, docs, hosting costs and release readiness |

## Practical notes

- The site is static, served by GitHub Pages from `docs/`. Asset URLs are fingerprinted by `scripts/stamp_assets.py`. Run it after changing any file in `docs/assets/`.
- `pytest -q` runs the Python tests, the Node tests (through `tests/test_studio_js.py`) and, when Playwright and Chrome are present, the browser tests.
- The analysis server is FastAPI in `webapp/`, deployed on Render from `render.yaml`. Merging to main redeploys it.
- The released checkpoint is `checkpoint-bbbc039-v1`, SHA-256 `7209a6990514380804210292ac208b0f3b0b0a054338a145e1916044762d7c92`.
