// Shape analysis of organelles that form networks, tubules, fragments or filaments:
// mitochondria, endoplasmic reticulum (ER), Golgi, actin and tubulin. 2-D, 3-D and over time.
//
// 1. Segment: Gaussian smoothing, then Otsu (or a fixed threshold) on either the smoothed image
//    or, in 2-D, a ridge filter that brightens thin tubules (multi-scale Hessian "tubeness").
// 2. Skeleton: topology-preserving thinning that removes simple points and keeps curve ends
//    (8-connected in 2-D, 26-connected in 3-D).
// 3. Graph: endpoints, junctions (touching junction pixels count once), branches with lengths,
//    and loops (independent cycles = branches - nodes + connected parts).
// 4. Per object: area or volume, skeleton length, branches, junctions, loops, holes (2-D),
//    elongation, and a class (punctate, rod, network or ring).
// 5. Organelle summaries: mitochondrial fragmentation, ER sheet fraction and mesh, Golgi
//    fragmentation and dispersion, actin and tubulin orientation and alignment.
// 6. Time: the same metrics per time point, plus fission and fusion candidates from overlaps.
//
// Validated on synthetic shapes with known answers and compared with scikit-image: Experimental.

import { otsu } from './labels.js?v=069e3be880';

// ---------- volume helpers (a 2-D image is a volume with one plane) ----------

const flatten = (planes, n) => { const out = new Float64Array(planes.length * n); planes.forEach((p, z) => out.set(p, z * n)); return out; };

function convolveAxis(src, w, h, d, kernel, axis) {
  const out = new Float64Array(src.length), r = (kernel.length - 1) / 2;
  const len = axis === 0 ? w : axis === 1 ? h : d, stride = axis === 0 ? 1 : axis === 1 ? w : w * h;
  const refl = i => { const period = 2 * len; i = ((i % period) + period) % period; return i < len ? i : period - 1 - i; };
  const line = new Float64Array(len);
  const outer = axis === 0 ? h * d : axis === 1 ? w * d : w * h;
  for (let o = 0; o < outer; o++) {
    let base;
    if (axis === 0) base = o * w;
    else if (axis === 1) { const z = Math.floor(o / w), x = o % w; base = z * w * h + x; }
    else base = o;
    for (let i = 0; i < len; i++) line[i] = src[base + i * stride];
    for (let i = 0; i < len; i++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += kernel[k + r] * line[refl(i - k)]; // convolution
      out[base + i * stride] = s;
    }
  }
  return out;
}

// Gaussian kernel and its derivatives as scipy.ndimage builds them (truncate 4).
export function gaussianKernelN(sigma, order = 0, truncate = 4) {
  const r = Math.max(1, Math.round(truncate * sigma)), k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-0.5 * (i / sigma) ** 2); k[i + r] = v; s += v; }
  const s2 = sigma * sigma;
  for (let i = -r; i <= r; i++) {
    k[i + r] /= s;
    if (order === 1) k[i + r] *= -i / s2;
    if (order === 2) k[i + r] *= (i * i - s2) / (s2 * s2);
  }
  return k;
}

// Gaussian (order 0, 1 or 2 per axis), sigma in pixels per axis, reflect boundary,
// matching scipy.ndimage.gaussian_filter(order=...).
export function gaussianNd(src, w, h, d, sigmas, orders = [0, 0, 0]) {
  let out = src;
  for (let a = 0; a < (d > 1 ? 3 : 2); a++) {
    if (!(sigmas[a] > 0)) continue;
    out = convolveAxis(out, w, h, d, gaussianKernelN(sigmas[a], orders[a] || 0), a);
  }
  return out;
}

// Exact Euclidean distance transform (Felzenszwalb), anisotropic spacing, any dimension up to 3.
function edt1d(f, n, sp) {
  const d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  const pos = i => i * sp;
  for (let q = 1; q < n; q++) {
    let s;
    while (true) {
      const p = v[k];
      s = ((f[q] + pos(q) ** 2) - (f[p] + pos(p) ** 2)) / (2 * (pos(q) - pos(p)));
      if (s <= z[k] && k > 0) k--; else break;
    }
    if (s <= z[k]) { v[0] = q; z[0] = -Infinity; z[1] = Infinity; k = 0; continue; }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < pos(q)) k++; d[q] = (pos(q) - pos(v[k])) ** 2 + f[v[k]]; }
  return d;
}

