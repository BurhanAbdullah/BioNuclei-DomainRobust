// SYNTHETIC test data for the organelle modules. Every image is generated here with a
// fixed seed and known ground truth (positions, motion, shapes, counts). Nothing is real data.
import { rng } from './foci_synthetic.mjs';

export { rng };

export function gauss(r) { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

export function volume(w, h, d = 1, spacing = [1, 1, 1], data = null) {
  return { data: data || new Float64Array(w * h * d), w, h, d, spacing, calibrated: spacing[0] !== 1, zCalibrated: true };
}

// Add Gaussian spots { x, y, z, sigma, sigmaZ, amp, sx?, sy? } (sx/sy for elongated spots).
export function addSpots(vol, spots) {
  const { w, h, d, data } = vol;
  for (const s of spots) {
    const sx = s.sx ?? s.sigma, sy = s.sy ?? s.sigma, sz = s.sigmaZ ?? s.sigma, R = Math.ceil(4 * Math.max(sx, sy)), RZ = Math.ceil(4 * sz);
    for (let z = d > 1 ? Math.max(0, Math.floor(s.z - RZ)) : 0; z <= (d > 1 ? Math.min(d - 1, Math.ceil(s.z + RZ)) : 0); z++)
      for (let y = Math.max(0, Math.floor(s.y - R)); y <= Math.min(h - 1, Math.ceil(s.y + R)); y++)
        for (let x = Math.max(0, Math.floor(s.x - R)); x <= Math.min(w - 1, Math.ceil(s.x + R)); x++) {
          const e = ((x - s.x) / sx) ** 2 + ((y - s.y) / sy) ** 2 + (d > 1 ? ((z - s.z) / sz) ** 2 : 0);
          data[z * w * h + y * w + x] += s.amp * Math.exp(-0.5 * e);
        }
  }
  return vol;
}

export function addNoise(vol, { bg = 100, read = 5, shot = true, seed = 1 } = {}) {
  const r = rng(seed);
  for (let i = 0; i < vol.data.length; i++) { const m = vol.data[i] + bg; vol.data[i] = m + (shot ? Math.sqrt(Math.max(m, 0)) : 0) * gauss(r) * 0.5 + read * gauss(r); }
  return vol;
}

// Paint tubes (segments with radius r) and arbitrary point sets into a volume as intensity.
export function paintSegments(vol, segs, r, amp = 1000) {
  const { w, h, d, data } = vol;
  for (const [ax, ay, az, bx, by, bz] of segs) {
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + r + 1));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r - 1)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + r + 1));
    const z0 = d > 1 ? Math.max(0, Math.floor(Math.min(az, bz) - r - 1)) : 0, z1 = d > 1 ? Math.min(d - 1, Math.ceil(Math.max(az, bz) + r + 1)) : 0;
    const vx = bx - ax, vy = by - ay, vz = bz - az, L = vx * vx + vy * vy + vz * vz || 1;
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      let t = ((x - ax) * vx + (y - ay) * vy + (z - az) * vz) / L; t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - ax - t * vx, y - ay - t * vy, z - az - t * vz) <= r) data[z * w * h + y * w + x] = Math.max(data[z * w * h + y * w + x], amp);
    }
  }
  return vol;
}

export function paintFn(vol, fn, amp = 1000) {
  const { w, h, d, data } = vol;
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fn(x, y, z)) data[z * w * h + y * w + x] = Math.max(data[z * w * h + y * w + x], amp);
  return vol;
}

// Polyline approximating a circle, as segments, for rings and donuts.
export function circleSegments(cx, cy, cz, R, n = 48, plane = 'xy') {
  const segs = [];
  for (let k = 0; k < n; k++) {
    const a = 2 * Math.PI * k / n, b = 2 * Math.PI * (k + 1) / n;
    if (plane === 'xy') segs.push([cx + R * Math.cos(a), cy + R * Math.sin(a), cz, cx + R * Math.cos(b), cy + R * Math.sin(b), cz]);
    else segs.push([cx + R * Math.cos(a), cy, cz + R * Math.sin(a), cx + R * Math.cos(b), cy, cz + R * Math.sin(b)]);
  }
  return segs;
}

