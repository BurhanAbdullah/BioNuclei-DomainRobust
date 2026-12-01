// Foci and puncta detection tests. All images are SYNTHETIC with known answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, measureSpot, assign, perNucleus, summarize, matchSpots, localMaxima } from '../../docs/assets/studio/foci.js';
import { label, otsu, cleanMask } from '../../docs/assets/studio/labels.js';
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
