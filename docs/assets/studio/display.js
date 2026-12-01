// Display mapping. Everything here changes only what is drawn on screen.
// Pixel data in the Stack is never modified by these functions.

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const v = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function histogram(plane, bins = 256, range = null) {
  let lo, hi;
  if (range) [lo, hi] = range;
  else {
    lo = Infinity; hi = -Infinity;
    for (let i = 0; i < plane.length; i++) { const v = plane[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  }
  const counts = new Uint32Array(bins);
  const span = hi - lo || 1;
  for (let i = 0; i < plane.length; i++) {
    const v = plane[i];
    if (!(v >= lo && v <= hi)) continue;
    let b = Math.floor((v - lo) / span * bins);
    if (b >= bins) b = bins - 1;
    counts[b]++;
  }
  return { counts, lo, hi, bins };
}

// Percentile-based contrast limits (default 0.35 % saturated at each end).
export function autoRange(plane, saturated = 0.0035) {
  const step = Math.max(1, Math.floor(plane.length / 250000));
  const sample = [];
  for (let i = 0; i < plane.length; i += step) if (Number.isFinite(plane[i])) sample.push(plane[i]);
  sample.sort((a, b) => a - b);
  if (!sample.length) return [0, 1];
  const q = p => sample[Math.min(sample.length - 1, Math.max(0, Math.floor(p * (sample.length - 1))))];
  let lo = q(saturated), hi = q(1 - saturated);
  if (hi <= lo) { lo = sample[0]; hi = sample[sample.length - 1]; }
  if (hi <= lo) hi = lo + 1;
  return [lo, hi];
}

export function defaultDisplay(stack, planesForAuto) {
  return stack.channels.map((ch, c) => {
    const [min, max] = autoRange(planesForAuto[c]);
    return { visible: true, color: ch.color, min, max, gamma: 1, opacity: 1 };
  });
}

// Map one value through min, max and gamma to 0..1.
export function mapValue(v, { min, max, gamma = 1 }) {
  let x = (v - min) / ((max - min) || 1);
  x = x < 0 ? 0 : x > 1 ? 1 : x;
  return gamma === 1 ? x : Math.pow(x, 1 / gamma);
}

// Additive composite of channel planes into RGBA bytes.
export function renderComposite(planes, settings, width, height, out = null) {
  const n = width * height;
  const acc = new Float32Array(n * 3);
  planes.forEach((plane, c) => {
    const s = settings[c];
    if (!s || !s.visible) return;
    const [r, g, b] = hexToRgb(s.color);
    const k = (s.opacity ?? 1) / 255;
    const span = (s.max - s.min) || 1, inv = 1 / span, gpow = s.gamma && s.gamma !== 1 ? 1 / s.gamma : 1;
    for (let i = 0; i < n; i++) {
      let x = (plane[i] - s.min) * inv;
      if (!(x > 0)) continue;
      if (x > 1) x = 1;
      if (gpow !== 1) x = Math.pow(x, gpow);
      acc[i * 3] += x * r * k; acc[i * 3 + 1] += x * g * k; acc[i * 3 + 2] += x * b * k;
    }
  });
  const rgba = out || new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    rgba[i * 4] = Math.min(255, acc[i * 3] * 255);
    rgba[i * 4 + 1] = Math.min(255, acc[i * 3 + 1] * 255);
    rgba[i * 4 + 2] = Math.min(255, acc[i * 3 + 2] * 255);
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

// Brightness and contrast as in ImageJ: two views of the same display window.
// brightness 0..100 moves the window centre (higher is brighter), contrast
// 0..100 sets its width (50 shows the full range, each 12.5 halves or doubles it).
// Display only. Pixel values never change.
export function windowFromBC(lo, hi, brightness, contrast) {
  const range = (hi - lo) || 1;
  const centre = hi - (brightness / 100) * range;
  const width = range * Math.pow(2, (50 - contrast) / 12.5);
  return [centre - width / 2, centre + width / 2];
}

export function bcFromWindow(lo, hi, min, max) {
  const range = (hi - lo) || 1;
  const brightness = (hi - (min + max) / 2) / range * 100;
  const contrast = 50 - 12.5 * Math.log2(Math.max(1e-9, max - min) / range);
  const clamp = v => Math.min(100, Math.max(0, v));
  return [clamp(brightness), clamp(contrast)];
}
