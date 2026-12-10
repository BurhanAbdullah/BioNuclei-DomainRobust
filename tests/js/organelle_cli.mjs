// Command-line bridge for tests/test_organelle_reference.py: reads a float64 volume from a
// raw file, runs one organelle-core function, writes the result as raw float64 or JSON.
// Usage: node organelle_cli.mjs <op> <in.bin> <w> <h> <d> <sx> <sy> <sz> <out> [json args]
import { readFileSync, writeFileSync } from 'node:fs';
import * as C from '../../docs/assets/studio/organelle-core.js';

const [op, inPath, w, h, d, sx, sy, sz, outPath, extra] = process.argv.slice(2);
const args = extra ? JSON.parse(extra) : {};
const buf = readFileSync(inPath);
const data = new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8);
const vol = { data: Float64Array.from(data), w: +w, h: +h, d: +d, spacing: [+sx, +sy, +sz] };
const mask = () => Uint8Array.from(vol.data, v => (v > 0.5 ? 1 : 0));
const raw = a => writeFileSync(outPath, Buffer.from(Float64Array.from(a).buffer));

switch (op) {
  case 'derivative': raw(C.gaussianDerivative(vol, args.sigmas, args.orders)); break;
  case 'edt': raw(C.distanceTransform(mask(), vol)); break;
  case 'open': raw(C.openBall(mask(), vol, args.r)); break;
  case 'fill': raw(C.fillHoles(mask(), vol)); break;
  case 'label': { const { labels, count } = C.labelVolume(mask(), vol); writeFileSync(outPath, JSON.stringify({ count, labels: Array.from(labels) })); break; }
  case 'skeleton': raw(C.skeletonize(mask(), vol)); break;
  case 'hessian-eig': {
    const H = C.hessian(vol, args.sigma), out = [];
    for (const i of args.at) out.push(vol.d > 1 ? C.eig3(H.xx[i], H.yy[i], H.zz[i], H.xy[i], H.yz[i], H.xz[i]) : C.eig2(H.xx[i], H.xy[i], H.yy[i]));
    writeFileSync(outPath, JSON.stringify(out)); break;
  }
  case 'shapes': { const { labels, count } = C.labelVolume(mask(), vol); writeFileSync(outPath, JSON.stringify(C.shapes(labels, count, vol).slice(1))); break; }
  default: throw new Error(`unknown op ${op}`);
}