export function distanceTransformNd(mask, w, h, d, spacing = [1, 1, 1]) {
  const INF = 1e20;
  let g = Float64Array.from(mask, m => m ? INF : 0);
  const axes = d > 1 ? [0, 1, 2] : [0, 1];
  for (const a of axes) {
    const len = a === 0 ? w : a === 1 ? h : d, stride = a === 0 ? 1 : a === 1 ? w : w * h;
    const line = new Float64Array(len);
    const outer = a === 0 ? h * d : a === 1 ? w * d : w * h;
    for (let o = 0; o < outer; o++) {
      const base = a === 0 ? o * w : a === 1 ? Math.floor(o / w) * w * h + (o % w) : o;
      for (let i = 0; i < len; i++) line[i] = g[base + i * stride];
      const r = edt1d(line, len, spacing[a]);
      for (let i = 0; i < len; i++) g[base + i * stride] = r[i];
    }
  }
  return g.map((v, i) => mask[i] ? Math.sqrt(v) : 0);
}

function neighbourOffsets(d) {
  const out = [];
  for (let dz = (d > 1 ? -1 : 0); dz <= (d > 1 ? 1 : 0); dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
    if (dx || dy || dz) out.push([dx, dy, dz]);
  return out;
}

function forNeighbours(i, w, h, d, offsets, fn) {
  const n = w * h, z = Math.floor(i / n), r = i - z * n, y = Math.floor(r / w), x = r - y * w;
  for (const [dx, dy, dz] of offsets) {
    const X = x + dx, Y = y + dy, Z = z + dz;
    if (X < 0 || Y < 0 || Z < 0 || X >= w || Y >= h || Z >= d) continue;
    fn(Z * n + Y * w + X, dx, dy, dz);
  }
}

// Connected components (8 in 2-D, 26 in 3-D) of a flat mask. Returns { labels, count }.
export function labelNd(mask, w, h, d) {
  const labels = new Int32Array(mask.length), off = neighbourOffsets(d), stack = [];
  let count = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || labels[i]) continue;
    labels[i] = ++count; stack.push(i);
    while (stack.length) { const p = stack.pop(); forNeighbours(p, w, h, d, off, q => { if (mask[q] && !labels[q]) { labels[q] = count; stack.push(q); } }); }
  }
  return { labels, count };
}

// ---------- segmentation ----------

// Bright tubular structures: max over scales of sigma^2 * max(0, -lambda_min) of the Hessian (2-D).
export function tubeness2d(plane, w, h, scales = [1, 2]) {
  const out = new Float64Array(w * h);
  for (const s of scales) {
    const xx = gaussianNd(plane, w, h, 1, [s, s], [2, 0]);
    const yy = gaussianNd(plane, w, h, 1, [s, s], [0, 2]);
    const xy = gaussianNd(plane, w, h, 1, [s, s], [1, 1]);
    for (let i = 0; i < out.length; i++) {
      const tr = (xx[i] + yy[i]) / 2, disc = Math.sqrt(((xx[i] - yy[i]) / 2) ** 2 + xy[i] ** 2);
      const v = s * s * Math.max(0, -(tr - disc));
      if (v > out[i]) out[i] = v;
    }
  }
  return out;
}

export function segmentNetwork(planes, w, h, { smooth = 1, ridge = false, scales = [1, 2], threshold = null, minSize = 10, calibration = null } = {}) {
  const d = planes.length, n = w * h;
  const raw = flatten(planes, n);
  const zs = d > 1 && calibration?.x && calibration?.z ? smooth * calibration.x / calibration.z : smooth;
  let image = smooth > 0 ? gaussianNd(raw, w, h, d, [smooth, smooth, zs]) : raw;
  let usedRidge = false;
  if (ridge && d === 1) { image = tubeness2d(raw, w, h, scales); usedRidge = true; }
  const t = threshold != null ? threshold : otsu(image);
  let mask = Uint8Array.from(image, v => v > t ? 1 : 0);
  const { labels, count } = labelNd(mask, w, h, d);
  const sizes = new Int32Array(count + 1); for (const l of labels) if (l) sizes[l]++;
  for (let i = 0; i < mask.length; i++) if (mask[i] && sizes[labels[i]] < minSize) mask[i] = 0;
  return { mask, image, threshold: t, parameters: { smoothing_sigma_px: smooth, ridge_filter: usedRidge ? `Hessian tubeness, scales ${scales.join(', ')} px` : 'none', threshold_rule: threshold != null ? 'fixed' : 'Otsu', threshold: +t.toPrecision(6), min_size_px: minSize, connectivity: d > 1 ? 26 : 8 } };
}

// ---------- skeleton ----------

