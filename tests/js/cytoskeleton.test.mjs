// Actin and tubulin tests. All images are SYNTHETIC fibre patterns with known geometry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseCytoskeleton, cytoDynamics } from '../../docs/assets/studio/cytoskeleton.js';
import { volume, paintSegments, paintFn, blur, addNoise, rng, circleSegments } from './organelle_synthetic.mjs';

const W = 160, H = 160;
const cellMask = (d = 1, R = 70) => { const m = new Uint8Array(W * H * d); for (let z = 0; z < d; z++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x - 80, y - 80) <= R) m[z * W * H + y * W + x] = 1; return m; };

// Parallel lines at angle theta (degrees, counter-clockwise with y up), clipped to the cell.
function parallel(thetaDeg, { d = 1, gap = 8, z = null, elevDeg = 0 } = {}) {
  const vol = volume(W, H, d), t = thetaDeg * Math.PI / 180, e = elevDeg * Math.PI / 180, zc = z ?? (d - 1) / 2, segs = [];
  const ux = Math.cos(t) * Math.cos(e), uy = -Math.sin(t) * Math.cos(e), uz = Math.sin(e); // image y points down
  const nx = Math.sin(t), ny = Math.cos(t);
  for (let k = -9; k <= 9; k++) {
    const ox = 80 + k * gap * nx, oy = 80 + k * gap * ny;
    // clip to a disk of radius 66 in XY
    const b = ox - 80, c = oy - 80, A = ux * ux + uy * uy, B = 2 * (b * ux + c * uy), C = b * b + c * c - 66 * 66, D = B * B - 4 * A * C;
    if (D <= 0) continue;
    let s0 = (-B - Math.sqrt(D)) / (2 * A), s1 = (-B + Math.sqrt(D)) / (2 * A);
    // keep the line inside the stack (1 plane from top and bottom), so the truth matches what is drawn
    if (d > 1 && uz) { const lim = (d - 1) / 2 - 1, a0 = -lim / uz, a1 = lim / uz; s0 = Math.max(s0, Math.min(a0, a1)); s1 = Math.min(s1, Math.max(a0, a1)); if (s1 <= s0) continue; }
    segs.push([ox + s0 * ux, oy + s0 * uy, zc + s0 * uz, ox + s1 * ux, oy + s1 * uy, zc + s1 * uz]);
  }
  paintSegments(vol, segs, 1.0, 800);
  paintFn(vol, (x, y, zz) => Math.hypot(x - 80, y - 80) <= 70 && (d === 1 || Math.abs(zz - zc) <= 3), 150); // dim cytoplasm
  blur(vol, 0.8); addNoise(vol, { bg: 50, read: 6, seed: 3 });
  const truthLen = segs.reduce((s, [a, b, c, e2, f, g]) => s + Math.hypot(e2 - a, f - b, g - c), 0);
  return { vol, truthLen };
}

function randomLines(seed = 5) {
  const vol = volume(W, H, 1), r = rng(seed), segs = [];
  for (let k = 0; k < 40; k++) { const a = r() * Math.PI, cx = 30 + r() * 100, cy = 30 + r() * 100, L = 25; segs.push([cx - L * Math.cos(a), cy - L * Math.sin(a), 0, cx + L * Math.cos(a), cy + L * Math.sin(a), 0]); }
  paintSegments(vol, segs, 1.0, 800); paintFn(vol, (x, y) => Math.hypot(x - 80, y - 80) <= 70, 150);
  blur(vol, 0.8); addNoise(vol, { bg: 50, read: 6, seed });
  return vol;
}

function aster({ d = 1, n = 36, three = false } = {}) {
  const vol = volume(W, H, d), segs = [], zc = (d - 1) / 2;
  if (!three) for (let k = 0; k < n; k++) { const a = 2 * Math.PI * k / n; segs.push([80 + 8 * Math.cos(a), 80 + 8 * Math.sin(a), zc, 80 + 66 * Math.cos(a), 80 + 66 * Math.sin(a), zc]); }
  else {
    // rays on a Fibonacci sphere, flattened in Z to fit the stack
    for (let k = 0; k < n; k++) { const y = 1 - 2 * (k + 0.5) / n, rr = Math.sqrt(1 - y * y), ph = k * Math.PI * (3 - Math.sqrt(5)); const dx = Math.cos(ph) * rr, dz = y, dy = Math.sin(ph) * rr; segs.push([80 + 5 * dx, 80 + 5 * dy, zc + 5 * dz * 0.3, 80 + 60 * dx, 80 + 60 * dy, zc + 60 * dz * 0.3]); }
  }
  paintSegments(vol, segs, 1.0, 800);
  paintFn(vol, (x, y, z) => Math.hypot(x - 80, y - 80, d > 1 ? (z - zc) * 3 : 0) <= 6, 1600); // bright centrosome
  paintFn(vol, (x, y, z) => Math.hypot(x - 80, y - 80) <= 70 && (d === 1 || Math.abs(z - zc) <= 9), 150);
  blur(vol, 0.8); addNoise(vol, { bg: 50, read: 6, seed: 8 });
  return vol;
}

function rings() {
  const vol = volume(W, H, 1), segs = [];
  for (let R = 12; R <= 64; R += 8) segs.push(...circleSegments(80, 80, 0, R, Math.round(R * 1.5)));
  paintSegments(vol, segs, 1.0, 800); paintFn(vol, (x, y) => Math.hypot(x - 80, y - 80) <= 70, 150);
  blur(vol, 0.8); addNoise(vol, { bg: 50, read: 6, seed: 9 });
  return vol;
}

