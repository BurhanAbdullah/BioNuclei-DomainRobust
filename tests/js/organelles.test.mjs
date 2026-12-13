// Organelle and dynamics tests. Every image and movie here is SYNTHETIC with a known answer:
// particles that move at a set speed, shapes with a known skeleton, fibres at a set angle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { trackParticles, hungarian, linkFrames, trackStats } from '../../docs/assets/studio/track.js';
import { skeletonize, skeletonGraph, measureNetworkObjects, orientation, analyzeFrame, analyzeNetwork, overlapEvents, distanceTransformNd, tubeness2d } from '../../docs/assets/studio/network.js';
import { rng } from './foci_synthetic.mjs';

const gauss = r => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

function spotsImage(w, h, spots, { sigma = 1.3, amp = 400, bg = 100, noise = 5, seed = 1 } = {}) {
  const r = rng(seed), img = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = bg;
    for (const s of spots) v += (s.amp ?? amp) * Math.exp(-((x - s.x) ** 2 + (y - s.y) ** 2) / (2 * (s.sigma ?? sigma) ** 2));
    img[y * w + x] = v + noise * gauss(r);
  }
  return img;
}

// ---------- tracking ----------

test('Hungarian assignment finds the cheapest matching', () => {
  const a = hungarian([[4, 1, 3], [2, 0, 5], [3, 2, 2]]);
  assert.deepEqual(Array.from(a), [1, 0, 2]);
});

test('linking prefers the globally best pairing over a greedy one', () => {
  // Greedy would link a0 to b0 (distance 1) and leave a1 with nothing within reach.
  const a = [{ x: 0, y: 0, z: 0 }, { x: 2.5, y: 0, z: 0 }], b = [{ x: 1, y: 0, z: 0 }, { x: -1.5, y: 0, z: 0 }];
  const links = linkFrames(a, b, 2, { x: 1, y: 1, z: 0 }).sort();
  assert.deepEqual(links, [[0, 1], [1, 0]]);
});

test('three particles at known speeds are tracked with the right speed and direction', () => {
  const w = 96, h = 64, T = 12, frames = [];
  const truth = [{ x: 10, y: 15, vx: 1.5, vy: 0 }, { x: 20, y: 45, vx: 0.8, vy: -0.6 }, { x: 70, y: 30, vx: 0, vy: 0 }];
  for (let t = 0; t < T; t++) frames.push(spotsImage(w, h, truth.map(p => ({ x: p.x + p.vx * t, y: p.y + p.vy * t })), { seed: t + 3 }));
  const cal = { x: 0.1, y: 0.1, z: null, unit: 'µm', t: 2 }; // 0.1 µm pixels, 2 s per frame
  const out = trackParticles(frames, w, h, { diameter: 3, maxDistance: 0.4, maxGap: 1, minLength: 8, calibration: cal });
  assert.equal(out.tracks.length, 3);
  assert.equal(out.summary.units.speed, 'µm/s');
  for (const p of truth) {
    const tr = out.tracks.reduce((best, t) => Math.hypot(t.points[0].x - p.x, t.points[0].y - p.y) < Math.hypot(best.points[0].x - p.x, best.points[0].y - p.y) ? t : best);
    const speed = Math.hypot(p.vx, p.vy) * 0.1 / 2;
    assert.equal(tr.length, T);
    if (speed > 0) {
      assert.ok(Math.abs(tr.meanSpeed - speed) / speed < 0.12, `mean speed ${tr.meanSpeed} vs ${speed}`);
      assert.ok(tr.straightness > 0.95, `straightness ${tr.straightness}`);
      assert.equal(tr.motion, 'directed');
      assert.ok(Math.abs(tr.netDisplacement - speed * 2 * (T - 1)) < 0.05);
    } else {
      assert.equal(tr.motion, 'stationary');
      assert.ok(tr.netDisplacement < 0.1);
    }
  }
});

test('a one-frame dropout is bridged by gap closing', () => {
  const w = 64, h = 40, T = 10, frames = [];
  for (let t = 0; t < T; t++) frames.push(spotsImage(w, h, t === 5 ? [] : [{ x: 8 + 2 * t, y: 20 }], { seed: 40 + t }));
  const withGap = trackParticles(frames, w, h, { diameter: 3, maxDistance: 3, maxGap: 2, minLength: 3 });
  assert.equal(withGap.tracks.length, 1);
  assert.equal(withGap.tracks[0].length, T - 1);
  assert.ok(Math.abs(withGap.tracks[0].meanSpeed - 2) < 0.2, `${withGap.tracks[0].meanSpeed} px/frame`);
  const noGap = trackParticles(frames, w, h, { diameter: 3, maxDistance: 3, maxGap: 0, minLength: 3 });
  assert.equal(noGap.tracks.length, 2);
});

