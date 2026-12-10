# Organelle modules: real-microscopy validation protocol

**Status: protocol only. No real-data validation results are claimed by this document.**

This protocol defines the evidence required before the Image Studio organelle modules can be described as biologically validated. The current implementation is tested on synthetic images with known answers and cross-checked against numerical libraries. Those checks establish implementation consistency for the tested cases; they do not establish accuracy on biological microscopy.

## 1. Scope and intended claims

Evaluate each module separately. A result for one organelle, imaging modality, dimensionality or acquisition domain must not be generalized to another.

| Module | Primary claims to evaluate | Suitable reference material |
|---|---|---|
| Lysosomes | Detection, object-level morphology, track identity, displacement, path length and speed | LAMP1/LysoTracker time-lapse; manually annotated centroids or masks and track identities |
| Mitochondria | Segmentation, object morphology, network/fragment measures, shape class and temporal transitions | TOM20/VDAC or validated mitochondrial dye; masks and object correspondence across frames |
| Mitochondrial events | Candidate fission/fusion and donut formation/opening | Time-lapse with event labels independently reviewed by domain experts |
| Cristae | Ridge detection, count, density, spacing, regularity and orientation | TEM or a resolution-appropriate super-resolution dataset with expert annotations |
| ER | Sheet/tubule classification, junctions, polygons and connectivity | ER marker images with pixel masks and/or expert-labelled structures |
| Golgi | Element detection, compact/fragmented/dispersed state and per-cell measures | GM130 or another documented Golgi marker with cell-level annotations |
| Actin / microtubules | Filament masks, orientation, length, branching, bundling and radial/cortical organization | Phalloidin/LifeAct or tubulin images with annotated filament traces and cell regions |

Do not use conventional confocal images to claim direct cristae resolution unless the acquisition's measured resolution supports it. Do not interpret channel proximity as proof of membrane contact. Do not treat a morphology class or candidate event as a biological mechanism without independent evidence.

## 2. Dataset design and provenance

For every dataset, record:

- Dataset identifier, source URL/accession or institutional source, licence/terms, citation and access date.
- Cell type, organism, treatment/condition, biological replicate, culture/animal identifier and independent experimental unit.
- Marker, staining protocol, microscope, objective/NA, detector, acquisition mode, exposure/laser settings and relevant image-processing history.
- Image dimensions and axes (C, Z, T), pixel size in X/Y, Z spacing, frame interval, bit depth, channel names and any known chromatic registration correction.
- Inclusion/exclusion criteria fixed before running the software; retain a manifest of every included and excluded file with reason.
- Whether the annotations were made on raw data, preprocessed data or a displayed rendering. Ground truth must be tied to the exact source image checksum.

Use multiple biological replicates and, where feasible, multiple acquisition sessions and microscopes. Keep all frames from a movie and all images from one biological replicate in the same data split. Never split adjacent frames or crops from one source movie across train/tuning and test sets. The held-out test set must remain untouched until parameters and analysis rules are frozen.

## 3. Annotation procedure

1. Prepare an annotation guide for each module before annotation. Define what counts as an object, a touching object, a fragment, a branch, a ring, a fission/fusion event and an uncertain structure.
2. Have at least two trained annotators independently annotate a representative subset. Hide software outputs from annotators.
3. Resolve disagreements through an adjudicator; preserve both original annotations, the adjudicated reference and uncertainty flags.
4. Annotate complete movies where tracking is evaluated. Track identifiers must persist across frames; mark entering/leaving field of view, occlusion, ambiguous identity and genuine division/fusion separately.
5. Record annotation software/version, annotator role (coded ID), date, protocol version and adjudication notes.
6. Quantify inter-annotator agreement before using adjudicated labels as the reference. Report agreement rather than silently treating one annotator as ground truth.

Minimum annotation objects: binary masks or polygons for segmentation; centroids and stable IDs for tracking; per-object class labels for morphology; event frame and participating IDs for dynamics; and explicit uncertainty/no-call labels where the image cannot support a decision.

## 4. Evaluation metrics

Report per-image and per-biological-replicate results, then summarize across independent replicates. Include sample counts and confidence intervals. Do not pool all pixels or all objects as if they were independent biological replicates.