// Neighbourhood tables for the simple-point test.
const CUBE = (() => {
  const pos = []; for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) pos.push([x, y, z]);
  const centre = 13;
  const fgAdj = pos.map((p, i) => pos.map((q, j) => j).filter(j => j !== i && j !== centre && Math.max(Math.abs(p[0] - pos[j][0]), Math.abs(p[1] - pos[j][1]), Math.abs(p[2] - pos[j][2])) === 1));
  const in18 = pos.map(p => Math.abs(p[0]) + Math.abs(p[1]) + Math.abs(p[2]) <= 2);
  const bgAdj = pos.map((p, i) => pos.map((q, j) => j).filter(j => j !== centre && in18[j] && Math.abs(p[0] - pos[j][0]) + Math.abs(p[1] - pos[j][1]) + Math.abs(p[2] - pos[j][2]) === 1));
  const face = pos.map(p => Math.abs(p[0]) + Math.abs(p[1]) + Math.abs(p[2]) === 1);
  return { pos, centre, fgAdj, bgAdj, in18, face };
})();
const SQUARE = (() => {
  const pos = []; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) pos.push([x, y]);
  const centre = 4;
  const fgAdj = pos.map((p, i) => pos.map((q, j) => j).filter(j => j !== i && j !== centre && Math.max(Math.abs(p[0] - pos[j][0]), Math.abs(p[1] - pos[j][1])) === 1));
  const bgAdj = pos.map((p, i) => pos.map((q, j) => j).filter(j => j !== centre && Math.abs(p[0] - pos[j][0]) + Math.abs(p[1] - pos[j][1]) === 1));
  const face = pos.map(p => Math.abs(p[0]) + Math.abs(p[1]) === 1);
  return { pos, centre, fgAdj, bgAdj, in18: pos.map(() => true), face };
})();

function components(nb, T, wanted, adj, seedFilter) {
  const seen = new Uint8Array(nb.length); let c = 0;
  for (let i = 0; i < nb.length; i++) {
    if (i === T.centre || seen[i] || nb[i] !== wanted || !T.in18[i] && wanted === 0) continue;
    const stack = [i]; seen[i] = 1; let hit = !seedFilter;
    while (stack.length) {
      const p = stack.pop(); if (seedFilter && seedFilter(p)) hit = true;
      for (const q of adj[p]) if (!seen[q] && nb[q] === wanted && (wanted === 1 || T.in18[q])) { seen[q] = 1; stack.push(q); }
    }
    if (hit) c++;
  }
  return c;
}

function neighbourhood(m, i, w, h, d, T) {
  const n = w * h, z = Math.floor(i / n), r = i - z * n, y = Math.floor(r / w), x = r - y * w;
  const nb = new Uint8Array(T.pos.length);
  T.pos.forEach((p, k) => {
    const X = x + p[0], Y = y + p[1], Z = z + (p[2] || 0);
    nb[k] = X >= 0 && Y >= 0 && Z >= 0 && X < w && Y < h && Z < d ? m[Z * n + Y * w + X] : 0;
  });
  return nb;
}

function isSimple(nb, T) {
  if (components(nb, T, 1, T.fgAdj) !== 1) return false;
  return components(nb, T, 0, T.bgAdj, k => T.face[k]) === 1;
}

