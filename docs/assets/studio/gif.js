// Animated GIF encoder (GIF89a). GIF holds at most 256 colours per file, so
// frames share one palette of the most frequent colours at 5 bits per channel.
// GIF suits short previews. For figures and talks use the video export.

function buildPalette(frames, maxColors = 256) {
  const counts = new Map();
  for (const f of frames) for (let i = 0; i < f.data.length; i += 4 * Math.max(1, Math.floor(f.data.length / 4 / 200000))) {
    const k = ((f.data[i] >> 3) << 10) | ((f.data[i + 1] >> 3) << 5) | (f.data[i + 2] >> 3);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const keys = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxColors).map(e => e[0]);
  if (!keys.length) keys.push(0);
  const pal = keys.map(k => [((k >> 10) & 31) * 255 / 31, ((k >> 5) & 31) * 255 / 31, (k & 31) * 255 / 31].map(Math.round));
  while (pal.length < maxColors) pal.push([0, 0, 0]);
  return pal;
}

function indexFrame(f, pal, cache) {
  const out = new Uint8Array(f.width * f.height);
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    const k = ((f.data[i] >> 3) << 10) | ((f.data[i + 1] >> 3) << 5) | (f.data[i + 2] >> 3);
    let idx = cache.get(k);
    if (idx === undefined) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < pal.length; j++) { const d = (pal[j][0] - f.data[i]) ** 2 + (pal[j][1] - f.data[i + 1]) ** 2 + (pal[j][2] - f.data[i + 2]) ** 2; if (d < bd) { bd = d; best = j; } }
      cache.set(k, idx = best);
    }
    out[p] = idx;
  }
  return out;
}

// LZW for GIF with minimum code size 8, variable code width up to 12 bits.
function lzw(indices) {
  const out = []; let cur = 0, bits = 0, size = 9;
  const emit = code => { cur |= code << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; } };
  const CLEAR = 256, END = 257;
  let dict = new Map(), next = 258;
  emit(CLEAR);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const c = indices[i], key = prefix * 256 + c, hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) { dict.set(key, next++); if (next > (1 << size) && size < 12) size++; }
    else { emit(CLEAR); dict = new Map(); next = 258; size = 9; }
    prefix = c;
  }
  emit(prefix); emit(END);
  if (bits) out.push(cur & 255);
  return out;
}

// frames: [{ data: RGBA Uint8ClampedArray, width, height }], all the same size.
export function encodeGif(frames, { delayMs = 50, loop = true } = {}) {
  if (!frames.length) throw new Error('No frames to encode.');
  const { width: W, height: H } = frames[0];
  const pal = buildPalette(frames), cache = new Map(), b = [];
  const u16 = v => { b.push(v & 255, (v >> 8) & 255); };
  b.push(...'GIF89a'.split('').map(c => c.charCodeAt(0))); u16(W); u16(H);
  b.push(0xF7, 0, 0); // global colour table of 256 entries
  for (const c of pal) b.push(...c);
  if (loop) b.push(0x21, 0xFF, 11, ...'NETSCAPE2.0'.split('').map(c => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  const delay = Math.max(2, Math.round(delayMs / 10));
  for (const f of frames) {
    if (f.width !== W || f.height !== H) throw new Error('All GIF frames must have the same size.');
    b.push(0x21, 0xF9, 4, 0, delay & 255, delay >> 8, 0, 0); // graphic control extension
    b.push(0x2C); u16(0); u16(0); u16(W); u16(H); b.push(0);
    b.push(8);
    const data = lzw(indexFrame(f, pal, cache));
    for (let i = 0; i < data.length; i += 255) { const chunk = data.slice(i, i + 255); b.push(chunk.length, ...chunk); }
    b.push(0);
  }
  b.push(0x3B);
  return new Uint8Array(b);
}
