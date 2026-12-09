"""First-run helpers: the model registry, hash-checked checkpoint download, ``doctor`` and ``demo``.

Everything here runs on a CPU-only machine and uses only the standard library plus the
package's own dependencies.
"""
from __future__ import annotations

import hashlib
import importlib
import json
import os
import platform
import shutil
import sys
import tempfile
import urllib.request
from dataclasses import dataclass
from importlib import resources
from pathlib import Path

MIN_PYTHON = (3, 10)
# The 2-D model needs about 0.5 GiB for a 512 x 512 image with tiling. 2 GiB leaves room for the OS.
MIN_RAM_GIB = 2.0
MIN_FREE_DISK_GIB = 0.5
CORE_PACKAGES = ["numpy", "scipy", "pandas", "skimage", "sklearn", "tifffile", "torch", "torchvision", "yaml"]


def registry() -> dict:
    """Return the model registry shipped with the package."""
    return json.loads(resources.files("bionuclei").joinpath("model_registry.json").read_text())


def cache_dir() -> Path:
    """Folder where downloaded checkpoints are kept. BIONUCLEI_CACHE overrides it."""
    override = os.getenv("BIONUCLEI_CACHE")
    if override:
        return Path(override)
    base = os.getenv("XDG_CACHE_HOME") or (os.getenv("LOCALAPPDATA") if sys.platform == "win32" else None) or str(Path.home() / ".cache")
    return Path(base) / "bionuclei"


def sha256_of(path: Path) -> str:
    """SHA-256 of a file, read in 1 MiB blocks."""
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


class ChecksumError(RuntimeError):
    """A downloaded file did not match the SHA-256 in the registry."""

    pass


def ensure_checkpoint(model_id: str | None = None, *, quiet: bool = False) -> Path:
    """Return the cached checkpoint, downloading it first if needed. The SHA-256 is always checked."""
    reg = registry()
    entry = reg["models"][model_id or reg["default"]]
    target = cache_dir() / entry["filename"]
    if target.is_file():
        if sha256_of(target) == entry["sha256"]:
            return target
        target.unlink()
    target.parent.mkdir(parents=True, exist_ok=True)
    if not quiet:
        print(f"Downloading {entry['name']} from {entry['url']} ...", flush=True)
    fd, tmp_name = tempfile.mkstemp(dir=target.parent, suffix=".part")
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        with urllib.request.urlopen(entry["url"], timeout=60) as response, open(tmp, "wb") as out:
            shutil.copyfileobj(response, out)
        actual = sha256_of(tmp)
        if actual != entry["sha256"]:
            raise ChecksumError(
                f"The downloaded checkpoint has SHA-256 {actual}, expected {entry['sha256']}. "
                "It was not used. Try again, and report it if it happens twice."
            )
        tmp.replace(target)
    finally:
        tmp.unlink(missing_ok=True)
    return target


def _total_ram_gib() -> float | None:
    try:
        if sys.platform == "win32":
            import ctypes

            class MemoryStatus(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong), ("ullTotalPhys", ctypes.c_ulonglong),
                            ("ullAvailPhys", ctypes.c_ulonglong), ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong), ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]

            status = MemoryStatus()
            status.dwLength = ctypes.sizeof(MemoryStatus)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
            return status.ullTotalPhys / 2**30
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2**30
    except (AttributeError, OSError, ValueError):
        return None


@dataclass
class Check:
    """One line of the doctor report."""

    name: str
    ok: bool
    detail: str
    advice: str = ""