export function blur(vol, sigma) {
  // light separable blur so painted shapes look like a microscope image
  const { w, h, d } = vol, k = [], R = Math.ceil(3 * sigma);
  let s = 0; for (let i = -R; i <= R; i++) { const v = Math.exp(-0.5 * (i / sigma) ** 2); k.push(v); s += v; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const pass = (src, axis) => {
    const out = new Float64Array(src.length), n = [w, h, d][axis], st = [1, w, w * h][axis];
    if (n === 1) return src;
    for (let i = 0; i < src.length; i++) {
      const pos = Math.floor(i / st) % n; let acc = 0;
      for (let j = -R; j <= R; j++) { let q = pos + j; q = q < 0 ? -q - 1 : q >= n ? 2 * n - q - 1 : q; acc += src[i + (q - pos) * st] * k[j + R]; }
      out[i] = acc;
    }
    return out;
  };
  vol.data = pass(pass(pass(vol.data, 0), 1), 2);
  return vol;
}

// ---------- lysosome movies ----------

// Particles with known motion. kind: 'directed' (constant velocity), 'diffusive'
// (Brownian, step sd per axis), 'confined' (Brownian inside a radius), plus one that grows.
export function lysosomeMovie({ w = 128, h = 128, d = 1, T = 30, n = { directed: 6, diffusive: 6, confined: 6 }, speed = 1.2, stepSd = 0.9, confineR = 1.5, sigma = 1.3, sigmaZ = 1.3, amp = 600, seed = 3, spacing = [1, 1, 1], grow = true } = {}) {
  const r = rng(seed), parts = [];
  // Directed paths are placed first, kept inside the field and apart from each other; the other
  // particles are anchored well away from every path. Spots that overlap completely cannot be
  // told apart by any tracker, so the random movie avoids that (a separate test checks a close crossing).
  const segDist = (p, a, b) => { const vx = b[0] - a[0], vy = b[1] - a[1], L = vx * vx + vy * vy || 1; let t = ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy); };
  const segSeg = (a, b, c, e) => Math.min(segDist(a, c, e), segDist(b, c, e), segDist(c, a, b), segDist(e, a, b), ...Array.from({ length: 11 }, (_, k) => segDist([a[0] + (b[0] - a[0]) * k / 10, a[1] + (b[1] - a[1]) * k / 10], c, e)));
  const paths = [];
  let id = 0;
  for (let k = 0; k < n.directed; k++) {
    for (let g = 0; g < 5000; g++) {
      const x = 10 + r() * (w - 20), y = 10 + r() * (h - 20), z = d > 1 ? 3 + r() * (d - 6) : 0, ang = r() * 2 * Math.PI;
      const vx = speed * Math.cos(ang), vy = speed * Math.sin(ang), ex = x + vx * (T - 1), ey = y + vy * (T - 1);
      if (ex < 10 || ex > w - 10 || ey < 10 || ey > h - 10) continue;
      if (paths.some(([a, b]) => segSeg([x, y], [ex, ey], a, b) < 9)) continue;
      paths.push([[x, y], [ex, ey]]);
      parts.push({ id: id++, kind: 'directed', x0: x, y0: y, z0: z, x, y, z, vx, vy, traj: [] });
      break;
    }
  }
  if (parts.length < n.directed) throw new Error('could not place directed particles');
  for (const kind of ['diffusive', 'confined']) for (let k = 0; k < n[kind]; k++) {
    let ok = false;
    for (let g = 0; g < 20000 && !ok; g++) {
      const x = 14 + r() * (w - 28), y = 14 + r() * (h - 28), z = d > 1 ? 3 + r() * (d - 6) : 0;
      if (paths.some(([a, b]) => segDist([x, y], a, b) < 14)) continue;
      if (parts.some(q => q.kind !== 'directed' && Math.hypot(q.x0 - x, q.y0 - y) < 16)) continue;
      parts.push({ id: id++, kind, x0: x, y0: y, z0: z, x, y, z, vx: 0, vy: 0, traj: [] }); ok = true;
    }
    if (!ok) throw new Error('could not place particles');
  }
  const frames = [];
  for (let t = 0; t < T; t++) {
    const vol = volume(w, h, d, spacing), spots = [];
    for (const p of parts) {
      if (t > 0) {
        if (p.kind === 'directed') { p.x += p.vx; p.y += p.vy; }
        else {
          p.x += stepSd * gauss(r); p.y += stepSd * gauss(r); if (d > 1) p.z += 0.3 * stepSd * gauss(r);
          if (p.kind === 'confined') { const dx = p.x - p.x0, dy = p.y - p.y0, dz = p.z - p.z0, dd = Math.hypot(dx, dy, dz); if (dd > confineR) { p.x = p.x0 + dx / dd * confineR; p.y = p.y0 + dy / dd * confineR; p.z = p.z0 + dz / dd * confineR; } }
          p.x = Math.min(w - 6, Math.max(6, p.x)); p.y = Math.min(h - 6, Math.max(6, p.y)); if (d > 1) p.z = Math.min(d - 3, Math.max(2, p.z));
        }
      }
      const s = grow && p.id === 0 ? sigma * (1 + 0.6 * t / (T - 1)) : sigma;
      spots.push({ x: p.x, y: p.y, z: p.z, sigma: s, sigmaZ: sigmaZ * s / sigma, amp });
      p.traj.push({ t, x: p.x, y: p.y, z: p.z, sigma: s });
    }
    addSpots(vol, spots); addNoise(vol, { seed: seed * 1000 + t, read: 4 });
    frames.push(vol);
  }
  return { frames, parts };
}
