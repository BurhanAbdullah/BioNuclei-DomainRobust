// Foci and puncta detection tests. All images are SYNTHETIC with known answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, measureSpot, assign, perNucleus, summarize, matchSpots, localMaxima } from '../../docs/assets/studio/foci.js';
import { label, otsu, cleanMask, watershed } from '../../docs/assets/studio/labels.js';
import { detect3d, measureSpot3d } from '../../docs/assets/studio/foci3d.js';
import { SCENARIOS, runScenario, makeImage, rng } from './foci_synthetic.mjs';

// Regression floors, set below the measured averages over seeds 1 to 3
// (see docs/validation/foci_synthetic.json). They catch regressions; they are not targets.
const FLOORS = {
  'Well separated, bright (synthetic)': { f1: 0.99, absCount: 1 },
  'Low intensity, peak about 10x background noise (synthetic)': { f1: 0.98, absCount: 2 },
  'Very dim, peak about 5x background noise (synthetic)': { f1: 0.95, absCount: 6 },
  'High background with a gradient, peak about 8x noise (synthetic)': { f1: 0.98, absCount: 2 },
  'Touching pairs 3 px apart (synthetic)': { f1: 0.90, absCount: 14 },
  'Mixed spot sizes, sigma 0.8 to 2.0 px (synthetic)': { f1: 0.97, absCount: 3 },
  'DoG on well separated spots (synthetic)': { f1: 0.98, absCount: 2 },
  'Threshold method, large separated puncta (synthetic)': { f1: 0.97, absCount: 2 },
  'Threshold without watershed, touching puncta 6 px apart (synthetic)': { f1: 0.65, absCount: 25 },
  'Threshold with watershed, touching puncta 6 px apart (synthetic)': { f1: 0.90, absCount: 4 },
  'Adaptive threshold on a steep gradient (synthetic)': { f1: 0.93, absCount: 5 },
  'Global threshold on the same steep gradient (synthetic)': { f1: 0, absCount: 40 },
  'Blob detection, spot sigma 0.8 to 3.0 px (synthetic)': { f1: 0.97, absCount: 2 },
  'Single-scale LoG on the same mixed sizes (synthetic)': { f1: 0.97, absCount: 2 },
};

for (const sc of SCENARIOS) {
  test(`validation: ${sc.name}`, () => {
    for (const seed of [1, 2, 3]) {
      const r = runScenario(sc, seed);
      const floor = FLOORS[sc.name];
      assert.ok(floor, `no floor for ${sc.name}`);
      assert.ok(r.f1 >= floor.f1, `${sc.name} seed ${seed}: F1 ${r.f1.toFixed(3)} below ${floor.f1}`);
      assert.ok(Math.abs(r.count_error) <= floor.absCount, `${sc.name} seed ${seed}: count error ${r.count_error}`);
    }
  });
}

test('pure noise gives few detections at the default sensitivity', () => {
  const { img, w, h } = makeImage({ n: 0, seed: 11 });
  const { spots } = detect(img, w, h, { method: 'log', diameter: 3.4, sensitivity: 5 });
  assert.ok(spots.length <= 3, `${spots.length} false detections on a 256 x 256 noise image`);
});

test('higher sensitivity never finds fewer spots', () => {
  const { img, w, h } = makeImage({ n: 60, amp: 90, seed: 4 });
  const loose = detect(img, w, h, { method: 'log', diameter: 3.4, sensitivity: 3 }).spots.length;
  const strict = detect(img, w, h, { method: 'log', diameter: 3.4, sensitivity: 8 }).spots.length;
  assert.ok(loose >= strict);
});

test('spot measurement recovers a noise-free Gaussian', () => {
  const w = 41, h = 41, cx = 20.3, cy = 19.6, s = 1.5, amp = 1000, bg = 50;
  const img = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img[y * w + x] = bg + amp * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * s * s));
  const m = measureSpot(img, w, h, 20, 20, s, { x: 0.1, y: 0.1, unit: 'µm' });
  assert.ok(Math.abs(m.x - cx) < 0.1 && Math.abs(m.y - cy) < 0.1, `centroid ${m.x}, ${m.y}`);
  assert.ok(Math.abs(m.local_background - bg) < 1);
  // FWHM area of a Gaussian = pi * (sqrt(2 ln 2) * s)^2 = about 9.8 px for s = 1.5
  assert.ok(m.area_px >= 7 && m.area_px <= 13, `area ${m.area_px}`);
  assert.ok(m.eccentricity < 0.3);
  assert.ok(Math.abs(m.area_um2 - m.area_px * 0.01) < 1e-9);
});

