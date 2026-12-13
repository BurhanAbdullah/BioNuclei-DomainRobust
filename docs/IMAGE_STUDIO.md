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

## Morphology

The Morphology step outlines each nucleus or cell, measures its size and shape, and lets you correct the outlines by hand. The objects then become the nuclei for per-nucleus foci counts.

### Segmentation methods

| Method | What it is | Where it runs |
|---|---|---|
| Classical: threshold and watershed | Gaussian smoothing, Otsu threshold, holes filled, small objects removed, touching objects split by a watershed on the Euclidean distance transform. Not machine learning. Also available in 3-D (26-connected objects in a Z-stack). | In the browser |
| BioNuclei trained nuclei model | The domain-robust U-Net used by the Lab, with its seeded decoder. Trained for fluorescent nuclear stains such as DAPI and Hoechst. | BioNuclei server, CPU |
| Your own label image | Any label TIFF or binary mask of the same size, for example from the Lab, Cellpose, StarDist or ImageJ | In the browser |
| Cellpose, StarDist | Listed so you know they are not available. They need a Python server with those packages, and ideally a GPU. Neither is installed on the BioNuclei server. | Not installed |

**Uploads for the trained model.** The trained model runs on the server, so this method sends one plane, the channel and plane chosen, as a 16-bit TIFF. It happens only after you tick the consent box, and the box clears after every run. The page first asks the server whether the model is loaded, without sending any image. After the run the page downloads the label image and deletes the job. The server keeps inputs transiently and results for at most 1 hour. Everything else in Image Studio stays in the browser.

### Measurements per object

| Column | Definition |
|---|---|
| `area_px`, `area_um2` | Pixel count, and µm² with calibration |
| `perimeter_px`, `perimeter_um` | Boundary length as `skimage.measure.perimeter` with 4-connectivity |
| `equivalent_diameter_px`, `_um` | Diameter of a circle with the same area |
| `major_axis_length_px`, `minor_axis_length_px` | Axes of the ellipse with the same second moments |
| `aspect_ratio` | Major axis divided by minor axis. 1 is round. |
| `eccentricity` | Of that ellipse. 0 is a circle. |
| `orientation_deg` | Angle of the major axis from the image x axis, counter-clockwise with y pointing up |
| `circularity` | 4π area / perimeter². 1 for a perfect circle. A digital disc of radius 20 px scores about 0.91. |
| `compactness` | perimeter² / (4π area), the inverse of circularity |
| `solidity` | Area divided by convex hull area |
| `extent` | Area divided by bounding box area |
| `shape_irregularity` | Perimeter divided by convex hull perimeter, minus 1. 0 for a convex outline. |
| `touching_neighbours`, `neighbour_ids` | Other objects sharing a boundary (8-connected) |
| `nearest_neighbour_distance_px`, `_um` | Centroid distance to the closest other object |
| `mean_`, `integrated_`, `max_`, `std_` per channel | Intensity inside the object in every channel |
| 3-D: `volume_voxels`, `volume_um3`, `equivalent_sphere_diameter_um` | Voxel count and calibrated volume |
| 3-D: `surface_area_faces_um2`, `sphericity_from_faces` | Exposed voxel faces. This overestimates a smooth surface by up to about 50%, so sphericity from it reads low. |

Area, centroid, perimeter, axis lengths, eccentricity, extent and equivalent diameter equal scikit-image `regionprops` on a test set of ellipses at several angles, a rectangle, a lobed blob and a cross. Solidity agrees within 0.005. The distance transform equals `scipy.ndimage.distance_transform_edt`.

### Corrections

Select an object by clicking it or its row in the table. Delete removes it. Merge joins it with the next object you click. Split separates it along the distance transform, and says so when the object has a single centre. Every edit is listed in the settings file and the foci counts follow the edited objects. Editing by hand works on 2-D segmentations.

### Exports

Objects CSV with every measurement, the label image as a 16-bit TIFF with calibration (open it in Fiji or load it back here), and a JSON file with the method, model, parameters, edits, definitions and limitations.

### Checks

