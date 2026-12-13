// Particle tracking for lysosomes, vesicles and other puncta in time-lapse images, 2-D or 3-D.
//
// 1. Detect spots in every time point with the same detectors as the Foci step (LoG in 2-D,
//    3-D LoG in volumes).
// 2. Measure each spot's size and shape from the pixels around it (region above half of its
//    local peak height).
// 3. Link spots between consecutive time points by a globally optimal assignment that minimises
//    the summed squared displacement, solved per cluster of nearby spots (Hungarian method).
//    Spots farther apart than the maximum distance are never linked.
// 4. Close gaps: a track that ends may continue up to `maxGap` time points later if a new track
//    starts close enough (the allowed distance grows with the square root of the gap).
// 5. Per track: speed of every step, mean, median and maximum speed, path length, net
//    displacement, straightness, mean squared displacement (MSD) and its log-log slope alpha,
//    a diffusion coefficient, a motion class, and how size and shape change along the track.
//
// Units: micrometres and seconds when the image records pixel size and frame interval, otherwise
// pixels and frames. Validated on synthetic movies with known motion only: Experimental.

import { detect } from './foci.js?v=314a84fdf4';
import { detect3d } from './foci3d.js?v=20d452474d';

export const TRACK_DEFAULTS = { diameter: 4, zDiameter: 4, sensitivity: 5, maxDistance: 5, maxGap: 2, minLength: 5 };

// ---------- spot size and shape ----------

// Symmetric 3 x 3 eigenvalues (descending), closed form.
export function eigSym3(a, b, c, d, e, f) { // [[a,d,e],[d,b,f],[e,f,c]]
  const p1 = d * d + e * e + f * f;
  if (p1 < 1e-30) return [a, b, c].sort((x, y) => y - x);
  const q = (a + b + c) / 3;
  const p2 = (a - q) ** 2 + (b - q) ** 2 + (c - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  const B = [(a - q) / p, d / p, e / p, d / p, (b - q) / p, f / p, e / p, f / p, (c - q) / p];
  const detB = B[0] * (B[4] * B[8] - B[5] * B[7]) - B[1] * (B[3] * B[8] - B[5] * B[6]) + B[2] * (B[3] * B[7] - B[4] * B[6]);
  const r = Math.max(-1, Math.min(1, detB / 2));
  const phi = Math.acos(r) / 3;
  const l1 = q + 2 * p * Math.cos(phi), l3 = q + 2 * p * Math.cos(phi + 2 * Math.PI / 3);
  return [l1, 3 * q - l1 - l3, l3];
}

// Region of the spot: 8- or 26-connected pixels above half of (peak - local background), grown
// from the peak inside a window of two diameters. Returns pixel count and shape from moments.
export function spotShape(data, w, h, d, spot, diameter, zDiameter = diameter) {
  const r = Math.max(2, Math.ceil(diameter)), rz = d > 1 ? Math.max(1, Math.ceil(zDiameter)) : 0;
  const cx = Math.round(spot.x), cy = Math.round(spot.y), cz = Math.round(spot.z || 0);
  const at = (x, y, z) => data[z][y * w + x];
  if (cx < 0 || cy < 0 || cx >= w || cy >= h) return null;
  let ring = [];
  for (let z = Math.max(0, cz - rz); z <= Math.min(d - 1, cz + rz); z++)
    for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++)
      for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++)
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) === r || (d > 1 && Math.abs(z - cz) === rz)) ring.push(at(x, y, z));
  ring.sort((a, b) => a - b);
  const bg = ring.length ? ring[Math.floor(ring.length / 2)] : 0;
  const peak = at(cx, cy, cz);
  if (!(peak > bg)) return { voxels: 1, aspect: 1, bg, peak };
  const thr = bg + (peak - bg) / 2;
  const seen = new Set([`${cx},${cy},${cz}`]); const queue = [[cx, cy, cz]];
  let n = 0, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, szz = 0, sxy = 0, sxz = 0, syz = 0, sum = 0;
  while (queue.length) {
    const [x, y, z] = queue.pop();
    const v = at(x, y, z);
    n++; sum += v - bg; sx += x; sy += y; sz += z; sxx += x * x; syy += y * y; szz += z * z; sxy += x * y; sxz += x * z; syz += y * z;
    for (let dz = (d > 1 ? -1 : 0); dz <= (d > 1 ? 1 : 0); dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy, Z = z + dz;
      if (X < 0 || Y < 0 || Z < 0 || X >= w || Y >= h || Z >= d) continue;
      if (Math.abs(X - cx) > r || Math.abs(Y - cy) > r || Math.abs(Z - cz) > rz) continue;
      const key = `${X},${Y},${Z}`;
      if (seen.has(key) || at(X, Y, Z) < thr) continue;
      seen.add(key); queue.push([X, Y, Z]);
    }
  }
  const mx = sx / n, my = sy / n, mz = sz / n;
  const cxx = sxx / n - mx * mx + 1 / 12, cyy = syy / n - my * my + 1 / 12, cxy = sxy / n - mx * my;
  let aspect;
  if (d > 1) {
    const ev = eigSym3(cxx, cyy, szz / n - mz * mz + 1 / 12, cxy, sxz / n - mx * mz, syz / n - my * mz);
    aspect = Math.sqrt(Math.max(ev[0], 1e-12) / Math.max(ev[2], 1e-12));
  } else {
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    aspect = Math.sqrt(Math.max(tr / 2 + disc, 1e-12) / Math.max(tr / 2 - disc, 1e-12));
  }
  return { voxels: n, aspect, bg, peak, integrated: sum };
}