test('spots are assigned to nuclei and counted per nucleus', () => {
  const w = 60, h = 40;
  const nuclei = new Int32Array(w * h);
  for (let y = 5; y < 25; y++) for (let x = 5; x < 25; x++) nuclei[y * w + x] = 1;
  for (let y = 10; y < 30; y++) for (let x = 35; x < 55; x++) nuclei[y * w + x] = 2;
  const spots = [{ x: 10, y: 10, mean_intensity: 5, integrated_intensity_bg_corrected: 10 }, { x: 20, y: 20, mean_intensity: 7, integrated_intensity_bg_corrected: 14 }, { x: 40, y: 15, mean_intensity: 9, integrated_intensity_bg_corrected: 18 }, { x: 30, y: 35, mean_intensity: 1, integrated_intensity_bg_corrected: 2 }];
  assign(spots, nuclei, w);
  assert.deepEqual(spots.map(s => s.nucleus_id), [1, 1, 2, null]);
  const rows = perNucleus(spots, nuclei, w, h, { x: 0.5, y: 0.5 });
  assert.deepEqual(rows.map(r => r.spot_count), [2, 1]);
  assert.equal(rows[0].nucleus_area_px, 400);
  assert.equal(rows[0].nucleus_area_um2, 100);
  assert.equal(rows[0].spots_per_um2, 0.02);
  const sum = summarize(spots, rows, w, h, null);
  assert.equal(sum.total_spots, 4); assert.equal(sum.spots_in_nuclei, 3); assert.equal(sum.spots_outside_nuclei, 1);
  assert.equal(sum.spots_per_nucleus.median, 1.5);
  assert.equal(sum.spots_per_nucleus.p25, 1.25);
});

test('local maxima respect the minimum distance', () => {
  const w = 20, h = 5, r = new Float64Array(w * h);
  r[2 * w + 5] = 10; r[2 * w + 7] = 9; r[2 * w + 15] = 8;
  assert.deepEqual(localMaxima(r, w, h, 1, 3).map(p => p.x), [5, 15]);
  assert.deepEqual(localMaxima(r, w, h, 1, 1).map(p => p.x), [5, 7, 15]);
});

test('matching counts true and false positives', () => {
  const m = matchSpots([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 50, y: 50 }], [{ x: 1, y: 0 }, { x: 10, y: 11.5 }, { x: 30, y: 30 }], 2);
  assert.deepEqual([m.tp, m.fp, m.fn], [2, 1, 1]);
});

test('simple nuclear mask: Otsu, labelling, size filter and hole filling', () => {
  const w = 50, h = 30, img = new Float32Array(w * h).fill(10);
  for (let y = 5; y < 20; y++) for (let x = 5; x < 20; x++) img[y * w + x] = 200;
  img[12 * w + 12] = 10; // a hole
  for (let y = 10; y < 25; y++) for (let x = 30; x < 45; x++) img[y * w + x] = 180;
  img[2 * w + 40] = 200; // a 1-px speck
  const t = otsu(img);
  const mask = new Uint8Array(w * h); for (let i = 0; i < mask.length; i++) mask[i] = img[i] > t ? 1 : 0;
  const { labels, count } = label(mask, w, h);
  assert.equal(count, 3);
  const clean = cleanMask(labels, w, h, count, 20);
  assert.equal(clean.count, 2);
  assert.ok(clean.labels[12 * w + 12] > 0, 'hole not filled');
});

test('detection parameters are recorded for provenance', () => {
  const { img, w, h } = makeImage({ n: 10, seed: 3, w: 80, h: 80 });
  const out = detect(img, w, h, { method: 'log', diameter: 3, sensitivity: 6 });
  assert.equal(out.parameters.method, 'log');
  assert.equal(out.parameters.sensitivity, 6);
  assert.ok(out.parameters.threshold > out.parameters.response_median);
  assert.match(out.software, /Image Studio/);
  assert.ok(out.spots.every((s, i) => s.id === i + 1));
});

test('a seeded generator is reproducible', () => {
  const a = rng(5), b = rng(5);
  assert.equal(a(), b());
});

test('matched spots are localised to well under a pixel on bright synthetic spots', () => {
  const r = runScenario(SCENARIOS[0], 1);
  assert.ok(r.localisation_rmse_px < 0.35, `RMSE ${r.localisation_rmse_px}`);
});


// ---------- watershed, blob sizes, radial position, assignment, 3-D ----------

test('watershed splits a touching pair and the threshold method reports both', () => {
  const w = 40, h = 20, img = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img[y * w + x] = 100 + 1000 * (Math.exp(-((x - 15) ** 2 + (y - 10) ** 2) / 18) + Math.exp(-((x - 23) ** 2 + (y - 10) ** 2) / 18));
  const merged = detect(img, w, h, { method: 'threshold', diameter: 5, sensitivity: 5 }).spots.length;
  const split = detect(img, w, h, { method: 'threshold', diameter: 5, sensitivity: 5, split: true }).spots;
  assert.equal(merged, 1);
  assert.equal(split.length, 2);
  assert.deepEqual(split.map(s => Math.round(s.peak_x)).sort((a, b) => a - b), [15, 23]);
  // Markers grow only inside the mask.
  const mask = new Uint8Array(9).fill(1); mask[4] = 0;
  const markers = new Int32Array(9); markers[0] = 1; markers[8] = 2;
  const lab = watershed(new Float64Array(9), markers, mask, 3, 3);
  assert.equal(lab[4], 0); assert.ok(lab.every((l, i) => i === 4 || l > 0));
});

