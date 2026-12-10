// Shared image analysis for the organelle modules (lysosomes, mitochondria,
// cristae, ER, Golgi, actin and tubulin).
//
// Every function works on a volume { data, w, h, d, spacing: [sx, sy, sz] }:
// d = 1 is a 2-D image and d > 1 a Z-stack. spacing is the voxel size, in µm
// when the image is calibrated, so filters, distances and lengths respect a
// coarser Z step. 2-D uses 8-connectivity, 3-D 26-connectivity. Filters follow
// scipy.ndimage conventions: reflected edges, Gaussian kernels truncated at 4 sigma.
// Everything runs on the CPU in the browser tab.

import { otsu } from './labels.js?v=069e3be880';

// ---------- volumes ----------

export function makeVolume(planes, w, h, calibration = null) {
  const d = planes.length, data = new Float64Array(w * h * d);
  planes.forEach((p, z) => data.set(p, z * w * h));
  const sx = calibration?.x > 0 ? calibration.x : 1, sy = calibration?.y > 0 ? calibration.y : sx;
  const sz = d > 1 ? (calibration?.z > 0 ? calibration.z : sx) : sx;
  return { data, w, h, d, spacing: [sx, sy, sz], calibrated: !!(calibration?.x > 0), zCalibrated: d === 1 || !!(calibration?.z > 0) };
}

export function like(vol, data) { return { ...vol, data }; }
export function is3d(vol) { return vol.d > 1; }

// Per-axis sigma in voxels for a sigma given in XY pixels: Z is scaled by sx / sz.
export function axisSigmas(vol, sigmaXY) {
  const [sx, sy, sz] = vol.spacing;
  return [sigmaXY, sigmaXY * sx / sy, vol.d > 1 ? sigmaXY * sx / sz : 0];
}

// ---------- Gaussian derivatives ----------

function reflect(i, n) {
  if (n === 1) return 0;
  while (i < 0 || i >= n) i = i < 0 ? -i - 1 : 2 * n - i - 1;
  return i;
}

// Gaussian kernel and its first and second derivatives, as scipy.ndimage._gaussian_kernel1d.
export function derivativeKernel(sigma, order = 0, truncate = 4) {
  const r = Math.max(1, Math.round(truncate * sigma));
  const k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-0.5 * (i / sigma) ** 2); k[i + r] = v; s += v; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const s2 = sigma * sigma;
  if (order === 1) for (let i = -r; i <= r; i++) k[i + r] *= -i / s2;
  if (order === 2) for (let i = -r; i <= r; i++) k[i + r] *= (i * i - s2) / (s2 * s2);
  return { k, r };
}

function convolveAxis(src, w, h, d, axis, { k, r }) {
  const out = new Float64Array(src.length), n = [w, h, d][axis], stride = [1, w, w * h][axis];
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const pos = [x, y, z][axis], base = z * w * h + y * w + x - pos * stride;
    let acc = 0;
    for (let j = -r; j <= r; j++) acc += src[base + reflect(pos - j, n) * stride] * k[j + r];
    out[z * w * h + y * w + x] = acc;
  }
  return out;
}

// Equal to scipy.ndimage.gaussian_filter(volume, sigma=(sz, sy, sx), order=(oz, oy, ox)).
// An axis with sigma 0 (Z of a 2-D image) is left alone.
export function gaussianDerivative(vol, sigmas, orders = [0, 0, 0]) {
  let a = vol.data;
  for (let axis = 0; axis < 3; axis++) {
    if (!(sigmas[axis] > 0)) { if (orders[axis]) throw new Error('Derivative along an axis with no extent.'); continue; }
    a = convolveAxis(a, vol.w, vol.h, vol.d, axis, derivativeKernel(sigmas[axis], orders[axis]));
  }
  return a === vol.data ? Float64Array.from(a) : a;
}

export function smooth(vol, sigmaXY) {
  return sigmaXY > 0 ? gaussianDerivative(vol, axisSigmas(vol, sigmaXY)) : Float64Array.from(vol.data);
}

// Hessian at scale sigmaXY. Each term Hij is multiplied by sigma_i sigma_j (in voxels),
// the usual scale normalisation, so responses compare across scales and between axes.
export function hessian(vol, sigmaXY) {
  const s = axisSigmas(vol, sigmaXY), three = vol.d > 1;
  const H = {
    xx: gaussianDerivative(vol, s, [2, 0, 0]), yy: gaussianDerivative(vol, s, [0, 2, 0]), xy: gaussianDerivative(vol, s, [1, 1, 0]),
  };
  if (three) { H.zz = gaussianDerivative(vol, s, [0, 0, 2]); H.xz = gaussianDerivative(vol, s, [1, 0, 1]); H.yz = gaussianDerivative(vol, s, [0, 1, 1]); }
  for (let i = 0; i < H.xx.length; i++) {
    H.xx[i] *= s[0] * s[0]; H.yy[i] *= s[1] * s[1]; H.xy[i] *= s[0] * s[1];
    if (three) { H.zz[i] *= s[2] * s[2]; H.xz[i] *= s[0] * s[2]; H.yz[i] *= s[1] * s[2]; }
  }
  return H;
}

// Eigenvalues of a symmetric 2 x 2 matrix [[a, b], [b, d]], ordered by absolute value.
export function eig2(a, b, d) {
  const t = Math.sqrt(((a - d) / 2) ** 2 + b * b), m = (a + d) / 2;
  const e1 = m + t, e2 = m - t;
  return Math.abs(e1) <= Math.abs(e2) ? [e1, e2] : [e2, e1];
}

// Eigenvalues of a symmetric 3 x 3 matrix [[a, d, f], [d, b, e], [f, e, c]] (Smith 1961),
// in decreasing order.
export function eig3(a, b, c, d, e, f) {
  const p1 = d * d + e * e + f * f;
  if (p1 < 1e-30) return [a, b, c].sort((x, y) => y - x);
  const q = (a + b + c) / 3;
  const p2 = (a - q) ** 2 + (b - q) ** 2 + (c - q) ** 2 + 2 * p1, p = Math.sqrt(p2 / 6);
  const B = [(a - q) / p, d / p, f / p, (b - q) / p, e / p, (c - q) / p];
  const det = B[0] * (B[3] * B[5] - B[4] * B[4]) - B[1] * (B[1] * B[5] - B[4] * B[2]) + B[2] * (B[1] * B[4] - B[3] * B[2]);
  const r = Math.max(-1, Math.min(1, det / 2)), phi = Math.acos(r) / 3;
  const e1 = q + 2 * p * Math.cos(phi), e3 = q + 2 * p * Math.cos(phi + 2 * Math.PI / 3);
  return [e1, 3 * q - e1 - e3, e3];
}

