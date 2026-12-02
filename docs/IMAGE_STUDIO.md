# Image Studio

Image Studio is the browser workspace at `bionuclei-studio.html`. It opens microscopy TIFF files, prepares them for analysis and counts foci and puncta. All processing runs in the browser tab. Images are not uploaded to any server, and the page makes no network requests with image data. The end-to-end browser test checks this on every run.

## What it reads

TIFF, multipage TIFF, ImageJ hyperstacks and OME-TIFF. Pixel types are 8 and 16-bit unsigned integers and 32-bit float. Uncompressed, LZW, Deflate and PackBits files are supported. Files up to 200 MiB and planes up to 50 million pixels are accepted.

Channels, Z planes and time points come from the ImageJ description or the OME-XML. When a file has no such metadata, its pages are treated as Z planes and the page says so. You can reinterpret the page order as channels, Z or time if that guess is wrong.

Pixel size comes from ImageJ calibration, OME `PhysicalSize` or the TIFF resolution tags. Default printing resolutions (72, 96, 150, 300 and 600 dpi) are ignored because they do not describe the microscope.

The page refuses files it cannot read correctly, with a reason. This covers BigTIFF, palette images, 1-bit images, planar configuration 2, truncated files and OME files that keep pixels in another file.

Every file gets a SHA-256 checksum. Every operation records the checksum of its input pixels and output pixels, the parameters, the time and the software version.

## Display and data are separate

Channel colour, minimum, maximum, brightness, contrast, gamma and opacity change only what you see. Brightness and contrast are another view of the minimum and maximum, as in ImageJ: brightness moves the display window and contrast sets its width (50 shows the full range, each step of 12.5 halves or doubles it). They never change pixel values, measurements or exports. The automatic range saturates 0.35% of pixels, as ImageJ does.

## Preprocessing

Each operation creates a new version of the image. Undo returns to the previous version, Redo brings an undone step back, and Reset returns to the file as opened. Compare shows the version before the last operation, each with its own automatic display range, so you can judge the change.

| Operation | What it does |
|---|---|
| Crop | Cuts the same rectangle from every channel, Z plane and time point. Calibration is kept. |
| Crop Z and time | Keeps a range of Z planes and time points, with every channel and the full XY field. Together with the rectangle this crops a 3-D volume. |
| Keep channels | Keeps a subset of channels in the chosen order. |
| Add channel | Adds a channel from another file of the same width and height. |
| Z projection | Maximum, minimum, mean or sum over a Z range, separately for each channel and time point. The result is a 2-D image. |
| Rolling ball | Classic ball opening, as in Sternberg (1983) and ImageJ. Radius 1 to 50 px. |
| Ball erosion | Matches `skimage.restoration.rolling_ball`, which is an erosion with the ball. |
| Square opening | Grey opening with a square window, matching `scipy.ndimage.grey_opening` with reflected edges. |
| Local mean background | Subtracts the image blurred with a wide Gaussian (sigma 2 to 200 px), matching `scipy.ndimage.gaussian_filter` with reflected edges. Fast, good for uneven illumination. Sigma must be several times the object radius. |

Background subtraction returns 32-bit float data so negative values are not clipped by accident. You can choose to clip them at zero.

## Image exports

The current image as an ImageJ TIFF, the visible channels as one TIFF, each channel as its own TIFF, the composite view as PNG, and a figure PNG. The figure PNG scales every image pixel to a clean block at 1x, 2x or 4x with no smoothing and adds a white scale bar of 1, 2 or 5 x 10^k µm, picked from the pixel size. Files without a pixel size get no scale bar and the page says so. PNG files are renderings for figures, not data for measurement.

## Foci and puncta

Detection runs in 2-D on the plane shown in the viewer. For a Z stack, make a maximum projection first or choose a plane. 3-D spot detection is not available.

### Methods

| Method | Filter | Use it for |
|---|---|---|
| Laplacian of Gaussian | Scale-normalised, −σ² ∇²G, σ = diameter / (2√2) | Round, diffraction-limited spots such as smFISH, DNA damage foci or uptake puncta |
| Difference of Gaussians | G(σ) − G(1.6σ) | The same spots, as a faster approximation |
| Threshold | Gaussian smoothing, then connected components | Larger, well separated puncta on a clean background. Touching spots merge. |

The detection threshold is the median of the filter response plus the sensitivity times its robust spread, 1.4826 × MAD. A lower sensitivity finds more and dimmer spots. Spots closer than the minimum distance are counted once, keeping the stronger one.