// Thinning to a one-pixel-wide skeleton that keeps topology and curve ends.
export function skeletonize(mask, w, h, d = 1) {
  const m = Uint8Array.from(mask, v => v ? 1 : 0);
  const T = d > 1 ? CUBE : SQUARE;
  const dirs = d > 1 ? [[0, -1, 0], [0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] : [[0, -1], [0, 1], [1, 0], [-1, 0]];
  const n = w * h;
  let changed = true;
  while (changed) {
    changed = false;
    for (const [dx, dy, dz = 0] of dirs) {
      const cand = [];
      for (let i = 0; i < m.length; i++) {
        if (!m[i]) continue;
        const z = Math.floor(i / n), r = i - z * n, y = Math.floor(r / w), x = r - y * w;
        const X = x + dx, Y = y + dy, Z = z + dz;
        const border = X < 0 || Y < 0 || Z < 0 || X >= w || Y >= h || Z >= d || !m[Z * n + Y * w + X];
        if (border) cand.push(i);
      }
      for (const i of cand) {
        const nb = neighbourhood(m, i, w, h, d, T);
        let count = 0; for (let k = 0; k < nb.length; k++) if (k !== T.centre && nb[k]) count++;
        if (count <= 1) continue; // curve end or isolated point
        if (isSimple(nb, T)) { m[i] = 0; changed = true; }
      }
    }
  }
  return m;
}

// ---------- skeleton graph ----------

export function skeletonGraph(skel, w, h, d = 1, calibration = null) {
  const sx = calibration?.x || 1, sy = calibration?.y || calibration?.x || 1, sz = d > 1 ? (calibration?.z || 1) : 0;
  const off = neighbourOffsets(d);
  const degree = new Uint8Array(skel.length);
  const pix = [];
  for (let i = 0; i < skel.length; i++) if (skel[i]) { pix.push(i); let c = 0; forNeighbours(i, w, h, d, off, q => { if (skel[q]) c++; }); degree[i] = c; }
  // Nodes: endpoints (degree <= 1) and junction clusters (degree >= 3, touching ones merged).
  const node = new Int32Array(skel.length).fill(-1);
  const nodes = [];
  for (const i of pix) {
    if (node[i] >= 0) continue;
    if (degree[i] <= 1) { node[i] = nodes.length; nodes.push({ kind: degree[i] === 0 ? 'isolated' : 'end', pixels: [i] }); continue; }
    if (degree[i] < 3) continue;
    const id = nodes.length, stack = [i], members = []; node[i] = id;
    while (stack.length) { const p = stack.pop(); members.push(p); forNeighbours(p, w, h, d, off, q => { if (skel[q] && degree[q] >= 3 && node[q] < 0) { node[q] = id; stack.push(q); } }); }
    nodes.push({ kind: 'junction', pixels: members });
  }
  const step = (a, b) => {
    const n = w * h, za = Math.floor(a / n), zb = Math.floor(b / n), ra = a - za * n, rb = b - zb * n;
    const ya = Math.floor(ra / w), yb = Math.floor(rb / w), xa = ra - ya * w, xb = rb - yb * w;
    return Math.sqrt(((xa - xb) * sx) ** 2 + ((ya - yb) * sy) ** 2 + ((za - zb) * sz) ** 2);
  };
  const visited = new Uint8Array(skel.length);
  const edges = []; const directPairs = new Set();
  nodes.forEach((nd, id) => {
    for (const p of nd.pixels) {
      forNeighbours(p, w, h, d, off, q => {
        if (!skel[q] || node[q] === id) return;
        if (node[q] >= 0) { // two nodes touching directly
          const key = `${Math.min(p, q)}-${Math.max(p, q)}`;
          if (!directPairs.has(key)) { directPairs.add(key); edges.push({ a: id, b: node[q], length: step(p, q), pixels: [] }); }
          return;
        }
        if (visited[q]) return;
        let prev = p, cur = q, length = step(p, q); const path = [q]; visited[q] = 1; let first = true;
        while (true) {
          let nextNode = -1, nextPix = -1, nodePix = -1;
          forNeighbours(cur, w, h, d, off, r => {
            if (!skel[r] || r === prev) return;
            if (node[r] >= 0) { if (first && node[r] === id) return; if (nextNode < 0) { nextNode = node[r]; nodePix = r; } return; }
            if (!visited[r] && nextPix < 0) nextPix = r;
          });
          first = false;
          if (nextNode >= 0 && (nextPix < 0 || degree[cur] <= 2)) { length += step(cur, nodePix); edges.push({ a: id, b: nextNode, length, pixels: path }); break; }
          if (nextPix < 0) { edges.push({ a: id, b: id, length, pixels: path, open: true }); break; }
          length += step(cur, nextPix); prev = cur; cur = nextPix; visited[cur] = 1; path.push(cur);
        }
      });
    }
  });
  // Closed loops with no node (a clean ring): one node and one self-loop each.
  for (const i of pix) {
    if (visited[i] || node[i] >= 0) continue;
    const id = nodes.length; nodes.push({ kind: 'loop', pixels: [i] }); node[i] = id; visited[i] = 1;
    let prev = -1, cur = i, length = 0; const path = [];
    while (true) {
      let nxt = -1; forNeighbours(cur, w, h, d, off, r => { if (skel[r] && r !== prev && !visited[r] && nxt < 0) nxt = r; });
      if (nxt < 0) { length += step(cur, i); break; }
      length += step(cur, nxt); prev = cur; cur = nxt; visited[cur] = 1; path.push(cur);
    }
    edges.push({ a: id, b: id, length, pixels: path });
  }
  // Connected parts of the node graph and independent cycles.
  const parent = nodes.map((_, i) => i);
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (const e of edges) { const A = find(e.a), B = find(e.b); if (A !== B) parent[A] = B; }
  const roots = new Set(nodes.map((_, i) => find(i)));
  const realEdges = edges.filter(e => !e.open);
  return {
    nodes, edges: realEdges, node, degree,
    endpoints: nodes.filter(nd => nd.kind === 'end').length,
    junctions: nodes.filter(nd => nd.kind === 'junction').length,
    branches: realEdges.length,
    loops: realEdges.length - nodes.length + roots.size,
    totalLength: realEdges.reduce((a, e) => a + e.length, 0),
    parts: roots.size,
  };
}

// Remove end branches shorter than minLength (spurs from rough outlines), once.
export function pruneSpurs(skel, w, h, d, minLength, calibration = null) {
  if (!(minLength > 0)) return skel;
  const g = skeletonGraph(skel, w, h, d, calibration);
  const out = Uint8Array.from(skel);
  for (const e of g.edges) {
    const A = g.nodes[e.a], B = g.nodes[e.b];
    const endToJunction = (A.kind === 'end' && B.kind === 'junction') || (B.kind === 'end' && A.kind === 'junction');
    if (!endToJunction || e.length >= minLength) continue;
    for (const p of e.pixels) out[p] = 0;
    for (const p of (A.kind === 'end' ? A : B).pixels) out[p] = 0;
  }
  return out;
}

// ---------- per-object measurements ----------

function holesPerObject(mask, labels, w, h) { // 2-D: background parts (4-connected) not touching the border
  const bg = new Int32Array(mask.length).fill(0), owner = new Map(); let id = 0;
  for (let s = 0; s < mask.length; s++) {
    if (mask[s] || bg[s]) continue;
    id++; const stack = [s]; bg[s] = id; let border = false; let adj = 0;
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = (p - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const q = Y * w + X;
        if (mask[q]) { if (!adj) adj = labels[q]; continue; }
        if (!bg[q]) { bg[q] = id; stack.push(q); }
      }
    }
    if (!border && adj) owner.set(adj, (owner.get(adj) || 0) + 1);
  }
  return owner;
}