// Unit eigenvector of the symmetric 3 x 3 matrix for eigenvalue l.
export function eigvec3(a, b, c, d, e, f, l) {
  const r0 = [a - l, d, f], r1 = [d, b - l, e], r2 = [f, e, c - l];
  const cr = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  let best = null, bn = 0;
  for (const v of [cr(r0, r1), cr(r0, r2), cr(r1, r2)]) { const n = Math.hypot(...v); if (n > bn) { bn = n; best = v; } }
  if (!best || bn < 1e-20) return [1, 0, 0];
  return best.map(v => v / bn);
}

// Ridge (tubeness) response for line-like structures: Frangi vesselness (Frangi et al. 1998)
// in 2-D (beta 0.5) and 3-D (alpha 0.5, beta 0.5), with c half the largest Hessian norm at
// each scale. shape 'sheet' (3-D only) responds to thin plates instead of tubes, which is
// what cristae and ER sheets look like in volume EM. polarity 'bright' finds bright
// structures on a dark background (fluorescence), 'dark' the reverse (electron micrographs).
export function ridgeFilter(vol, { sigmas = [1, 1.5, 2], polarity = 'bright', shape = 'tube', alpha = 0.5, beta = 0.5 } = {}) {
  const n = vol.data.length, out = new Float64Array(n), scaleOf = new Uint8Array(n);
  const sign = polarity === 'dark' ? -1 : 1, three = vol.d > 1;
  if (shape === 'sheet' && !three) throw new Error('Sheet detection needs a Z-stack.');
  const ev = new Float64Array(3 * n);
  sigmas.forEach((sigma, si) => {
    const H = hessian(vol, sigma);
    let maxNorm = 0;
    for (let i = 0; i < n; i++) {
      let l;
      if (three) { l = eig3(H.xx[i], H.yy[i], H.zz[i], H.xy[i], H.yz[i], H.xz[i]).sort((x, y) => Math.abs(x) - Math.abs(y)); }
      else { l = [...eig2(H.xx[i], H.xy[i], H.yy[i]), 0]; }
      ev[3 * i] = l[0]; ev[3 * i + 1] = l[1]; ev[3 * i + 2] = l[2];
      const nrm = Math.hypot(l[0], l[1], l[2]); if (nrm > maxNorm) maxNorm = nrm;
    }
    const c = maxNorm / 2 || 1;
    for (let i = 0; i < n; i++) {
      const l1 = ev[3 * i], l2 = ev[3 * i + 1], l3 = ev[3 * i + 2];
      let v = 0;
      if (!three) {
        if (sign * l2 >= 0) continue;
        const rb = l1 / l2, S = Math.hypot(l1, l2);
        v = Math.exp(-(rb * rb) / (2 * beta * beta)) * (1 - Math.exp(-(S * S) / (2 * c * c)));
      } else if (shape === 'tube') {
        if (sign * l2 >= 0 || sign * l3 >= 0) continue;
        const ra = Math.abs(l2) / Math.abs(l3), rb = Math.abs(l1) / Math.sqrt(Math.abs(l2 * l3)), S = Math.hypot(l1, l2, l3);
        v = (1 - Math.exp(-(ra * ra) / (2 * alpha * alpha))) * Math.exp(-(rb * rb) / (2 * beta * beta)) * (1 - Math.exp(-(S * S) / (2 * c * c)));
      } else {
        if (sign * l3 >= 0) continue;
        const rs = Math.abs(l2) / Math.abs(l3), S = Math.hypot(l1, l2, l3);
        v = Math.exp(-(rs * rs) / (2 * alpha * alpha)) * (1 - Math.exp(-(S * S) / (2 * c * c)));
      }
      if (v > out[i]) { out[i] = v; scaleOf[i] = si; }
    }
  });
  return { response: out, scaleOf };
}

// ---------- masks and labels ----------

export function thresholdMask(values, rule = 'otsu', region = null) {
  let t = rule;
  if (rule === 'otsu') {
    const pool = region ? values.filter((_, i) => region[i]) : values;
    t = pool.length ? otsu(pool) : Infinity;
  }
  const mask = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) mask[i] = values[i] > t && (!region || region[i]) ? 1 : 0;
  return { mask, threshold: t };
}

// Neighbour offsets: 8-connected in 2-D, 26-connected in 3-D.
export function offsets(vol, connectivity = 'full') {
  const out = [];
  const zr = vol.d > 1 ? 1 : 0;
  for (let dz = -zr; dz <= zr; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy && !dz) continue;
    if (connectivity === 'face' && Math.abs(dx) + Math.abs(dy) + Math.abs(dz) !== 1) continue;
    out.push([dx, dy, dz]);
  }
  return out;
}

export function neighbourIndices(vol, i, off) {
  const { w, h, d } = vol, plane = w * h, z = Math.floor(i / plane), r = i - z * plane, y = Math.floor(r / w), x = r - y * w, out = [];
  for (const [dx, dy, dz] of off) {
    const xx = x + dx, yy = y + dy, zz = z + dz;
    if (xx < 0 || yy < 0 || zz < 0 || xx >= w || yy >= h || zz >= d) continue;
    out.push(zz * plane + yy * w + xx);
  }
  return out;
}

export function coords(vol, i) {
  const plane = vol.w * vol.h, z = Math.floor(i / plane), r = i - z * plane, y = Math.floor(r / vol.w);
  return [r - y * vol.w, y, z];
}

// Connected components (8 in 2-D, 26 in 3-D), numbered 1..count in raster order.
export function labelVolume(mask, vol, connectivity = 'full') {
  const n = mask.length, labels = new Int32Array(n), off = offsets(vol, connectivity), stack = [];
  let count = 0;
  for (let s = 0; s < n; s++) {
    if (!mask[s] || labels[s]) continue;
    labels[s] = ++count; stack.push(s);
    while (stack.length) {
      const i = stack.pop();
      for (const j of neighbourIndices(vol, i, off)) if (mask[j] && !labels[j]) { labels[j] = count; stack.push(j); }
    }
  }
  return { labels, count };
}

