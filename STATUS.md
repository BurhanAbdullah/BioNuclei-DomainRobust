# Status

Starting commit `c0583a6`. Baseline: 243 Python tests passed, 1 skipped. No JavaScript tests.

Current: 275 Python tests passed, 1 skipped, on branch `feat/image-studio`. That total includes 29 Node tests run through `tests/test_studio_js.py`, 28 reference tests and 2 browser end-to-end tests. No existing test was removed or loosened.

| Feature | Implementation status | Tests executed | Test results | Limitations | Commit SHA |
|---|---|---|---|---|---|
| Image import and data model | Tested | `tests/test_studio_reference.py` (ImageJ hyperstack, OME-TIFF, big-endian, LZW, Deflate, PackBits, RGB, float32, plain multipage, truncated and non-TIFF refusal, round trip through tifffile), `tests/js/studio.test.mjs` | All pass | No BigTIFF, palette, 1-bit or planar configuration 2. 200 MiB file limit. OME files with external pixel data are refused. | `7785a49` |
| Preprocessing | Tested | Reference tests against scipy and scikit-image (ball erosion equals `rolling_ball` at radii 3, 8, 15, opening equals a numpy reference, square opening equals `grey_opening`, projections equal numpy), Node tests for crop, split, merge, reinterpret, display isolation | All pass, maximum absolute difference 0 on integer outputs | No deconvolution, no chromatic shift correction. Runs on the main thread. | `7785a49` |
| Foci and puncta analysis | Tested | `tests/js/foci.test.mjs` (8 synthetic scenarios over 3 seeds with regression floors, pure noise, sensitivity monotonicity, centroid on a noise-free Gaussian, nucleus assignment and counts, minimum distance, matching, simple mask), filter cross-checks against scipy, browser test with known per-nucleus counts | All pass. Synthetic F1 1.000 on 6 of 8 scenarios, 0.989 very dim, 0.953 touching pairs. Browser per-nucleus counts equal the known 3, 4, 5, 6, 7. | 2-D only. Touching spots 3 px apart merge about 1 time in 10. Accuracy on real microscopy data not measured: synthetic only, see `docs/IMAGE_STUDIO.md`. | `7785a49` |
| 3-D spot detection | Not started | | | | |
| Morphology analysis (beyond existing nuclear measurements) | Not started | | | | |
| Chromatin domain analysis | Not started | | | | |
| 3D volume viewer | Not started | | | | |
| 3D animation and recording | Not started | | | | |

## Checks run on this branch

- `python -m pytest -q`: 275 passed, 1 skipped
- `node --import ./tests/js/register.mjs --test tests/js/*.test.mjs`: 29 passed
- Page audit at 1366 and 390 px over 34 pages: Image Studio has no console errors and no sideways scroll on a phone
- Link check over 34 pages: no broken internal links
- Browser: Chrome only (system Chrome through Playwright). Firefox and Safari not tested yet.

## Needed for validation on real data

A set of real images with hand-annotated spot positions, ideally two or more labs and stains, so precision, recall and count error can be reported on microscopy data and not only on synthetic images.