### Measurements per spot

| Column | Definition |
|---|---|
| `x`, `y` | Intensity-weighted centroid in a round window of radius 2σ + 1 px, after local background subtraction |
| `x_um`, `y_um` | The same in µm when the pixel size is known |
| `area_px`, `area_um2` | Pixels at or above half the background-corrected peak, connected to the peak, within 3σ. For the threshold method, the area of the connected component. |
| `equivalent_diameter_px`, `equivalent_diameter_um` | Diameter of a circle with the same area |
| `mean_intensity`, `max_intensity`, `integrated_intensity` | Raw intensities over the spot area |
| `local_background` | Median of a ring around the spot |
| `integrated_intensity_bg_corrected` | Integrated intensity minus local background per pixel, negative values clipped at zero |
| `signal_to_noise` | Background-corrected peak divided by the standard deviation of the ring |
| `eccentricity` | From the intensity-weighted second moments. 0 is round. |
| `nucleus_id` | The nucleus that contains the spot centre, empty if none |
| `source` | `detected` or `manual` |

A detected spot is a local intensity peak. It is not assumed to be one molecule or one particle.

### Nuclei

Per-nucleus counts need nuclei. There are two sources.

1. Load a label or mask TIFF, for example `segmentation_mask.tif` from the Lab. A label image is used as it is. A binary mask is split into connected objects.
2. A simple threshold of a nuclear channel. This is an Otsu threshold with holes filled and small objects removed. It is not the trained segmentation model, and touching nuclei stay merged.

The per-nucleus table gives area, spot count, density, mean spot intensity and summed background-corrected spot intensity.

### Manual review

Turn on review and click the image. A click on empty image adds a spot, measured with the same settings. A click on a spot removes it. Every change is listed with its position and time in the results JSON.

### Exports

Spots CSV, per-nucleus CSV, an annotated PNG and a JSON file with the image checksum, plane, parameters, nucleus source, manual edits, summary and limitations. Exports are refused if the image or plane changed after detection.

## Validation

Accuracy on real data has not been measured. The numbers below come from synthetic images with known spot positions. They show that the detector behaves as designed. They are not evidence of accuracy on microscopy data.

Synthetic images are 256 × 256 px with Gaussian spots, Poisson shot noise and Gaussian read noise. A detection counts as correct within 2 px of a true spot, matched one to one. Values are means over seeds 1 to 5. The full record is in `docs/validation/foci_synthetic.json` and is rebuilt with `node tests/js/write_foci_validation.mjs`.

| Scenario | Peak to noise | Precision | Recall | F1 | Count error per seed | Localisation RMSE |
|---|---|---|---|---|---|---|
| Well separated, bright | 34.3 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.07 px |
| Low intensity | 10.3 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.17 px |
| Very dim | 5.1 | 0.978 | 1.000 | 0.989 | 0, 0, 3, 3, 3 | 0.29 px |
| High background with a gradient | 7.9 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.23 px |
| Touching pairs 3 px apart | 34.3 | 1.000 | 0.910 | 0.953 | −6, −9, −5, −6, −10 | 0.83 px |
| Mixed sizes, σ 0.8 to 2.0 px | 34.3 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.11 px |
| DoG, well separated | 34.3 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.07 px |
| Threshold method, large puncta | 51.4 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.08 px |

Touching pairs are the main failure. Spots 3 px apart with a 3.5 px diameter merge into one about one time in ten, so counts come out low in crowded regions. Use manual review there.

Detection on a 256 × 256 image takes 40 to 70 ms on the test machine (Node 22, one thread). The browser test also runs the full workflow on a synthetic two-channel image and checks that per-nucleus counts equal the known answer.

## Filter cross-checks

The image filters are checked against scipy and scikit-image in `tests/test_studio_reference.py`: Gaussian filter and Laplacian of Gaussian at σ 0.8, 1.5 and 3, connected components, Otsu threshold, ball erosion, rolling-ball opening, square opening and every projection.

## Limitations

- 2-D detection only. No 3-D spot detection, no tracking over time.
- No deconvolution and no chromatic shift correction between channels.
- The simple threshold mask does not split touching nuclei.
- Accuracy on real microscopy data is not yet measured. A validation set with hand-annotated spots is needed for that.
- Large images are processed on the main thread, so the page pauses during long operations.

## Privacy

Image Studio reads files with the browser File API and keeps pixels in memory in the tab. Closing the tab discards them. Nothing is sent to a server. Results leave the device only when you download them.