export function removeSmall(mask, vol, minSize) {
  if (minSize <= 1) return mask;
  const { labels, count } = labelVolume(mask, vol);
  const size = new Int32Array(count + 1);
  for (let i = 0; i < labels.length; i++) size[labels[i]]++;
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < labels.length; i++) out[i] = labels[i] && size[labels[i]] >= minSize ? 1 : 0;
  return out;
}

// 1-D squared distance transform with sample spacing s (Felzenszwalb and Huttenlocher).
function edt1d(f, n, s) {
  const d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1), s2 = s * s;
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let x;
    while (true) {
      x = ((f[q] + s2 * q * q) - (f[v[k]] + s2 * v[k] * v[k])) / (2 * s2 * (q - v[k]));
      if (x <= z[k] && k > 0) k--; else break;
    }
    if (x <= z[k]) { v[0] = q; z[0] = -Infinity; z[1] = Infinity; k = 0; continue; }
    k++; v[k] = q; z[k] = x; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = s2 * (q - v[k]) ** 2 + f[v[k]]; }
  return d;
}

// Euclidean distance (in spacing units) from each foreground voxel to the nearest
// background voxel, as scipy.ndimage.distance_transform_edt(mask, sampling).
// Voxels outside the volume count as foreground.
export function distanceTransform(mask, vol) {
  const { w, h, d, spacing } = vol, INF = 1e30, g = new Float64Array(mask.length);
  for (let i = 0; i < mask.length; i++) g[i] = mask[i] ? INF : 0;
  const dims = [w, h, d], strides = [1, w, w * h];
  for (let axis = 0; axis < 3; axis++) {
    const n = dims[axis]; if (n === 1) continue;
    const st = strides[axis], line = new Float64Array(n);
    for (let base = 0; base < g.length; base++) {
      const pos = Math.floor(base / st) % n; if (pos !== 0) continue;
      for (let q = 0; q < n; q++) line[q] = g[base + q * st];
      let any = false; for (let q = 0; q < n; q++) if (line[q] < INF) { any = true; break; }
      if (!any) continue;
      const out = edt1d(line, n, spacing[axis]);
      for (let q = 0; q < n; q++) g[base + q * st] = out[q];
    }
  }
  const out = new Float64Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = mask[i] ? (g[i] >= INF ? Infinity : Math.sqrt(g[i])) : 0;
  return out;
}

// Opening with a Euclidean disk (2-D) or ball (3-D) of radius r in spacing units, with the
// outside of the image taken as background (as scipy.ndimage.binary_opening), so an object
// touching the border is not made to look wider than it is. Equal to skimage
// binary_opening with disk(r) or ball(r) on unit spacing.
export function openBall(mask, vol, r) {
  const { w, h, d } = vol, three = d > 1, W = w + 2, H = h + 2, D = three ? d + 2 : 1, P = W * H;
  const pv = { ...vol, w: W, h: H, d: D }, pad = new Uint8Array(W * H * D);
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pad[(z + (three ? 1 : 0)) * P + (y + 1) * W + x + 1] = mask[z * w * h + y * w + x];
  const dt = distanceTransform(pad, pv), notEroded = new Uint8Array(pad.length);
  for (let i = 0; i < pad.length; i++) notEroded[i] = dt[i] > r ? 0 : 1;
  const dt2 = distanceTransform(notEroded, pv), out = new Uint8Array(mask.length);
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = z * w * h + y * w + x;
    out[i] = mask[i] && dt2[(z + (three ? 1 : 0)) * P + (y + 1) * W + x + 1] <= r ? 1 : 0;
  }
  return out;
}

// Grow marker labels through a mask, breadth first (8- or 26-connected), so every mask voxel
// takes the label of the nearest marker along a path inside the mask. Unreached voxels stay 0.
export function growLabels(markers, mask, vol) {
  const out = Int32Array.from(markers, (m, i) => (mask[i] ? m : 0)), off = offsets(vol);
  let front = []; for (let i = 0; i < out.length; i++) if (out[i]) front.push(i);
  while (front.length) {
    const next = [];
    for (const i of front) for (const j of neighbourIndices(vol, i, off)) if (mask[j] && !out[j]) { out[j] = out[i]; next.push(j); }
    front = next;
  }
  return out;
}

// Fill holes: background regions (face-connected) that do not touch the border become
// foreground, as scipy.ndimage.binary_fill_holes. Works in 2-D and 3-D.
export function fillHoles(mask, vol) {
  const bg = Uint8Array.from(mask, v => (v ? 0 : 1));
  const { labels, count } = labelVolume(bg, vol, 'face');
  const border = new Uint8Array(count + 1);
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i]) continue;
    const [x, y, z] = coords(vol, i);
    if (x === 0 || y === 0 || x === vol.w - 1 || y === vol.h - 1 || (vol.d > 1 && (z === 0 || z === vol.d - 1))) border[labels[i]] = 1;
  }
  return Uint8Array.from(mask, (v, i) => (v || (labels[i] && !border[labels[i]]) ? 1 : 0));
}

// 2-D only: background regions (4-connected) enclosed by exactly one object of a label image.
export function holesPerObject(labels, count, w, h) {
  const seen = new Uint8Array(w * h), result = Array.from({ length: count + 1 }, () => ({ holes: 0, areas: [] })), stack = [];
  for (let s = 0; s < w * h; s++) {
    if (labels[s] || seen[s]) continue;
    let touches = false, owner = 0, mixed = false, area = 0;
    seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i - x) / w; area++;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
      for (const [xx, yy] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx, l = labels[j];
        if (l) { if (!owner) owner = l; else if (owner !== l) mixed = true; continue; }
        if (!seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (!touches && owner && !mixed) { result[owner].holes++; result[owner].areas.push(area); }
  }
  return result;
}

// ---------- skeleton ----------

function zhangSuen(mask, w, h) {
  const img = Uint8Array.from(mask, v => (v ? 1 : 0));
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : img[y * w + x]);
  let changed = true;
  const del = [];
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      del.length = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!img[y * w + x]) continue;
        const p2 = at(x, y - 1), p3 = at(x + 1, y - 1), p4 = at(x + 1, y), p5 = at(x + 1, y + 1);
        const p6 = at(x, y + 1), p7 = at(x - 1, y + 1), p8 = at(x - 1, y), p9 = at(x - 1, y - 1);
        const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (b < 2 || b > 6) continue;
        const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
        let a = 0; for (let k = 0; k < 8; k++) if (!seq[k] && seq[k + 1]) a++;
        if (a !== 1) continue;
        if (pass === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue;
        del.push(y * w + x);
      }
      if (del.length) { changed = true; for (const i of del) img[i] = 0; }
    }
  }
  return img;
}

