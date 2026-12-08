// Heavy Image Studio operations that can run off the page's main thread.
// The worker (worker.js) and the inline fallback (offload.js) share this table,
// so both paths run exactly the same code and give exactly the same pixels.

import { subtractBackground } from './ops.js?v=5cea3f5113';
import { detect } from './foci.js?v=6ae7f13640';
import { detect3d } from './foci3d.js?v=27dc3accf0';
import { segmentClassical, segment3d } from './morphology.js?v=aa11fefef4';

export const TASKS = {
  subtractBackground: (stack, options) => subtractBackground(stack, options),
  detect: (plane, width, height, options) => detect(plane, width, height, options),
  detect3d: (planes, width, height, options) => detect3d(planes, width, height, options),
  segmentClassical: (plane, width, height, options) => segmentClassical(plane, width, height, options),
  segment3d: (planes, width, height, options) => segment3d(planes, width, height, options),
};
