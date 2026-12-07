# Performance budget

What a user waits for, measured on CPU. Numbers come from `STATUS.md` (Studio, Node 22, one thread) and `docs/COMPUTE_BUDGET.md` (Python). A target is a goal, not a measurement.

## Budget

| Step | Target | Measured | Where it runs |
|---|---|---|---|
| Studio page load (Lighthouse, mobile) | performance score 90 or more | 100 (6 Dec 2026) | Browser |
| Open a 1024 x 1024 16-bit TIFF | under 1 s | not measured separately | Browser main thread |
| Page responds during heavy work | every interaction answered within 1 s | yes: under 1 s while a rolling ball (radius 45) runs on 1536 x 1536 (`tests/browser/test_studio_workers.py`) | Web Worker |
| Rolling ball, radius 25 | under 15 s at 1024² | 2.8 s at 512², 11.6 s at 1024², 46.8 s at 2048² | Web Worker, can be cancelled |
| Local mean background, sigma 50 | under 15 s at 2048² | 0.8 s, 3.8 s, 13.6 s | Web Worker, can be cancelled |
| LoG spot detection | under 2 s at 2048² | 0.26 s, 0.38 s, 1.6 s | Web Worker, can be cancelled |
| Blob detection | under 10 s at 2048² | 1.5 s, 2.4 s, 8.0 s | Web Worker, can be cancelled |
| Adaptive threshold with watershed | under 15 s at 2048² | 0.8 s, 2.6 s, 10.1 s | Web Worker, can be cancelled |
| Classical segmentation | under 5 s at 2048² | 0.3 s, 1.0 s, 4.9 s | Web Worker, can be cancelled |
| 3-D LoG, 512 x 512 x 30 | under 10 s | 3.9 s | Web Worker, can be cancelled |
| 2-D prediction with the trained model, 256 x 256 | under 30 s including start-up | 6 to 7 s (2 cores) | Python CLI or server |
| Install to first result | under 10 minutes | 28 s with CPU PyTorch, 147 s default (datacenter network) | Python |

## How heavy Studio work runs

`docs/assets/studio/tasks.js` lists the heavy operations. `offload.js` runs each one in a fresh module worker (`worker.js`) and shows a Cancel button. Cancel terminates the worker, so the work stops at once and nothing changes. Where workers are not available, the same functions run on the page. Both paths use the same code, and the Node tests check that they give identical output.

Still on the main thread: the background preview while dragging the size control, chromatin analysis, and 3-D rendering (which uses the GPU).

## Not measured yet

Seconds per 2-D image at 1024² and 2048² on an 8-core laptop, and every 3-D model step (M4).