// Cube positions 0..26 (index = (dz+1)*9 + (dy+1)*3 + (dx+1)), centre 13.
const CUBE = [];
for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) CUBE.push([dx, dy, dz]);
const ADJ26 = CUBE.map((a, i) => CUBE.map((b, j) => j).filter(j => j !== i && j !== 13 && Math.max(...a.map((v, k) => Math.abs(v - CUBE[j][k]))) === 1));
const IS18 = CUBE.map(([x, y, z]) => Math.abs(x) + Math.abs(y) + Math.abs(z) <= 2);
const ADJ6 = CUBE.map((a, i) => CUBE.map((b, j) => j).filter(j => j !== 13 && IS18[j] && a.reduce((s, v, k) => s + Math.abs(v - CUBE[j][k]), 0) === 1));
const FACES = [4, 10, 12, 14, 16, 22];

// A voxel is simple (removing it keeps the topology) when its 26-neighbours form exactly
// one 26-connected component and the background in its 18-neighbourhood forms exactly one
// 6-connected component touching it (Bertrand and Malandain 1994).
function isSimple(nb) {
  let fg = 0, start = -1;
  for (let j = 0; j < 27; j++) if (j !== 13 && nb[j]) { fg++; if (start < 0) start = j; }
  if (!fg) return false;
  const seen = new Uint8Array(27), st = [start]; seen[start] = 1; let reached = 1;
  while (st.length) { const j = st.pop(); for (const k of ADJ26[j]) if (nb[k] && !seen[k]) { seen[k] = 1; reached++; st.push(k); } }
  if (reached !== fg) return false;
  const seenB = new Uint8Array(27); let comps = 0;
  for (const f of FACES) {
    if (nb[f] || seenB[f]) continue;
    comps++; if (comps > 1) return false;
    const s = [f]; seenB[f] = 1;
    while (s.length) { const j = s.pop(); for (const k of ADJ6[j]) if (!nb[k] && !seenB[k]) { seenB[k] = 1; s.push(k); } }
  }
  return comps === 1;
}

// Curve skeleton of a 3-D mask by directional thinning: in each of six directions, border
// voxels that are simple and not curve ends are removed, sequentially, until nothing changes.
function thin3d(mask, w, h, d) {
  const img = Uint8Array.from(mask, v => (v ? 1 : 0)), plane = w * h;
  const get = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d ? 0 : img[z * plane + y * w + x]);
  const nb = new Uint8Array(27);
  const fill = (x, y, z) => { for (let j = 0; j < 27; j++) nb[j] = get(x + CUBE[j][0], y + CUBE[j][1], z + CUBE[j][2]); };
  const dirs = [[0, -1, 0], [0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
  let changed = true;
  while (changed) {
    changed = false;
    for (const [ddx, ddy, ddz] of dirs) {
      const cands = [];
      for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!img[z * plane + y * w + x] || get(x + ddx, y + ddy, z + ddz)) continue;
        fill(x, y, z);
        let cnt = 0; for (let j = 0; j < 27; j++) if (j !== 13 && nb[j]) cnt++;
        if (cnt <= 1) continue; // curve end
        if (isSimple(nb)) cands.push([x, y, z]);
      }
      for (const [x, y, z] of cands) {
        fill(x, y, z);
        let cnt = 0; for (let j = 0; j < 27; j++) if (j !== 13 && nb[j]) cnt++;
        if (cnt <= 1 || !isSimple(nb)) continue;
        img[z * plane + y * w + x] = 0; changed = true;
      }
    }
  }
  return img;
}

// Skeleton: Zhang and Suen (1984) thinning in 2-D, topology-preserving curve thinning in 3-D.
export function skeletonize(mask, vol) {
  const s = vol.d > 1 ? thin3d(mask, vol.w, vol.h, vol.d) : zhangSuen(mask, vol.w, vol.h);
  return removeCorners(s, vol);
}

// Thinning can leave staircase corners: a voxel with two perpendicular face neighbours that
// already touch each other diagonally. Removing it keeps the skeleton connected (it is a
// simple point) and makes it one voxel thin, so lengths are not overestimated.
function removeCorners(skel, vol) {
  const { w, h, d } = vol, plane = w * h, s = skel;
  const get = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d ? 0 : s[z * plane + y * w + x]);
  const nb = new Uint8Array(27);
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = z * plane + y * w + x; if (!s[i]) continue;
    for (let j = 0; j < 27; j++) nb[j] = get(x + CUBE[j][0], y + CUBE[j][1], z + CUBE[j][2]);
    const faces = FACES.filter(f => nb[f]);
    let corner = false;
    for (let a = 0; a < faces.length && !corner; a++) for (let b = a + 1; b < faces.length; b++) {
      const u = CUBE[faces[a]], v = CUBE[faces[b]];
      if (u[0] * v[0] + u[1] * v[1] + u[2] * v[2] === 0) { corner = true; break; }
    }
    if (!corner) continue;
    let cnt = 0; for (let j = 0; j < 27; j++) if (j !== 13 && nb[j]) cnt++;
    if (cnt < 2) continue;
    if (d > 1 ? isSimple(nb) : isSimple2d(nb)) s[i] = 0;
  }
  return s;
}