def doctor_checks() -> list[Check]:
    """Run every doctor check and return the results without printing."""
    checks: list[Check] = []
    py = sys.version_info
    checks.append(Check("Python", py[:2] >= MIN_PYTHON, f"{platform.python_version()} on {platform.system()} {platform.machine()}",
                        "Install Python 3.10 or newer." if py[:2] < MIN_PYTHON else ""))
    for name in CORE_PACKAGES:
        try:
            module = importlib.import_module(name)
            checks.append(Check(f"package {name}", True, getattr(module, "__version__", "installed")))
        except Exception as exc:  # noqa: BLE001 - any import failure is a finding
            checks.append(Check(f"package {name}", False, f"cannot import: {type(exc).__name__}", "Reinstall with: pip install -e ."))
    try:
        import torch

        threads = torch.get_num_threads()
        checks.append(Check("PyTorch CPU", True, f"{threads} threads, CUDA {'available' if torch.cuda.is_available() else 'not used (CPU only, fine)'}"))
    except Exception as exc:  # noqa: BLE001 - torch import failure is already reported above
        checks.append(Check("PyTorch CPU", False, f"cannot start: {type(exc).__name__}", "Reinstall PyTorch (see README, CPU wheel)."))
    cpus = os.cpu_count() or 1
    checks.append(Check("CPU cores", True, str(cpus), "One core works but is slow." if cpus < 2 else ""))
    ram = _total_ram_gib()
    if ram is None:
        checks.append(Check("Memory", True, "could not be read on this system"))
    else:
        checks.append(Check("Memory", ram >= MIN_RAM_GIB, f"{ram:.1f} GiB",
                            f"At least {MIN_RAM_GIB:.0f} GiB is needed for 2-D images. Close other programs or use a larger machine." if ram < MIN_RAM_GIB else ""))
    cache = cache_dir()
    probe = cache if cache.exists() else cache.parent if cache.parent.exists() else Path.home()
    free = shutil.disk_usage(probe).free / 2**30
    checks.append(Check("Disk space for the model cache", free >= MIN_FREE_DISK_GIB, f"{free:.1f} GiB free at {probe}",
                        "Free some disk space or set BIONUCLEI_CACHE to another folder." if free < MIN_FREE_DISK_GIB else ""))
    entry = registry()["models"][registry()["default"]]
    cached = cache / entry["filename"]
    if cached.is_file():
        good = sha256_of(cached) == entry["sha256"]
        checks.append(Check("Model checkpoint", good, f"{cached} ({'SHA-256 matches' if good else 'SHA-256 does NOT match'})",
                            "" if good else "Delete the file and run: bionuclei demo"))
    else:
        checks.append(Check("Model checkpoint", True, "not downloaded yet", "It is downloaded and hash-checked on first use (bionuclei demo)."))
    return checks


def run_doctor() -> int:
    """Print the doctor report. Returns 0 when every check passed, else 1."""
    checks = doctor_checks()
    width = max(len(c.name) for c in checks)
    for check in checks:
        print(f"{'OK  ' if check.ok else 'FAIL'}  {check.name.ljust(width)}  {check.detail}")
        if check.advice:
            print(f"      {' ' * width}  -> {check.advice}")
    failed = [c for c in checks if not c.ok]
    print("\nReady to run BioNuclei." if not failed else f"\n{len(failed)} problem(s) found. Fix them, then run bionuclei doctor again.")
    return 1 if failed else 0


def synthetic_sample(path: Path, *, size: int = 256, nuclei: int = 25, seed: int = 0) -> Path:
    """Write a synthetic 16-bit image of round nuclei. It is labelled synthetic in its metadata."""
    import numpy as np
    import tifffile

    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:size, :size]
    image = np.zeros((size, size), np.float32)
    for _ in range(nuclei):
        cy, cx = rng.integers(20, size - 20, 2)
        radius = rng.integers(7, 12)
        image += ((yy - cy) ** 2 + (xx - cx) ** 2 < radius * radius) * rng.uniform(0.5, 1.0)
    pixels = (np.clip(image, 0, 1) * 3000 + rng.normal(200, 30, image.shape)).clip(0, 65535).astype(np.uint16)
    tifffile.imwrite(path, pixels, description=json.dumps({"bionuclei_sample": "synthetic", "seed": seed, "nuclei_drawn": nuclei}))
    return path


def run_demo(output: Path, *, checkpoint: Path | None = None) -> int:
    """Segment a synthetic sample with the released model. Returns a process exit code."""
    from .inference import predict

    output.mkdir(parents=True, exist_ok=True)
    sample = synthetic_sample(output / "synthetic_sample.tif")
    print(f"Wrote a synthetic sample image (not real microscopy): {sample}")
    try:
        ckpt = checkpoint or ensure_checkpoint()
    except (OSError, ChecksumError) as exc:
        print(f"Could not get the model checkpoint: {exc}\nCheck your internet connection, or pass --checkpoint with a downloaded copy.")
        return 1
    result = predict(sample, ckpt, output / "results")
    print(f"Found {result.get('n_instances')} nuclei. Results are in {output / 'results'}:")
    for item in sorted((output / "results").iterdir()):
        print(f"  {item.name}")
    print("The sample is synthetic, so this checks the installation, not accuracy on your images.")
    return 0
