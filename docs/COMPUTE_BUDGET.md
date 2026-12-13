# Compute budget

Every compute-heavy step, measured on CPU. A number appears here only after it was measured. Reference laptop for planning: 8 cores, 16 GB RAM, no GPU.

## Measurements

| Step | Input | Wall clock | Peak memory | Threads | Machine | Date |
|---|---|---|---|---|---|---|
| Install, default `pip install -e .` | clean venv, Python 3.13 | 134 s | | | Linux, 2 cores, 7 GB, datacenter network | 6 Dec 2026 |
| Install, CPU PyTorch index then `pip install -e .` | clean venv | 21 s | | | same | 6 Dec 2026 |
| `bionuclei predict`, 2-D | 256 x 256 uint16 synthetic, 22 nuclei found | 6 to 7 s including start-up | | default PyTorch threads | same | 6 Dec 2026 |
| Server worker, tiled 2-D inference and reports | 512 x 512 uint16 fixture | passes | under 470 MiB cgroup peak on main | 1 CPU | GitHub Actions, Docker, `--cpus=1` | CI on every change |
| Studio tracking (track.js) | 512 x 512 x 30 time points, 200 moving spots, 209 tracks | 6.2 s | 208 MB RSS (Node process) | 1 (Node) | Linux, 2 cores | 13 Dec 2026 |
| Studio mitochondria (network.js) | 1024 x 1024, 2-D | 1.9 s | 243 MB RSS | 1 (Node) | same | 13 Dec 2026 |
| Studio ER, 3-D | 256 x 256 x 30 | 1.8 s | 255 MB RSS | 1 (Node) | same | 13 Dec 2026 |
| Studio actin with orientation | 512 x 512, 2-D | 0.6 s | 273 MB RSS | 1 (Node) | same | 13 Dec 2026 |
| Studio operations | 512² to 2048² | see `STATUS.md` performance table | | 1 (Node) | test machine | Studio stack |

## Steps to reproduce the install measurement

```bash
python -m venv venv && . venv/bin/activate
python -m pip install --upgrade pip
# optional, CPU-only PyTorch, about 1 GB instead of 5.5 GB on Linux:
python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
python -m pip install -e .
bionuclei predict --input sample.tif --checkpoint bionuclei_bbbc039.pt --output out/
```

## Not yet measured

- Seconds per 2-D image at 1024² and 2048² on the reference laptop.
- Any 3-D step (M4).
- Training minutes per epoch (no training run in this programme so far).