// 2-D simple point: the foreground 8-neighbours form one 8-connected group and the background
// 8-neighbours that are 4-connected to the pixel form one 4-connected group (middle plane of the cube).
const RING2 = [9, 10, 11, 12, 14, 15, 16, 17];
const ADJ8_2 = RING2.map(a => RING2.filter(b => b !== a && Math.max(Math.abs(CUBE[a][0] - CUBE[b][0]), Math.abs(CUBE[a][1] - CUBE[b][1])) === 1));
const ADJ4_2 = RING2.map(a => RING2.filter(b => Math.abs(CUBE[a][0] - CUBE[b][0]) + Math.abs(CUBE[a][1] - CUBE[b][1]) === 1));
function isSimple2d(nb) {
  const comps = (want, adj, seeds) => {
    const seen = new Set(); let c = 0;
    for (const s0 of seeds) {
      if (nb[s0] !== want || seen.has(s0)) continue;
      c++; const st = [s0]; seen.add(s0);
      while (st.length) { const j = st.pop(); for (const k of adj[RING2.indexOf(j)]) if (nb[k] === want && !seen.has(k)) { seen.add(k); st.push(k); } }
    }
    return c;
  };
  return comps(1, ADJ8_2, RING2) === 1 && comps(0, ADJ4_2, [10, 12, 14, 16]) === 1;
}

function stepLength(vol, i, j) {
  const a = coords(vol, i), b = coords(vol, j), s = vol.spacing;
  return Math.hypot((a[0] - b[0]) * s[0], (a[1] - b[1]) * s[1], (a[2] - b[2]) * s[2]);
}

// Length of a chain of skeleton voxels: walk from an end, always to the nearest
// unvisited neighbour, summing physical step lengths. Pieces the walk misses (small
// side bulges) are joined at the distance to the nearest visited voxel.
function chainLength(pixels, vol, off, closed) {
  if (pixels.length < 2) return 0;
  const set = new Set(pixels), visited = new Set();
  const inSet = i => neighbourIndices(vol, i, off).filter(j => set.has(j));
  let start = pixels.find(i => inSet(i).length <= 1) ?? pixels[0];
  let len = 0, cur = start; visited.add(cur);
  while (visited.size < set.size) {
    let next = -1, best = Infinity;
    for (const j of inSet(cur)) if (!visited.has(j)) { const s = stepLength(vol, cur, j); if (s < best) { best = s; next = j; } }
    if (next < 0) {
      // jump: nearest unvisited voxel adjacent to any visited voxel
      for (const v of visited) for (const j of inSet(v)) if (!visited.has(j)) { const s = stepLength(vol, v, j); if (s < best) { best = s; next = j; } }
      if (next < 0) break;
    }
    len += best; visited.add(next); cur = next;
  }
  if (closed && pixels.length > 2 && inSet(cur).includes(start)) len += stepLength(vol, cur, start);
  return len;
}

export function neighbourGroups(vol, skel, i, off = offsets(vol)) {
  const nb = neighbourIndices(vol, i, off).filter(j => skel[j]);
  if (nb.length <= 1) return nb.length;
  const c = nb.map(j => coords(vol, j)), seen = new Uint8Array(nb.length);
  let groups = 0;
  for (let a = 0; a < nb.length; a++) {
    if (seen[a]) continue;
    groups++; seen[a] = 1; const st = [a];
    while (st.length) {
      const p = st.pop();
      for (let b = 0; b < nb.length; b++) {
        if (seen[b]) continue;
        if (Math.max(Math.abs(c[p][0] - c[b][0]), Math.abs(c[p][1] - c[b][1]), Math.abs(c[p][2] - c[b][2])) === 1 &&
            Math.abs(c[p][0] - c[b][0]) + Math.abs(c[p][1] - c[b][1]) + Math.abs(c[p][2] - c[b][2]) === 1) { seen[b] = 1; st.push(b); }
      }
    }
  }
  return groups;
}

// Skeleton graph per connected piece: endpoints (one neighbour), junctions (clusters of
// voxels with three or more neighbours), branches (pieces between them), branch lengths in
// spacing units, and independent loops (cycles) = branches - nodes + 1 for each piece with
// junctions, 1 for a closed ring without junctions. A ring of a donut-shaped mitochondrion
// or a polygon of the ER network is one loop. dt (a distance transform of the object mask)
// gives the mean width, 2 x distance, along the skeleton.
export function skeletonGraph(skel, vol, { dt = null } = {}) {
  const n = skel.length, off = offsets(vol), deg = new Uint8Array(n);
  // Degree = number of separate groups among a voxel's skeleton neighbours (neighbours that
  // touch each other count once). A plain neighbour count would call every staircase corner
  // of a thinned line a junction.
  for (let i = 0; i < n; i++) if (skel[i]) deg[i] = neighbourGroups(vol, skel, i, off);
  const { labels: comp, count } = labelVolume(skel, vol);
  const junction = new Uint8Array(n), branchMask = new Uint8Array(n);
  // A junction is a voxel with three or more neighbour groups, plus any skeleton voxel next
  // to one, so the branches leaving a junction do not touch each other and merge.
  for (let i = 0; i < n; i++) if (skel[i] && deg[i] >= 3) { junction[i] = 1; for (const j of neighbourIndices(vol, i, off)) if (skel[j]) junction[j] = 1; }
  for (let i = 0; i < n; i++) branchMask[i] = skel[i] && !junction[i] ? 1 : 0;
  const { labels: jl } = labelVolume(junction, vol), { labels: bl, count: bn } = labelVolume(branchMask, vol);
  const obj = Array.from({ length: count + 1 }, (_, id) => ({ id, voxels: [], endpoints: 0, junctions: new Set(), branches: [], widthSum: 0, widthN: 0 }));
  const bpix = Array.from({ length: bn + 1 }, () => []);
  for (let i = 0; i < n; i++) {
    if (!skel[i]) continue;
    const o = obj[comp[i]];
    o.voxels.push(i);
    if (deg[i] <= 1) o.endpoints++;
    if (junction[i]) o.junctions.add(jl[i]);
    if (bl[i]) bpix[bl[i]].push(i);
    if (dt) { o.widthSum += 2 * dt[i]; o.widthN++; }
  }
  const attach = new Map(); // junction cluster id -> number of branch ends attached
  for (let b = 1; b <= bn; b++) {
    const px = bpix[b]; if (!px.length) continue;
    const touching = new Map(), adjVox = new Map();
    for (const i of px) for (const j of neighbourIndices(vol, i, off)) {
      if (!junction[j]) continue;
      const s = stepLength(vol, i, j), id = jl[j];
      if (!touching.has(id) || s < touching.get(id)) touching.set(id, s);
      if (!adjVox.has(id)) adjVox.set(id, new Set());
      adjVox.get(id).add(i);
    }
    // A branch whose two ends both reach the same cluster (a loop through one junction) attaches twice.
    for (const [id, set] of adjVox) {
      const v = [...set];
      const ends = v.length > 1 && v.some(a => v.some(b => b !== a && Math.max(...coords(vol, a).map((c, k) => Math.abs(c - coords(vol, b)[k]))) > 1)) ? 2 : 1;
      attach.set(id, (attach.get(id) || 0) + ends);
    }
    const ends = px.filter(i => deg[i] <= 1).length;
    const closed = !touching.size && !ends;
    let length = chainLength(px, vol, off, closed);
    for (const s of touching.values()) length += s;
    obj[comp[px[0]]].branches.push({ length, junctions: touching.size, endpoints: ends, voxels: px });
  }
  const objects = obj.slice(1).map(o => {
    // Free ends are counted on branches only. A one-voxel spur swallowed by a junction cluster
    // is not a branch, and a cluster with fewer than three attached branch ends is not a real
    // junction (a ring passing a tiny spur). For the cycle count every attached cluster is a node:
    // loops = branches - nodes + 1, and a closed ring with no node is one loop.
    const freeEnds = o.branches.reduce((s, b) => s + b.endpoints, 0);
    const clusters = [...o.junctions].filter(id => attach.get(id) > 0);
    const real = clusters.filter(id => attach.get(id) >= 3).length;
    const nodes = clusters.length + freeEnds;
    let loops;
    if (!o.branches.length) loops = 0;
    else if (!nodes) loops = o.branches.length === 1 && o.voxels.length > 2 ? 1 : 0;
    else loops = Math.max(0, o.branches.length - nodes + 1);
    const length = o.branches.reduce((s, b) => s + b.length, 0);
    return {
      id: o.id, skeleton_voxels: o.voxels.length, length, endpoints: freeEnds, junctions: real,
      branches: real || loops ? o.branches.length : Math.min(1, o.branches.length), loops, branch_lengths: o.branches.map(b => b.length),
      mean_width: o.widthN ? o.widthSum / o.widthN : null, voxels: o.voxels, branchList: o.branches,
    };
  });
  return { objects, labels: comp, count, degree: deg, junction };
}

