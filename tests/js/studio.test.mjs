// Unit tests for Image Studio modules on synthetic data with known answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStack, getPlane, planeStats, pixelId, StudioError, describe } from '../../docs/assets/studio/stack.js';
import { crop, splitChannel, mergeChannels, reinterpretPages, project, subtractBackground, toType } from '../../docs/assets/studio/ops.js';
import { renderComposite, mapValue, histogram, autoRange } from '../../docs/assets/studio/display.js';
import { writeTiff, toCsv } from '../../docs/assets/studio/export.js';
import { readTiff } from '../../docs/assets/studio/tiff.js';
import { loadUTIF } from './load_utif.mjs';

// Synthetic stack: value encodes position and plane so every pixel is checkable.
function synth({ w = 6, h = 4, C = 2, Z = 3, T = 1, dtype = 'uint16' } = {}) {
  const planes = [];
  for (let t = 0; t < T; t++) for (let z = 0; z < Z; z++) for (let c = 0; c < C; c++) {
    const p = new Uint16Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = 1000 * c + 100 * z + 10 * y + x + 5000 * t;
    planes.push(p);
  }
  return makeStack({ width: w, height: h, sizeC: C, sizeZ: Z, sizeT: T, dtype, planes, calibration: { x: 0.2, y: 0.2, z: 0.5, unit: 'µm' }, source: { name: 'synthetic', bytes: 0, sha256: 'synthetic' } });
}

test('makeStack validates plane count, sizes and type', () => {
  assert.throws(() => makeStack({ width: 2, height: 2, sizeC: 2, dtype: 'uint16', planes: [new Uint16Array(4)] }), StudioError);
  assert.throws(() => makeStack({ width: 2, height: 2, dtype: 'uint16', planes: [new Uint8Array(4)] }), StudioError);
  assert.throws(() => makeStack({ width: 0, height: 2, dtype: 'uint8', planes: [new Uint8Array(0)] }), StudioError);
  const s = synth();
  assert.equal(getPlane(s, { c: 1, z: 2 })[0], 1000 + 200);
  assert.throws(() => getPlane(s, { c: 2 }), StudioError);
  assert.equal(describe(s).zSpacing, '0.5 µm');
});

test('crop keeps calibration, every plane, and the source untouched', async () => {
  const s = synth();
  const before = await pixelId(s);
  const c = await crop(s, { x: 2, y: 1, width: 3, height: 2 });
  assert.equal(c.width, 3); assert.equal(c.height, 2);
  assert.deepEqual(c.calibration, s.calibration);
  assert.equal(getPlane(c, { c: 1, z: 2 })[0], 1000 + 200 + 10 * 1 + 2);
  assert.equal(await pixelId(s), before, 'input changed');
  const h = c.history.at(-1);
  assert.equal(h.operation, 'crop_xy'); assert.deepEqual([h.parameters.x, h.parameters.y, h.parameters.width, h.parameters.height], [2, 1, 3, 2]);
  assert.equal(h.input_id, before); assert.equal(h.output_id, await pixelId(c));
  await assert.rejects(crop(s, { x: 5, y: 0, width: 3, height: 2 }), StudioError);
});

test('split then merge restores the original pixels', async () => {
  const s = synth();
  const a = await splitChannel(s, 0), b = await splitChannel(s, 1);
  assert.equal(a.sizeC, 1); assert.equal(getPlane(b, { z: 1 })[0], 1100);
  const m = await mergeChannels([a, b]);
  assert.equal(await pixelId(m), await pixelId(s));
  assert.equal(m.history.at(-1).operation, 'merge_channels');
  await assert.rejects(mergeChannels([a, await crop(b, { x: 0, y: 0, width: 2, height: 2 })]), StudioError);
});

test('reinterpret pages maps file order to C, Z and T', async () => {
  const s = synth({ C: 1, Z: 6 });
  const r = await reinterpretPages(s, { sizeC: 2, sizeZ: 3, sizeT: 1, order: 'CZT' });
  assert.equal(r.sizeC, 2); assert.equal(r.sizeZ, 3);
  assert.equal(getPlane(r, { c: 1, z: 0 })[0], getPlane(s, { z: 1 })[0]);
  assert.equal(getPlane(r, { c: 0, z: 2 })[0], getPlane(s, { z: 4 })[0]);
  await assert.rejects(reinterpretPages(s, { sizeC: 4, sizeZ: 2 }), StudioError);
});

