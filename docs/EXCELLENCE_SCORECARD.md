# Excellence scorecard

Measurable gates. A gate is "met" only with a recorded measurement. Values without a measurement say "not measured". First filled on 6 December 2026 at main `a06fa44`.

| Gate | Target | Current value | Measured how | Met |
|---|---|---|---|---|
| Install to first result on a clean machine | under 10 minutes | 147 s (install 134 s, first prediction 7 s) with the default `pip install -e .`. 28 s with the CPU-only PyTorch index (install 21 s, prediction 6 s). Checkpoint already downloaded. Datacenter network, 2 cores | `python -m venv`, `pip install -e .`, `bionuclei predict` on a 256 x 256 synthetic image, timed by shell. Steps in `docs/COMPUTE_BUDGET.md` | Yes on this machine. Not yet measured on a home connection or on Windows or macOS |
| Install size | not set | 5.5 GB default (16 NVIDIA CUDA packages pulled on Linux), 1.1 GB with CPU-only PyTorch | `du -sh` of the venv | Informational |
| Install success, Linux, macOS, Windows, Python 3.10 to 3.12 | all pass | All 9 combinations install as the README says, run bionuclei doctor and pass the Python tests (Platform matrix workflow, 8 Dec 2026) | CI | Yes |
| Known high or critical dependency vulnerabilities | 0 | 0 Python following the README install (pip-audit, 7 Dec 2026, also in CI on every PR). The CPU PyTorch index ships a vulnerable filelock, now forced to 4.3 or newer. npm not applicable: the site has no npm dependencies, vendored UTIF.js and pako are checked by hand | `pip-audit` | Yes for Python |
| Lighthouse performance (mobile, live site) | 90 or more | Home 95, Studio 100, Results 99 | Lighthouse 12, headless Chrome, 6 Dec 2026 | Yes |
| Lighthouse accessibility | 90 or more | Home 96, Studio 100, Results 98. Remaining audits: heading order, definition list | same | Yes |
| Lighthouse best practices | 90 or more | 100 on all three pages | same | Yes |
| Tests | all green, none removed | 321 Python passed, 1 skipped (optional MCP SDK), 15 browser passed, at `a9dde84` | `pytest -q` including Node and browser tests | Yes |
| Line coverage | reported | not measured | | No |
| Every public claim traced to an evidence artifact | 100 percent | 2-D results traced in `docs/CLAIM_EVIDENCE_MATRIX_2026-09-17.md`. Studio features traced in `STATUS.md`. Site-wide trace not done | manual | Partly |
| Limitations documented | yes | `docs/LIMITATIONS.md` | | Yes |
| Reproducible results from a clean environment | yes | Clean-environment reproduction run `34312877852` | CI | Yes |
| Every feature runs on a CPU-only machine | yes | All features run on CPU. Measured times in `docs/COMPUTE_BUDGET.md` | | Yes, times partly measured |
| Hosted server memory under a 480 MiB container limit | peak 470 MiB or less | About 444 MB, with the gate image now built like production (#204) | CI cgroup peak | Yes |