// Remove terminal branches shorter than minLength (spurs left by thinning a thick or
// noisy outline). Repeated twice, so a spur exposed by removing another is also pruned.
export function pruneSpurs(skel, vol, minLength) {
  if (!(minLength > 0)) return skel;
  let s = Uint8Array.from(skel);
  for (let it = 0; it < 2; it++) {
    const g = skeletonGraph(s, vol);
    let removed = false;
    for (const o of g.objects) {
      if (!o.junctions) continue; // never shorten an unbranched piece
      for (const b of o.branchList) if (b.endpoints >= 1 && b.junctions >= 1 && b.length < minLength) { for (const i of b.voxels) s[i] = 0; removed = true; }
    }
    if (!removed) break;
    s = skeletonize(s, vol); // re-thin the junction clusters left behind
  }
  return s;
}

// ---------- orientation ----------

// Structure tensor: gradients by Gaussian derivatives at sigmaGrad, averaged with a Gaussian
// window sigmaWin. The fibre direction is the eigenvector with the smallest eigenvalue
// (the direction along which intensity changes least). Coherency is (l1 - l2) / (l1 + l2)
// in 2-D, and (l2 - l3) / (l2 + l3) in 3-D, with eigenvalues in decreasing order: 1 for an
// ideal straight fibre, 0 for an isotropic region. Returns unit direction vectors
// (x right, y up, z towards higher planes), coherency and energy (the trace).
export function structureTensor(vol, { sigmaGrad = 1, sigmaWin = 3 } = {}) {
  const sg = axisSigmas(vol, sigmaGrad), three = vol.d > 1, n = vol.data.length;
  const g = [gaussianDerivative(vol, sg, [1, 0, 0]), gaussianDerivative(vol, sg, [0, 1, 0])];
  if (three) g.push(gaussianDerivative(vol, sg, [0, 0, 1]));
  // physical gradients, so an anisotropic stack does not bias the direction
  for (let a = 0; a < g.length; a++) for (let i = 0; i < n; i++) g[a][i] /= vol.spacing[a];
  const prod = (a, b) => { const p = new Float64Array(n); for (let i = 0; i < n; i++) p[i] = g[a][i] * g[b][i]; return smooth(like(vol, p), sigmaWin); };
  const J = { xx: prod(0, 0), yy: prod(1, 1), xy: prod(0, 1) };
  if (three) { J.zz = prod(2, 2); J.xz = prod(0, 2); J.yz = prod(1, 2); }
  const dir = new Float64Array(3 * n), coherency = new Float64Array(n), energy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!three) {
      const a = J.xx[i], b = J.xy[i], c = J.yy[i], tr = a + c, t = Math.sqrt((a - c) ** 2 + 4 * b * b);
      energy[i] = tr; coherency[i] = tr > 1e-20 ? t / tr : 0;
      const grad = 0.5 * Math.atan2(2 * b, a - c), f = grad + Math.PI / 2; // image coords, y down
      dir[3 * i] = Math.cos(f); dir[3 * i + 1] = -Math.sin(f); dir[3 * i + 2] = 0;
    } else {
      const [l1, l2, l3] = eig3(J.xx[i], J.yy[i], J.zz[i], J.xy[i], J.yz[i], J.xz[i]);
      energy[i] = l1 + l2 + l3; coherency[i] = l2 + l3 > 1e-20 ? (l2 - l3) / (l2 + l3) : 0;
      const v = eigvec3(J.xx[i], J.yy[i], J.zz[i], J.xy[i], J.yz[i], J.xz[i], l3);
      dir[3 * i] = v[0]; dir[3 * i + 1] = -v[1]; dir[3 * i + 2] = v[2];
    }
  }
  return { dir, coherency, energy };
}