- Synthetic image with 7 nuclei, two touching pairs: without splitting the classical method finds 5, with splitting 7, with areas within 12% of the drawn discs. Every nucleus then gets its 2 spots in the foci step.
- The same image through the trained model on the live server, driven by the page itself: 7 nuclei, areas within about 5% of the drawn discs, one 77 KB plane uploaded, job deleted afterwards, 12 to 14 s.
- Speed (Node 22, one thread): classical segmentation 0.3 s at 512 × 512, 1.0 s at 1024 × 1024, 4.9 s at 2048 × 2048 with about 2000 objects. Measuring them takes under 1 s. 3-D on 256 × 256 × 30 takes 0.35 s.

These checks use synthetic images. Accuracy on real tissue or cell images is not measured here.

## Chromatin and DNA domains

The Chromatin step measures how a marker is organised inside each nucleus segmented in the Morphology step. The marker is whatever you stained for: DAPI or Hoechst for DNA, or an antibody such as H3K9me3, HP1, H3K27me3 or H3K4me3. You name it, and the name is kept with the results.

**What a domain means.** A domain is a region where the chosen marker's signal is concentrated. Bright DAPI or H3K9me3 domains are often read as heterochromatin, but intensity alone does not establish that. The interpretation depends on the marker, controls and the experiment, and stays with the researcher. The page says so next to the results.

### Domain rules

| Rule | Definition | When to use it |
|---|---|---|
| Per-nucleus z-score | Pixel above the nucleus mean by more than k standard deviations of that nucleus, after light smoothing | Default. Comparable between nuclei with different total brightness. |
| Per-nucleus Otsu | Otsu threshold inside every nucleus | Always splits a nucleus into bright and dim classes, even at low contrast. Read the concentration index before interpreting the domains. |
| Local contrast | Pixel above its local mean (Gaussian window) by more than k local standard deviations | Small bright domains on a gradient inside the nucleus. On a test nucleus with a gradient of 2400 across it, the z-score rule finds 3 of 5 domains and the local rule all 5. |

Optional watershed splitting separates touching domains. The background, the median of pixels outside all nuclei, is subtracted first by default, so that ratios do not depend on a camera offset. A test checks that adding a constant to the image leaves the concentration index unchanged.

### Measurements per nucleus

| Column | Definition |
|---|---|
| `domain_count`, `domain_density_per_um2` | Connected domains (8-connected) after the minimum area filter, and per µm² of nucleus |
| `domain_area_mean_px`, `domain_area_median_px`, `domain_area_total_px` | Domain size distribution |
| `domain_area_fraction` | Domain pixels divided by nucleus pixels |
| `signal_fraction_in_domains` | Background-corrected signal in domains divided by that in the nucleus |
| `concentration_index` | Mean background-corrected intensity in domains divided by the mean in the nucleus. Equivalently, signal fraction divided by area fraction. 1 means the domains are no brighter than the nucleus on average. Larger means the signal is concentrated in them. It depends on the domain rule and k, so compare it only between images analysed with the same settings. |
| `mean_intensity`, `integrated_intensity`, `max_intensity`, `sd_intensity`, `cv`, `skewness`, `excess_kurtosis`, `p10`, `p50`, `p90` | Intensity distribution in the nucleus, background corrected |
| `glcm_contrast`, `_dissimilarity`, `_homogeneity`, `_energy`, `_correlation`, `_entropy` | Haralick texture at distance 1, averaged over 4 directions, 32 grey levels between the nucleus 1st and 99th percentile. Equal to scikit-image `graycoprops`. |
| `radial_shell_1` to `_5_signal_fraction` | Signal in 5 shells from the edge (shell 1) to the centre, by distance from the edge |
| `peripheral_enrichment` | Signal fraction in the outer shell divided by its area fraction. Above 1 means enrichment at the periphery. |
| `domain_radial_position_mean` | Domain centroid distance from the nucleus centroid divided by the radius of a circle of equal area. 0 is the centre. |
| `domain_nn_distance_mean_px`, `clark_evans_ratio` | Spacing of domain centroids. The Clark-Evans ratio is the mean nearest-neighbour distance divided by 0.5 / sqrt(n / A). Below 1 suggests clustering, about 1 random, above 1 regular spacing. Needs 3 or more domains. Edge effects push it up in small nuclei. |
| `dna_mean_intensity`, `marker_to_dna_ratio` | When a DNA channel is chosen, the marker mean divided by the DNA mean in the same nucleus |

