// Connected-component labelling and simple region measurements, shared by
// foci detection and nuclear masks.

// 8-connected labelling of a binary mask. Returns { labels: Int32Array, count }.
// Labels are numbered 1..count in raster order of first appearance, matching
// scipy.ndimage.label with a 3x3 structure.
export function label(mask, width, height) {
  const n = width * height;
  const labels = new Int32Array(n);
  const parent = [0];
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) { if (a < b) parent[b] = a; else parent[a] = b; } };
  let next = 1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (!mask[i]) continue;
    let best = 0;
    const neigh = [];
    if (x > 0 && labels[i - 1]) neigh.push(labels[i - 1]);
    if (y > 0) {
      if (labels[i - width]) neigh.push(labels[i - width]);
      if (x > 0 && labels[i - width - 1]) neigh.push(labels[i - width - 1]);
      if (x < width - 1 && labels[i - width + 1]) neigh.push(labels[i - width + 1]);
    }
    if (!neigh.length) { parent.push(next); labels[i] = next++; continue; }
    best = Math.min(...neigh);
    labels[i] = best;
    for (const l of neigh) union(best, l);
  }
  const remap = new Int32Array(next);
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (!labels[i]) continue;
    const r = find(labels[i]);
    if (!remap[r]) remap[r] = ++count;
    labels[i] = remap[r];
  }
  return { labels, count };
}

// Area, centroid and bounding box for every label 1..count.
export function regions(labels, width, count) {
  const out = Array.from({ length: count + 1 }, (_, id) => ({ id, area: 0, sx: 0, sy: 0, x0: Infinity, y0: Infinity, x1: -1, y1: -1 }));
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (!l) continue;
    const r = out[l], x = i % width, y = (i - x) / width;
    r.area++; r.sx += x; r.sy += y;
    if (x < r.x0) r.x0 = x; if (x > r.x1) r.x1 = x; if (y < r.y0) r.y0 = y; if (y > r.y1) r.y1 = y;
  }
  return out.slice(1).map(r => ({ id: r.id, area: r.area, cx: r.sx / r.area, cy: r.sy / r.area, bbox: [r.x0, r.y0, r.x1, r.y1] }));
}

// Otsu threshold on a 256-bin histogram of the finite values.
export function otsu(plane) {
  let lo = Infinity, hi = -Infinity;
  for (const v of plane) { if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  if (!(hi > lo)) return lo;
  const bins = 256, counts = new Float64Array(bins), span = hi - lo;
  for (const v of plane) { if (Number.isFinite(v)) counts[Math.min(bins - 1, Math.floor((v - lo) / span * bins))]++; }
  let total = 0, sum = 0;
  for (let i = 0; i < bins; i++) { total += counts[i]; sum += i * counts[i]; }
  let wB = 0, sumB = 0, best = -1, at = 0;
  for (let i = 0; i < bins; i++) {
    wB += counts[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += i * counts[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; at = i; }
  }
  return lo + (at + 1) * span / bins;
}

// Remove labels smaller than minArea and fill holes (background components not touching the border).
export function cleanMask(labels, width, height, count, minArea) {
  const sizes = new Int32Array(count + 1);
  for (const l of labels) if (l) sizes[l]++;
  const keep = new Uint8Array(labels.length);
  for (let i = 0; i < labels.length; i++) keep[i] = labels[i] && sizes[labels[i]] >= minArea ? 1 : 0;
  // fill holes: background reachable from the border stays background
  const outside = new Uint8Array(labels.length), stack = [];
  for (let x = 0; x < width; x++) { stack.push(x, (height - 1) * width + x); }
  for (let y = 0; y < height; y++) { stack.push(y * width, y * width + width - 1); }
  while (stack.length) {
    const i = stack.pop();
    if (outside[i] || keep[i]) continue;
    outside[i] = 1;
    const x = i % width, y = (i - x) / width;
    if (x > 0) stack.push(i - 1); if (x < width - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - width); if (y < height - 1) stack.push(i + width);
  }
  for (let i = 0; i < keep.length; i++) if (!keep[i] && !outside[i]) keep[i] = 1;
  return label(keep, width, height);
}

// ---------- marker watershed ----------

// Binary min-heap of [priority, order, index]. The order counter makes ties
// first-in first-out, so equal-valued plateaus split evenly between markers.
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(item) {
    const a = this.a; a.push(item);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (less(a[p], a[i])) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && less(a[l], a[m])) m = l;
        if (r < a.length && less(a[r], a[m])) m = r;
        if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
}
const less = (x, y) => x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]);

// Flood an elevation map from labelled markers, lowest elevation first, inside
// a mask (8-connectivity). Same algorithm as skimage.segmentation.watershed
// with markers and mask. Pass -intensity to grow bright objects from their peaks.
export function watershed(elevation, markers, mask, width, height) {
  const n = width * height, out = new Int32Array(n), heap = new Heap();
  let order = 0;
  for (let i = 0; i < n; i++) if (markers[i] && (!mask || mask[i])) out[i] = markers[i];
  const nb = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  const inside = (i, k) => { const x = i % width, dx = (k % 3) - 1; return !((x === 0 && dx < 0) || (x === width - 1 && dx > 0)); };
  const queued = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!out[i]) continue;
    for (let k = 0; k < 8; k++) {
      if (!inside(i, k)) continue;
      const j = i + nb[k];
      if (j < 0 || j >= n || out[j] || queued[j] || (mask && !mask[j])) continue;
      queued[j] = 1; heap.push([elevation[j], order++, j, out[i]]);
    }
  }
  while (heap.size) {
    const [, , i, lab] = heap.pop();
    if (out[i]) continue;
    out[i] = lab;
    for (let k = 0; k < 8; k++) {
      if (!inside(i, k)) continue;
      const j = i + nb[k];
      if (j < 0 || j >= n || out[j] || queued[j] || (mask && !mask[j])) continue;
      queued[j] = 1; heap.push([elevation[j], order++, j, lab]);
    }
  }
  return out;
}