// Local axis of line-like structures: the Hessian eigenvector with the smallest absolute
// eigenvalue (the direction of least curvature) at scale sigmaXY. Unit vectors with x right,
// y up and z towards higher planes, in physical units. More local than the structure tensor,
// so the edges of a cell body do not pull filament directions.
export function ridgeDirections(vol, sigmaXY, mask = null) {
  const H = hessian(vol, sigmaXY), n = vol.data.length, dir = new Float64Array(3 * n), s = axisSigmas(vol, sigmaXY), sp = vol.spacing;
  // back to physical second derivatives: divide each term by the scale normalisation and the spacings
  const k = [1 / (s[0] * s[0] * sp[0] * sp[0]), 1 / (s[1] * s[1] * sp[1] * sp[1]), vol.d > 1 ? 1 / (s[2] * s[2] * sp[2] * sp[2]) : 0];
  for (let i = 0; i < n; i++) {
    if (mask && !mask[i]) continue;
    if (vol.d === 1) {
      const a = H.xx[i] * k[0], b = H.xy[i] * Math.sqrt(k[0] * k[1]), d = H.yy[i] * k[1];
      const t = Math.sqrt(((a - d) / 2) ** 2 + b * b), m = (a + d) / 2, e1 = m + t, e2 = m - t, l = Math.abs(e1) < Math.abs(e2) ? e1 : e2;
      let vx = b, vy = l - a; if (Math.abs(b) < 1e-20) { vx = Math.abs(a) <= Math.abs(d) ? 1 : 0; vy = Math.abs(a) <= Math.abs(d) ? 0 : 1; }
      const nv = Math.hypot(vx, vy) || 1; dir[3 * i] = vx / nv; dir[3 * i + 1] = -vy / nv;
    } else {
      const a = H.xx[i] * k[0], b = H.yy[i] * k[1], c = H.zz[i] * k[2];
      const d = H.xy[i] * Math.sqrt(k[0] * k[1]), e = H.yz[i] * Math.sqrt(k[1] * k[2]), f = H.xz[i] * Math.sqrt(k[0] * k[2]);
      const ev = eig3(a, b, c, d, e, f), l = ev.reduce((p, q) => (Math.abs(q) < Math.abs(p) ? q : p));
      const v = eigvec3(a, b, c, d, e, f, l);
      dir[3 * i] = v[0]; dir[3 * i + 1] = -v[1]; dir[3 * i + 2] = v[2];
    }
  }
  return dir;
}

// Local fibre axis along a skeleton: for each skeleton voxel, the principal axis of the
// skeleton voxels within radius (spacing units) around it. It depends only on the centre line,
// so it is not misled by a flattened cross-section (fibres in a Z-stack usually look wider in Z).
// Returns unit vectors (x right, y up, z up the stack) for skeleton voxels, zeros elsewhere.
export function skeletonDirections(skel, vol, radius) {
  const sp = vol.spacing, n = skel.length, dir = new Float64Array(3 * n), pts = [];
  for (let i = 0; i < n; i++) if (skel[i]) { const [x, y, z] = coords(vol, i); pts.push([i, x * sp[0], y * sp[1], z * sp[2]]); }
  const cell = radius, key = (a, b, c) => `${Math.floor(a / cell)},${Math.floor(b / cell)},${Math.floor(c / cell)}`, grid = new Map();
  for (const p of pts) { const k = key(p[1], p[2], p[3]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
  const r2 = radius * radius;
  for (const [i, X, Y, Z] of pts) {
    const cx = Math.floor(X / cell), cy = Math.floor(Y / cell), cz = Math.floor(Z / cell), near = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++)
      for (const q of grid.get(`${cx + a},${cy + b},${cz + c}`) || []) if ((q[1] - X) ** 2 + (q[2] - Y) ** 2 + (q[3] - Z) ** 2 <= r2) near.push(q);
    if (near.length < 3) continue;
    let mx = 0, my = 0, mz = 0; for (const q of near) { mx += q[1]; my += q[2]; mz += q[3]; }
    mx /= near.length; my /= near.length; mz /= near.length;
    const C = [0, 0, 0, 0, 0, 0];
    for (const q of near) { const a = q[1] - mx, b = q[2] - my, c = q[3] - mz; C[0] += a * a; C[1] += b * b; C[2] += c * c; C[3] += a * b; C[4] += b * c; C[5] += a * c; }
    const l = eig3(...C)[0], v = eigvec3(...C, l);
    dir[3 * i] = v[0]; dir[3 * i + 1] = -v[1]; dir[3 * i + 2] = v[2];
  }
  return dir;
}

// Nematic order of axial directions (unit vectors, optional weights). 2-D: S = |<e^(2i theta)>|,
// 1 when all are parallel and 0 for isotropic. 3-D: largest eigenvalue of Q = <(3 n n^T - I) / 2>,
// also 1 for parallel and 0 for isotropic. Returns the director (mean axis) too.
export function nematicOrder(dirs, weights, three) {
  const n = dirs.length / 3;
  if (!three) {
    let c = 0, s = 0, W = 0;
    for (let i = 0; i < n; i++) {
      const wt = weights ? weights[i] : 1; if (!(wt > 0)) continue;
      const t = Math.atan2(dirs[3 * i + 1], dirs[3 * i]);
      c += wt * Math.cos(2 * t); s += wt * Math.sin(2 * t); W += wt;
    }
    if (!W) return { order: null, director: null, direction_deg: null };
    let deg = 0.5 * Math.atan2(s, c) * 180 / Math.PI; if (deg < 0) deg += 180;
    const r = deg * Math.PI / 180;
    return { order: Math.hypot(c, s) / W, director: [Math.cos(r), Math.sin(r), 0], direction_deg: deg };
  }
  const Q = [0, 0, 0, 0, 0, 0]; let W = 0; // xx yy zz xy yz xz
  for (let i = 0; i < n; i++) {
    const wt = weights ? weights[i] : 1; if (!(wt > 0)) continue;
    const x = dirs[3 * i], y = dirs[3 * i + 1], z = dirs[3 * i + 2];
    Q[0] += wt * x * x; Q[1] += wt * y * y; Q[2] += wt * z * z; Q[3] += wt * x * y; Q[4] += wt * y * z; Q[5] += wt * x * z; W += wt;
  }
  if (!W) return { order: null, director: null, direction_deg: null };
  const M = Q.map(v => v / W), l = eig3(...M)[0];
  const v = eigvec3(...M, l);
  let deg = Math.atan2(v[1], v[0]) * 180 / Math.PI; if (deg < 0) deg += 180;
  return { order: (3 * l - 1) / 2, director: v, direction_deg: deg, elevation_deg: Math.asin(Math.min(1, Math.abs(v[2]))) * 180 / Math.PI };
}

// ---------- object shape ----------

// Second-moment ellipse or ellipsoid of each labelled object, in spacing units:
// centroid, axis lengths (4 x sqrt of each covariance eigenvalue, equal to skimage regionprops
// axis_major_length and axis_minor_length),
// elongation (major / minor), and the major axis direction.
export function shapes(labels, count, vol) {
  const S = Array.from({ length: count + 1 }, () => new Float64Array(10)); // n sx sy sz sxx syy szz sxy syz sxz
  const [px, py, pz] = vol.spacing;
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]; if (!l) continue;
    const [x0, y0, z0] = coords(vol, i), x = x0 * px, y = y0 * py, z = z0 * pz, s = S[l];
    s[0]++; s[1] += x; s[2] += y; s[3] += z; s[4] += x * x; s[5] += y * y; s[6] += z * z; s[7] += x * y; s[8] += y * z; s[9] += x * z;
  }
  return S.map((s, id) => {
    if (!s[0]) return null;
    const n = s[0], cx = s[1] / n, cy = s[2] / n, cz = s[3] / n;
    const a = s[4] / n - cx * cx, b = s[5] / n - cy * cy, c = vol.d > 1 ? s[6] / n - cz * cz : 0;
    const d = s[7] / n - cx * cy, e = vol.d > 1 ? s[8] / n - cy * cz : 0, f = vol.d > 1 ? s[9] / n - cx * cz : 0;
    let ev, axis;
    if (vol.d > 1) { ev = eig3(a, b, c, d, e, f); axis = eigvec3(a, b, c, d, e, f, ev[0]); }
    else {
      const t = Math.sqrt(((a - b) / 2) ** 2 + d * d); ev = [(a + b) / 2 + t, Math.max(0, (a + b) / 2 - t)];
      const th = 0.5 * Math.atan2(2 * d, a - b); axis = [Math.cos(th), Math.sin(th), 0];
    }
    const L = ev.map(v => 4 * Math.sqrt(Math.max(0, v)));
    const minor = L[L.length - 1];
    // A one-voxel-wide line has minor axis 0: its elongation is infinite. A single voxel is round.
    const elongation = minor > 1e-9 ? L[0] / minor : (L[0] > 1e-9 ? Infinity : 1);
    return { id, voxels: n, size: n * px * py * (vol.d > 1 ? pz : 1), cx: cx / px, cy: cy / py, cz: vol.d > 1 ? cz / pz : 0, axes: L, major: L[0], minor, elongation, axis: [axis[0], -axis[1], axis[2]] };
  });
}