// ---------- detection over time ----------

// frames: one entry per time point. In 2-D each entry is a plane, in 3-D an array of planes.
export function detectFrames(frames, w, h, { is3d = false, diameter = 4, zDiameter = 4, sensitivity = 5, calibration = null } = {}) {
  return frames.map((frame, t) => {
    const vol = is3d ? frame : [frame];
    const found = is3d
      ? detect3d(frame, w, h, { diameter, zDiameter, sensitivity, calibration }).spots
      : detect(frame, w, h, { method: 'log', diameter, sensitivity, calibration }).spots;
    return found.map((s, i) => {
      const shape = spotShape(vol, w, h, vol.length, s, diameter, zDiameter) || { voxels: 1, aspect: 1 };
      return { id: `${t}:${i}`, t, x: s.x, y: s.y, z: is3d ? s.z : 0, intensity: s.peak ?? s.intensity ?? shape.peak, voxels: shape.voxels, aspect: shape.aspect, integrated: shape.integrated };
    });
  });
}

// ---------- assignment ----------

// Hungarian method (Kuhn-Munkres, O(n^3)) for a square cost matrix. Returns row -> column.
export function hungarian(cost) {
  const n = cost.length, INF = 1e300;
  const u = new Float64Array(n + 1), v = new Float64Array(n + 1), p = new Int32Array(n + 1), way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0;
    const minv = new Float64Array(n + 1).fill(INF), used = new Uint8Array(n + 1);
    do {
      used[j0] = 1; const i0 = p[j0]; let delta = INF, j1 = 0;
      for (let j = 1; j <= n; j++) if (!used[j]) {
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const rowToCol = new Int32Array(n).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j]) rowToCol[p[j] - 1] = j - 1;
  return rowToCol;
}

const dist2 = (a, b, s) => ((a.x - b.x) * s.x) ** 2 + ((a.y - b.y) * s.y) ** 2 + ((a.z - b.z) * s.z) ** 2;

// Link spots of two time points. Spots are grouped into clusters joined by candidate links, and
// each cluster is solved exactly with costs: squared distance for a link, maxD^2 for "no link"
// (end of one track or start of another).
export function linkFrames(a, b, maxD, scale) {
  const max2 = maxD * maxD, links = [];
  const cand = a.map(() => []);
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) { const d2 = dist2(a[i], b[j], scale); if (d2 <= max2) cand[i].push([j, d2]); }
  const seenA = new Uint8Array(a.length), seenB = new Uint8Array(b.length);
  const backB = b.map(() => []);
  cand.forEach((list, i) => list.forEach(([j]) => backB[j].push(i)));
  for (let s = 0; s < a.length; s++) {
    if (seenA[s] || !cand[s].length) continue;
    const ra = [], rb = [], stack = [['a', s]]; seenA[s] = 1;
    while (stack.length) {
      const [side, k] = stack.pop();
      if (side === 'a') { ra.push(k); for (const [j] of cand[k]) if (!seenB[j]) { seenB[j] = 1; stack.push(['b', j]); } }
      else { rb.push(k); for (const i of backB[k]) if (!seenA[i]) { seenA[i] = 1; stack.push(['a', i]); } }
    }
    const n = ra.length + rb.length, BIG = 1e12;
    const cost = Array.from({ length: n }, () => new Float64Array(n));
    const colOf = new Map(rb.map((j, c) => [j, c]));
    for (let r = 0; r < ra.length; r++) {
      for (let c = 0; c < rb.length; c++) cost[r][c] = BIG;
      for (const [j, d2] of cand[ra[r]]) cost[r][colOf.get(j)] = d2;
      for (let c = rb.length; c < n; c++) cost[r][c] = c - rb.length === r ? max2 : BIG;
    }
    for (let r = ra.length; r < n; r++) {
      for (let c = 0; c < rb.length; c++) cost[r][c] = c === r - ra.length ? max2 : BIG;
      for (let c = rb.length; c < n; c++) cost[r][c] = 0; // "no link" paired with "no link"
    }
    const assign = hungarian(cost);
    for (let r = 0; r < ra.length; r++) { const c = assign[r]; if (c < rb.length && cost[r][c] < BIG) links.push([ra[r], rb[c]]); }
  }
  return links;
}

