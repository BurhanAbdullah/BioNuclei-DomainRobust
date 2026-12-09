import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStack, pixelId } from '../../docs/assets/studio/stack.js';
import { crop, project, splitChannel, cropZT, reinterpretPages } from '../../docs/assets/studio/ops.js';
import { buildSession, parseSession, replaySession, SESSION_FORMAT } from '../../docs/assets/studio/session.js';
import { TASKS } from '../../docs/assets/studio/tasks.js';

const run = (op, args) => TASKS[op](...args);

function original() {
  const w = 40, h = 32, planes = [];
  for (let z = 0; z < 3; z++) for (let c = 0; c < 2; c++) {
    const p = new Uint16Array(w * h);
    for (let i = 0; i < p.length; i++) p[i] = 100 + ((i * 7 + z * 13 + c * 29) % 900) + (i % w > 20 ? 1500 : 0);
    planes.push(p);
  }
  return makeStack({ width: w, height: h, sizeZ: 3, sizeC: 2, dtype: 'uint16', planes, source: { name: 'cells.tif', bytes: 1234, sha256: 'a'.repeat(64) } });
}

async function processed(orig) {
  let s = await crop(orig, { x: 2, y: 3, width: 30, height: 20 });
  s = await project(s, { method: 'max' });
  s = await TASKS.subtractBackground(s, { method: 'rolling_ball', size: 4 });
  return splitChannel(s, 1);
}

test('a saved session holds no pixels and replays to the same image', async () => {
  const orig = original();
  const current = await processed(orig);
  const session = buildSession({ original: orig, current, display: [{ visible: true, color: '#00ff00', min: 0, max: 900, gamma: 1, opacity: 1 }], z: 0, t: 0 });
  const text = JSON.stringify(session);
  assert.equal(session.format, SESSION_FORMAT);
  assert.equal(session.history.length, 4);
  assert.ok(text.length < 20000, 'no pixel data in the file');
  const steps = [];
  const { stack, versions } = await replaySession(orig, parseSession(text), { run, onStep: (i, n, op) => steps.push(op) });
  assert.equal(await pixelId(stack), await pixelId(current));
  assert.equal(versions.length, 5, 'original plus one version per step, for undo');
  assert.deepEqual(steps, ['crop_xy', 'z_projection', 'background_subtraction', 'split_channel']);
});

test('crop in Z and T and page reinterpretation replay exactly', async () => {
  const orig = original();
  let s = await reinterpretPages(orig, { sizeC: 2, sizeZ: 3, sizeT: 1, order: 'ZCT' });
  s = await cropZT(s, { z0: 1, z1: 2 });
  const { stack } = await replaySession(orig, parseSession(JSON.stringify(buildSession({ original: orig, current: s }))), { run });
  assert.equal(await pixelId(stack), await pixelId(s));
});

test('a different original image is refused', async () => {
  const orig = original();
  const session = parseSession(JSON.stringify(buildSession({ original: orig, current: await processed(orig) })));
  const other = makeStack({ ...orig, planes: orig.planes, source: { name: 'other.tif', bytes: 1, sha256: 'b'.repeat(64) } });
  await assert.rejects(replaySession(other, session, { run }), /not the one the session was saved from/);
});

test('an edited parameter is caught by the pixel check, not shown', async () => {
  const orig = original();
  const session = buildSession({ original: orig, current: await processed(orig) });
  session.history[0].parameters.x = 3;
  await assert.rejects(replaySession(orig, parseSession(JSON.stringify(session)), { run }), /did not reproduce the saved result/);
});

test('files that are not sessions, damaged ones and merges are refused with a reason', async () => {
  assert.throws(() => parseSession('not json'), /not valid JSON/);
  assert.throws(() => parseSession(JSON.stringify({ format: 'other' })), /not a BioNuclei Image Studio session/);
  assert.throws(() => parseSession('x'.repeat(6 * 1024 * 1024)), /too large/);
  const merge = { format: SESSION_FORMAT, source: { sha256: 'a' }, history: [{ operation: 'merge_channels', output_id: 'x' }] };
  assert.throws(() => parseSession(JSON.stringify(merge)), /cannot be replayed automatically/);
  const evil = { format: SESSION_FORMAT, source: { sha256: 'a' }, history: [{ operation: '__proto__', output_id: 'x' }] };
  assert.throws(() => parseSession(JSON.stringify(evil)), /cannot be replayed/);
});
