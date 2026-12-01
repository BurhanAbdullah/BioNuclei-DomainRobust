# Testing strategy

## Layers

| Layer | Tool | Location | What it proves |
|---|---|---|---|
| Python unit and service tests | pytest | `tests/*.py` | Server, segmentation, reports, storage. Baseline 243 passed. |
| JavaScript unit tests | `node --test` | `tests/js/*.test.mjs` | Image Studio modules on synthetic fixtures with known answers. |
| Cross-validation | pytest calling Node | `tests/test_studio_reference.py` | Browser algorithms match scikit-image and SciPy on the same arrays. |
| Scientific validation | Node and pytest | `tests/js/foci.validation.test.mjs` | Spot detection precision, recall, F1 and counting error on synthetic images with known spot positions. |
| Browser end to end | Playwright (Python) | `tests/browser/` | Upload, preprocess, detect, export in a real Chromium page with no console errors. |

`pytest -q` runs the JavaScript tests too (through `tests/test_studio_js.py`), so the existing CI workflow covers them without a new job.

## Rules

1. Synthetic fixtures are generated in code with fixed seeds and are labelled synthetic in test names and reports.
2. Reference values come from scikit-image or SciPy, never from the code under test.
3. Metrics are only reported where ground truth exists. No metric is reported for user images.
4. A test is never weakened to pass. When behaviour changes on purpose, the test and the reason change together.
5. Every result in `STATUS.md` names the commit it was measured on.

## Commands

```
pytest -q                      # everything, including JS through Node
node --test tests/js           # JavaScript only
pytest -q tests/browser        # browser tests (needs Playwright and Chromium)
```