test('projections respect channels and time points', async () => {
  const s = synth({ T: 2 });
  const p = await project(s, { method: 'max' });
  assert.equal(p.sizeZ, 1); assert.equal(p.sizeT, 2); assert.equal(p.sizeC, 2);
  assert.equal(getPlane(p, { c: 1, t: 1 })[0], 5000 + 1000 + 200);
  assert.equal(p.calibration.z, null);
  const mean = await project(s, { method: 'mean', z0: 0, z1: 1 });
  assert.equal(getPlane(mean, { c: 0 })[0], 50);
  await assert.rejects(project(synth({ Z: 1 }), {}), StudioError);
});

test('background subtraction of a flat image gives zero and records parameters', async () => {
  const flat = makeStack({ width: 20, height: 15, dtype: 'uint16', planes: [new Uint16Array(300).fill(700)] });
  for (const method of ['rolling_ball', 'ball_erosion', 'square_opening']) {
    const out = await subtractBackground(flat, { method, size: 5 });
    assert.equal(out.dtype, 'float32');
    assert.equal(planeStats(out.planes[0]).max, 0, method);
    assert.equal(out.history.at(-1).parameters.method, method);
  }
  await assert.rejects(subtractBackground(flat, { method: 'rolling_ball', size: 500 }), StudioError);
});

test('background on chosen channels leaves the others unchanged', async () => {
  const s = synth({ Z: 1 });
  const out = await subtractBackground(s, { method: 'square_opening', size: 3, channels: [1] });
  assert.deepEqual([...out.planes[0]], [...s.planes[0]].map(Number));
  assert.notDeepEqual([...out.planes[1]], [...s.planes[1]].map(Number));
});

test('display mapping never changes pixel data', async () => {
  const s = synth({ Z: 1 });
  const before = await pixelId(s);
  const rgba = renderComposite(s.planes, [{ visible: true, color: '#ff0000', min: 0, max: 2000, gamma: 1 }, { visible: false, color: '#00ff00', min: 0, max: 1 }], s.width, s.height);
  assert.equal(rgba.length, s.width * s.height * 4);
  assert.equal(rgba[1], 0, 'hidden green channel drawn');
  assert.equal(await pixelId(s), before);
  assert.equal(mapValue(50, { min: 0, max: 100, gamma: 1 }), 0.5);
  assert.ok(Math.abs(mapValue(25, { min: 0, max: 100, gamma: 2 }) - 0.5) < 1e-9);
  const hst = histogram(new Uint16Array([0, 0, 10, 10, 10]), 2, [0, 10]);
  assert.deepEqual([...hst.counts], [2, 3]);
  assert.deepEqual(autoRange(new Float32Array([5, 5, 5])), [5, 6]);
});

test('TIFF export round-trips through the TIFF reader', async () => {
  const s = synth({ T: 2 });
  const bytes = writeTiff(s);
  const back = await readTiff(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { UTIF: loadUTIF(), name: 'export.tif' });
  assert.equal(await pixelId(back), await pixelId(s));
  assert.ok(Math.abs(back.calibration.x - 0.2) < 1e-6);
  assert.equal(back.calibration.z, 0.5);
  const f = await subtractBackground(synth({ Z: 1 }), { method: 'square_opening', size: 3 });
  const fb = await readTiff(writeTiff(f).slice().buffer, { UTIF: loadUTIF() });
  assert.equal(fb.dtype, 'float32'); assert.equal(await pixelId(fb), await pixelId(f));
});

test('toType clips and rounds for export', () => {
  assert.deepEqual([...toType(new Float32Array([-3, 1.6, 70000]), 'uint16')], [0, 2, 65535]);
});

test('CSV quotes text and keeps numbers', () => {
  assert.equal(toCsv([{ a: 1.5, b: 'x,y' }]), 'a,b\n1.5,"x,y"\n');
});
