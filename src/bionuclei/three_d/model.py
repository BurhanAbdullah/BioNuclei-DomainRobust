"""E9: a small 3-D Boundary U-Net that trains on CPU.

Three classes per voxel: background, nucleus interior, nucleus boundary. Instances
come from a seeded watershed: connected interior regions are the seeds, and
interior plus boundary is the mask. Pooling halves X and Y first and Z only at the
second level, because the BBBC050 z step (1.75 um) is about twice the XY pixel.
"""
from __future__ import annotations

import numpy as np
import torch
from scipy import ndimage as ndi
from skimage.segmentation import find_boundaries, watershed
from torch import nn

POOLS = ((1, 2, 2), (2, 2, 2))


def _block(i: int, o: int) -> nn.Sequential:
    return nn.Sequential(
        nn.Conv3d(i, o, 3, padding=1), nn.InstanceNorm3d(o, affine=True), nn.ReLU(inplace=True),
        nn.Conv3d(o, o, 3, padding=1), nn.InstanceNorm3d(o, affine=True), nn.ReLU(inplace=True),
    )


class BoundaryUNet3D(nn.Module):
    def __init__(self, width: int = 16):
        super().__init__()
        c = width
        self.width = width
        self.e1, self.e2, self.e3 = _block(1, c), _block(c, 2 * c), _block(2 * c, 4 * c)
        self.p1, self.p2 = nn.MaxPool3d(POOLS[0]), nn.MaxPool3d(POOLS[1])
        self.u2, self.d2 = nn.ConvTranspose3d(4 * c, 2 * c, POOLS[1], POOLS[1]), _block(4 * c, 2 * c)
        self.u1, self.d1 = nn.ConvTranspose3d(2 * c, c, POOLS[0], POOLS[0]), _block(2 * c, c)
        self.head = nn.Conv3d(c, 3, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        a = self.e1(x)
        b = self.e2(self.p1(a))
        c = self.e3(self.p2(b))
        d = self.d2(torch.cat([self.u2(c), b], 1))
        return self.head(self.d1(torch.cat([self.u1(d), a], 1)))


DIVISOR = (2, 4, 4)  # input size must be a multiple of this (product of pools)


def normalise(volume: np.ndarray, low: float = 1.0, high: float = 99.8) -> np.ndarray:
    v = volume.astype(np.float32)
    lo, hi = np.percentile(v, [low, high])
    return np.clip((v - lo) / max(hi - lo, 1e-6), 0, 1.5).astype(np.float32)


def targets(labels: np.ndarray) -> np.ndarray:
    """0 background, 1 interior, 2 boundary (inner boundary of each instance, 3-D)."""
    t = (labels > 0).astype(np.int64)
    t[find_boundaries(labels, mode="inner", connectivity=1) & (labels > 0)] = 2
    return t


def _pad_to(x: np.ndarray, shape) -> tuple[np.ndarray, tuple]:
    pads = [(0, max(0, s - n)) for n, s in zip(x.shape, shape)]
    return np.pad(x, pads, mode="reflect" if all(n > p[1] for n, p in zip(x.shape, pads)) else "edge"), tuple(x.shape)


@torch.no_grad()
def predict_probabilities(model: nn.Module, volume: np.ndarray, tile=(32, 128, 128), overlap=(8, 32, 32)) -> np.ndarray:
    """Sliding-window softmax probabilities (3, Z, Y, X) for a normalised volume."""
    model.eval()
    shape = volume.shape
    full = [max(t, int(np.ceil(n / d)) * d) for n, t, d in zip(shape, tile, DIVISOR)]
    vol, _ = _pad_to(volume, full)
    tile = [min(t, n) for t, n in zip(tile, vol.shape)]
    tile = [t - t % d for t, d in zip(tile, DIVISOR)]
    out = np.zeros((3, *vol.shape), np.float32)
    weight = np.zeros(vol.shape, np.float32)
    starts = []
    for n, t, o in zip(vol.shape, tile, overlap):
        step = max(1, t - o)
        s = list(range(0, max(1, n - t + 1), step))
        if s[-1] + t < n:
            s.append(n - t)
        starts.append(s)
    for z in starts[0]:
        for y in starts[1]:
            for x in starts[2]:
                sl = (slice(z, z + tile[0]), slice(y, y + tile[1]), slice(x, x + tile[2]))
                logits = model(torch.from_numpy(np.ascontiguousarray(vol[sl]))[None, None])
                out[(slice(None), *sl)] += torch.softmax(logits, 1)[0].numpy()
                weight[sl] += 1
    out /= np.maximum(weight, 1)
    return out[:, : shape[0], : shape[1], : shape[2]]


def instances(prob: np.ndarray, seed_threshold: float = 0.5, mask_threshold: float = 0.5, min_volume: int = 30) -> np.ndarray:
    """Seeded watershed from interior probability. Same post-processing for every split."""
    interior, foreground = prob[1], prob[1] + prob[2]
    seeds, _ = ndi.label(interior > seed_threshold, structure=np.ones((3, 3, 3), bool))
    mask = foreground > mask_threshold
    labels = watershed(-interior, seeds, mask=mask)
    sizes = np.bincount(labels.ravel())
    small = sizes < min_volume
    small[0] = False
    labels[small[labels]] = 0
    _, inverse = np.unique(labels, return_inverse=True)
    return inverse.reshape(labels.shape).astype(np.int32)


def load_checkpoint(path) -> BoundaryUNet3D:
    state = torch.load(path, map_location="cpu", weights_only=True)
    model = BoundaryUNet3D(width=int(state["width"]))
    model.load_state_dict(state["model"])
    model.eval()
    return model
