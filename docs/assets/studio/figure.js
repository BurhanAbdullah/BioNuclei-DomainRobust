// Figure export: the composite view scaled up without interpolation, with an
// optional calibrated scale bar. Display rendering for figures, not data.

// Pick a scale bar length of 1, 2 or 5 x 10^k µm close to a fifth of the image width.
export function niceScaleBar(umPerPx, widthPx, fraction = 0.2) {
  if (!(umPerPx > 0) || !(widthPx > 0)) return null;
  const target = widthPx * fraction * umPerPx;
  const k = Math.floor(Math.log10(target));
  let best = null;
  for (const m of [1, 2, 5, 10]) {
    const um = m * 10 ** k;
    if (um <= target * 1.5 && (!best || Math.abs(um - target) < Math.abs(best - target))) best = um;
  }
  best = best ?? 10 ** k;
  const um = +best.toPrecision(3);
  return { um, px: um / umPerPx, label: `${um < 1 ? um.toPrecision(2) : um} µm` };
}

// Draw the source canvas at an integer scale with nearest-neighbour sampling,
// so every image pixel becomes a clean block. Adds a white scale bar bottom right.
export function renderFigure(source, { scale = 2, umPerPx = null, scaleBar = true, doc = document } = {}) {
  const out = doc.createElement('canvas');
  out.width = source.width * scale; out.height = source.height * scale;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, 0, 0, out.width, out.height);
  const bar = scaleBar ? niceScaleBar(umPerPx, source.width) : null;
  if (bar) {
    const len = Math.round(bar.px * scale), thick = Math.max(3, Math.round(out.height / 120));
    const margin = Math.round(out.width / 30), font = Math.max(12, Math.round(out.height / 28));
    const x1 = out.width - margin, x0 = x1 - len, y = out.height - margin;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x0, y - thick, len, thick);
    ctx.font = `600 ${font}px Inter, Arial, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(bar.label, x0 + len / 2, y - thick - Math.round(font / 4));
  }
  return { canvas: out, bar };
}
