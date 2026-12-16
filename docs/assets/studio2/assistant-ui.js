// The assistant card in Studio 2.0. It needs no installation: it plans steps with fixed rules,
// waits for approval, and then presses the same controls you would press yourself. The optional
// local runtime has its own panel below.

import { EXAMPLES, planRequest, summarise, imageFacts } from './assistant-rules.js';
import { getPlane, SOFTWARE } from '../studio/stack.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function whenStudio() {
  return new Promise(resolve => {
    if (window.BioNucleiStudio) return resolve(window.BioNucleiStudio);
    document.addEventListener('bionuclei-studio-ready', () => resolve(window.BioNucleiStudio), { once: true });
  });
}
// The tool panels load as separate modules. Wait for the one a step needs.
async function tool(studio, name) {
  for (let i = 0; i < 200 && !studio[name]; i++) await new Promise(r => setTimeout(r, 50));
  if (!studio[name]) throw new Error('That tool did not load. Reload the page.');
  return studio[name];
}

export async function mountAssistant(mount) {
  const studio = await whenStudio(), st = { plan: null, running: false, stop: false, record: null, shownFor: null };
  mount.innerHTML = `
    <form id="asForm" autocomplete="off">
      <label for="asText">What do you want to know about this image?</label>
      <textarea id="asText" rows="2" maxlength="500" placeholder="Count the nuclei and measure them"></textarea>
      <div class="rt-examples" role="group" aria-label="Example requests">${EXAMPLES.map(t => `<button type="button" class="rt-example">${esc(t)}</button>`).join('')}</div>
      <div class="st-row"><label>Nuclei method <select id="asModel"><option value="classical">Classical, in this page</option><option value="bionuclei-unet">Trained model, on our server</option></select></label>
        <button class="ws-btn small" type="submit" id="asPlanBtn">Plan</button></div>
    </form>
    <div id="asPlan" hidden></div>
    <div class="st-row" id="asActions" hidden>
      <button class="ws-btn small st-primary" type="button" id="asRun">Approve and run</button>
      <button class="ws-btn ghost small" type="button" id="asDecline">Not now</button></div>
    <div class="st-row"><p class="ws-muted" id="asProgress" role="status"></p>
      <button class="ws-btn ghost small" type="button" id="asSample">Use the sample image</button>
      <button class="ws-btn ghost small" type="button" id="asCancel" hidden>Cancel</button></div>
    <div id="asSummary" hidden></div>`;
  const $ = s => mount.querySelector(s), say = t => { $('#asProgress').textContent = t; };
  const here = () => ({ stack: studio.stack, z: studio.z, t: studio.t });
  const same = at => at.stack === studio.stack && at.z === studio.z && (at.t === studio.t);
  const current = () => ({ nuclei: studio.nucleiTool?.result, foci: studio.fociTool?.result, chromatin: studio.chromatinTool?.result, track: studio.trackTool?.result });
  const context = () => { const s = studio.stack; return { channels: s.channels.map(c => c.name || ''), sizeT: s.sizeT, width: s.width, height: s.height, dtype: s.dtype, pixelSize: s.calibration?.x || null, synthetic: !!s.source?.synthetic, nuclei: studio.nucleiTool?.result ? { count: studio.nucleiTool.result.count } : null, results: Object.values(current()).some(Boolean) }; };

  function drop() { st.plan = null; $('#asPlan').hidden = true; $('#asActions').hidden = true; }
  function sync() {
    $('#asSample').hidden = !!studio.stack;
    if (!studio.stack) say('Open an image first.'); else if ($('#asProgress').textContent === 'Open an image first.') say('');
    if (st.plan && !st.running && !same(st.plan.at)) { drop(); say('The image or plane changed, so the plan was cleared. Press Plan again.'); }
    if (st.shownFor && st.shownFor !== studio.stack) { st.shownFor = null; $('#asSummary').hidden = true; }
  }
  studio.onChange(sync); sync();

  $('#asSample').addEventListener('click', () => document.getElementById('studioSample').click());
  mount.querySelectorAll('.rt-example').forEach(b => b.addEventListener('click', () => { $('#asText').value = b.textContent; if (studio.stack) $('#asForm').requestSubmit(); else $('#asText').focus(); }));
  $('#asText').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#asForm').requestSubmit(); } });

  $('#asForm').addEventListener('submit', async e => {
    e.preventDefault();
    const text = $('#asText').value.trim();
    if (!text) { $('#asText').focus(); return; }
    if (!studio.stack || st.running) { if (!studio.stack) say('Open an image first.'); return; }
    await tool(studio, 'nucleiTool');
    const plan = planRequest(text, { ...context(), model: $('#asModel').value });
    st.plan = { ...plan, text, at: here() }; $('#asSummary').hidden = true;
    const compute = plan.steps.some(s => s.compute), upload = plan.steps.some(s => s.args.model === 'bionuclei-unet');
    $('#asPlan').innerHTML = `${plan.steps.length ? `<ol class="rt-plan">${plan.steps.map(s => `<li data-state="waiting"><b>${esc(s.title)}</b> <span class="rt-perm" data-perm="${s.args.model ? 'compute' : 'local'}">${s.args.model ? 'uploads this plane' : 'this page'}</span> <small>${esc(s.tool)}. ${esc(s.reason)}</small></li>`).join('')}</ol>` : ''}
      ${plan.notes.length ? `<ul class="rt-notes">${plan.notes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
    $('#asPlan').hidden = false; $('#asActions').hidden = true; say('');
    if (!plan.steps.length) return;
    // Reading results that are already on the page needs no approval. Anything that computes or downloads does.
    if (!compute && !plan.steps.some(s => s.id === 'save')) { run(); return; }
    $('#asRun').textContent = upload ? 'Approve, upload this plane and run' : 'Approve and run';
    $('#asActions').hidden = false; say('Nothing has run yet.'); $('#asRun').focus({ preventScroll: true });
  });
  $('#asDecline').addEventListener('click', () => { drop(); say('Plan declined. Nothing ran.'); });
  $('#asCancel').addEventListener('click', () => { st.stop = true; document.getElementById('studioCancel')?.click(); say('Cancelling.'); });
  $('#asRun').addEventListener('click', run);

  const RUN = {
    inspect: async () => { const s = studio.stack, named = s.channels.findIndex(c => /dapi|hoechst|nuc|h2b|draq/i.test(c.name || '')); return imageFacts(getPlane(s, { c: Math.max(0, named), z: studio.z, t: studio.t }), s.dtype); },
    nuclei: async a => (await tool(studio, 'nucleiTool')).run({ ...a, consent: a.model === 'bionuclei-unet' }), // approved by name on the button
    foci: async a => (await tool(studio, 'fociTool')).run(a),
    chromatin: async a => (await tool(studio, 'chromatinTool')).run(a),
    track: async a => (await tool(studio, 'trackTool')).run(a),
    filter: async a => { const r = studio.nucleiTool.filter(a.filter); if (r.error) throw new Error(r.error); return { ...r, text: a.filter }; },
    save: async a => { studio.nucleiTool.save(a.shown); return a.shown ? 'the rows shown, as CSV' : 'every row, as CSV'; },
    results: async () => current(),
  };
  async function run() {
    const plan = st.plan; if (!plan || st.running) return;
    if (!same(plan.at)) { sync(); return; }
    st.running = true; st.stop = false; $('#asActions').hidden = true; $('#asCancel').hidden = false; $('#asPlanBtn').disabled = true;
    const items = [...mount.querySelectorAll('#asPlan .rt-plan li')], results = {}, t0 = performance.now(); let i = 0;
    const ctx = context();
    try {
      for (; i < plan.steps.length; i++) {
        const s = plan.steps[i]; items[i].dataset.state = 'running'; say(`${s.title}…`);
        const got = await RUN[s.id](s.args);
        if (st.stop) throw new Error('Cancelled. Finished steps stay on the page.');
        if (!got) throw new Error(document.getElementById('studioMsg').textContent.trim() || `${s.title} did not finish.`);
        if (!same(plan.at)) throw new Error('The image or plane changed during the run, so no summary was written.');
        if (s.id === 'results') Object.assign(results, got); else results[s.id] = got; items[i].dataset.state = 'done';
      }
      // The filter is read after everything else, so its count matches the table now.
      const sum = summarise(results, ctx); show(sum, plan, t0, results);
      say(plan.steps.some(s => s.compute) ? 'Done. Check the result on the image.' : 'Done.');
    } catch (e) {
      if (items[i]) items[i].dataset.state = 'failed';
      say(e.message);
    } finally { st.running = false; st.plan = null; $('#asCancel').hidden = true; $('#asPlanBtn').disabled = false; sync(); }
  }

  function show(sum, plan, t0, results) {
    const s = plan.at.stack; st.shownFor = s;
    st.record = { software: SOFTWARE, kind: 'assistant run', status: 'Experimental', planner: 'fixed rules in this page, no language model', created: new Date().toISOString(), request: plan.text,
      image: { name: s.source?.name, sha256: s.source?.sha256 || null, z: plan.at.z + 1, t: plan.at.t + 1 }, uploaded: plan.steps.some(x => x.args.model === 'bionuclei-unet'),
      steps: plan.steps.map(x => ({ step: x.id, tool: x.tool, arguments: x.args })), parameters: { nuclei: results.nuclei?.parameters, foci: results.foci?.parameters, chromatin: results.chromatin?.parameters, tracking: results.track?.parameters }, seconds: +((performance.now() - t0) / 1000).toFixed(2), summary: sum };
    const li = (a, g) => a.map(g).join('');
    $('#asSummary').innerHTML = `<h3 tabindex="-1">Summary</h3>
      <ul class="rt-obs">${li(sum.observations, o => `<li>${esc(o.text)} <small>${esc(o.source)}</small></li>`)}</ul>
      ${sum.flags.length ? `<h4>Check</h4><ul class="rt-flags">${li(sum.flags, f => `<li>${esc(f.text)} <b>${esc(f.action)}</b></li>`)}</ul>` : ''}
      <ul class="rt-notes">${li(sum.notes, x => `<li>${esc(x)}</li>`)}</ul>
      <div class="st-row"><button class="ws-btn ghost small" type="button" id="asRecord">Save this run (JSON)</button></div>`;
    $('#asSummary').hidden = false;
    $('#asRecord').addEventListener('click', () => studio.download(`${(s.source?.name || 'image').replace(/\.[^.]+$/, '')}_assistant_run.json`, JSON.stringify(st.record, null, 2) + '\n', 'application/json'));
  }
}

const m = document.getElementById('assistantMount');
if (m) mountAssistant(m);