test('random walks give MSD slope near 1 and are not called directed', () => {
  const r = rng(7), steps = [];
  let x = 0, y = 0;
  for (let t = 0; t < 400; t++) { steps.push({ t, x, y, z: 0, voxels: 5, aspect: 1 }); x += gauss(r); y += gauss(r); }
  const s = trackStats(steps, { diameter: 1 });
  assert.ok(s.alpha > 0.75 && s.alpha < 1.25, `alpha ${s.alpha}`);
  assert.equal(s.motion, 'diffusive-like');
  assert.ok(Math.abs(s.diffusion - 0.5) < 0.12, `D ${s.diffusion}`); // each axis has variance 1 per step, so D = 0.5
});

test('a growing particle shows a positive size trend', () => {
  const w = 48, h = 48, T = 10, frames = [];
  for (let t = 0; t < T; t++) frames.push(spotsImage(w, h, [{ x: 24, y: 24, sigma: 1.2 + 0.15 * t }], { seed: 90 + t, noise: 2 }));
  const out = trackParticles(frames, w, h, { diameter: 4, maxDistance: 3, minLength: 5 });
  assert.equal(out.tracks.length, 1);
  assert.ok(out.tracks[0].sizeTrendPerTime > 0.05, `trend ${out.tracks[0].sizeTrendPerTime}`);
});

test('3-D tracking follows a particle moving in z', () => {
  const w = 32, h = 32, d = 16, T = 8, frames = [];
  for (let t = 0; t < T; t++) {
    const r = rng(200 + t), vol = [];
    for (let z = 0; z < d; z++) {
      const p = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = 100 + 500 * Math.exp(-((x - 16) ** 2 + (y - 16) ** 2) / 4.5 - (z - (3 + t)) ** 2 / 4.5) + 3 * gauss(r);
      vol.push(p);
    }
    frames.push(vol);
  }
  const out = trackParticles(frames, w, h, { is3d: true, diameter: 3, zDiameter: 3, maxDistance: 2, minLength: 6 });
  assert.equal(out.tracks.length, 1);
  assert.ok(Math.abs(out.tracks[0].meanSpeed - 1) < 0.15, `${out.tracks[0].meanSpeed} px/frame`);
});

// ---------- skeleton and graph ----------

function maskOf(w, h, fn) { const m = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fn(x, y)) m[y * w + x] = 1; return m; }

test('a thick bar thins to a line with two ends and its true length', () => {
  const w = 64, h = 32, m = maskOf(w, h, (x, y) => y >= 13 && y < 18 && x >= 5 && x < 55);
  const [o] = measureNetworkObjects(m, w, h, 1).rows;
  assert.equal(o.class, 'rod');
  assert.equal(o.endpoints, 2);
  assert.equal(o.junctions, 0);
  assert.ok(Math.abs(o.skeleton_length - 46) <= 3, `${o.skeleton_length}`);
});

test('a plus sign has one junction, four branches and no loop', () => {
  const w = 64, h = 64, m = maskOf(w, h, (x, y) => (y >= 30 && y < 34 && x >= 5 && x < 59) || (x >= 30 && x < 34 && y >= 5 && y < 59));
  const [o] = measureNetworkObjects(m, w, h, 1).rows;
  assert.equal(o.class, 'network');
  assert.equal(o.junctions, 1);
  assert.equal(o.branches, 4);
  assert.equal(o.loops, 0);
});

test('a donut is a ring with one loop and one hole, with a 2-D and a 3-D version', () => {
  const w = 64, h = 48;
  const m = maskOf(w, h, (x, y) => { const r = Math.hypot(x - 32, y - 24); return r >= 10 && r <= 14; });
  const [o] = measureNetworkObjects(m, w, h, 1).rows;
  assert.equal(o.class, 'ring'); assert.equal(o.loops, 1); assert.equal(o.holes, 1);
  assert.ok(Math.abs(o.skeleton_length - 2 * Math.PI * 12) / (2 * Math.PI * 12) < 0.1, `${o.skeleton_length}`);
  const d = 10, v = new Uint8Array(w * h * d);
  for (let z = 3; z < 7; z++) v.set(m, z * w * h);
  const [o3] = measureNetworkObjects(v, w, h, d).rows;
  assert.equal(o3.class, 'ring'); assert.equal(o3.loops, 1);
});