The domains CSV has one row per domain with area, intensity, variance and radial position.

### Comparing groups

Analyse each image, then add it with its condition (for example Control or Treated) and its biological replicate (a separate culture, animal or patient). The comparison table and plot show every condition, and the test between two conditions uses one mean per biological replicate:

- Replicate level: Welch's t-test on the replicate means and Hedges' g. Needs at least 2 replicates per condition, otherwise the page shows the numbers as descriptive only.
- Nucleus level: a Mann-Whitney U test over all nuclei, labelled descriptive only, because nuclei from the same replicate are not independent and its p-value overstates the evidence.
- No correction for multiple measurements is applied, and the page says so.

The plot shows nuclei as grey points, replicate means as large coloured points and the nucleus median as a line. The comparison can be saved as JSON and loaded later to add more images, and exported as one CSV with condition and replicate columns, or as a summary CSV with the test results. The page warns when an image is added with different settings from the first one.

The t-test, Mann-Whitney test, incomplete beta function and Hedges' g equal scipy in the reference tests.

### Checks and speed

Synthetic nuclei with known structure: five domains are counted with the right area and concentration index, a peripheral ring gives peripheral enrichment above 1.5 and a central domain below 0.9, clustered domains give a Clark-Evans ratio about a third of spread-out ones, and a granular nucleus has a much higher coefficient of variation than a smooth one. In the browser, four images in two conditions with two replicates each give 3 and 7 domains per nucleus as built, and the replicate-level test appears.

Speed (Node 22, one thread): 0.2 s for 100 nuclei at 512 × 512, 1.3 s for 1600 nuclei at 2048 × 2048 with the z-score rule, 4.5 s with the local rule.

Limitations: 2-D, on one plane. Results depend on segmentation and on the domain rule and k. Accuracy on real chromatin images is not measured here.

## Organelles and dynamics

Status: Experimental. Validated on synthetic images and movies only. Code: `assets/studio/track.js`, `assets/studio/network.js`, panel `assets/studio/organelles-ui.js`. Both run in the page's Web Worker and can be cancelled.

Every analysis works on one of three inputs: the plane on screen, a maximum projection over z, or the whole 3-D volume. It runs at one time point or at all of them. Lengths are in micrometres when the file records the pixel size, otherwise in pixels. Time is in seconds when the file records the frame interval (ImageJ `finterval` or OME `TimeIncrement`), or when you type it in, otherwise in frames.

### Lysosomes and vesicles: tracking

1. Spots are found in every time point with the same LoG detector as the Foci step (3-D LoG in volumes).
2. Each spot's size is the number of pixels above half its height over the local background. Its shape is the ratio of its longest to shortest axis from image moments.
3. Spots in consecutive time points are paired so that the summed squared distance is smallest (Hungarian method, solved per group of nearby spots). No pair is longer than the largest step you set.
4. A track that stops and a track that starts close by within the gap limit are joined. The allowed distance grows with the square root of the gap.
5. Per track: speed of every step, mean, median and maximum speed, path length, net displacement, straightness, MSD curve, alpha, diffusion coefficient, motion class, mean size, size variation, size trend and mean elongation.

Motion classes are rules, not biology: directed when alpha is at least 1.4, confined when alpha is at most 0.6, stationary when the net displacement is under one spot diameter, otherwise diffusive-like. Tracks with fewer than five points are not classed.

Exports: tracks CSV, every track point CSV, and a JSON file with the image hash, calibration, settings and summary.

### Mitochondria, ER, Golgi, actin and tubulin: shape

1. Segment: Gaussian smoothing, then Otsu. In 2-D a ridge filter (multi-scale Hessian) can brighten thin tubules first.
2. Skeleton: thinning that removes only simple points, so objects never split and holes never close. Curve ends are kept. End spurs shorter than a set length are removed in two rounds.
3. Graph: endpoints, junctions (touching junction pixels count once), branches with lengths, and loops (branches minus nodes plus connected parts).
4. Per object: area or volume, skeleton length, branches, junctions, loops, holes (2-D), elongation and class. A ring encloses a hole or has a loop with at most one junction. A network has a junction. A rod is elongated (ratio at least 2, or skeleton at least twice the equivalent diameter). Everything else is punctate.
5. Per organelle:
   - Mitochondria: counts and size share per class, fragments per unit skeleton length.
   - ER: sheet core fraction (pixels deeper than half a chosen sheet width, 0.6 µm by default), junctions per unit length, mesh loops, enclosed holes.
   - Golgi: fragment count, size-weighted dispersion from the common centre, largest fragment share.
   - Actin and tubulin: structure-tensor orientation, dominant angle (2-D, degrees counter-clockwise from the x axis as displayed), order parameter, coherency, filament length per area. In 3-D the order parameter is the nematic order of the fibre directions.
