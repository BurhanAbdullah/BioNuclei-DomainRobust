// ER and Golgi tests. All images are SYNTHETIC with known networks and elements.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseER, analyseGolgi, erDynamics, golgiDynamics } from '../../docs/assets/studio/ergolgi.js';
import { volume, paintSegments, paintFn, blur, addNoise, rng } from './organelle_synthetic.mjs';

// Honeycomb tubule network: hexagons of side L, kept inside a box. Returns segments and the
// true graph counts (three-way junctions and enclosed faces).
function honeycomb(x0, y0, cols, rows, L, z = 0) {
  const verts = new Map(), edges = new Set(), key = (x, y) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  const add = (x, y) => { const k = key(x, y); if (!verts.has(k)) verts.set(k, [x, y]); return k; };
  const H = Math.sqrt(3) * L;
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
    const cx = x0 + c * 1.5 * L, cy = y0 + r * H + (c % 2 ? H / 2 : 0);
    const ks = [];
    for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k; ks.push(add(cx + L * Math.cos(a), cy + L * Math.sin(a))); }
    for (let k = 0; k < 6; k++) { const a = ks[k], b = ks[(k + 1) % 6]; edges.add(a < b ? `${a}|${b}` : `${b}|${a}`); }
  }
  const deg = new Map();
  const segs = [...edges].map(e => { const [a, b] = e.split('|'); deg.set(a, (deg.get(a) || 0) + 1); deg.set(b, (deg.get(b) || 0) + 1); const p = verts.get(a), q = verts.get(b); return [p[0], p[1], z, q[0], q[1], z]; });
  return { segs, junctions: [...deg.values()].filter(d => d >= 3).length, faces: edges.size - verts.size + 1 };
}

function erImage(d = 1) {
  const z = d > 1 ? Math.floor(d / 2) : 0, vol = volume(190, 130, d);
  const hc = honeycomb(20, 20, 6, 4, 10, z);
  paintSegments(vol, hc.segs, 1.2);
  // one flat sheet (a disk; in 3-D a plate 3 planes thick) joined to the network by a tubule
  let sheetVox = 0;
  paintFn(vol, (x, y, zz) => { const inside = Math.hypot(x - 160, y - 95) <= 14 && Math.abs(zz - z) <= (d > 1 ? 1 : 0); if (inside) sheetVox++; return inside; });
  paintSegments(vol, [[105, 20 + 3 * Math.sqrt(3) * 10 + Math.sqrt(3) * 5, z, 148, 92, z]], 1.2); // from the rightmost vertex of the last column
  blur(vol, 0.7); addNoise(vol, { bg: 40, read: 6, seed: 9 });
  return { vol, hc, sheetVox };
}

for (const d of [1, 13]) {
  test(`${d > 1 ? '3' : '2'}-D ER: junctions, polygons and the sheet are found`, () => {
    const { vol, hc } = erImage(d);
    const res = analyseER(vol, { sigma: 0.8, sheetRadius: 3 });
    const s = res.summary;
    assert.ok(Math.abs(s.junctions - hc.junctions) <= Math.max(2, 0.08 * hc.junctions), `junctions ${s.junctions} vs ${hc.junctions}`);
    assert.ok(Math.abs(s.polygons - hc.faces) <= 1, `polygons ${s.polygons} vs ${hc.faces}`);
    // the sheet is about 1/5 of the ER (disk area / total), tubules the rest
    let n = 0, inDisk = 0;
    for (let i = 0; i < res.mask.length; i++) if (res.mask[i]) { n++; }
    for (let i = 0; i < res.sheet.length; i++) if (res.sheet[i]) { const x = i % vol.w, y = Math.floor(i / vol.w) % vol.h; if (Math.hypot(x - 160, y - 95) <= 16) inDisk++; }
    let sheetN = 0; for (const v of res.sheet) sheetN += v;
    assert.ok(inDisk / sheetN > 0.9, `sheet voxels in the disk ${inDisk}/${sheetN}`);
    assert.ok(s.sheet_fraction > 0.1 && s.sheet_fraction < 0.4, `sheet fraction ${s.sheet_fraction}`);
    assert.ok(s.largest_component_fraction > 0.95);
    assert.ok(s.free_ends <= 4, `free ends ${s.free_ends}`);
  });
}

test('ER over time: a network that loses tubules shows fewer junctions and polygons', () => {
  const frames = [];
  for (let t = 0; t < 3; t++) {
    const vol = volume(150, 110, 1), hc = honeycomb(20, 20, 6 - 2 * t, 4, 10);
    paintSegments(vol, hc.segs, 1.2); blur(vol, 0.7); addNoise(vol, { bg: 40, read: 6, seed: 30 + t });
    frames.push(vol);
  }
  const dyn = erDynamics(frames, { sigma: 0.8 }, 60);
  assert.ok(dyn.trends.junctions.slope < 0 && dyn.trends.polygons.slope < 0);
  assert.equal(dyn.trends.junctions.slope_unit, 'per minute');
});