export const CLASS_RULES = 'ring: encloses a hole (2-D) or its skeleton has a loop, with at most one junction. network: one or more junctions. rod: elongation (major/minor axis) >= 2 or skeleton length >= 2 x equivalent diameter. punctate: everything else.';

export function measureNetworkObjects(mask, w, h, d = 1, { calibration = null, minSpur = 3 } = {}) {
  const sx = calibration?.x || 1, sy = calibration?.y || calibration?.x || 1, sz = d > 1 ? (calibration?.z || 1) : 1;
  const unitArea = d > 1 ? sx * sy * sz : sx * sy;
  const { labels, count } = labelNd(mask, w, h, d);
  let skel = skeletonize(mask, w, h, d);
  // minSpur is in pixels; lengths are in calibrated units, so convert. Two rounds, because
  // removing one spur can expose another.
  if (minSpur > 0) for (let k = 0; k < 2; k++) skel = pruneSpurs(skel, w, h, d, minSpur * (calibration?.x || 1), calibration);
  const graph = skeletonGraph(skel, w, h, d, calibration);
  const n = w * h;
  const obj = Array.from({ length: count + 1 }, (_, id) => ({ id, voxels: 0, sx: 0, sy: 0, sz: 0, sxx: 0, syy: 0, sxy: 0, szz: 0, sxz: 0, syz: 0, ends: 0, junctions: 0, branches: 0, nodes: 0, length: 0, skeleton: 0 }));
  for (let i = 0; i < mask.length; i++) {
    const l = labels[i]; if (!l) continue;
    const z = Math.floor(i / n), r = i - z * n, y = Math.floor(r / w), x = r - y * w;
    const X = x * sx, Y = y * sy, Z = z * sz, o = obj[l];
    o.voxels++; o.sx += X; o.sy += Y; o.sz += Z; o.sxx += X * X; o.syy += Y * Y; o.sxy += X * Y; o.szz += Z * Z; o.sxz += X * Z; o.syz += Y * Z;
    if (skel[i]) o.skeleton++;
  }
  graph.nodes.forEach(nd => { const o = obj[labels[nd.pixels[0]]]; if (!o) return; o.nodes++; if (nd.kind === 'end') o.ends++; if (nd.kind === 'junction') o.junctions++; });
  graph.edges.forEach(e => { const o = obj[labels[graph.nodes[e.a].pixels[0]]]; if (!o) return; o.branches++; o.length += e.length; });
  const holes = d === 1 ? holesPerObject(mask, labels, w, h) : new Map();
  const rows = [];
  for (let l = 1; l <= count; l++) {
    const o = obj[l]; const N = o.voxels;
    const mx = o.sx / N, my = o.sy / N, mz = o.sz / N;
    let major, minor;
    const pad = sx * sx / 12;
    if (d > 1) {
      const ev = eigSym3(o.sxx / N - mx * mx + pad, o.syy / N - my * my + pad, o.szz / N - mz * mz + sz * sz / 12, o.sxy / N - mx * my, o.sxz / N - mx * mz, o.syz / N - my * mz);
      major = 4 * Math.sqrt(Math.max(ev[0], 0)); minor = 4 * Math.sqrt(Math.max(ev[2], 1e-12));
    } else {
      const cxx = o.sxx / N - mx * mx + pad, cyy = o.syy / N - my * my + pad, cxy = o.sxy / N - mx * my;
      const tr = (cxx + cyy) / 2, disc = Math.sqrt(Math.max(0, ((cxx - cyy) / 2) ** 2 + cxy * cxy));
      major = 4 * Math.sqrt(tr + disc); minor = 4 * Math.sqrt(Math.max(tr - disc, 1e-12));
    }
    // Loops per object: branches - nodes + 1 (each object's skeleton is one connected part).
    const loops = Math.max(0, o.branches - o.nodes + (o.nodes ? 1 : 0));
    const size = N * unitArea;
    const eqd = d > 1 ? Math.cbrt(6 * size / Math.PI) : 2 * Math.sqrt(size / Math.PI);
    const h_ = holes.get(l) || 0;
    const skLen = o.length > 0 ? o.length : (o.skeleton > 1 ? (o.skeleton - 1) * sx : 0);
    const elong = major / minor;
    let cls = 'punctate';
    if ((h_ >= 1 || loops >= 1) && o.junctions <= 1) cls = 'ring';
    else if (o.junctions >= 1) cls = 'network';
    else if (elong >= 2 || skLen >= 2 * eqd) cls = 'rod';
    rows.push({ id: l, x: mx / sx, y: my / sy, z: d > 1 ? mz / sz : 0, size, equivalent_diameter: eqd, elongation: elong, skeleton_length: skLen, branches: o.branches, endpoints: o.ends, junctions: o.junctions, loops, holes: d === 1 ? h_ : null, mean_branch_length: o.branches ? o.length / o.branches : skLen, class: cls });
  }
  return { rows, labels, count, skeleton: skel, graph };
}

