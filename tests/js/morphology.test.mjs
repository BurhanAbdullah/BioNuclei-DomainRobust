// Morphology tests. All images are SYNTHETIC with known objects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { segmentClassical, measureObjects, deleteObject, mergeObjects, splitObject, segment3d, measureObjects3d, removeBorder, distanceTransform } from '../../docs/assets/studio/morphology.js';

function discs(w, h, list, { bg = 100, fg = 1500 } = {}) {
  const p = new Float32Array(w * h).fill(bg);
  for (const [cx, cy, r] of list) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) p[y * w + x] = fg;
  return p;
}

test('classical segmentation counts separate and touching nuclei', () => {
  const w = 200, h = 120;
  const list = [[30, 30, 14], [80, 30, 14], [150, 30, 18], [40, 90, 15], [64, 90, 15], [150, 90, 16], [176, 90, 12]];
  const img = discs(w, h, list);
  const whole = segmentClassical(img, w, h, { split: false, minArea: 50 });
  const split = segmentClassical(img, w, h, { split: true, minArea: 50, minDistance: 8 });
  assert.equal(whole.count, 5, 'two touching pairs merge without splitting');
  assert.equal(split.count, 7);
  assert.match(split.parameters.model, /not machine learning/);
});

test('measurements of a disc and a rectangle', () => {
  const w = 120, h = 80, labels = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if ((x - 30) ** 2 + (y - 40) ** 2 <= 400) labels[y * w + x] = 1;
    if (x >= 70 && x < 110 && y >= 30 && y < 50) labels[y * w + x] = 2;
  }
  const [disc, rect] = measureObjects(labels, 2, w, h, { planes: [new Float32Array(w * h).fill(7)], channelNames: ['DAPI'], calibration: { x: 0.5, y: 0.5, unit: 'µm' } });
  assert.ok(Math.abs(disc.circularity - 1) < 0.12, `disc circularity ${disc.circularity}`);
  // A digital disc of radius 20 has solidity 0.963 and circularity about 0.91 with the skimage perimeter.
  assert.ok(disc.solidity > 0.95 && disc.aspect_ratio < 1.05 && disc.eccentricity < 0.2);
  assert.equal(rect.area_px, 800); assert.equal(rect.area_um2, 200);
  assert.ok(Math.abs(rect.aspect_ratio - 2) < 0.05, `rect aspect ${rect.aspect_ratio}`);
  assert.ok(Math.abs(rect.orientation_deg) < 1, `rect orientation ${rect.orientation_deg}`);
  assert.equal(rect.extent, 1); assert.equal(rect.mean_DAPI, 7); assert.equal(rect.integrated_DAPI, 5600);
  assert.equal(disc.touching_neighbours, 0);
  assert.ok(Math.abs(disc.nearest_neighbour_distance_px - Math.hypot(89.5 - 30, 39.5 - 40)) < 0.01);
});

test('orientation follows the long axis with y pointing up', () => {
  const w = 80, h = 80, labels = new Int32Array(w * h);
  for (let t = -25; t <= 25; t++) for (let k = -2; k <= 2; k++) { const x = 40 + t + k, y = 40 - t + k; labels[y * w + x] = 1; } // rising diagonal on screen
  const [r] = measureObjects(labels, 1, w, h);
  assert.ok(Math.abs(r.orientation_deg - 45) < 3, `${r.orientation_deg}`);
});

test('touching neighbours are counted', () => {
  const w = 30, h = 10, labels = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) labels[y * w + x] = x < 10 ? 1 : x < 20 ? 2 : 3;
  const rows = measureObjects(labels, 3, w, h);
  assert.deepEqual(rows.map(r => r.touching_neighbours), [1, 2, 1]);
  assert.equal(rows[1].neighbour_ids, '1 3');
});

test('delete, merge and split objects', () => {
  const w = 120, h = 60, img = discs(w, h, [[40, 30, 15], [64, 30, 15], [100, 30, 10]]);
  const seg = segmentClassical(img, w, h, { split: false, minArea: 20 });
  assert.equal(seg.count, 2);
  const pair = seg.labels[30 * w + 50];
  const split = splitObject(seg.labels, w, h, pair, 8);
  assert.equal(split.count, 3);
  const merged = mergeObjects(split.labels, split.labels[30 * w + 40], split.labels[30 * w + 64]);
  assert.equal(merged.count, 2);
  const gone = deleteObject(merged.labels, merged.labels[30 * w + 100]);
  assert.equal(gone.count, 1);
  const small = discs(w, h, [[100, 30, 10]]); const one = segmentClassical(small, w, h, { split: false, minArea: 20 });
  assert.equal(splitObject(one.labels, w, h, 1, 8), null, 'a round object has nothing to split');
});

test('objects touching the border can be excluded', () => {
  const w = 60, h = 40, img = discs(w, h, [[5, 20, 8], [30, 20, 8]]);
  const seg = segmentClassical(img, w, h, { split: false, minArea: 10 });
  assert.equal(seg.count, 2); assert.equal(removeBorder(seg.labels, w, h).count, 1);
});

test('distance transform of a square is the distance to its edge', () => {
  const w = 11, h = 11, m = new Uint8Array(w * h);
  for (let y = 1; y < 10; y++) for (let x = 1; x < 10; x++) m[y * w + x] = 1;
  const d = distanceTransform(m, w, h);
  assert.equal(d[5 * w + 5], 5); assert.equal(d[1 * w + 5], 1); assert.equal(d[0], 0);
});

test('3-D segmentation and volume of a sphere', () => {
  const w = 48, h = 48, d = 24, r = 8, cal = { x: 0.2, y: 0.2, z: 0.4, unit: 'µm' };
  const vol = Array.from({ length: d }, (_, z) => { const p = new Float32Array(w * h).fill(100); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - 24) ** 2 + (y - 24) ** 2 + (2 * (z - 12)) ** 2 <= r * r) p[y * w + x] = 2000; return p; });
  const seg = segment3d(vol, w, h, { smooth: 0.5, minVolume: 10 });
  assert.equal(seg.count, 1);
  const [o] = measureObjects3d(seg.labels, seg.count, w, h, cal);
  // The sphere is 8 px = 1.6 µm in radius in XY and 4 planes x 0.4 µm in Z, so 1.6 µm in every direction.
  const trueV = 4 / 3 * Math.PI * 1.6 ** 3;
  assert.ok(Math.abs(o.volume_um3 - trueV) / trueV < 0.15, `volume ${o.volume_um3} vs ${trueV.toFixed(3)}`);
  assert.ok(Math.abs(o.equivalent_sphere_diameter_um - 3.2) < 0.2, `${o.equivalent_sphere_diameter_um}`);
  assert.ok(Math.abs(o.centroid_z - 12) < 0.2);
  assert.ok(o.sphericity_from_faces > 0.5 && o.sphericity_from_faces < 0.8, 'face counting overestimates surface, as documented');
});