// Golgi: compact ribbon, fragmented (many pieces close together) and dispersed (spread out).
function golgiImage(kind, { d = 1, cx = 60, cy = 60, seed = 1 } = {}) {
  const z = d > 1 ? Math.floor(d / 2) : 0, vol = volume(240, 120, d), r = rng(seed);
  addGolgi(vol, kind, cx, cy, z, r);
  blur(vol, 0.8); addNoise(vol, { bg: 40, read: 6, seed });
  return vol;
}
function addGolgi(vol, kind, cx, cy, z, r) {
  if (kind === 'compact') {
    paintFn(vol, (x, y, zz) => { const R = Math.hypot(x - cx, y - cy); const a = Math.atan2(y - cy, x - cx); return R >= 8 && R <= 13 && a > -2.2 && a < 0.6 && Math.abs(zz - z) <= 2; }, 900);
    return 1;
  }
  const spread = kind === 'fragmented' ? 20 : 45, pts = [];
  for (let g = 0; pts.length < 14; g++) {
    if (g > 100000) throw new Error('could not place Golgi elements');
    const a = r() * 2 * Math.PI, rr = Math.sqrt(r()) * spread, p = [cx + rr * Math.cos(a), cy + rr * Math.sin(a)];
    if (pts.every(q => Math.hypot(q[0] - p[0], q[1] - p[1]) > 7)) pts.push(p);
  }
  paintFn(vol, (x, y, zz) => pts.some(([px, py]) => Math.hypot(x - px, y - py, (zz - z)) <= 2), 900);
  return pts.length;
}

for (const d of [1, 9]) {
  test(`${d > 1 ? '3' : '2'}-D Golgi: compact, fragmented and dispersed states`, () => {
    const c = analyseGolgi(golgiImage('compact', { d })).summary;
    const f = analyseGolgi(golgiImage('fragmented', { d, seed: 2 })).summary;
    const s = analyseGolgi(golgiImage('dispersed', { d, cx: 120, seed: 3 })).summary;
    assert.equal(c.elements, 1); assert.equal(c.state, 'compact');
    assert.equal(f.elements, 14); assert.equal(f.state, 'fragmented');
    assert.equal(s.elements, 14); assert.equal(s.state, 'dispersed');
    assert.ok(c.dispersion_index < f.dispersion_index && f.dispersion_index < s.dispersion_index, `${c.dispersion_index} ${f.dispersion_index} ${s.dispersion_index}`);
  });
}

test('2-D Golgi per cell: two cells from expanded nuclei, with nucleus distances', () => {
  const vol = volume(240, 120, 1), r = rng(4);
  addGolgi(vol, 'compact', 60, 60, 0, r); addGolgi(vol, 'dispersed', 175, 60, 0, r); // the ribbon wraps nucleus 1
  blur(vol, 0.8); addNoise(vol, { bg: 40, read: 6, seed: 4 });
  const nuclei = new Int32Array(vol.w * vol.h), nmask = new Uint8Array(vol.w * vol.h);
  for (let y = 0; y < vol.h; y++) for (let x = 0; x < vol.w; x++) {
    if (Math.hypot(x - 60, y - 60) <= 6) { nuclei[y * vol.w + x] = 1; nmask[y * vol.w + x] = 1; }
    if (Math.hypot(x - 175, y - 60) <= 8) { nuclei[y * vol.w + x] = 2; nmask[y * vol.w + x] = 1; }
  }
  const res = analyseGolgi(vol, { regions: nuclei, regionExpand: 60, nucleusMask: nmask, perinuclearDistance: 8 });
  assert.equal(res.cells.length, 2);
  assert.equal(res.cells[0].state, 'compact'); assert.equal(res.cells[1].state, 'dispersed');
  assert.ok(res.cells[0].perinuclear_fraction > 0.6, `perinuclear ${res.cells[0].perinuclear_fraction}`);
  assert.ok(res.cells[1].perinuclear_fraction < res.cells[0].perinuclear_fraction);
  assert.equal(res.summary.cells_compact, 1);
});

test('Golgi over time: fragmentation shows as rising element count and dispersion', () => {
  const frames = ['compact', 'fragmented', 'dispersed'].map((k, i) => golgiImage(k, { seed: 10 + i, cx: 120 }));
  const dyn = golgiDynamics(frames, {}, 120);
  assert.ok(dyn.trends.elements.slope > 0 && dyn.trends.dispersion_index.slope > 0);
});

for (const d of [1, 9]) {
  test(`${d > 1 ? '3' : '2'}-D ER grid running to the image border: every crossing is a junction and nothing is sheet`, () => {
    // 6 x 5 tubules crossing at 30 points; the outer tubules run along and off the image edge.
    const w = 128, h = 96, zc = (d - 1) / 2, vol = volume(w, h, d, [0.1, 0.1, 0.1]);
    vol.calibrated = true;
    const on = a => Math.abs((((a - 4) % 20) + 20) % 20 - 10) <= 1.2;
    paintFn(vol, (x, y, z) => (on(x) || on(y)) && Math.abs(z - zc) <= (d > 1 ? 1.2 : 0), 750);
    addNoise(vol, { bg: 50, read: 6, seed: 3 });
    const s = analyseER(vol).summary;
    assert.equal(s.sheet_fraction, 0, JSON.stringify(s));
    assert.equal(s.junctions, 30, JSON.stringify(s));
    assert.equal(s.polygons, 20);
  });
}