function eigSym3(a, b, c, d, e, f) {
  const p1 = d * d + e * e + f * f;
  if (p1 < 1e-30) return [a, b, c].sort((x, y) => y - x);
  const q = (a + b + c) / 3, p2 = (a - q) ** 2 + (b - q) ** 2 + (c - q) ** 2 + 2 * p1, p = Math.sqrt(p2 / 6);
  const B = [(a - q) / p, d / p, e / p, d / p, (b - q) / p, f / p, e / p, f / p, (c - q) / p];
  const det = B[0] * (B[4] * B[8] - B[5] * B[7]) - B[1] * (B[3] * B[8] - B[5] * B[6]) + B[2] * (B[3] * B[7] - B[4] * B[6]);
  const phi = Math.acos(Math.max(-1, Math.min(1, det / 2))) / 3;
  const l1 = q + 2 * p * Math.cos(phi), l3 = q + 2 * p * Math.cos(phi + 2 * Math.PI / 3);
  return [l1, 3 * q - l1 - l3, l3];
}

// ---------- orientation (actin, tubulin) ----------

// Structure tensor. 2-D angles are in degrees from the image x axis, counter-clockwise as
// displayed (y up), in [0, 180). Order parameter S = |mean of exp(2i theta)| weighted by
// coherency x local energy: 1 for perfectly parallel fibres, near 0 for random ones.
// 3-D: nematic order = largest eigenvalue of the mean of (3 u u^T - I) / 2.
export function orientation(planes, w, h, { gradientSigma = 1, windowSigma = 2, mask = null, calibration = null } = {}) {
  const d = planes.length, n = w * h, raw = flatten(planes, n);
  const zr = d > 1 && calibration?.x && calibration?.z ? calibration.x / calibration.z : 1;
  const sig = [gradientSigma, gradientSigma, gradientSigma * zr];
  const gx = gaussianNd(raw, w, h, d, sig, [1, 0, 0]);
  const gy = gaussianNd(raw, w, h, d, sig, [0, 1, 0]);
  const win = [windowSigma, windowSigma, windowSigma * zr];
  const J = (a, b) => gaussianNd(a.map((v, i) => v * b[i]), w, h, d, win);
  const jxx = J(gx, gx), jyy = J(gy, gy), jxy = J(gx, gy);
  const bins = new Float64Array(18);
  if (d === 1) {
    let c = 0, s = 0, wsum = 0, cohSum = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      if (mask && !mask[i]) continue;
      const tr = jxx[i] + jyy[i]; if (!(tr > 0)) continue;
      const coh = Math.sqrt((jxx[i] - jyy[i]) ** 2 + 4 * jxy[i] ** 2) / tr;
      const phi = 0.5 * Math.atan2(2 * jxy[i], jxx[i] - jyy[i]); // gradient direction, y down
      let theta = -(phi + Math.PI / 2) * 180 / Math.PI; theta = ((theta % 180) + 180) % 180; // fibre, y up
      const wt = coh * tr;
      c += wt * Math.cos(2 * theta * Math.PI / 180); s += wt * Math.sin(2 * theta * Math.PI / 180); wsum += wt;
      bins[Math.min(17, Math.floor(theta / 10))] += wt; cohSum += coh; cnt++;
    }
    const S = wsum ? Math.hypot(c, s) / wsum : null;
    let dom = Math.atan2(s, c) * 90 / Math.PI; dom = ((dom % 180) + 180) % 180;
    return { dimension: 2, dominant_angle_deg: wsum ? dom : null, order_parameter: S, mean_coherency: cnt ? cohSum / cnt : null, histogram_deg10: Array.from(bins, v => wsum ? v / wsum : 0), pixels: cnt };
  }
  const gz = gaussianNd(raw, w, h, d, sig, [0, 0, 1]).map(v => v * zr);
  const jzz = J(gz, gz), jxz = J(gx, gz), jyz = J(gy, gz);
  const Q = [0, 0, 0, 0, 0, 0]; let wsum = 0, cnt = 0, cohSum = 0;
  for (let i = 0; i < raw.length; i++) {
    if (mask && !mask[i]) continue;
    const A = [jxx[i], jyy[i], jzz[i], jxy[i], jxz[i], jyz[i]];
    const tr = A[0] + A[1] + A[2]; if (!(tr > 0)) continue;
    const ev = eigSym3(...A);
    const u = smallestVector(A, ev[2]); if (!u) continue;
    const coh = (ev[1] - ev[2]) / (ev[1] + ev[2] + 1e-30); // line-like: two large, one small
    const wt = coh * tr; if (!(wt > 0)) continue;
    Q[0] += wt * u[0] * u[0]; Q[1] += wt * u[1] * u[1]; Q[2] += wt * u[2] * u[2]; Q[3] += wt * u[0] * u[1]; Q[4] += wt * u[0] * u[2]; Q[5] += wt * u[1] * u[2];
    wsum += wt; cohSum += coh; cnt++;
  }
  if (!wsum) return { dimension: 3, order_parameter: null, mean_coherency: null, voxels: 0 };
  const M = Q.map(v => v / wsum);
  const ev = eigSym3(1.5 * M[0] - 0.5, 1.5 * M[1] - 0.5, 1.5 * M[2] - 0.5, 1.5 * M[3], 1.5 * M[4], 1.5 * M[5]);
  const dir = largestVector([M[0], M[1], M[2], M[3], M[4], M[5]]);
  return { dimension: 3, order_parameter: ev[0], dominant_direction_xyz: dir ? dir.map(v => +v.toFixed(4)) : null, mean_coherency: cohSum / cnt, voxels: cnt };
}

