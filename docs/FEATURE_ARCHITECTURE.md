# Feature architecture: Image Studio

Image Studio is a new workspace in the BioNuclei Lab for inspecting, preprocessing and quantifying fluorescence images. It sits beside the existing server-side nuclear segmentation and reuses its look, navigation and file checks.

## Where work runs

| Capability | Runs in | Reason |
|---|---|---|
| Import, metadata, checksums | Browser | Fast, and the image never leaves the device. |
| Preprocessing (split, merge, display, crop, background, projections) | Browser | Per-pixel work on one image fits in browser memory and would compete with segmentation on the 512 MiB server. |
| Foci and puncta detection and measurement | Browser | Classical filters, exact and testable, no upload needed. |
| Nuclear segmentation (Boundary U-Net) | Analysis server | Needs PyTorch and the released checkpoint. Already built. |
| Assigning puncta to nuclei | Browser | Uses a nuclear mask from the server result (`segmentation_mask.tif`) or a browser threshold mask. |

Images are sent to the server only when the user presses **Analyze image** in the Lab, as today.

## Modules

All new code is native ES modules in `docs/assets/studio/`. Browsers load them with `<script type="module">` and Node 22 imports the same files for tests. No build step.

| Module | Responsibility |
|---|---|
| `tiff.js` | Decode TIFF pages with UTIF.js, read ImageJ and OME-XML descriptions, build a `Stack`. |
| `stack.js` | The image data model, checksums, plane access, validation and size limits. |
| `ops.js` | Non-destructive operations: channel split, crop, Z projections, background subtraction. Each returns a new `Stack` and a history record. |
| `display.js` | Display mapping (min, max, gamma, colour), histograms and composite rendering to RGBA. Never changes pixel data. |
| `foci.js` | Spot detection (LoG, DoG, threshold), local maxima, spot measurements, assignment to nuclei, counting summaries. |
| `labels.js` | Connected-component labelling and region measurements shared by foci and masks. |
| `export.js` | CSV, JSON provenance and TIFF writing for processed images. |
| `history.js` | Processing history records and software version. |
| `tour.js` | One-minute guided tour, opened only on request. Visits visible areas, offers the sample when no image is open, Escape closes. |
| `session.js` | Save and reopen a whole session. The file holds steps, display settings and the source SHA-256, never pixels. Reopening replays every step and checks it against the saved pixel digest. |
| `tasks.js`, `worker.js`, `offload.js` | Heavy operations (background, spot detection, classical segmentation) run in a Web Worker with a Cancel button. Same code inline where workers are missing. |

Third-party code is kept locally in `docs/assets/vendor/`: UTIF.js 3.1.0 and pako 1.0.11 inflate (both MIT).

## Data contract: `Stack`

```
Stack {
  width, height                  integer pixels
  sizeZ, sizeC, sizeT            integer, at least 1
  dtype                          "uint8" | "uint16" | "float32"
  planes                         TypedArray[], index = (t * sizeZ + z) * sizeC + c, length width*height each
  calibration { x, y, z, unit }  pixel and Z spacing, null when unknown
  channels [{ name, color }]     names from metadata or "Channel n"
  source { name, bytes, sha256 } original file, never modified
  axes                           e.g. "TZCYX" as read from the file
  description                    raw ImageJ or OME text, kept for provenance
  history [HistoryRecord]
}

HistoryRecord {
  operation, parameters, input_id, output_id, timestamp, software, notes
}
```

`input_id` and `output_id` are SHA-256 digests of the pixel planes, so any output can be traced to its input and parameters.

## Operation contracts

| Operation | Input | Output | Parameters and validation | Errors |
|---|---|---|---|---|
| Split channels | Stack with C > 1 | One Stack per channel | none | none |
| Merge channels | Stacks with equal X, Y, Z, T and dtype | Stack with C = sum | channel order | size or type mismatch |
| Crop | Stack | Stack | x, y, width, height inside the image, at least 2 px | out of bounds |
| Z projection | Stack with Z > 1 | Stack with Z = 1 | method max, mean, min or sum, z range inside 0..Z-1 | Z = 1, bad range |
| Background subtraction | Stack | float32 Stack | method rolling ball (radius 1 to 50 px) or opening (window 3 to 201 px), per channel | radius out of range |
| Display mapping | plane | RGBA | min, max, gamma 0.1 to 5, colour | none, display only |
| Foci detection | 2-D plane | spot table | method, sigma, threshold, min distance, min and max size | empty plane |

## Resource limits

Image Studio refuses files over 200 MiB and planes over 50 million pixels with a message that names the limit, and asks the user to crop or project first. Rolling-ball subtraction warns when radius and image size predict more than about 10 seconds.

## Out of scope in this stage

Morphology beyond the server's nuclear measurements, chromatin domains, the 3D viewer and recording are later stages. They are not shown in the interface until they work. See `STATUS.md`.