// ---------- tracking ----------

export function buildTracks(framesSpots, { maxDistance = 5, maxGap = 2, minLength = 5, calibration = null, is3d = false } = {}) {
  const scale = { x: calibration?.x || 1, y: calibration?.y || calibration?.x || 1, z: is3d ? (calibration?.z || 1) : 0 };
  const segOf = new Map(); const segments = [];
  framesSpots[0]?.forEach(s => { const seg = [s]; segments.push(seg); segOf.set(s.id, seg); });
  for (let t = 1; t < framesSpots.length; t++) {
    const prev = framesSpots[t - 1], cur = framesSpots[t];
    const links = linkFrames(prev, cur, maxDistance, scale);
    const linked = new Set();
    for (const [i, j] of links) { const seg = segOf.get(prev[i].id); seg.push(cur[j]); segOf.set(cur[j].id, seg); linked.add(j); }
    cur.forEach((s, j) => { if (!linked.has(j)) { const seg = [s]; segments.push(seg); segOf.set(s.id, seg); } });
  }
  // Gap closing, cheapest first.
  const joins = [];
  if (maxGap > 0) {
    for (const end of segments) for (const start of segments) {
      if (end === start) continue;
      const e = end[end.length - 1], s = start[0], gap = s.t - e.t;
      if (gap < 2 || gap > maxGap + 1) continue;
      const lim = maxDistance * Math.sqrt(gap), d2 = dist2(e, s, scale);
      if (d2 <= lim * lim) joins.push([d2 / gap, end, start]);
    }
    joins.sort((a, b) => a[0] - b[0]);
  }
  const usedEnd = new Set(), usedStart = new Set(), next = new Map();
  for (const [, end, start] of joins) { if (usedEnd.has(end) || usedStart.has(start)) continue; usedEnd.add(end); usedStart.add(start); next.set(end, start); }
  const tracks = [];
  for (const seg of segments) {
    if (usedStart.has(seg)) continue;
    let pts = [...seg], cur = seg;
    while (next.has(cur)) { cur = next.get(cur); pts = pts.concat(cur); }
    if (pts.length >= minLength) tracks.push(pts);
  }
  return tracks.map((points, i) => ({ id: i + 1, points, ...trackStats(points, { calibration, is3d }) }));
}

function linFit(x, y) {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
  const slope = sxx ? sxy / sxx : 0; return { slope, intercept: my - slope * mx };
}

export const MOTION_RULES = 'alpha is the slope of log MSD against log lag over the first lags. Directed: alpha >= 1.4. Confined: alpha <= 0.6. Otherwise diffusive-like. Stationary: net displacement below one spot diameter and alpha below 1.4. Tracks shorter than 5 points are not classified.';

