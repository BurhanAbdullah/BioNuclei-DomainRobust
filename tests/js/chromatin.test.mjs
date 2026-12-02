// Chromatin domain tests. All nuclei are SYNTHETIC with known structure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseChromatin } from '../../docs/assets/studio/chromatin.js';
import { rng } from './foci_synthetic.mjs';

// One round nucleus of radius R at (cx, cy) on a field, with optional bright discs inside.
function nucleus({ w = 120, h = 120, cx = 60, cy = 60, R = 40, base = 1000, bg = 100, domains = [], ring = 0, noise = 10, seed = 1, offset = 0 } = {}) {
  const r = rng(seed), g = () => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const img = new Float32Array(w * h), nuc = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, d = Math.hypot(x - cx, y - cy);
    let v = bg;
    if (d <= R) {
      nuc[i] = 1; v = base;
      if (ring && d > R - 6) v += ring;
      for (const [dx, dy, rr, amp] of domains) if (Math.hypot(x - cx - dx, y - cy - dy) <= rr) v += amp;
    }
    img[i] = v + noise * g() + offset;
  }
  return { img, nuc, w, h };
}

test('a uniform nucleus has concentration index near 1 and almost no domains', () => {
  const { img, nuc, w, h } = nucleus();
  const [n] = analyseChromatin(img, nuc, w, h, { method: 'zscore', k: 2.5, minDomainArea: 6 }).nuclei;
  assert.ok(n.domain_count <= 1, `${n.domain_count} domains`);
  assert.ok(n.cv < 0.02, `cv ${n.cv}`);
});

test('five bright domains are counted with the right area and concentration', () => {
  const domains = [[-20, -15, 5, 2000], [18, -18, 5, 2000], [0, 0, 5, 2000], [-15, 20, 5, 2000], [20, 15, 5, 2000]];
  const { img, nuc, w, h } = nucleus({ domains });
  const out = analyseChromatin(img, nuc, w, h, { method: 'zscore', k: 1.5, minDomainArea: 6 });
  const n = out.nuclei[0];
  assert.equal(n.domain_count, 5);
  const discArea = 81; // pixels of a digital disc of radius 5
  assert.ok(Math.abs(n.domain_area_mean_px - discArea) / discArea < 0.2, `mean domain area ${n.domain_area_mean_px}`);
  // Background-corrected: nucleus 900 above background, domains 2900. Expected index = 2900 / mean over nucleus.
  const A = n.nucleus_area_px, expected = 2900 / ((900 * (A - 5 * discArea) + 2900 * 5 * discArea) / A);
  assert.ok(Math.abs(n.concentration_index - expected) / expected < 0.1, `index ${n.concentration_index} vs ${expected.toFixed(3)}`);
  assert.equal(out.domains.length, 5);
  assert.ok(out.domains.every(d => d.radial_position >= 0 && d.radial_position < 1));
});

test('a constant offset does not change the concentration index', () => {
  const domains = [[-10, 0, 6, 1500], [12, 5, 6, 1500]];
  const a = nucleus({ domains }), b = nucleus({ domains, offset: 5000 });
  const ia = analyseChromatin(a.img, a.nuc, a.w, a.h, { method: 'zscore', k: 1.5 }).nuclei[0].concentration_index;
  const ib = analyseChromatin(b.img, b.nuc, b.w, b.h, { method: 'zscore', k: 1.5 }).nuclei[0].concentration_index;
  assert.ok(Math.abs(ia - ib) < 0.02, `${ia} vs ${ib}`);
});

