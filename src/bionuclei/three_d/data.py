"""Loading 3-D evaluation volumes exactly as docs/validation/3d/E8_PROTOCOL.md specifies."""
from __future__ import annotations

import json
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import tifffile
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[3]
TRAIN_VOXEL_UM_ZYX = (1.75, 0.8, 0.8)
MAX_VOXELS = 400_000_000
CENTRAL_BLOCK_ZYX = (64, 512, 512)


@dataclass
class Volume:
    name: str
    group: str
    split: str
    image: np.ndarray
    labels: np.ndarray
    ignore: np.ndarray | None = None
    note: str = ""


def bbbc050_split() -> dict:
    return json.loads((ROOT / "configs/3d/bbbc050_split.json").read_text())


def iter_bbbc050(data: Path, split: str) -> Iterator[Volume]:
    folder = "test" if split == "test" else "train"
    for name in bbbc050_split()[split]:
        image = tifffile.imread(data / "Images" / folder / "Images" / f"{name}.tif")
        labels = tifffile.imread(data / "GroundTruth" / folder / "GroundTruth_QCANet" / f"{name}.tif")
        if image.shape != labels.shape:
            raise ValueError(f"{name}: image {image.shape} and labels {labels.shape} differ")
        yield Volume(name, name.split("_")[0], split, image.astype(np.float32), labels.astype(np.int32))


def to_training_grid(image, labels, ignore, voxel_zyx):
    factors = [v / t for v, t in zip(voxel_zyx, TRAIN_VOXEL_UM_ZYX)]
    out_shape = [int(round(n * f)) for n, f in zip(image.shape, factors)]
    note = f"resampled from {tuple(image.shape)} at {tuple(voxel_zyx)} um to {tuple(out_shape)}"
    if np.prod(out_shape, dtype=np.int64) > MAX_VOXELS:
        # Cut the matching region from the native volume first, so memory stays bounded.
        block_native = tuple(int(np.ceil(b / f)) for b, f in zip(CENTRAL_BLOCK_ZYX, factors))
        sl = tuple(slice(max(0, (n - b) // 2), max(0, (n - b) // 2) + min(n, b)) for n, b in zip(image.shape, block_native))
        image, labels = image[sl], labels[sl]
        ignore = ignore[sl] if ignore is not None else None
        note += f"; over {MAX_VOXELS} voxels, so only the central block {CENTRAL_BLOCK_ZYX} is scored"
    zoom = factors
    image = ndi.zoom(image.astype(np.float32), zoom, order=1)
    labels = ndi.zoom(labels, zoom, order=0)
    ignore = ndi.zoom(ignore.astype(np.uint8), zoom, order=0).astype(bool) if ignore is not None else None
    return image, labels, ignore, note


def iter_nis3d(data: Path) -> Iterator[Volume]:
    """Yield NIS3D samples on the training grid. Voxel sizes come from configs/3d/nis3d_voxels.json,
    which is filled from each sample's Info.txt. A sample without a size is yielded with no image."""
    samples = json.loads((data / "samples.json").read_text())
    vox_path = ROOT / "configs/3d/nis3d_voxels.json"
    voxels = json.loads(vox_path.read_text()) if vox_path.exists() else {}
    for s in samples:
        name = s["sample"]
        if name not in voxels or s["ground_truth"] is None:
            yield Volume(name, name, "nis3d", np.zeros(0), np.zeros(0), note="not evaluated: voxel size unknown")
            continue
        image = tifffile.imread(data / s["data"])
        labels = tifffile.imread(data / s["ground_truth"]).astype(np.int32)
        conf = tifffile.imread(data / s["confidence"]) if s["confidence"] else None
        ignore = conf == 1 if conf is not None else None
        image, labels, ignore, note = to_training_grid(image, labels, ignore, voxels[name]["voxel_um_zyx"])
        yield Volume(name, name, "nis3d", image, labels, ignore, note)