test('blob detection estimates larger diameters for larger spots', () => {
  const { img, w, h, truth } = makeImage({ n: 60, sigmaRange: [0.8, 3.0], amp: 500, minSep: 14, seed: 5 });
  const { spots } = detect(img, w, h, { method: 'blob', diameter: 3.4, minDiameter: 2, maxDiameter: 8.5, sensitivity: 5 });
  const pairs = spots.map(s => { const t = truth.reduce((b, t) => Math.hypot(t.x - s.x, t.y - s.y) < Math.hypot(b.x - s.x, b.y - s.y) ? t : b); return [t.s, s.scale_diameter_px]; });
  const n = pairs.length, mx = pairs.reduce((a, p) => a + p[0], 0) / n, my = pairs.reduce((a, p) => a + p[1], 0) / n;
  const cov = pairs.reduce((a, [x, y]) => a + (x - mx) * (y - my), 0), vx = pairs.reduce((a, [x]) => a + (x - mx) ** 2, 0), vy = pairs.reduce((a, [, y]) => a + (y - my) ** 2, 0);
  const corr = cov / Math.sqrt(vx * vy);
  assert.ok(corr > 0.85, `correlation of estimated diameter with true sigma ${corr.toFixed(3)}`);
});

test('radial position is 0 at the nucleus centre and about 1 at its edge', () => {
  const w = 60, h = 60, nuclei = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - 30) ** 2 + (y - 30) ** 2 <= 400) nuclei[y * w + x] = 1;
  const spots = [{ x: 30, y: 30, mean_intensity: 1, integrated_intensity_bg_corrected: 1 }, { x: 49, y: 30, mean_intensity: 1, integrated_intensity_bg_corrected: 1 }];
  assign(spots, nuclei, w);
  const rows = perNucleus(spots, nuclei, w, h);
  assert.ok(spots[0].radial_position < 0.02, `${spots[0].radial_position}`);
  assert.ok(Math.abs(spots[1].radial_position - 0.95) < 0.05, `${spots[1].radial_position}`);
  assert.ok(Math.abs(rows[0].mean_spot_radial_position - (spots[0].radial_position + spots[1].radial_position) / 2) < 1e-4);
});

test('a manual nucleus assignment survives recounting', () => {
  const w = 10, h = 10, nuclei = new Int32Array(w * h).fill(1);
  const spots = [{ x: 2, y: 2, nucleus_id: 7, assignment: 'manual', mean_intensity: 1, integrated_intensity_bg_corrected: 1 }, { x: 5, y: 5, mean_intensity: 1, integrated_intensity_bg_corrected: 1 }];
  assign(spots, nuclei, w);
  assert.equal(spots[0].nucleus_id, 7); assert.equal(spots[1].nucleus_id, 1);
});

function volume({ w = 64, h = 64, d = 12, n = 15, sxy = 1.2, sz = 1.5, amp = 600, bg = 100, seed = 3 } = {}) {
  const r = rng(seed), truth = [];
  while (truth.length < n) {
    const t = { x: 6 + r() * (w - 12), y: 6 + r() * (h - 12), z: 2.5 + r() * (d - 5) };
    if (truth.every(u => Math.hypot(u.x - t.x, u.y - t.y) > 7 || Math.abs(u.z - t.z) > 5)) truth.push(t);
  }
  const vol = Array.from({ length: d }, () => new Float32Array(w * h).fill(bg));
  for (const t of truth) for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    vol[z][y * w + x] += amp * Math.exp(-((x - t.x) ** 2 + (y - t.y) ** 2) / (2 * sxy * sxy) - (z - t.z) ** 2 / (2 * sz * sz));
  const g = () => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  for (const p of vol) for (let i = 0; i < p.length; i++) p[i] = Math.max(0, p[i] + Math.sqrt(p[i]) * g() + 6 * g());
  return { vol, w, h, truth };
}

test('3-D detection finds spots in a synthetic Z-stack with sub-plane depth error', () => {
  const { vol, w, h, truth } = volume();
  const { spots, parameters } = detect3d(vol, w, h, { diameter: 3.4, zDiameter: 4.2, sensitivity: 5, calibration: { x: 0.1, y: 0.1, z: 0.3, unit: 'µm' } });
  const used = new Set(); let tp = 0, zerr = 0;
  for (const s of spots) {
    let best = -1, bd = 2.5;
    truth.forEach((t, j) => { const dd = Math.hypot(t.x - s.x, t.y - s.y, (t.z - s.z) * 0.5); if (!used.has(j) && dd < bd) { bd = dd; best = j; } });
    if (best >= 0) { used.add(best); tp++; zerr += Math.abs(truth[best].z - s.z); }
  }
  assert.ok(tp / truth.length >= 0.95, `recall ${tp}/${truth.length}`);
  assert.ok(tp / spots.length >= 0.95, `precision ${tp}/${spots.length}`);
  assert.ok(zerr / tp < 0.4, `mean depth error ${zerr / tp} planes`);
  assert.equal(parameters.method, 'log3d');
  assert.ok(spots.every(s => s.z_um != null && s.volume_um3 > 0));
});

test('3-D detection refuses a single plane', () => {
  assert.throws(() => detect3d([new Float32Array(16)], 4, 4), /at least 2 Z planes/);
});
