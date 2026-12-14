# Image library: sources and licences

Every microscopy image on the site is listed here with its source, licence and any change made for display. No image on the site is generated or simulated unless its caption says so. Machine-readable list: `library.json`.

## BBBC039 (homepage viewer, Results page)

- Files: `../showcase/showcase_raw.webp`, `showcase_truth.webp`, `showcase_prediction.webp`, `sample_bbbc039.tif`.
- Source: Broad Bioimage Benchmark Collection, BBBC039, https://bbbc.broadinstitute.org/BBBC039. U2OS cells, Hoechst stain.
- Licence: CC0 1.0 (public domain).
- The prediction outlines are BioNuclei output on the held-out test image IXMtest_K05_s9, chosen because its score is closest to the test-split median. See `../showcase/showcase.json`.

## BBBC038 (Datasets, Results and BBBC038 pages)

- Files: `bbbc038-*.webp`, six images from the stage 1 test set.
- Source: Broad Bioimage Benchmark Collection, BBBC038v1, https://bbbc.broadinstitute.org/BBBC038. Caicedo et al., Nature Methods 16, 1247 to 1253 (2019).
- Licence: CC0 1.0. The page states: "To the extent possible under law, the various contributors of the imagesets have waived all copyright and related or neighboring rights to BBBC038v1."
- Display changes: a square centre crop resized to 480 px. Greyscale fluorescence images also get a percentile contrast stretch (0.5 to 99.8) so dim images are visible. The originals are unchanged in the dataset. Each source file's SHA-256 is in `library.json`.
- Descriptions say only what is visible. BBBC038 records stains per project group, not per image, so no stain is named for any single image.

## Banners and product tiles (`../banners/`)

- `hero-fluorescence.webp`: the BBBC039 test image (`showcase_raw.webp`) and BBBC038 `0a849e0eb1` and `550450e4bf`, side by side. `strip.webp`: BBBC039 plus all six BBBC038 images in one row.
- Display changes: fluorescence images get the same percentile stretch, then a blue pseudo-colour look-up table (a standard microscopy display; pixel values are not changed in any dataset). The two stained tissue images keep their original colour. Images are resized to a common height.
- `tile-analyses.webp`: BBBC038 `0a849e0eb1`, same processing, 4:3 crop. `tile-results.webp`: `showcase_prediction.webp`, 4:3 crop.
- `tile-studio.webp` and `tile-lab.webp`: crops of the how-it-works recording posters, which are screenshots of real BioNuclei sessions on the BBBC039 sample image.
- Licence: CC0 1.0, as for the source images. Recording posters are BioNuclei's own screenshots.

## Checked and not used

- BBBC021 (MCF7, DAPI, actin, tubulin): the page states the images are copyright AstraZeneca and names no open licence. Not used.