test('a ladder has the expected number of independent loops', () => {
  const w = 80, h = 40, m = maskOf(w, h, (x, y) => ((y >= 8 && y < 11) || (y >= 28 && y < 31)) && x >= 5 && x < 75 || ([10, 30, 50, 70].some(c => x >= c && x < c + 3) && y >= 8 && y < 31));
  const g = skeletonGraph(skeletonize(m, w, h, 1), w, h, 1);
  assert.equal(g.loops, 3);
});

test('a small round blob is punctate', () => {
  const w = 32, h = 32, m = maskOf(w, h, (x, y) => Math.hypot(x - 16, y - 16) <= 3);
  assert.equal(measureNetworkObjects(m, w, h, 1).rows[0].class, 'punctate');
});

test('thinning never splits an object or adds a hole', () => {
  const w = 60, h = 60, r = rng(11), m = new Uint8Array(w * h);
  for (let k = 0; k < 18; k++) { const cx = 5 + r() * 50, cy = 5 + r() * 50, rad = 2 + r() * 5; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x - cx, y - cy) <= rad) m[y * w + x] = 1; }
  const before = measureNetworkObjects(m, w, h, 1, { minSpur: 0 });
  const g = before.graph;
  assert.equal(g.parts, before.count);
  const holes = before.rows.reduce((a, o) => a + o.holes, 0);
  assert.equal(g.loops, holes);
});

// ---------- distance, ridge and orientation ----------

test('the distance transform matches the distance to the nearest background pixel', () => {
  const w = 21, h = 21, m = maskOf(w, h, (x, y) => x > 0 && y > 0 && x < 20 && y < 20);
  const dt = distanceTransformNd(m, w, h, 1);
  assert.equal(dt[10 * w + 10], 10);
  assert.equal(dt[1 * w + 5], 1);
  const dt2 = distanceTransformNd(m, w, h, 1, [0.5, 0.5]);
  assert.equal(dt2[10 * w + 10], 5);
});

test('the ridge filter responds to a thin line and not to flat background', () => {
  const w = 40, h = 40, img = new Float64Array(w * h);
  for (let x = 0; x < w; x++) img[20 * w + x] = 100;
  const t = tubeness2d(img, w, h, [1]);
  assert.ok(t[20 * w + 20] > 10 * (t[5 * w + 20] + 1e-9));
});

function fibres(w, h, deg, period = 6) {
  const th = deg * Math.PI / 180, img = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = -x * Math.sin(th) - y * Math.cos(th); img[y * w + x] = 1 + Math.cos(2 * Math.PI * u / period); }
  return img;
}

test('parallel fibres give their angle and an order parameter near 1', () => {
  for (const deg of [0, 30, 90, 135]) {
    const o = orientation([fibres(64, 64, deg)], 64, 64);
    const err = Math.min(Math.abs(o.dominant_angle_deg - deg), 180 - Math.abs(o.dominant_angle_deg - deg));
    assert.ok(err < 2, `${deg}: got ${o.dominant_angle_deg}`);
    assert.ok(o.order_parameter > 0.95, `S ${o.order_parameter}`);
  }
});

test('random fibres give a low order parameter', () => {
  const w = 96, h = 96, r = rng(5), img = new Float64Array(w * h);
  for (let k = 0; k < 60; k++) {
    const th = r() * Math.PI, cx = r() * w, cy = r() * h;
    for (let s = -15; s <= 15; s += 0.5) { const x = Math.round(cx + s * Math.cos(th)), y = Math.round(cy + s * Math.sin(th)); if (x >= 0 && y >= 0 && x < w && y < h) img[y * w + x] = 1; }
  }
  const o = orientation([img], w, h);
  assert.ok(o.order_parameter < 0.3, `S ${o.order_parameter}`);
});

test('3-D fibres along x give nematic order near 1 and direction x', () => {
  const w = 32, h = 32, d = 12, vol = [];
  for (let z = 0; z < d; z++) { const p = new Float64Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = 1 + Math.cos(2 * Math.PI * y / 6) * Math.cos(2 * Math.PI * z / 6); vol.push(p); }
  const o = orientation(vol, w, h);
  assert.ok(o.order_parameter > 0.9, `S ${o.order_parameter}`);
  assert.ok(Math.abs(o.dominant_direction_xyz[0]) > 0.95, `${o.dominant_direction_xyz}`);
});

// ---------- organelle summaries and time ----------

function render(mask, w, h, seed = 1) { const r = rng(seed); return Float32Array.from(mask, v => 100 + 400 * v + 5 * gauss(r)); }