// ---------- proximity between channels ----------

// How close organelle A lies to organelle B: for a mask A, the share of A voxels within
// distance of a B voxel and the mean distance of A voxels to B; for points A (spot
// centres), the same per point. Distances are Euclidean in spacing units.
export function proximity(vol, B, { maskA = null, pointsA = null, distance = 0.3, dtToB = null } = {}) {
  const inv = dtToB ? null : Uint8Array.from(B, v => (v ? 0 : 1));
  const dt = dtToB || distanceTransform(inv, vol);
  let any = false; for (let i = 0; i < B.length; i++) if (B[i]) { any = true; break; }
  if (!any) return { n: 0, fraction_within: null, mean_distance: null, median_distance: null, dtToB: dt };
  const ds = [];
  if (pointsA) for (const p of pointsA) {
    const x = Math.min(vol.w - 1, Math.max(0, Math.round(p.x))), y = Math.min(vol.h - 1, Math.max(0, Math.round(p.y))), z = Math.min(vol.d - 1, Math.max(0, Math.round(p.z || 0)));
    ds.push(dt[z * vol.w * vol.h + y * vol.w + x]);
  } else for (let i = 0; i < maskA.length; i++) if (maskA[i]) ds.push(dt[i]);
  const within = ds.filter(d => d <= distance).length;
  return { n: ds.length, fraction_within: ds.length ? within / ds.length : null, mean_distance: meanOf(ds), median_distance: medianOf(ds), dtToB: dt };
}

// ---------- statistics and time series ----------

export function slope(xs, ys) {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i]; if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const den = n * sxx - sx * sx;
  return n >= 2 && den ? (n * sxy - sx * sy) / den : null;
}

// For each numeric column of per-frame rows: first and last value, change, and the
// least-squares trend per minute when the frame interval (s) is known, per frame otherwise.
export function trends(rows, keys, frameInterval = null) {
  const xs = rows.map((r, i) => (frameInterval ? i * frameInterval / 60 : i));
  const out = {};
  for (const k of keys) {
    const ys = rows.map(r => (Number.isFinite(r[k]) ? r[k] : NaN));
    const finite = ys.filter(Number.isFinite);
    if (!finite.length) continue;
    out[k] = { first: finite[0], last: finite[finite.length - 1], change: finite[finite.length - 1] - finite[0], slope: slope(xs, ys), slope_unit: frameInterval ? 'per minute' : 'per frame' };
  }
  return out;
}

export function meanOf(a) { const f = a.filter(Number.isFinite); return f.length ? f.reduce((s, v) => s + v, 0) / f.length : null; }
export function sdOf(a) { const f = a.filter(Number.isFinite); if (f.length < 2) return null; const m = meanOf(f); return Math.sqrt(f.reduce((s, v) => s + (v - m) ** 2, 0) / (f.length - 1)); }
export function medianOf(a) { const f = a.filter(Number.isFinite).sort((x, y) => x - y); if (!f.length) return null; const k = (f.length - 1) / 2; return (f[Math.floor(k)] + f[Math.ceil(k)]) / 2; }
export function round(v, d = 4) { return v == null || !Number.isFinite(v) ? null : +v.toFixed(d); }

// Units for reports: µm when calibrated, otherwise pixels (voxels).
export function units(vol) {
  const len = vol.calibrated ? 'um' : 'px';
  return { length: len, area: vol.calibrated ? 'um2' : 'px2', volume: vol.calibrated && vol.zCalibrated ? 'um3' : 'voxels', size: vol.d > 1 ? (vol.calibrated && vol.zCalibrated ? 'um3' : 'voxels') : (vol.calibrated ? 'um2' : 'px2') };
}