export function trackStats(points, { calibration = null, is3d = false, diameter = 4 } = {}) {
  const sx = calibration?.x || 1, sy = calibration?.y || calibration?.x || 1, sz = is3d ? (calibration?.z || 1) : 0;
  const dt = calibration?.t || 1;
  const d = (a, b) => Math.sqrt(((a.x - b.x) * sx) ** 2 + ((a.y - b.y) * sy) ** 2 + ((a.z - b.z) * sz) ** 2);
  const steps = [];
  for (let i = 1; i < points.length; i++) {
    const dist = d(points[i - 1], points[i]), time = (points[i].t - points[i - 1].t) * dt;
    steps.push({ distance: dist, speed: dist / time });
  }
  const speeds = steps.map(s => s.speed).sort((a, b) => a - b);
  const path = steps.reduce((a, s) => a + s.distance, 0);
  const net = d(points[0], points[points.length - 1]);
  const duration = (points[points.length - 1].t - points[0].t) * dt;
  // Time-averaged MSD over lags measured in frames (gaps included as missing values).
  const byT = new Map(points.map(p => [p.t, p]));
  const span = points[points.length - 1].t - points[0].t;
  const maxLag = Math.max(1, Math.min(Math.floor(span / 2), 10));
  const msd = [];
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0, n = 0;
    for (const p of points) { const q = byT.get(p.t + lag); if (q) { s += d(p, q) ** 2; n++; } }
    if (n) msd.push({ lag: lag * dt, msd: s / n, n });
  }
  const fitPts = msd.slice(0, 4).filter(m => m.msd > 0);
  const alpha = fitPts.length >= 3 ? linFit(fitPts.map(m => Math.log(m.lag)), fitPts.map(m => Math.log(m.msd))).slope : null;
  const dim = is3d ? 3 : 2;
  const D = msd.length ? msd[0].msd / (2 * dim * msd[0].lag) : null;
  const pxDiameter = diameter * sx;
  let motion = 'too short';
  if (points.length >= 5 && alpha != null) {
    if (net < pxDiameter && alpha < 1.4) motion = 'stationary';
    else if (alpha >= 1.4) motion = 'directed';
    else if (alpha <= 0.6) motion = 'confined';
    else motion = 'diffusive-like';
  }
  const sizes = points.map(p => p.voxels), aspects = points.map(p => p.aspect);
  const meanSize = sizes.reduce((a, b) => a + b, 0) / sizes.length;
  const sdSize = Math.sqrt(sizes.reduce((a, b) => a + (b - meanSize) ** 2, 0) / Math.max(1, sizes.length - 1));
  const sizeTrend = points.length >= 3 ? linFit(points.map(p => p.t * dt), sizes).slope / (meanSize || 1) : null;
  const median = speeds.length ? (speeds.length % 2 ? speeds[(speeds.length - 1) / 2] : (speeds[speeds.length / 2 - 1] + speeds[speeds.length / 2]) / 2) : null;
  return {
    length: points.length, start: points[0].t, end: points[points.length - 1].t, duration,
    meanSpeed: steps.length ? path / steps.reduce((a, s, i) => a + (points[i + 1].t - points[i].t) * dt, 0) : null,
    medianSpeed: median, maxSpeed: speeds.length ? speeds[speeds.length - 1] : null,
    pathLength: path, netDisplacement: net, straightness: path > 0 ? net / path : null,
    msd, alpha, diffusion: D, motion,
    meanSize, sizeCV: meanSize ? sdSize / meanSize : null, sizeTrendPerTime: sizeTrend,
    meanAspect: aspects.reduce((a, b) => a + b, 0) / aspects.length,
    steps,
  };
}

export function trackSummary(tracks, framesSpots, calibration) {
  const unitL = calibration?.x ? 'µm' : 'px', unitT = calibration?.t ? 's' : 'frame';
  const vals = k => tracks.map(t => t[k]).filter(v => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  const med = a => a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null;
  const counts = {}; for (const t of tracks) counts[t.motion] = (counts[t.motion] || 0) + 1;
  return {
    units: { length: unitL, time: unitT, speed: `${unitL}/${unitT}` },
    timepoints: framesSpots.length,
    spots_per_timepoint_mean: framesSpots.reduce((a, f) => a + f.length, 0) / Math.max(1, framesSpots.length),
    tracks: tracks.length,
    median_of_mean_speed: med(vals('meanSpeed')),
    median_max_speed: med(vals('maxSpeed')),
    median_straightness: med(vals('straightness')),
    median_alpha: med(vals('alpha')),
    motion_counts: counts,
  };
}

// One call for the worker: frames in, tracks and summary out.
export function trackParticles(frames, w, h, options = {}) {
  const o = { ...TRACK_DEFAULTS, ...options };
  const framesSpots = detectFrames(frames, w, h, o);
  const tracks = buildTracks(framesSpots, o).map(t => ({ ...t, ...trackStats(t.points, { calibration: o.calibration, is3d: o.is3d, diameter: o.diameter }) }));
  return { tracks, summary: trackSummary(tracks, framesSpots, o.calibration), spotsPerFrame: framesSpots.map(f => f.length), parameters: { ...o, calibration: o.calibration || null }, motionRules: MOTION_RULES };
}