function smallestVector([a, b, c, d, e, f], lambda) {
  const r0 = [a - lambda, d, e], r1 = [d, b - lambda, f], r2 = [e, f, c - lambda];
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const cands = [cross(r0, r1), cross(r0, r2), cross(r1, r2)];
  let best = cands[0], bn = 0;
  for (const v of cands) { const nn = Math.hypot(...v); if (nn > bn) { bn = nn; best = v; } }
  return bn > 1e-20 ? best.map(v => v / bn) : null;
}
function largestVector(A) { return smallestVector(A, eigSym3(...A)[0]); }

// ---------- organelle summaries ----------

export const ORGANELLES = {
  mitochondria: { label: 'Mitochondria', smooth: 1, ridge: true, minSize: 6, minSpur: 3 },
  er: { label: 'Endoplasmic reticulum', smooth: 1, ridge: false, minSize: 20, minSpur: 3, sheetWidth: 0.6 },
  golgi: { label: 'Golgi', smooth: 1.5, ridge: false, minSize: 10, minSpur: 0 },
  actin: { label: 'Actin', smooth: 0.7, ridge: true, minSize: 10, minSpur: 4, orientation: true },
  tubulin: { label: 'Tubulin (microtubules)', smooth: 0.7, ridge: true, minSize: 10, minSpur: 4, orientation: true },
};

const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