test('mitochondria: rods, a network and a donut are classed correctly from intensities', () => {
  const w = 120, h = 80;
  const m = maskOf(w, h, (x, y) =>
    (y >= 10 && y < 13 && x >= 8 && x < 40) || // rod
    ((y >= 50 && y < 53 && x >= 8 && x < 50) || (x >= 28 && x < 31 && y >= 35 && y < 70)) || // network (plus)
    (Math.hypot(x - 90, y - 40) >= 7 && Math.hypot(x - 90, y - 40) <= 10) || // donut
    Math.hypot(x - 60, y - 12) <= 2); // punctate
  const { summary } = analyzeFrame([render(m, w, h)], w, h, { organelle: 'mitochondria', ridge: false });
  assert.equal(summary.objects, 4);
  assert.deepEqual(summary.class_counts, { punctate: 1, rod: 1, network: 1, ring: 1 });
});

test('ER: a wide sheet raises the sheet fraction, thin tubules do not', () => {
  const w = 100, h = 60;
  const tub = maskOf(w, h, (x, y) => (y >= 28 && y < 31) || (x % 25 >= 0 && x % 25 < 3));
  const sheet = maskOf(w, h, (x, y) => (y >= 28 && y < 31) || (x % 25 >= 0 && x % 25 < 3) || (x >= 35 && x < 70 && y >= 10 && y < 50));
  const a = analyzeFrame([render(tub, w, h)], w, h, { organelle: 'er' }).summary;
  const b = analyzeFrame([render(sheet, w, h)], w, h, { organelle: 'er' }).summary;
  assert.ok(a.sheet_core_fraction < 0.02, `${a.sheet_core_fraction}`);
  assert.ok(b.sheet_core_fraction > 0.3, `${b.sheet_core_fraction}`);
  assert.ok(a.junctions > 0);
});

test('Golgi: scattered fragments are more dispersed than one compact ribbon', () => {
  const w = 100, h = 100;
  const compact = maskOf(w, h, (x, y) => Math.hypot(x - 50, y - 50) <= 9);
  const spots = [[15, 20], [80, 15], [20, 85], [85, 80], [50, 50], [50, 15]];
  const scattered = maskOf(w, h, (x, y) => spots.some(([cx, cy]) => Math.hypot(x - cx, y - cy) <= 3.5));
  const a = analyzeFrame([render(compact, w, h)], w, h, { organelle: 'golgi' }).summary;
  const b = analyzeFrame([render(scattered, w, h)], w, h, { organelle: 'golgi' }).summary;
  assert.equal(a.objects, 1); assert.equal(b.objects, 6);
  assert.ok(b.dispersion_mean_distance > 3 * a.dispersion_mean_distance);
  assert.equal(a.largest_fragment_fraction, 1);
});

test('actin and tubulin presets report orientation and filament density', () => {
  const w = 64, h = 64, img = fibres(w, h, 45, 8).map(v => 100 + 200 * Math.max(0, v - 1.6));
  const s = analyzeFrame([img], w, h, { organelle: 'actin' }).summary;
  assert.ok(Math.abs(s.orientation.dominant_angle_deg - 45) < 3);
  assert.ok(s.filament_length_density > 0);
});

test('overlap events: one object splitting in two is a fission candidate, the reverse is fusion', () => {
  const w = 30, h = 10;
  const a = new Int32Array(w * h), b = new Int32Array(w * h);
  for (let x = 2; x < 28; x++) for (let y = 4; y < 7; y++) a[y * w + x] = 1;
  for (let x = 2; x < 13; x++) for (let y = 4; y < 7; y++) b[y * w + x] = 1;
  for (let x = 16; x < 28; x++) for (let y = 4; y < 7; y++) b[y * w + x] = 2;
  assert.deepEqual(overlapEvents(a, b), { fission: 1, fusion: 0 });
  assert.deepEqual(overlapEvents(b, a), { fission: 0, fusion: 1 });
});

test('a time series shows fragmentation as a rod breaks into pieces', () => {
  const w = 80, h = 30, frames = [];
  for (let t = 0; t < 4; t++) {
    const gaps = t === 0 ? [] : t === 1 ? [40] : [25, 40, 55];
    frames.push([render(maskOf(w, h, (x, y) => y >= 13 && y < 17 && x >= 8 && x < 72 && !gaps.some(g => x >= g && x < g + 3)), w, h, t + 1)]);
  }
  const out = analyzeNetwork(frames, w, h, { organelle: 'mitochondria', ridge: false });
  assert.deepEqual(out.perFrame.map(f => f.objects), [1, 2, 4, 4]);
  assert.equal(out.events[0].fission, 1);
  assert.equal(out.events[1].fission, 2);
});