test('2-D parallel fibres: main direction, high order and filament length', () => {
  for (const theta of [30, 120]) {
    const { vol, truthLen } = parallel(theta);
    const s = analyseCytoskeleton(vol, { preset: 'actin', cellMask: cellMask() }).summary;
    const diff = Math.min(Math.abs(s.main_direction_deg - theta), 180 - Math.abs(s.main_direction_deg - theta));
    assert.ok(diff < 3, `direction ${s.main_direction_deg} vs ${theta}`);
    assert.ok(s.order_parameter > 0.9, `order ${s.order_parameter}`);
    assert.ok(s.mean_coherency > 0.6, `coherency ${s.mean_coherency}`);
    assert.ok(Math.abs(s.filament_length - truthLen) / truthLen < 0.12, `length ${s.filament_length} vs ${truthLen.toFixed(1)}`);
    assert.ok(s.junctions_per_length < 0.01, `junctions per length ${s.junctions_per_length}`);
  }
});

test('2-D randomly oriented fibres have low order and more branching', () => {
  const s = analyseCytoskeleton(randomLines(), { cellMask: cellMask() }).summary;
  const p = analyseCytoskeleton(parallel(45).vol, { cellMask: cellMask() }).summary;
  assert.ok(s.order_parameter < 0.3, `order ${s.order_parameter}`);
  assert.ok(s.junctions_per_length > p.junctions_per_length);
});

test('2-D microtubule aster is radial, concentric rings are tangential', () => {
  const a = analyseCytoskeleton(aster(), { preset: 'tubulin', cellMask: cellMask() }).summary;
  assert.ok(a.radial_alignment > 0.85, `aster radial alignment ${a.radial_alignment}`);
  assert.ok(Math.hypot(a.centre_x - 80, a.centre_y - 80) < 3, `centre ${a.centre_x},${a.centre_y}`);
  const r = analyseCytoskeleton(rings(), { preset: 'tubulin', cellMask: cellMask(), centre: [80, 80, 0] }).summary;
  assert.ok(r.radial_alignment < 0.15, `rings radial alignment ${r.radial_alignment}`);
  assert.ok(r.radiality < -0.6 && a.radiality > 0.7);
});

test('2-D cortical actin: fibres along the edge give a high cortical fraction', () => {
  const vol = volume(W, H, 1);
  paintSegments(vol, circleSegments(80, 80, 0, 66, 90), 1.0, 800);
  paintSegments(vol, circleSegments(80, 80, 0, 62, 90), 1.0, 800);
  paintFn(vol, (x, y) => Math.hypot(x - 80, y - 80) <= 70, 150);
  blur(vol, 0.8); addNoise(vol, { bg: 50, read: 6, seed: 4 });
  const c = analyseCytoskeleton(vol, { cellMask: cellMask(), corticalWidth: 10 }).summary;
  const p = analyseCytoskeleton(parallel(0).vol, { cellMask: cellMask(), corticalWidth: 10 }).summary;
  assert.ok(c.cortical_fraction > 0.9, `cortical ${c.cortical_fraction}`);
  assert.ok(p.cortical_fraction < 0.4, `parallel cortical ${p.cortical_fraction}`);
});

test('3-D parallel fibres tilted out of the plane: direction, elevation and order', () => {
  const { vol, truthLen } = parallel(30, { d: 21, elevDeg: 20 });
  const s = analyseCytoskeleton(vol, { cellMask: cellMask(21) }).summary;
  assert.ok(Math.abs(s.main_direction_deg - 30) < 4, `azimuth ${s.main_direction_deg}`);
  assert.ok(Math.abs(s.main_direction_elevation_deg - 20) < 5, `elevation ${s.main_direction_elevation_deg}`);
  assert.ok(s.order_parameter > 0.85, `order ${s.order_parameter}`);
  assert.ok(Math.abs(s.filament_length - truthLen) / truthLen < 0.2, `length ${s.filament_length} vs ${truthLen.toFixed(1)}`);
});

test('3-D microtubule aster is radial', () => {
  const s = analyseCytoskeleton(aster({ d: 41, n: 60, three: true }), { preset: 'tubulin', cellMask: cellMask(41) }).summary;
  assert.ok(s.radiality > 0.6, `radiality ${s.radiality}, alignment ${s.radial_alignment}`);
});

test('over time: fibres that align raise the order parameter', () => {
  const frames = [randomLines(11), parallel(60).vol];
  const dyn = cytoDynamics(frames, { cellMask: cellMask() }, 10);
  assert.ok(dyn.trends.order_parameter.slope > 0);
});

test('3-D fibres flattened like a confocal stack (wider in Z than in Y) still read as fully aligned', () => {
  const d = 9, zc = 4, vol = volume(128, 96, d, [0.1, 0.1, 0.1]);
  vol.calibrated = true;
  paintFn(vol, (x, y, z) => Math.abs((((y - 2) % 8) + 8) % 8 - 4) <= 0.8 && Math.abs(z - zc) <= 2 && x > 8 && x < 120, 740);
  addNoise(vol, { bg: 60, read: 6, seed: 1 });
  const s = analyseCytoskeleton(vol, { autoCell: false }).summary;
  assert.ok(s.order_parameter > 0.95, `order ${s.order_parameter}`);
  assert.ok(Math.min(s.main_direction_deg, 180 - s.main_direction_deg) < 2 && s.main_direction_elevation_deg < 3, `${s.main_direction_deg} ${s.main_direction_elevation_deg}`);
});
