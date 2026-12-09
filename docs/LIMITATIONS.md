# Limitations

This file lists what BioNuclei cannot do, or cannot yet claim. It is updated with every milestone.

## Science

- The 2-D model is trained on BBBC039 and evaluated under the E1 to E7 protocol. Results outside those domains are not known.
- Foci counting, chromatin analysis and Studio morphology are validated on synthetic images only. They are labelled Experimental.
- No learned 3-D model exists. The Studio's 3-D segmentation is a classical threshold method.
- BioNuclei is for research use only. It is not a medical device and must not be used for clinical diagnosis.

## Compute

- Everything runs on CPU. Large images are tiled, so memory stays bounded but time grows with image size.
- The hosted analysis server is a small CPU instance. It runs two analyses at a time and refuses images that would decode to more than 512 MiB.
- Training a new model is not part of the hosted service. Any training run that cannot finish overnight on an 8-core, 16 GB laptop is marked "needs outside compute" here before it is attempted.

## Browsers

- Browser tests run in Chrome only. Firefox and Safari are not tested in CI because Playwright cannot install them in the build environment.
- Some Studio operations (rolling ball at 2048 pixels) take tens of seconds and block the page until they move to Web Workers (M2).

## Installation

- `pip install -e .` on Linux pulls the default PyTorch wheel, which includes CUDA libraries and is several gigabytes. The CPU-only wheel is much smaller. The install guide gives the CPU index URL.
- The package is not yet on PyPI.

## Platforms

- Python 3.10 works, but cannot get the patched `filelock` (4.3.0 and later need Python 3.11). Use Python 3.11 or newer where you can.
- On Windows, the local server's key file is protected by the access rules of your user folder, not by POSIX `0600` permissions.