export function analyzeFrame(planes, w, h, { organelle = 'mitochondria', calibration = null, ...over } = {}) {
  const preset = { ...ORGANELLES[organelle], ...over };
  const d = planes.length;
  const seg = segmentNetwork(planes, w, h, { ...preset, calibration });
  const m = measureNetworkObjects(seg.mask, w, h, d, { calibration, minSpur: preset.minSpur });
  const rows = m.rows;
  const unitL = calibration?.x ? 'µm' : 'px';
  const total = rows.reduce((a, r) => a + r.size, 0);
  const classes = { punctate: 0, rod: 0, network: 0, ring: 0 };
  const classSize = { punctate: 0, rod: 0, network: 0, ring: 0 };
  rows.forEach(r => { classes[r.class]++; classSize[r.class] += r.size; });
  const summary = {
    organelle, dimension: d > 1 ? 3 : 2, units: { length: unitL, size: d > 1 ? `${unitL}³` : `${unitL}²` },
    objects: rows.length, total_size: total,
    total_skeleton_length: m.graph.totalLength,
    branches: m.graph.branches, junctions: m.graph.junctions, endpoints: m.graph.endpoints, loops: m.graph.loops,
    mean_object_size: rows.length ? total / rows.length : null,
    median_elongation: median(rows.map(r => r.elongation)),
    mean_branch_length: m.graph.branches ? m.graph.totalLength / m.graph.branches : null,
    class_counts: classes,
    class_size_fraction: Object.fromEntries(Object.entries(classSize).map(([k, v]) => [k, total ? v / total : 0])),
    fragments_per_length: m.graph.totalLength ? rows.length / m.graph.totalLength : null,
  };
  if (organelle === 'er') {
    const sp = [calibration?.x || 1, calibration?.y || calibration?.x || 1, calibration?.z || 1];
    const dt = distanceTransformNd(seg.mask, w, h, d, sp);
    // A pixel is sheet core when it lies deeper than half the sheet width from the edge, so only
    // regions wider than the sheet width count. Tubules narrower than that have no core.
    const width = calibration?.x ? (preset.sheetWidth || 0.6) : (preset.sheetWidthPx || 6);
    const sheetR = width / 2;
    let sheet = 0, fg = 0;
    for (let i = 0; i < dt.length; i++) if (seg.mask[i]) { fg++; if (dt[i] > sheetR) sheet++; }
    summary.sheet_width_threshold = `${width} ${unitL}`;
    summary.sheet_core_fraction = fg ? sheet / fg : null;
    summary.junctions_per_length = m.graph.totalLength ? m.graph.junctions / m.graph.totalLength : null;
    summary.mesh_loops = m.graph.loops;
    summary.enclosed_holes = d === 1 ? rows.reduce((a, r) => a + (r.holes || 0), 0) : null;
  }
  if (organelle === 'golgi') {
    const sc = rows.reduce((a, r) => a + r.size, 0) || 1;
    const cx = rows.reduce((a, r) => a + r.x * r.size, 0) / sc, cy = rows.reduce((a, r) => a + r.y * r.size, 0) / sc, cz = rows.reduce((a, r) => a + r.z * r.size, 0) / sc;
    const sx = calibration?.x || 1, sy = calibration?.y || calibration?.x || 1, sz = calibration?.z || 1;
    const dist = rows.map(r => Math.sqrt(((r.x - cx) * sx) ** 2 + ((r.y - cy) * sy) ** 2 + (d > 1 ? ((r.z - cz) * sz) ** 2 : 0)));
    summary.dispersion_mean_distance = rows.length ? rows.reduce((a, r, i) => a + dist[i] * r.size, 0) / sc : null;
    summary.largest_fragment_fraction = rows.length ? Math.max(...rows.map(r => r.size)) / sc : null;
  }
  if (preset.orientation) {
    summary.orientation = orientation(planes, w, h, { mask: null, calibration });
    const area = w * h * (d > 1 ? d : 1) * (calibration?.x ? (calibration.x * (calibration.y || calibration.x) * (d > 1 ? (calibration.z || 1) : 1)) : 1);
    summary.filament_length_density = m.graph.totalLength / area;
    summary.covered_fraction = seg.mask.reduce((a, v) => a + v, 0) / seg.mask.length;
  }
  return { summary, rows, mask: seg.mask, skeleton: m.skeleton, labels: m.labels, parameters: { ...seg.parameters, spur_pruning_px: preset.minSpur || 0, class_rules: CLASS_RULES } };
}

// Overlap between objects of consecutive time points. Fission candidate: one object overlaps two
// or more objects in the next frame. Fusion candidate: one object overlaps two or more objects
// of the previous frame. Each overlap must be at least minOverlap pixels.
export function overlapEvents(prevLabels, curLabels, minOverlap = 3) {
  const pairs = new Map();
  for (let i = 0; i < prevLabels.length; i++) { const a = prevLabels[i], b = curLabels[i]; if (a && b) { const k = a * 1e7 + b; pairs.set(k, (pairs.get(k) || 0) + 1); } }
  const fwd = new Map(), back = new Map();
  for (const [k, c] of pairs) { if (c < minOverlap) continue; const a = Math.floor(k / 1e7), b = k % 1e7; (fwd.get(a) || fwd.set(a, []).get(a)).push(b); (back.get(b) || back.set(b, []).get(b)).push(a); }
  let fission = 0, fusion = 0;
  for (const v of fwd.values()) if (v.length >= 2) fission++;
  for (const v of back.values()) if (v.length >= 2) fusion++;
  return { fission, fusion };
}

// One call for the worker. frames: one entry per time point, each an array of planes (one plane in 2-D).
export function analyzeNetwork(frames, w, h, options = {}) {
  const out = frames.map((planes, t) => ({ t, ...analyzeFrame(planes, w, h, options) }));
  const perFrame = out.map(f => ({ t: f.t, ...flat(f.summary) }));
  const events = [];
  for (let t = 1; t < out.length; t++) events.push({ from: t - 1, to: t, ...overlapEvents(out[t - 1].labels, out[t].labels, options.minOverlap || 3) });
  const dt = options.calibration?.t || null;
  return {
    organelle: options.organelle || 'mitochondria',
    frames: out.map(f => ({ t: f.t, summary: f.summary, rows: f.rows })),
    perFrame, events, frameInterval: dt,
    first: { mask: out[0].mask, skeleton: out[0].skeleton },
    overlays: out.map(f => ({ skeleton: f.skeleton })),
    parameters: out[0]?.parameters,
  };
}

function flat(s) {
  const o = {};
  for (const [k, v] of Object.entries(s)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) { for (const [k2, v2] of Object.entries(v)) if (typeof v2 !== 'object') o[`${k}.${k2}`] = v2; }
    else if (!Array.isArray(v)) o[k] = v;
  }
  return o;
}
