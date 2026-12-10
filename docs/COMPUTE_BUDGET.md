# Compute budget

Every compute-heavy step, measured on CPU. A number appears here only after it was measured. Reference laptop for planning: 8 cores, 16 GB RAM, no GPU.

## Measurements

| Step | Input | Wall clock | Peak memory | Threads | Machine | Date |
|---|---|---|---|---|---|---|
| Install, default `pip install -e .` | clean venv, Python 3.13 | 134 s | | | Linux, 2 cores, 7 GB, datacenter network | 6 Dec 2026 |
| Install, CPU PyTorch index then `pip install -e .` | clean venv | 21 s | | | same | 6 Dec 2026 |
| `bionuclei predict`, 2-D | 256 x 256 uint16 synthetic, 22 nuclei found | 6 to 7 s including start-up | | default PyTorch threads | same | 6 Dec 2026 |
| Server worker, tiled 2-D inference and reports | 512 x 512 uint16 fixture | passes | under 470 MiB cgroup peak on main | 1 CPU | GitHub Actions, Docker, `--cpus=1` | CI on every change |
| Studio operations | 512² to 2048² | see `STATUS.md` performance table | | 1 (Node) | test machine | Studio stack |
| Studio organelles, 2-D, per module | 512 × 512 synthetic network | 0.3 to 0.9 s | 100 to 183 MiB (whole Node process) | 1 (Node 22) | Linux, 2-core Xeon | 10 Dec 2026 |
| Studio organelles, 3-D, per module | 256 × 256 × 30 synthetic network | mitochondria 4.6 s, Golgi 3.2 s, cristae 6.7 s, actin and microtubules 12.9 s, ER 18.8 s | 292 to 612 MiB | 1 (Node 22) | same | 10 Dec 2026 |
| Studio lysosome tracking | 2-D 256 × 256 × 50 frames, 60 tracks; 3-D 128 × 128 × 20 × 20 frames, 18 tracks | 2.3 s; 7.8 s | 172 MiB; 263 MiB | 1 (Node 22) | same | 10 Dec 2026 |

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
- Any 3-D model step (M4). The Studio's classical 3-D organelle steps are measured above.
- Training minutes per epoch (no training run in this programme so far).
