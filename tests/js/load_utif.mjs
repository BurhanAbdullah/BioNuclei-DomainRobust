// Load the vendored browser builds of UTIF.js and pako into Node exactly as the
// website uses them (as browser globals), so tests exercise the same decoder.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const vendor = new URL('../../docs/assets/vendor/', import.meta.url);
const require = createRequire(import.meta.url);

export function loadUTIF() {
  const pako = require(fileURLToPath(new URL('pako_inflate-1.0.11.min.js', vendor)));
  const sandbox = { self: { pako }, console, Uint8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, ArrayBuffer, DataView, Math, String, Array, Object, Error, parseInt, parseFloat, isNaN };
  vm.runInNewContext(readFileSync(new URL('UTIF-3.1.0.js', vendor), 'utf8'), sandbox);
  if (!sandbox.self.UTIF) throw new Error('UTIF did not load');
  return sandbox.self.UTIF;
}
