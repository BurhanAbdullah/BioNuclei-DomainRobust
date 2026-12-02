# Status

Baseline before Image Studio: commit `c0583a6`, 243 Python tests passed, 1 skipped, no JavaScript tests.

Image Studio 0.1 was merged in PR #197 as merge commit `eb1911a` and is live at https://burhanabdullah.github.io/BioNuclei-DomainRobust/bionuclei-studio.html (deployed files checked byte for byte against the merge commit).

The rest of the roadmap is a stack of pull requests, each based on the one before, open for review and not merged:

| PR | Branch | Head | Builds on |
|---|---|---|---|
| #198 Preprocessing | `feat/studio-preprocessing` | `2c1388a` | main `eb1911a` |
| #199 Foci and puncta | `feat/studio-foci-complete` | `be6f3c7` | #198 |
| #200 Morphology | `feat/studio-morphology` | `e243139` | #199 |
| #201 Chromatin | `feat/studio-chromatin` | `8890855` | #200 |
| #202 3-D view and recording | `feat/studio-3d` | see PR | #201 |

Test totals at the top of the stack: `pytest` 299 passed, 1 skipped (`tests/test_mcp_server.py`: the MCP SDK is an optional dependency). That includes 69 Node tests run through `tests/test_studio_js.py`, 43 reference tests against scipy, scikit-image, tifffile and Pillow, and 11 browser tests in Chrome. No existing test was removed or loosened.

## Features

| Feature | Code implemented | Unit tests | Integration tests | Browser verified | Scientific validation | Status |
|---|---|---|---|---|---|---|
| TIFF, ImageJ and OME-TIFF import, XYZCT model, calibration, checksum, provenance | Yes (#197) | Node, reference vs tifffile | Yes | Chrome, owner's Chrome, live site | Not applicable | Tested |
| Channel merge, split, per-channel TIFF export | Yes (#197, #198) | Node | Browser export reopened in tifffile | Chrome | Not applicable | Tested |
| Display: min, max, gamma, brightness, contrast, opacity, histogram, reset, kept apart from data | Yes (#197, #198) | Node (round trip) | Browser (pixels unchanged after display edits) | Chrome | Not applicable | Tested |
| Crop: XY rectangle, Z and time ranges (3-D volume crop), calibration kept | Yes (#197, #198) | Node | Browser (exported pixels equal the source slice) | Chrome | Not applicable | Tested |
| Composite and figure PNG with calibrated scale bar | Yes (#197, #198) | Node (scale bar lengths) | Browser (4x size, scale bar) | Chrome | Not applicable | Tested |
| Background: rolling ball, ball erosion, square opening, local mean (Gaussian), preview, compare | Yes (#197, #198) | Node | Reference: equal to scikit-image and scipy | Chrome, owner's Chrome | Not applicable | Tested |
| Z projections: max, min, mean, sum over a Z range, per channel | Yes (#197) | Node | Reference: equal to numpy | Chrome | Not applicable | Tested |
| History, undo, redo, reset, provenance JSON | Yes (#197, #198) | Node | Browser | Chrome | Not applicable | Tested |
| Foci: LoG, DoG, threshold, adaptive, blob, watershed, 2-D | Yes (#197, #199) | Node, 14 synthetic scenarios | Reference filters and watershed vs scipy and scikit-image | Chrome | Synthetic only, `docs/validation/foci_synthetic.json` | Tested |
| Foci: 3-D LoG | Yes (#199) | Node (synthetic volume) | Reference 3-D filter vs scipy, browser exact voxels | Chrome | Synthetic only | Tested |
| Foci: per-nucleus counts, radial position, inspector, add, remove, reassign, exports | Yes (#197, #199) | Node | Browser (known counts, every export opened) | Chrome | Synthetic only | Tested |
| Real smFISH counting | No real data yet | | | | Pending: needs a real annotated smFISH TIFF | Blocked |
| Morphology: classical segmentation 2-D and 3-D, labelled not machine learning | Yes (#200) | Node | Browser (touching nuclei split) | Chrome | Synthetic only | Tested |
| Morphology: trained BioNuclei U-Net on the server, opt-in upload | Yes (#200) | Simulated server in browser test | Live server driven by the page code: 7 of 7 nuclei, job deleted | Chrome (server simulated), live server through relay | Synthetic only | Tested |
| Morphology: Cellpose, StarDist | Listed as not installed | | | | | Blocked (needs a Python and GPU backend) |
| Shape measurements, neighbours, 3-D volume | Yes (#200) | Node | Reference: equal to scikit-image regionprops and scipy | Chrome | Not applicable | Tested |
| Manual correction: delete, merge, split | Yes (#200) | Node | Browser (foci counts follow edits) | Chrome | Not applicable | Tested |
| Chromatin: domains, concentration index, texture, radial shells, spacing | Yes (#201) | Node, synthetic nuclei | Reference: GLCM equal to scikit-image | Chrome | Synthetic only | Tested |
| Chromatin: group comparison with replicates, save and load | Yes (#201) | Reference: statistics equal to scipy | Browser (2 x 2 design) | Chrome | Not applicable | Tested |
| 3-D view: ray-cast MIP, volume rendering, isosurface, slices, crop | Yes (#202) | Node | GPU MIP equals CPU projection on every pixel | Chrome (software GPU), owner's Chrome (Intel UHD 770, also exact) | Not applicable | Tested |
| Animation: rotation X, Y, Z, Z sweep, time, keyframes | Yes (#202) | Node (interpolation) | Browser | Chrome | Not applicable | Tested |
| Recording: MP4, WebM, GIF, screenshots, details JSON | Yes (#202) | Reference: GIF decodes exactly | MP4 and WebM decoded with ffprobe | Chrome | Not applicable | Tested |
| Firefox and Safari | | | | Not run: Playwright cannot download Firefox or WebKit in this environment | | Blocked |
| Heavy operations in a background worker | No | | | | | Not started |
| Saving and reopening a whole analysis session | Partly: chromatin comparisons and 3-D views save and load | | | | | In progress |

## Performance (Node 22, one thread, test machine)

| Operation | 512² | 1024² | 2048² |
|---|---|---|---|
| LoG detection | 0.26 s | 0.38 s | 1.6 s |
| Blob detection | 1.5 s | 2.4 s | 8.0 s |
| Adaptive threshold with watershed | 0.8 s | 2.6 s | 10.1 s |
| Rolling ball, radius 25 | 2.8 s | 11.6 s | 46.8 s |
| Local mean background, sigma 50 | 0.8 s | 3.8 s | 13.6 s |
| Classical segmentation | 0.3 s | 1.0 s | 4.9 s |
| Chromatin, z-score rule | 0.2 s | 0.5 s | 1.3 s |

3-D LoG: 3.9 s at 512 × 512 × 30. 3-D rendering: 0.3 to 0.5 ms per frame on an Intel UHD 770, 0.6 to 0.8 s per frame with software rendering.

## Needed from outside this repository

- Real smFISH and immunofluorescence chromatin TIFFs with hand annotations, to validate counting and domain analysis on real data.
- A Python server with Cellpose or StarDist, ideally with a GPU, to offer those models.
- A machine where Playwright can install Firefox and WebKit, to run the browser tests there.
