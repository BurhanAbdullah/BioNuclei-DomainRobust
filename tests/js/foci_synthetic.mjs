// SYNTHETIC validation data for foci detection. Every image here is generated
// in code with a fixed seed and known spot positions. Nothing is real data.
import { detect, matchSpots } from '../../docs/assets/studio/foci.js';

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function gauss(r) { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

// Spots are integrated Gaussian PSFs. Noise = shot noise (Gaussian approx of
// Poisson) plus camera read noise.
export function makeImage({ w = 256, h = 256, n = 60, sigma = 1.2, amp = 400, bg = 100, ramp = 0, readNoise = 6, seed = 1, minSep = 8, pairs = 0, pairDist = 3, sigmaRange = null, ampRange = null }) {
  const r = rng(seed);
  const truth = [];
  const margin = 6;
  let guard = 0;
  while (truth.length < n && guard++ < 100000) {
    const x = margin + r() * (w - 2 * margin), y = margin + r() * (h - 2 * margin);
    if (truth.some(t => Math.hypot(t.x - x, t.y - y) < minSep)) continue;
    const s = sigmaRange ? sigmaRange[0] + r() * (sigmaRange[1] - sigmaRange[0]) : sigma;
    const a = ampRange ? ampRange[0] + r() * (ampRange[1] - ampRange[0]) : amp;
    truth.push({ x, y, s, a });
  }
  for (let i = 0; i < pairs && i < truth.length; i++) {
    const t = truth[i], ang = r() * Math.PI * 2;
    truth.push({ x: t.x + pairDist * Math.cos(ang), y: t.y + pairDist * Math.sin(ang), s: t.s, a: t.a });
  }
  const img = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img[y * w + x] = bg + ramp * (x + y) / (w + h);
  for (const t of truth) {
    const R = Math.ceil(4 * t.s);
    for (let y = Math.max(0, Math.floor(t.y - R)); y <= Math.min(h - 1, Math.ceil(t.y + R)); y++)
      for (let x = Math.max(0, Math.floor(t.x - R)); x <= Math.min(w - 1, Math.ceil(t.x + R)); x++)
        img[y * w + x] += t.a * Math.exp(-((x - t.x) ** 2 + (y - t.y) ** 2) / (2 * t.s * t.s));
  }
  for (let i = 0; i < img.length; i++) img[i] = Math.max(0, img[i] + Math.sqrt(img[i]) * gauss(r) + readNoise * gauss(r));
  return { img, w, h, truth };
}

export const SCENARIOS = [
  { name: 'Well separated, bright (synthetic)', image: { n: 80, amp: 400, bg: 100 }, detect: { method: 'log', diameter: 3.4, sensitivity: 5 } },
  { name: 'Low intensity, peak about 10x background noise (synthetic)', image: { n: 80, amp: 120, bg: 100 }, detect: { method: 'log', diameter: 3.4, sensitivity: 5 } },
  { name: 'Very dim, peak about 5x background noise (synthetic)', image: { n: 80, amp: 60, bg: 100 }, detect: { method: 'log', diameter: 3.4, sensitivity: 4 } },
  { name: 'High background with a gradient, peak about 8x noise (synthetic)', image: { n: 80, amp: 500, bg: 3000, ramp: 2000 }, detect: { method: 'log', diameter: 3.4, sensitivity: 5 } },
  { name: 'Touching pairs 3 px apart (synthetic)', image: { n: 50, pairs: 30, pairDist: 3, minSep: 12, amp: 400 }, detect: { method: 'log', diameter: 3.4, sensitivity: 5, minDistance: 1 } },
  { name: 'Mixed spot sizes, sigma 0.8 to 2.0 px (synthetic)', image: { n: 80, sigmaRange: [0.8, 2.0], amp: 400 }, detect: { method: 'log', diameter: 3.4, sensitivity: 5 } },
  { name: 'DoG on well separated spots (synthetic)', image: { n: 80, amp: 400 }, detect: { method: 'dog', diameter: 3.4, sensitivity: 5 } },
  { name: 'Threshold method, large separated puncta (synthetic)', image: { n: 40, sigma: 2.5, amp: 600, minSep: 16 }, detect: { method: 'threshold', diameter: 6, sensitivity: 8 } },
  { name: 'Threshold without watershed, touching puncta 6 px apart (synthetic)', image: { n: 30, sigma: 2.2, amp: 600, minSep: 22, pairs: 20, pairDist: 6 }, detect: { method: 'threshold', diameter: 5, sensitivity: 8 } },
  { name: 'Threshold with watershed, touching puncta 6 px apart (synthetic)', image: { n: 30, sigma: 2.2, amp: 600, minSep: 22, pairs: 20, pairDist: 6 }, detect: { method: 'threshold', diameter: 5, sensitivity: 8, split: true } },
  { name: 'Adaptive threshold on a steep gradient (synthetic)', image: { n: 40, sigma: 2.5, amp: 400, bg: 200, ramp: 4000, minSep: 16 }, detect: { method: 'adaptive', diameter: 6, sensitivity: 6, split: true } },
  { name: 'Global threshold on the same steep gradient (synthetic)', image: { n: 40, sigma: 2.5, amp: 400, bg: 200, ramp: 4000, minSep: 16 }, detect: { method: 'threshold', diameter: 6, sensitivity: 6, split: true } },
  { name: 'Blob detection, spot sigma 0.8 to 3.0 px (synthetic)', image: { n: 60, sigmaRange: [0.8, 3.0], amp: 500, minSep: 14 }, detect: { method: 'blob', diameter: 3.4, minDiameter: 2, maxDiameter: 8.5, sensitivity: 5 } },
  { name: 'Single-scale LoG on the same mixed sizes (synthetic)', image: { n: 60, sigmaRange: [0.8, 3.0], amp: 500, minSep: 14 }, detect: { method: 'log', diameter: 3.4, sensitivity: 5 } },
];

// Peak amplitude divided by the noise standard deviation at the mean background.
export function peakToNoise(image) {
  const bg = (image.bg ?? 100) + (image.ramp ?? 0) / 2, read = image.readNoise ?? 6;
  const amp = image.ampRange ? image.ampRange[0] : (image.amp ?? 400);
  return amp / Math.sqrt(bg + read * read);
}

export function runScenario(sc, seed = 7) {
  const { img, w, h, truth } = makeImage({ ...sc.image, seed });
  const t0 = performance.now();
  const { spots, parameters } = detect(img, w, h, sc.detect);
  const ms = performance.now() - t0;
  return { name: sc.name, seed, truth: truth.length, detected: spots.length, peak_to_noise: +peakToNoise(sc.image).toFixed(1), ...matchSpots(spots, truth, 2), ms, parameters };
}
