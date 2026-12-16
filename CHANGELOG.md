# Changelog

Notable changes to the website, Image Studio and the Lab. Science results are recorded in `docs/` and `results/`, not here.

## Unreleased

### Website, videos and the Studio 2.0 assistant (16 December 2026)

Assistant (runtime 0.2.0):

- Understands everyday wording. "How many nuclei are in this image?", "find all nuclei" and "segmentation" used to return only the help text.
- "Which model made this?" and "Summarise the results" now give a summary with sources. They used to be empty or partial.
- A ground-truth label image can be added to score the model. The panel asked for one but had no place for it.
- Reports whether the brightest pixel is at the top of the file's range.
- Says which Studio tool to use for work it cannot do.
- A plan is cleared when the image or plane changes, and outlines are never drawn on another image.
- Cancel button, example requests, and instructions shown before the runtime is connected. The panel closes on Disconnect.
- Tells a blocked browser permission apart from a runtime that is not running.

Fixed:

- Default print resolutions (72, 96, 150, 300 and 600 dpi) are no longer read as a pixel size by the engine and the Lab. The public sample was reported as 352.8 µm per pixel. Image Studio already ignored them.
- Studio: Segment stayed disabled in Classical mode if the trained-model check failed after you had switched back.
- Studio: Fit needs no scrollbar below 1200 pixels, the top bar no longer overlaps near 1000 pixels, and the scale bar no longer covers the Z slider.
- Lab: the heading and text of the progress box no longer overlap.
- Lab: "Open ImageJ.JS here" was blocked by the page's security policy.
- People page: the contributors list never loaded. It now links to GitHub's record.
- Community page: the join request contained literal "\n" characters.
- Sitemap: removed a missing page and added the Studio, Lab and other pages.

New and updated:

- Guide to the Studio 2.0 assistant, with a 64-second video.
- New recordings of Image Studio and the Lab. The install video shows the current address.
- Formats, Analyses, Overview, How to use and Research and software pages describe what is available now, including OME-TIFF stacks in the Studio.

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
