// 3-D viewer maths. SYNTHETIC volumes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { downsampleFactors, channelTexture, boxExtent, cpuMipZ, orthoSlice, mat4, cameraMatrices, defaultCamera, lerpCamera, niceLength } from '../../docs/assets/studio/volume.js';
import { makeStack } from '../../docs/assets/studio/stack.js';

function vol(w, h, d, f, cal = { x: 0.1, y: 0.1, z: 0.3, unit: 'µm' }) {
  const planes = []; for (let z = 0; z < d; z++) { const p = new Uint16Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = f(x, y, z); planes.push(p); }
  return makeStack({ width: w, height: h, sizeZ: d, dtype: 'uint16', planes, calibration: cal });
}

test('downsampling factors keep every axis and the voxel count within limits', () => {
  assert.deepEqual(downsampleFactors(512, 512, 40).factors, [1, 1, 1]);
  const big = downsampleFactors(4096, 4096, 100, { maxDim: 2048, maxVoxels: 64 * 2 ** 20, spacing: [0.1, 0.1, 0.3] });
  assert.ok(big.dims.every(d => d <= 2048) && big.dims.reduce((a, b) => a * b) <= 64 * 2 ** 20, JSON.stringify(big));
  // XY (0.1 µm) is coarsened until it reaches the Z step (0.3 µm), then both are coarsened.
  assert.deepEqual(big.factors, [4, 4, 2]);
  assert.equal(downsampleFactors(5000, 5000, 1, { maxVoxels: 16e6 }).dims[2], 1, 'a single plane is never cut in Z');
});

test('texture mapping uses the display window and leaves the data unchanged', () => {
  const s = vol(4, 3, 2, (x, y, z) => 100 * x + 1000 * z);
  const before = Array.from(s.planes[0]);
  const t = channelTexture(s, 0, 0, { min: 0, max: 1300 });
  assert.deepEqual(t.dims, [4, 3, 2]);
  assert.equal(t.data[3], Math.round(300 / 1300 * 255)); assert.equal(t.data[12 + 3], 255);
  assert.deepEqual(Array.from(s.planes[0]), before);
});

test('block-maximum downsampling keeps a single bright voxel', () => {
  const s = vol(8, 8, 4, (x, y, z) => (x === 5 && y === 2 && z === 3 ? 4000 : 10));
  const t = channelTexture(s, 0, 0, { min: 0, max: 4000 }, [2, 2, 2]);
  assert.deepEqual(t.dims, [4, 4, 2]);
  assert.equal(t.data[1 * 16 + 1 * 4 + 2], 255);
});

test('box extent follows the calibration and flags a missing Z step', () => {
  const e = boxExtent(vol(100, 50, 10, () => 0));
  assert.deepEqual(e.size.map(v => +v.toFixed(6)), [10, 5, 3]); assert.equal(e.norm[0], 1); assert.equal(e.zAssumed, false);
  assert.equal(boxExtent(vol(10, 10, 5, () => 0, { x: 0.2, unit: 'µm' })).zAssumed, true);
});

test('CPU MIP and orthogonal slices', () => {
  const s = vol(5, 4, 3, (x, y, z) => x + 10 * y + 100 * z);
  const t = channelTexture(s, 0, 0, { min: 0, max: 255 });
  assert.deepEqual(Array.from(cpuMipZ(t)).slice(0, 3), [200, 201, 202]);
  const xz = orthoSlice(s, 0, 0, 'xz', 2); assert.equal(xz.width, 5); assert.equal(xz.height, 3); assert.equal(xz.data[2 * 5 + 4], 4 + 20 + 200);
  const yz = orthoSlice(s, 0, 0, 'yz', 1); assert.equal(yz.width, 4); assert.equal(yz.data[1 * 4 + 3], 1 + 30 + 100);
});

test('matrix inverse and camera geometry', () => {
  const cam = { ...defaultCamera(), yaw: 30, pitch: 20, panX: 0.1 };
  const m = cameraMatrices(cam, 1.5);
  const I = mat4.multiply(m.viewProj, m.invViewProj);
  I.forEach((v, i) => assert.ok(Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-9));
  const front = cameraMatrices(defaultCamera(), 1);
  assert.deepEqual(front.eye.map(v => +v.toFixed(9)), [0, 0, 2.4]);
  // The centre of the box projects to the centre of the screen.
  const c = mat4.transform(front.viewProj, [0, 0, 0]);
  assert.ok(Math.abs(c[0] / c[3]) < 1e-12 && Math.abs(c[1] / c[3]) < 1e-12);
});

test('camera interpolation takes the short way round', () => {
  const a = { ...defaultCamera(), yaw: 350 }, b = { ...defaultCamera(), yaw: 10 };
  assert.equal(lerpCamera(a, b, 0.5).yaw % 360, 0);
  assert.deepEqual([niceLength(10), niceLength(37), niceLength(0.9)], [2, 5, 0.2]);
});

test('gamma matches the 2-D display and roll keeps the view centred', async () => {
  const { mapValue } = await import('../../docs/assets/studio/display.js');
  const s = vol(4, 1, 1, x => x * 100);
  const t = channelTexture(s, 0, 0, { min: 0, max: 300, gamma: 2 });
  for (let x = 0; x < 4; x++) assert.equal(t.data[x], Math.round(mapValue(x * 100, { min: 0, max: 300, gamma: 2 }) * 255));
  const m = cameraMatrices({ ...defaultCamera(), roll: 90 }, 1);
  const right = mat4.transform(m.viewProj, [0.5, 0, 0]);
  // Positive roll turns the image counter-clockwise on screen: +x moves from the right to the top.
  assert.ok(Math.abs(right[0] / right[3]) < 1e-9 && right[1] / right[3] > 0.5);
});
