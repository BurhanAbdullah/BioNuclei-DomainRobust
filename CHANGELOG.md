# Changelog

Notable changes to the website, Image Studio and the Lab. Science results are recorded in `docs/` and `results/`, not here.

## Unreleased

### Image Studio workstation (December 2026)

- Three-part workstation layout: grouped tool rail, dark viewer that stays in view, and tool panels that collapse and resize.
- Viewer: actual size (1:1), overlays on or off, full screen, and a live scale bar when the file records a pixel size in µm.
- Keyboard shortcuts for zoom, fit, Z and time navigation, crop, overlays, compare, full screen and the rail, listed with `?`.
- Top bar: Save session, "Local processing", and a trained-model status that reports only a check the user started.
- Measurements table: sorting, filtering by object or condition, column choice, physical units when calibrated, "Shown rows CSV", and the selected object's row scrolls into view.
- Tracking and an assistant are shown as Planned, with no working controls.
- The Lab's progress and guard scripts now load only on the Lab analyzer page, not on Image Studio.
- Accessibility: tables scroll with the keyboard, and table text is readable in the dark theme.

### Lab

- The Lab reads the ImageJ pixel size from TIFF resolution tags and keeps it on the plane it analyses (#282, #283).
