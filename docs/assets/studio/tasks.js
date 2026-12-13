// Heavy Image Studio operations that can run off the page's main thread.
// The worker (worker.js) and the inline fallback (offload.js) share this table,
// so both paths run exactly the same code and give exactly the same pixels.

import { subtractBackground } from './ops.js?v=3511a9de80';
import { detect } from './foci.js?v=314a84fdf4';
import { detect3d } from './foci3d.js?v=20d452474d';
import { trackParticles } from './track.js?v=2aa3d63b80';
import { analyzeNetwork } from './network.js?v=0ecf0052bf';
import { segmentClassical, segment3d } from './morphology.js?v=fd35a9071b';

export const TASKS = {
  subtractBackground: (stack, options) => subtractBackground(stack, options),
  detect: (plane, width, height, options) => detect(plane, width, height, options),
  detect3d: (planes, width, height, options) => detect3d(planes, width, height, options),
  segmentClassical: (plane, width, height, options) => segmentClassical(plane, width, height, options),
  segment3d: (planes, width, height, options) => segment3d(planes, width, height, options),
  trackParticles: (frames, width, height, options) => trackParticles(frames, width, height, options),
  analyzeNetwork: (frames, width, height, options) => analyzeNetwork(frames, width, height, options),
};