6. Over time: the same summary at every time point, plus fission and fusion candidates. A fission candidate is an object that overlaps two or more objects in the next time point. Fusion is the reverse. Check each by eye.

Not measured: mitochondrial cristae, which lie below the resolution of confocal and widefield microscopy. See `LIMITATIONS.md`.

### Checks

- Node tests with known answers: three particles at set speeds give the right µm/s and straightness, a one-frame dropout is bridged, a random walk gives alpha near 1 and D near 0.5, a growing spot has a positive size trend, a particle moving in z is tracked in 3-D. A bar, a plus sign, a donut (2-D and 3-D) and a ladder give the right ends, junctions and loops. Fibres at 0, 30, 90 and 135 degrees give their angle with order above 0.95. Random fibres give order below 0.3. A rod breaking into pieces gives the right fission counts.
- References: Gaussian derivatives and the anisotropic distance transform equal SciPy to 1e-9. The assignment equals SciPy's `linear_sum_assignment`. Skeleton topology (objects, loops, ends) matches scikit-image on five shapes in 2-D and a tube and ring in 3-D.
- Browser: a synthetic movie gives three tracks with speeds in µm/s from the file's calibration, and a synthetic network is classed as one rod, one network and one ring.
- Speed on one thread: tracking 512 x 512 x 30 time points with 200 spots in 6.2 s, mitochondria at 1024 x 1024 in 1.9 s, ER in 3-D at 256 x 256 x 30 in 1.8 s.

## 3-D view, animation and recording

The 3-D step renders a Z-stack as a volume on the graphics card with WebGL 2. It is a ray caster written for Image Studio, with no extra library, so it loads with the page and works offline once the page is cached. A 2-D image cannot be shown in 3-D, and the page says so.

### Rendering

| Mode | What it shows |
|---|---|
| Maximum intensity projection (ray cast) | The brightest voxel along each viewing ray through the volume, per channel. Recomputed from the voxels for every viewpoint, so it is a genuine 3-D rendering, not a rotated 2-D projection. Depth order is not shown. |
| Volume rendering (emission and absorption) | Front-to-back compositing where each voxel emits its channel colour and absorbs in proportion to brightness and channel opacity. Shows depth and occlusion. Opacity is corrected for the sample spacing, so quality settings change smoothness, not brightness. |
| Isosurface | The first point where a channel reaches the chosen level, shaded by the local gradient. |

Each channel has visibility, colour, intensity and opacity. The display range comes from the channel cards. Perspective or orthographic projection, four quality levels (128 to 1024 samples per ray), background colour, axes and a scale bar. The scale bar is drawn only in orthographic projection, where size does not change with depth. The box is drawn in physical proportions from the calibration. When a file has no Z step, voxels are drawn as cubes and the page says so.

Drag to rotate, shift-drag or right-drag to pan, scroll to zoom. Arrow keys rotate and + and - zoom. Presets show the XY, XZ and YZ views. Crop sliders cut the volume along X, Y and Z. A time slider shows other time points.

**Orthogonal slices.** XY, XZ and YZ slices at chosen positions, drawn from the original data at full resolution with true physical proportions.

**Data and memory.** The graphics card receives 8-bit copies of the visible channels, mapped through each channel's display range. The original voxel data are never changed. Up to 4 channels and 64 Mi voxels per channel are uploaded. Larger volumes are downsampled by an integer factor per axis, coarsening the finest axis first and taking the maximum of each block so small bright structures survive. The page states the factors. If the graphics card runs out of memory or resets, the page says so and asks for a crop.

**Correctness.** In the browser test, a random 64 × 48 × 20 volume rendered as an orthographic maximum projection equals the CPU maximum projection on every pixel, viewed both down Z and from the side along X.

