// node gif_cli.mjs <out.gif> <w> <h> <frames> <kind>  writes a GIF and the expected RGB of each frame
import { writeFileSync } from 'node:fs';
import { encodeGif } from '../../docs/assets/studio/gif.js';
const [out, w, h, n, kind] = process.argv.slice(2); const W = +w, H = +h;
let seed = 3; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const frames = Array.from({ length: +n }, (_, f) => {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = Math.floor(i / W);
    // At most 200 colours, all on the 5-bit grid, so a correct encoder reproduces them exactly.
    const k = kind === 'noise' ? Math.floor(rnd() * 200) : (x + 3 * y + 7 * f) % 200;
    const lv = v => Math.round((v % 32) * 255 / 31);
    const [r, g, b] = [lv(k * 7), lv(k * 13 + 5), lv(k * 3 + 11)];
    data.set([r, g, b, 255], i * 4);
  }
  return { data, width: W, height: H };
});
writeFileSync(out, encodeGif(frames, { delayMs: 40 }));
writeFileSync(out + '.rgb', Buffer.from(frames.flatMap(f => Array.from(f.data).filter((_, i) => i % 4 !== 3))));