| Task | Required metrics |
|---|---|
| Organelle segmentation | Dice, IoU, object-level precision/recall/F1, boundary distance (e.g. Hausdorff-95), split and merge error rates |
| Object detection | Precision, recall, F1, count bias and centroid localization error in calibrated units |
| Lysosome tracking | Track precision/recall, IDF1 (and preferably HOTA), ID switches, track fragmentation, track completeness, centroid error, speed MAE/RMSE and path-length error |
| Mitochondrial shape classes | Per-class precision/recall/F1, macro-F1, confusion matrix and class prevalence; report donut separately |
| Mitochondrial fission/fusion | Event precision/recall/F1, event-time error and participating-object identity accuracy; report candidate events separately from confirmed events |
| Cristae | Count MAE, detection precision/recall, spacing MAE, orientation error and density/fraction error, stratified by modality and resolution |
| ER / Golgi / cytoskeleton | Structure detection/classification metrics plus feature-level bias and agreement (MAE/RMSE and Bland–Altman limits; ICC where assumptions are appropriate) |

For every metric, state matching rules, distance/overlap thresholds, treatment of uncertain annotations, unit, aggregation level and confidence-interval method. Fix these choices before opening the held-out test set. Report failure cases and no-call rates, not only successful examples.

## 5. Parameter tuning and acceptance

- Use a development set to choose thresholds and settings. Record every parameter and software commit.
- Freeze settings before final testing. If a module requires per-image manual tuning, report that workflow and time; do not present it as fully automated.
- Define module-specific acceptance criteria with domain experts before evaluation. Criteria should reflect the intended use and modality; do not reuse one arbitrary Dice/F1 threshold across all modules.
- Report performance by cell type, condition, microscope, signal-to-noise range, dimensionality and image quality. Include confidence intervals and replicate-level variation.
- Any change to algorithms, defaults or thresholds after evaluation requires a new software version and a fresh held-out evaluation or a clearly labelled exploratory analysis.

A module can move beyond **Experimental** only after its intended claims, datasets, annotation quality, independent test results, failure modes and limitations have been reviewed and documented. Passing synthetic tests or matching SciPy/scikit-image primitives is not sufficient.

## 6. Module-specific cautions

### Lysosome tracking
Use the recorded frame interval and calibrated XY/Z spacing. Report 2-D and 3-D separately. Test crossing trajectories, close approaches, complete overlap, occlusion, entry/exit, blinking, variable spot intensity, missed detections and gap closing. Quantify identity swaps and speed/path errors. A track with an ambiguous identity must not be silently treated as correct.

### Mitochondria
Evaluate masks and skeleton topology separately. Test punctate, rod, branched network, fragmented network, swollen/round and ring-like structures across relevant signal-to-noise levels. A 2-D ring/hole classification is not automatically equivalent to a 3-D toroidal structure. Fission/fusion labels require temporal evidence and expert review; overlap-based detections remain candidate events until validated.

### Cristae
Stratify TEM and super-resolution data; do not combine modalities into one headline score. Establish the effective resolution and voxel calibration. Compare annotations and algorithm outputs using the same definition of a crista (line/ridge or sheet/plate) and report structures below resolvable scale as not measurable.

### ER, Golgi and cytoskeleton
Define the biological unit and segmentation region before measurement. Distinguish algorithmic geometric categories from biological states. For example, compact/fragmented/dispersed Golgi labels are operational categories until validated against expert assessment and experimental controls.

## 7. Reproducibility package

Each validation release should include:

- Dataset manifest with licences/citations and source checksums (do not commit restricted images).
- Annotation guide, anonymized annotations, adjudication record and inter-annotator agreement.
- Exact environment, browser, OS, hardware, software commit and module parameters.
- A reproducible command or script that evaluates the frozen outputs against the reference annotations.
- Machine-readable per-image and per-replicate metrics, confidence intervals, plots and failure-case examples.
- A signed-off report stating which claims passed, failed or remain untested.

Keep identifiable or restricted microscopy data out of the public repository. Commit only metadata and derived annotations/results where the dataset licence and consent permit it.

## 8. Current status and next actions

At the time this protocol was added, the organelle modules remain **Experimental**. The repository contains synthetic tests and reference-library comparisons; it does not contain a curated, expert-annotated real-microscopy benchmark sufficient to establish biological accuracy.

Next actions:
1. Select openly licensed, modality-appropriate datasets for lysosome movies, mitochondrial movies, cristae EM/super-resolution, ER, Golgi and cytoskeleton.
2. Confirm dataset terms and publish a provenance manifest before downloading or redistributing any data.
3. Create annotation guides and independently annotate a pilot subset.
4. Implement a reproducible evaluator for the annotation formats selected in the pilot.
5. Run a blinded pilot, inspect errors with domain experts, revise the protocol if needed, then freeze the final test.
6. Update `docs/LIMITATIONS.md`, the Image Studio status text and the validation table only after results support the change.

**No accuracy value, biological validation claim or pass/fail result is supplied here.**