### Animation

- Rotation about Y (turntable), X (tumble) or Z (spin in the image plane) at a chosen speed.
- Z sweep: a slab of chosen thickness moves through the stack.
- Time series playback when the file has time points.
- Keyframes: each stores the camera, crop and every channel's visibility, intensity and opacity. Playing moves smoothly between them, so zooms, turns, crops and channel fades combine. A channel switched off between keyframes fades out through its opacity.

### Recording

| Output | Notes |
|---|---|
| Video | The formats this browser can record, offered from MP4 (H.264), WebM (VP9), WebM (VP8). Chrome and Edge record all of them. Firefox records WebM. Safari records MP4. Pause and resume work. |
| GIF | Up to 480 px wide, 15 frames per second, 256 colours, at most 600 frames. For short previews. |
| Screenshot | PNG at 1x, 2x or 4x the view size, with axes and scale bar. |

Recording captures the view with its axes and scale bar at the size shown or at 1280 × 720 or 1920 × 1080. By default it stops when an animation ends. Every recording has a JSON file with the image and its checksum, voxel size, downsampling, render mode and the note that it is ray cast from the voxels, projection, camera, crop, each channel's colour, display range, intensity and opacity, the animations that ran during the recording with their start times, keyframes, format, frame rate, size, duration and file size. The camera, crop and keyframes can also be saved and loaded on their own.

Checks: recorded MP4 and WebM files decode with ffprobe as H.264 and VP9 at 1280 × 720. GIFs written by the encoder decode to exactly the same pixels in Pillow, including frames that fill the compression dictionary.

**Speed.** On a computer without a graphics card (software rendering in the test machine), a 96 × 80 × 9 volume takes 0.6 to 0.8 s per frame at 925 px wide, so recordings there have few frames. A graphics card is many times faster.

Limitations: no surface meshes for export, no 3-D measurement of distances by clicking, and volumes above 64 Mi voxels per channel are shown downsampled.

## Foci and puncta

Detection runs in 2-D on the plane shown in the viewer, or in 3-D across the whole Z-stack (Laplacian of Gaussian only).

### Methods

| Method | Filter | Use it for |
|---|---|---|
| Laplacian of Gaussian | Scale-normalised, −σ² ∇²G, σ = diameter / (2√2) | Round, diffraction-limited spots such as smFISH, DNA damage foci or uptake puncta |
| Difference of Gaussians | G(σ) − G(1.6σ) | The same spots, as a faster approximation |
| Threshold | Gaussian smoothing, then connected components | Larger puncta on an even background. Touching puncta merge unless split with the watershed. |
| Adaptive threshold | Local z-score: smoothed image minus its local mean, divided by the local standard deviation (Gaussian window, sigma 4 x diameter), then connected components | Puncta on uneven illumination, where shot noise changes across the field |
| Blob | Scale-normalised LoG at 6 diameters between a smallest and largest size, each scale in its own robust noise units, best scale per pixel, weaker peaks inside a stronger spot's radius dropped | Spots of mixed size. Each spot reports its estimated diameter. |
| 3-D LoG | Anisotropic −(σx²Lxx + σy²Lyy + σz²Lzz) over the Z-stack, maxima in a 3 x 3 x 3 neighbourhood | Spots in a Z-stack. Reports z, depth in µm and volume. |

**Watershed splitting.** For the threshold and adaptive methods, touching objects can be split by a marker watershed grown from the local maxima of the response, inside the thresholded mask. It matches `skimage.segmentation.watershed` with markers and mask on more than 99.9% of pixels in the reference test.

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
| `z`, `z_um`, `volume_voxels`, `volume_um3` | 3-D only. Intensity-weighted depth, and the 26-connected voxels at or above half the background-corrected peak |
| `scale_diameter_px` | Blob only. The diameter of the best scale |
| `nucleus_id` | The nucleus that contains the spot centre, empty if none |
| `assignment` | `manual` when you moved the spot to another nucleus |
| `radial_position` | Distance from the nucleus centroid divided by the radius of a circle with the nucleus area. 0 is the centre, about 1 the edge of a round nucleus. |
| `source` | `detected` or `manual` |