test('a peripheral ring shows peripheral enrichment, a central domain does not', () => {
  const ring = nucleus({ ring: 1500 }), centre = nucleus({ domains: [[0, 0, 12, 1500]] });
  const pr = analyseChromatin(ring.img, ring.nuc, ring.w, ring.h).nuclei[0];
  const pc = analyseChromatin(centre.img, centre.nuc, centre.w, centre.h).nuclei[0];
  assert.ok(pr.peripheral_enrichment > 1.5, `ring ${pr.peripheral_enrichment}`);
  assert.ok(pc.peripheral_enrichment < 0.9, `centre ${pc.peripheral_enrichment}`);
  assert.ok(pr.radial_shell_1_signal_fraction > pc.radial_shell_1_signal_fraction);
  const sum = [1, 2, 3, 4, 5].reduce((a, s) => a + pr[`radial_shell_${s}_signal_fraction`], 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test('clustered domains give a lower Clark-Evans ratio than spread-out domains', () => {
  // Spacing 9 px keeps the clustered domains separate after smoothing.
  const clustered = nucleus({ domains: [[-9, -9, 2, 2500], [0, -9, 2, 2500], [9, -9, 2, 2500], [-9, 0, 2, 2500], [9, 0, 2, 2500], [0, 9, 2, 2500]] });
  const spread = nucleus({ domains: [[-28, 0, 2, 2500], [28, 0, 2, 2500], [0, -28, 2, 2500], [0, 28, 2, 2500], [-18, -18, 2, 2500], [18, 18, 2, 2500]] });
  const c = analyseChromatin(clustered.img, clustered.nuc, clustered.w, clustered.h, { minDomainArea: 3 }).nuclei[0];
  const s = analyseChromatin(spread.img, spread.nuc, spread.w, spread.h, { minDomainArea: 3 }).nuclei[0];
  assert.equal(c.domain_count, 6); assert.equal(s.domain_count, 6);
  assert.ok(c.clark_evans_ratio < 1 && s.clark_evans_ratio > c.clark_evans_ratio * 2, `${c.clark_evans_ratio} vs ${s.clark_evans_ratio}`);
});

test('texture separates a smooth nucleus from a granular one', () => {
  const smooth = nucleus();
  const grainy = nucleus({ domains: Array.from({ length: 40 }, (_, i) => [Math.round(30 * Math.cos(i * 2.4) * Math.sqrt(i / 40)), Math.round(30 * Math.sin(i * 2.4) * Math.sqrt(i / 40)), 1.5, 1500]) });
  const a = analyseChromatin(smooth.img, smooth.nuc, smooth.w, smooth.h).nuclei[0];
  const b = analyseChromatin(grainy.img, grainy.nuc, grainy.w, grainy.h).nuclei[0];
  assert.ok(b.cv > a.cv * 5);
  assert.ok(b.glcm_homogeneity < a.glcm_homogeneity || b.glcm_energy > a.glcm_energy, 'texture features respond to granularity');
});

test('the local method finds all five domains on a steep gradient where the per-nucleus z-score misses some', () => {
  const domains = [[-20, -15, 5, 1500], [18, -18, 5, 1500], [0, 0, 5, 1500], [-15, 20, 5, 1500], [20, 15, 5, 1500]];
  const { img, nuc, w, h } = nucleus({ domains });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img[y * w + x] += 30 * x; // 2400 across the nucleus, more than the domains' 1500
  const local = analyseChromatin(img, nuc, w, h, { method: 'local', k: 2, localSigma: 8, minDomainArea: 10 }).nuclei[0];
  assert.equal(local.domain_count, 5);
  const z = analyseChromatin(img, nuc, w, h, { method: 'zscore', k: 1.5, minDomainArea: 10 }).nuclei[0];
  assert.ok(z.domain_count < 5, `z-score found ${z.domain_count}`);
});

test('DNA normalisation and several nuclei', () => {
  const w = 200, h = 100, img = new Float32Array(w * h).fill(100), dna = new Float32Array(w * h).fill(50), nuc = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (Math.hypot(x - 50, y - 50) <= 30) { nuc[y * w + x] = 1; img[y * w + x] = 600; dna[y * w + x] = 1000; }
    if (Math.hypot(x - 150, y - 50) <= 30) { nuc[y * w + x] = 2; img[y * w + x] = 1100; dna[y * w + x] = 2000; }
  }
  const rows = analyseChromatin(img, nuc, w, h, { dnaPlane: dna, markerName: 'H3K9me3' }).nuclei;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].marker, 'H3K9me3');
  assert.ok(Math.abs(rows[0].mean_intensity - 500) < 1e-9 && Math.abs(rows[1].mean_intensity - 1000) < 1e-9, 'background 100 removed');
  assert.ok(Math.abs(rows[0].marker_to_dna_ratio - rows[1].marker_to_dna_ratio) < 1e-9);
});
