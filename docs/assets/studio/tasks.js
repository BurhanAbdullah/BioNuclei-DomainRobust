// Heavy Image Studio operations that can run off the page's main thread.
// The worker (worker.js) and the inline fallback (offload.js) share this table,
// so both paths run exactly the same code and give exactly the same pixels.

import { subtractBackground } from './ops.js?v=773b21e56b';
import { detect } from './foci.js?v=f6296a4d71';
import { detect3d } from './foci3d.js?v=b6c2f27ae1';
import { segmentClassical, segment3d } from './morphology.js?v=ca087d5b5f';

import { localiseFrames } from './molecule.js?v=203e31ce5c';

export const TASKS = {
  localiseFrames: (planes, width, height, options) => localiseFrames(planes, width, height, options),
  subtractBackground: (stack, options) => subtractBackground(stack, options),
  detect: (plane, width, height, options) => detect(plane, width, height, options),
  detect3d: (planes, width, height, options) => detect3d(planes, width, height, options),
  segmentClassical: (plane, width, height, options) => segmentClassical(plane, width, height, options),
  segment3d: (planes, width, height, options) => segment3d(planes, width, height, options),
};