A detected spot is a local intensity peak. It is not assumed to be one molecule or one particle.

### Nuclei

Per-nucleus counts need nuclei. The objects from the Morphology step are used automatically once you segment them there. There are two more sources.

1. Load a label or mask TIFF, for example `segmentation_mask.tif` from the Lab. A label image is used as it is. A binary mask is split into connected objects.
2. A simple threshold of a nuclear channel. This is an Otsu threshold with holes filled and small objects removed. It is not the trained segmentation model, and touching nuclei stay merged.

The per-nucleus table gives area, spot count, density, mean spot intensity and summed background-corrected spot intensity.

### Manual review

Choose what a click on the image does. In inspect mode a click selects a spot and shows all its measurements, with buttons to move it to another nucleus or remove it. In edit mode a click on empty image adds a spot, measured with the same settings, and a click on a spot removes it. Every add, remove and reassignment is listed with its position and time in the results JSON. A moved spot keeps its nucleus when counts are recalculated.

In 3-D a solid ring marks a spot centred on the plane shown and a dashed ring one centred on the next plane.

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
| Threshold, touching puncta 6 px apart, no watershed | | 0.993 | 0.592 | 0.742 | −21, −20, −20, −20, −20 | 1.18 px |
| Same, with watershed | | 0.979 | 0.940 | 0.959 | −1, −2, −2, −1, −4 | 1.26 px |
| Adaptive threshold on a steep gradient | | 0.995 | 0.970 | 0.982 | −3, −1, 1, −1, −1 | 0.96 px |
| Global threshold on the same gradient | | 0 | 0 | 0 | −40 on every seed | n/a |
| Blob, spot sigma 0.8 to 3.0 px | | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.07 px |
| Single-scale LoG on the same mixed sizes | | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.23 px |

3-D LoG on a synthetic 64 x 64 x 12 stack with 15 spots finds at least 95% of spots with at least 95% precision and a mean depth error under 0.4 planes (`tests/js/foci.test.mjs`). In the browser test on a synthetic two-nucleus stack, all five spots are found at their exact voxel and the per-nucleus counts are 3 and 2 as built.

Blob detection's estimated diameter correlates with the true spot size (correlation above 0.85 in the test).

Touching pairs are the main failure. Spots 3 px apart with a 3.5 px diameter merge into one about one time in ten, so counts come out low in crowded regions. Use manual review there.

Detection on a 256 × 256 image takes 40 to 70 ms on the test machine (Node 22, one thread). Larger images, measured on random noise, which is the slowest case for the watershed:

| Operation | 512 × 512 | 1024 × 1024 | 2048 × 2048 |
|---|---|---|---|
| LoG detection | 0.26 s | 0.38 s | 1.6 s |
| Blob detection (6 scales) | 1.5 s | 2.4 s | 8.0 s |
| Adaptive threshold with watershed | 0.8 s | 2.6 s | 10.1 s |
| Rolling ball, radius 25 | 2.8 s | 11.6 s | 46.8 s |
| Local mean background, sigma 50 | 0.8 s | 3.8 s | 13.6 s |

3-D LoG takes 0.9 s on 256 × 256 × 20 and 3.9 s on 512 × 512 × 30, with about 120 MiB extra memory. These operations run on the page's main thread, so the page pauses while they work. The browser test also runs the full workflow on a synthetic two-channel image and checks that per-nucleus counts equal the known answer.

## Filter cross-checks

The image filters are checked against scipy and scikit-image in `tests/test_studio_reference.py`: Gaussian filter and Laplacian of Gaussian at σ 0.8, 1.5 and 3, connected components, Otsu threshold, ball erosion, rolling-ball opening, square opening and every projection.

## Limitations

- 3-D detection uses LoG only. Nuclei are a 2-D mask applied at each spot's x and y. No tracking over time.
- No deconvolution and no chromatic shift correction between channels.
- The simple threshold mask does not split touching nuclei.
- Accuracy on real microscopy data is not yet measured. A validation set with hand-annotated spots is needed for that.
- Large images are processed on the main thread, so the page pauses during long operations.

## Privacy

Image Studio reads files with the browser File API and keeps pixels in memory in the tab. Closing the tab discards them. Nothing is sent to a server. Results leave the device only when you download them.
