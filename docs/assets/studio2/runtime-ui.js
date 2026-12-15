// Studio 2.0: the runtime and assistant panel. It connects to the local runtime, lists the
// BioMCP tools the runtime exposes, proposes a workflow, waits for your approval, runs it
// on this computer through BioMCP, and loads the result into the existing viewer and table.
// The language-model assistant is not connected yet, so AI-assisted and agentic modes are
// shown as planned. Nothing here calculates a measurement: the engine does.

import { RuntimeClient, RuntimeError } from './runtime-client.js';
import { getPlane, makeStack } from '../studio/stack.js';
import { readTiff } from '../studio/tiff.js';
import { writeTiff } from '../studio/export.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hwText = h => !h ? 'this computer' : h.device === 'cuda' ? `GPU (${h.gpu})` : `CPU (${h.cpu_cores} cores${h.ram_gib ? `, ${h.ram_gib} GB` : ''})`;
const fmt = v => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(3)) : esc(v));

function whenStudio() {
  return new Promise(resolve => {
    if (window.BioNucleiStudio) return resolve(window.BioNucleiStudio);
    document.addEventListener('bionuclei-studio-ready', () => resolve(window.BioNucleiStudio), { once: true });
  });
}

export async function mountRuntimePanel(mount, { client = new RuntimeClient() } = {}) {
  const studio = await whenStudio();
  const st = { status: null, tools: [], job: null, abort: null, running: false };
  mount.innerHTML = `
    <div class="rt-conn">
      <p class="rt-state" id="rtState" data-state="unchecked" aria-live="polite">Runtime: not checked yet</p>
      <div class="st-row">
        <button class="ws-btn ghost small" type="button" id="rtCheck">Check connection</button>
        <button class="ws-btn ghost small" type="button" id="rtUnpair" hidden>Disconnect</button>
      </div>
      <form class="st-row rt-pair" id="rtPairForm" hidden autocomplete="off">
        <label>Pairing code <input id="rtCode" inputmode="text" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH-JKLM" maxlength="20" required></label>
        <button class="ws-btn small" type="submit" id="rtPair">Connect</button>
      </form>
      <details class="st-meaning" id="rtInstall"><summary>Install and start the runtime</summary>
        <p>The runtime is a small program on your computer. It runs BioMCP and the BioNuclei engine there. Your images go to it over this computer only.</p>
        <pre class="rt-cmd">python -m pip install "bionuclei[runtime] @ git+https://github.com/BurhanAbdullah/BioNuclei-OpenLab"
bionuclei-runtime fetch-model
bionuclei-runtime</pre>
        <p>Then type the pairing code it shows. <a href="https://github.com/BurhanAbdullah/BioNuclei-OpenLab/blob/main/docs/LOCAL_RUNTIME.md">Runtime guide</a></p>
      </details>
    </div>
    <fieldset class="rt-modes"><legend>Mode</legend>
      <label><input type="radio" name="rtMode" value="manual" checked> Manual <small>you choose and run each step</small></label>
      <label class="is-planned"><input type="radio" name="rtMode" value="assisted" disabled> AI-assisted <small>Planned: needs a local model</small></label>
      <label class="is-planned"><input type="radio" name="rtMode" value="agentic" disabled> Agentic <small>Planned: needs a local model</small></label>
    </fieldset>
    <div id="rtToolsWrap" hidden>
      <h3>BioMCP tools on this computer</h3>
      <ul class="rt-tools" id="rtTools"></ul>
    </div>
    <div id="rtFlow" hidden>
      <h3>Workflow</h3>
      <div class="st-row"><label>Channel <select id="rtChannel"></select></label></div>
      <ol class="rt-plan" id="rtPlan">
        <li><b>Inspect the image</b> <span class="rt-perm" data-perm="read">read</span> <small>BioMCP inspect_image</small></li>
        <li><b>Segment nuclei with the trained model</b> <span class="rt-perm" data-perm="compute">needs approval</span> <small>BioMCP predict_image, on this computer's CPU or GPU</small></li>
        <li><b>Measure the objects in Studio</b> <span class="rt-perm" data-perm="local">this page</span> <small>same engine and table as manual segmentation</small></li>
      </ol>
      <button class="ws-btn small" type="button" id="rtReview">Review and run</button>
      <div class="rt-approve" id="rtApproveBox" hidden role="group" aria-labelledby="rtApproveTitle">
        <p id="rtApproveTitle"><b>Approve this run</b></p>
        <p id="rtApproveText"></p>
        <div class="st-row">
          <button class="ws-btn small st-primary" type="button" id="rtApprove">Approve and run</button>
          <button class="ws-btn ghost small" type="button" id="rtDecline">Not now</button>
        </div>
      </div>
      <div class="st-row" id="rtRunRow" hidden>
        <span class="ws-muted" id="rtProgress" aria-live="polite"></span>
        <button class="ws-btn ghost small" type="button" id="rtCancel">Cancel</button>
      </div>
      <div id="rtResult" hidden></div>
    </div>`;
  const $ = sel => mount.querySelector(sel);

  const setState = (kind, text) => { const el = $('#rtState'); el.dataset.state = kind; el.textContent = text; };

  async function check() {
    setState('checking', 'Runtime: checking this computer');
    try {
      st.status = await client.status();
      const b = st.status.biomcp || {};
      if (!client.paired) {
        setState('running', `Runtime ${st.status.version} is running. Type its pairing code to connect.`);
        $('#rtPairForm').hidden = false; $('#rtUnpair').hidden = true; $('#rtToolsWrap').hidden = true; $('#rtFlow').hidden = true;
        return;
      }
      const listed = await client.tools();
      st.tools = listed.tools || [];
      setState(b.connected ? 'ok' : 'down', b.connected
        ? `Connected to runtime ${st.status.version} · ${b.name || 'BioMCP'} · trained model ${st.status.model?.present ? 'ready' : 'not downloaded'} · runs on ${hwText(st.status.hardware)}`
        : `Connected, but BioMCP is not running: ${b.error || 'starting'}`);
      $('#rtPairForm').hidden = true; $('#rtUnpair').hidden = false;
      renderTools(); $('#rtFlow').hidden = false; syncChannels();
    } catch (e) {
      if (e.status === 401) { setState('running', 'The runtime restarted or the session ended. Type the new pairing code.'); $('#rtPairForm').hidden = false; $('#rtUnpair').hidden = true; return; }
      setState('down', e instanceof RuntimeError ? e.message : `Runtime: ${e.message}`);
      $('#rtPairForm').hidden = true; $('#rtUnpair').hidden = true; $('#rtToolsWrap').hidden = true; $('#rtFlow').hidden = true;
      $('#rtInstall').open = true;
    }
  }

  function renderTools() {
    $('#rtToolsWrap').hidden = !st.tools.length;
    $('#rtTools').innerHTML = st.tools.map(t => `<li class="${t.available ? '' : 'is-off'}"><code>${esc(t.name)}</code> <span class="rt-perm" data-perm="${esc(t.permission)}">${esc(t.permission === 'compute' ? 'needs approval' : t.permission)}</span>${t.available ? '' : ' <small>not available</small>'}<br><small>${esc(t.title || t.description)}</small></li>`).join('');
  }

  function syncChannels() {
    const s = studio.stack, sel = $('#rtChannel');
    if (!s) { sel.innerHTML = ''; $('#rtReview').disabled = true; return; }
    sel.innerHTML = s.channels.map((ch, i) => `<option value="${i}">${i + 1}. ${esc(ch.name || `Channel ${i + 1}`)}</option>`).join('');
    $('#rtReview').disabled = st.running;
  }
  studio.onChange(() => syncChannels());

  $('#rtCheck').addEventListener('click', check);
  $('#rtPairForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await client.pair($('#rtCode').value); $('#rtCode').value = ''; await check(); }
    catch (e) { setState('down', e.message); }
  });
  $('#rtUnpair').addEventListener('click', async () => { await client.unpair().catch(() => {}); await check(); });

  // ---------- plan, approval, run ----------
  function planText() {
    const s = studio.stack, c = +$('#rtChannel').value;
    const cal = s.calibration && s.calibration.x ? `${(+s.calibration.x).toFixed(4)} ${s.calibration.unit || 'µm'} per pixel` : 'no pixel size recorded';
    const hw = st.status?.hardware || {};
    const where = hw.device === 'cuda' ? `the GPU (${hw.gpu})` : 'the CPU';
    return `One plane goes to the runtime on this computer: channel ${c + 1}, Z ${studio.z + 1}, time ${studio.t + 1}, ${s.width} × ${s.height} ${s.dtype}, ${cal}. It is stored encrypted there and is not uploaded anywhere. The trained BioNuclei model segments it on ${where} of this computer. The objects then come back to this page and are measured here.`;
  }
  $('#rtReview').addEventListener('click', () => {
    if (!studio.stack) { studio.message('Open an image first.', 'warn'); return; }
    if (!st.tools.find(t => t.name === 'predict_image' && t.available)) { studio.message('The runtime does not offer predict_image.', 'error'); return; }
    $('#rtApproveText').textContent = planText();
    $('#rtApproveBox').hidden = false; $('#rtApprove').focus();
  });
  $('#rtDecline').addEventListener('click', () => { $('#rtApproveBox').hidden = true; });
  $('#rtCancel').addEventListener('click', async () => {
    if (st.job) await client.cancel(st.job).catch(() => {});
    $('#rtProgress').textContent = 'Cancelling. The runtime restarts BioMCP to stop the step.';
  });

  const step = (i, state) => { const li = $('#rtPlan').children[i]; if (li) li.dataset.state = state; };

  $('#rtApprove').addEventListener('click', async () => {
    $('#rtApproveBox').hidden = true;
    const s = studio.stack; const c = +$('#rtChannel').value;
    const plane = getPlane(s, { c, z: studio.z, t: studio.t });
    const bytes = writeTiff(makeStack({ width: s.width, height: s.height, dtype: s.dtype, planes: [plane], calibration: s.calibration }));
    const base = (s.source?.name || 'image').replace(/\.[^.]+$/, '');
    st.running = true; $('#rtReview').disabled = true; $('#rtRunRow').hidden = false; $('#rtResult').hidden = true;
    [0, 1, 2].forEach(i => step(i, 'waiting'));
    const progress = t => { $('#rtProgress').textContent = t; };
    try {
      progress('Sending the plane to the runtime on this computer.');
      const { image_id: imageId } = await client.addImage(bytes, `${base}_c${c + 1}.tif`);
      step(0, 'running');
      const ins = await run('inspect_image', { image_id: imageId }, false, progress);
      step(0, 'done');
      step(1, 'running');
      const seg = await run('predict_image', { image_id: imageId }, true, progress);
      step(1, 'done');
      step(2, 'running');
      progress('Loading the objects into the viewer.');
      const mask = await readTiff(await client.file(seg.job_id, 'segmentation_mask.tif'), { UTIF: window.UTIF, name: 'segmentation_mask.tif' });
      const labels = getPlane(mask, { c: 0, z: 0, t: 0 });
      const n = studio.loadLabels(labels, { method: 'trained BioNuclei model through the local runtime (BioMCP predict_image)', channel: c, runtime_job: seg.job_id, provenance: seg.provenance }, 'the trained BioNuclei model (local runtime)');
      step(2, 'done');
      progress(`${n} objects from the trained model, measured here.`);
      showResult(ins, seg, n);
    } catch (e) {
      [0, 1, 2].forEach(i => { const li = $('#rtPlan').children[i]; if (li.dataset.state === 'running') li.dataset.state = 'failed'; });
      progress(e.message);
      studio.message(`Runtime: ${e.message}`, e.message.startsWith('cancelled') ? 'warn' : 'error');
    } finally {
      st.running = false; st.job = null; $('#rtReview').disabled = !studio.stack;
    }
  });

  async function run(tool, args, approved, progress) {
    const job = await client.createJob(tool, args, { approved });
    st.job = job.job_id;
    const t0 = Date.now();
    const done = await client.waitJob(job.job_id, { onUpdate: j => progress(`${tool}: ${j.state}, ${Math.round((Date.now() - t0) / 1000)} s`) });
    if (done.state !== 'succeeded') throw new RuntimeError(done.state === 'cancelled' ? `cancelled: ${done.error}` : `${tool} ${done.state}: ${done.error || 'no reason given'}`);
    return done;
  }

  function showResult(ins, seg, n) {
    const r = seg.result || {}, cal = r.spatial_calibration || {};
    const rows = [
      ['Objects measured here', n], ['Objects reported by the model', r.n_instances],
      ['Image (runtime inspect)', `${(ins.result.shape || []).join(' × ')} ${ins.result.dtype || ''}`],
      ['Pixel size', cal.available ? `${(+cal.pixel_size_x_um_per_px).toFixed(4)} µm (${esc(cal.source)})` : 'not recorded'],
      ['Decoder', r.decoder], ['Model SHA-256', (seg.provenance?.model_sha256 || '').slice(0, 16) + '…'],
      ['Runtime job', seg.job_id], ['Status', 'Experimental'],
    ];
    $('#rtResult').innerHTML = `<h3>Result</h3><dl class="st-meta">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${fmt(v)}</dd>`).join('')}</dl>
      <div class="st-row">${(seg.outputs || []).map(name => `<button class="ws-btn ghost small" type="button" data-out="${esc(name)}">${esc(name)}</button>`).join('')}</div>
      <details class="st-defs"><summary>Provenance</summary><pre class="rt-prov">${esc(JSON.stringify(seg.provenance, null, 2))}</pre></details>`;
    $('#rtResult').hidden = false;
    $('#rtResult').querySelectorAll('[data-out]').forEach(b => b.addEventListener('click', async () => {
      const name = b.dataset.out;
      try { studio.download(name, new Uint8Array(await client.file(seg.job_id, name)), name.endsWith('.json') ? 'application/json' : name.endsWith('.csv') ? 'text/csv' : 'application/octet-stream'); }
      catch (e) { studio.message(e.message, 'error'); }
    }));
  }

  // Reach out to this computer only when asked, or when this tab already paired.
  if (client.paired) check();
}

const m = document.getElementById('runtimeMount');
if (m) mountRuntimePanel(m);
