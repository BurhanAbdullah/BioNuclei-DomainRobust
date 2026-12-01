// Foci and puncta panel for Image Studio. Detection, nucleus assignment,
// manual review and export. Everything runs in this browser tab.

import { FOCI_METHODS, detect, measureSpot, assign, perNucleus, summarize } from './foci.js?v=f135fb1d27';
import { label, otsu, cleanMask } from './labels.js?v=7b2de461f9';
import { readTiff } from './tiff.js?v=553c74d135';
import { getPlane, SOFTWARE, StudioError } from './stack.js?v=8ccf33ec96';
import { toCsv } from './export.js?v=6f4770cdca';

const SPOT_COLUMNS = ['id', 'source', 'x', 'y', 'x_um', 'y_um', 'peak_x', 'peak_y', 'nucleus_id', 'area_px', 'area_um2', 'equivalent_diameter_px', 'equivalent_diameter_um', 'mean_intensity', 'max_intensity', 'integrated_intensity', 'integrated_intensity_bg_corrected', 'local_background', 'signal_to_noise', 'eccentricity', 'response'];
const NUCLEUS_COLUMNS = ['nucleus_id', 'centroid_x', 'centroid_y', 'nucleus_area_px', 'nucleus_area_um2', 'spot_count', 'spots_per_100_px2', 'spots_per_um2', 'mean_spot_intensity', 'total_spot_integrated_intensity_bg_corrected'];

const html = String.raw;

export function mount(studio, root) {
  const st = { result: null, nuclei: null, nucleiSource: null, edits: [], editing: false, stale: false, showSpots: true, showNuclei: true };
  const q = sel => root.querySelector(sel);

  root.innerHTML = html`
    <p class="ws-muted">Finds bright spots such as DNA damage foci, smFISH spots or endocytic puncta on the plane shown in the viewer. Detection runs in 2-D on one plane at a time. For a Z stack, make a maximum projection first or pick the plane you want. 3-D spot detection is not available yet.</p>
    <div id="fociEmpty" class="st-note">Open an image first.</div>
    <div id="fociBody" hidden>
      <div class="st-ops">
        <div class="st-op">
          <h3>Detection</h3>
          <div class="st-row">
            <label>Channel <select id="fociChannel"></select></label>
            <label>Method <select id="fociMethod">${Object.entries(FOCI_METHODS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
          </div>
          <p class="ws-muted" id="fociHelp"></p>
          <p class="st-note" id="fociChannelWarn" hidden></p>
          <div class="st-row">
            <label title="Typical spot diameter in pixels. Sets the filter scale.">Spot diameter (px) <input id="fociDiam" type="number" min="1" max="40" step="0.5" value="3.5"></label>
            <label title="Threshold in robust noise units of the filter response. Lower finds more and dimmer spots.">Sensitivity <input id="fociSens" type="number" min="1" max="30" step="0.5" value="5"></label>
            <label title="Two spots closer than this are counted once. Empty means half the diameter.">Min distance (px) <input id="fociDist" type="number" min="1" max="40" step="1" placeholder="auto"></label>
          </div>
          <div class="st-row">
            <label>Min area (px) <input id="fociMinA" type="number" min="1" step="1" value="1"></label>
            <label>Max area (px) <input id="fociMaxA" type="number" min="1" step="1" placeholder="none"></label>
            <button class="ws-btn small" type="button" id="fociRun">Detect spots on this plane</button>
          </div>
          <p class="ws-muted">The threshold is the median of the filter response plus sensitivity times its robust spread (1.4826 x MAD). Every setting is saved with the results.</p>
        </div>
        <div class="st-op">
          <h3>Nuclei for per-cell counts</h3>
          <div class="st-row">
            <label>Source <select id="nucSource">
              <option value="none">No nuclei, count over the whole image</option>
              <option value="threshold">Simple threshold of a nuclear channel</option>
              <option value="file">Load a label or mask TIFF (for example from the Lab)</option>
            </select></label>
          </div>
          <div class="st-row" id="nucThresholdRow" hidden>
            <label>Nuclear channel <select id="nucChannel"></select></label>
            <label>Min nucleus area (px) <input id="nucMinArea" type="number" min="1" step="10" value="150"></label>
            <button class="ws-btn ghost small" type="button" id="nucMake">Make mask</button>
          </div>
          <p class="st-note" id="nucThresholdNote" hidden>This is an Otsu threshold with holes filled and small objects removed. It is not the trained segmentation model and touching nuclei stay merged. For accurate nuclei, segment in the Lab and load segmentation_mask.tif here.</p>
          <div class="st-row" id="nucFileRow" hidden>
            <label class="ws-btn ghost small st-file">Choose mask TIFF <input id="nucFile" type="file" accept=".tif,.tiff,image/tiff"></label>
          </div>
          <p class="ws-muted" id="nucStatus">No nuclei loaded.</p>
          <div class="st-row">
            <label><input type="checkbox" id="showSpots" checked> Show spots</label>
            <label><input type="checkbox" id="showNuclei" checked> Show nucleus outlines</label>
          </div>
        </div>
      </div>

      <div id="fociResults" hidden>
        <div class="st-row">
          <button class="ws-btn ghost small" type="button" id="fociEdit" aria-pressed="false">Review spots by clicking</button>
          <span class="ws-muted" id="fociEditHelp">Turn on review, then click empty image to add a spot or click a spot to remove it. Every change is listed in the results file.</span>
        </div>
        <p class="st-note" id="fociStale" hidden>The image or plane changed after detection. Run detection again before exporting.</p>
        <h3>Summary</h3>
        <dl class="st-meta" id="fociSummary"></dl>
        <p class="ws-muted">A detected spot is a local intensity peak. It is not assumed to be one molecule or one particle.</p>
        <div id="nucTableWrap" hidden>
          <h3>Per nucleus</h3>
          <div class="st-table-wrap"><table class="st-table" id="nucTable"></table></div>
        </div>
        <div class="st-row">
          <button class="ws-btn small" type="button" id="fociCsv">Spots CSV</button>
          <button class="ws-btn ghost small" type="button" id="nucCsv">Per nucleus CSV</button>
          <button class="ws-btn ghost small" type="button" id="fociPng">Annotated PNG</button>
          <button class="ws-btn ghost small" type="button" id="fociJson">Settings and summary (JSON)</button>
        </div>
      </div>
    </div>`;

  // ---------- helpers ----------
  const num = (sel, fallback = null) => { const v = q(sel).value.trim(); return v === '' ? fallback : Number(v); };
  const base = () => (studio.stack?.source?.name || 'image').replace(/\.[^.]+$/, '');
  const cal = () => studio.stack?.calibration || null;
  const fmt = v => v == null ? 'n/a' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toPrecision(4)) : String(v);

  function fillChannels() {
    const s = studio.stack;
    for (const id of ['#fociChannel', '#nucChannel']) {
      const sel = q(id), prev = sel.value;
      sel.innerHTML = s.channels.map((ch, c) => `<option value="${c}">${c + 1}. ${escapeHtml(ch.name || `Channel ${c + 1}`)}</option>`).join('');
      if (prev && +prev < s.sizeC) sel.value = prev;
    }
    if (!q('#nucChannel').dataset.touched && s.sizeC > 1) {
      // Nuclear stain by name if one is named, otherwise channel 1. Spots go on the first other channel.
      const named = s.channels.findIndex(ch => /dapi|hoechst|nuc|h2b|draq/i.test(ch.name || ''));
      const nucC = named >= 0 ? named : 0;
      q('#nucChannel').value = String(nucC);
      if (!q('#fociChannel').dataset.touched) q('#fociChannel').value = String(nucC === 0 ? 1 : 0);
    }
  }

  // Detection on a nuclear stain finds chromatin texture, not foci. Say so before and after a run.
  function channelWarning() {
    const s = studio.stack; if (!s) return '';
    const c = +q('#fociChannel').value, nucOn = q('#nucSource').value === 'threshold';
    if (s.sizeC === 1) return 'This image has one channel. If it is a nuclear stain such as DAPI or Hoechst, detected spots are chromatin texture, not foci. Open an image that includes the spot channel.';
    if (nucOn && c === +q('#nucChannel').value) return 'Spots are being detected on the same channel used for nuclei. Pick the spot channel (for example smFISH or γH2AX) for detection.';
    return '';
  }
  function showChannelWarning() { const t = channelWarning(); q('#fociChannelWarn').hidden = !t; q('#fociChannelWarn').textContent = t; }

  function plane(c) { return getPlane(studio.stack, { c, z: studio.z, t: studio.t }); }

  function recompute() {
    const r = st.result; if (!r) return;
    r.spots.forEach((s, i) => { s.id = i + 1; });
    const c = cal();
    for (const s of r.spots) {
      s.x_um = c?.x ? +(s.x * c.x).toFixed(4) : null;
      s.y_um = c?.x ? +(s.y * (c.y || c.x)).toFixed(4) : null;
    }
    const w = studio.stack.width, h = studio.stack.height;
    assign(r.spots, st.nuclei?.labels || null, w);
    r.nucleusRows = st.nuclei ? perNucleus(r.spots, st.nuclei.labels, w, h, c) : [];
    r.summary = summarize(r.spots, r.nucleusRows, w, h, c);
    renderResults();
    studio.redraw();
  }

  function renderResults() {
    const r = st.result;
    q('#fociResults').hidden = !r;
    if (!r) return;
    const s = r.summary, rows = [
      ['Spots', s.total_spots],
      ['Added by hand', r.spots.filter(x => x.source === 'manual').length],
      ['Removed by hand', st.edits.filter(e => e.action === 'remove').length],
      ['Nuclei', s.nuclei ?? 'none loaded'],
      ['Spots inside nuclei', s.spots_in_nuclei ?? 'n/a'],
      ['Spots per nucleus, median (IQR)', s.spots_per_nucleus ? `${fmt(s.spots_per_nucleus.median)} (${fmt(s.spots_per_nucleus.p25)} to ${fmt(s.spots_per_nucleus.p75)})` : 'n/a'],
      ['Spot area px, median', s.spot_area_px ? fmt(s.spot_area_px.median) : 'n/a'],
      ['Nearest neighbour px, median', s.nearest_neighbour_distance_px ? fmt(s.nearest_neighbour_distance_px.median) : 'n/a'],
      ['Density', s.image_density_per_um2 != null ? `${fmt(s.image_density_per_um2)} per µm²` : `${fmt(s.image_density_per_100_px2)} per 100 px²`],
      ['Plane', `channel ${r.channel + 1}, Z ${r.z + 1}, T ${r.t + 1}`],
      ['Run time', `${r.ms.toFixed(0)} ms`],
    ];
    q('#fociSummary').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(String(v))}</dd>`).join('');
    q('#nucTableWrap').hidden = !r.nucleusRows.length;
    if (r.nucleusRows.length) {
      const show = r.nucleusRows.slice(0, 200);
      q('#nucTable').innerHTML = `<thead><tr><th>Nucleus</th><th>Area px</th><th>Spots</th><th>Mean spot intensity</th></tr></thead><tbody>${show.map(n => `<tr><td>${n.nucleus_id}</td><td>${n.nucleus_area_px}</td><td>${n.spot_count}</td><td>${fmt(n.mean_spot_intensity)}</td></tr>`).join('')}</tbody>${r.nucleusRows.length > 200 ? `<caption>First 200 of ${r.nucleusRows.length} nuclei. The CSV has all of them.</caption>` : ''}`;
    }
    q('#fociStale').hidden = !st.stale;
  }

  // ---------- detection ----------
  function run() {
    const s = studio.stack; if (!s) return;
    const c = +q('#fociChannel').value, method = q('#fociMethod').value;
    const opts = { method, diameter: num('#fociDiam', 3.5), sensitivity: num('#fociSens', 5), minDistance: num('#fociDist'), minArea: num('#fociMinA', 1), maxArea: num('#fociMaxA', Infinity), calibration: cal() };
    if (!(opts.diameter > 0) || !(opts.sensitivity > 0)) { studio.message('Spot diameter and sensitivity must be positive numbers.', 'error'); return; }
    studio.message('Detecting spots.', 'busy');
    setTimeout(() => {
      try {
        const t0 = performance.now();
        const out = detect(plane(c), s.width, s.height, opts);
        const ms = performance.now() - t0;
        out.spots.forEach(sp => { sp.source = 'detected'; });
        st.result = { ...out, channel: c, channel_name: s.channels[c].name, z: studio.z, t: studio.t, ms, stackId: s, detectedAt: new Date().toISOString() };
        st.edits = []; st.stale = false;
        recompute();
        const warn = channelWarning();
        studio.message(`Found ${out.spots.length} spots in ${ms.toFixed(0)} ms. ${warn || 'Review them on the image, then export.'}`, warn ? 'warn' : '');
        root.closest('section')?.scrollIntoView({ block: 'nearest' });
      } catch (e) {
        studio.message(`Detection failed: ${e.message}`, 'error');
      }
    }, 20);
  }

  // ---------- nuclei ----------
  function setNuclei(labels, count, source) {
    st.nuclei = labels ? { labels, count } : null;
    st.nucleiSource = source;
    q('#nucStatus').textContent = labels ? `${count} nuclei from ${source}.` : 'No nuclei loaded.';
    if (st.result) recompute(); else studio.redraw();
  }

  function makeThresholdMask() {
    const s = studio.stack, c = +q('#nucChannel').value, p = plane(c);
    const t = otsu(p), mask = new Uint8Array(p.length);
    for (let i = 0; i < p.length; i++) mask[i] = p[i] > t ? 1 : 0;
    const { labels, count } = label(mask, s.width, s.height);
    const minArea = Math.max(1, num('#nucMinArea', 150));
    const clean = cleanMask(labels, s.width, s.height, count, minArea);
    setNuclei(clean.labels, clean.count, `a simple Otsu threshold of channel ${c + 1} (threshold ${fmt(t)}, min area ${minArea} px)`);
  }

  async function loadMaskFile(file) {
    const s = studio.stack;
    try {
      const UTIF = window.UTIF;
      const m = await readTiff(await file.arrayBuffer(), { UTIF, name: file.name });
      if (m.width !== s.width || m.height !== s.height) throw new StudioError(`The mask is ${m.width} x ${m.height} but the image is ${s.width} x ${s.height}.`, 'Load the mask made from this image, before any crop.');
      const p = getPlane(m, { c: 0, z: 0, t: 0 });
      const values = new Set(); for (let i = 0; i < p.length && values.size < 3; i++) values.add(p[i]);
      let labels, count;
      if (values.size <= 2) {
        const mask = new Uint8Array(p.length); for (let i = 0; i < p.length; i++) mask[i] = p[i] > 0 ? 1 : 0;
        ({ labels, count } = label(mask, s.width, s.height));
      } else {
        labels = new Int32Array(p.length); const ids = new Set();
        for (let i = 0; i < p.length; i++) { const v = Math.round(p[i]); if (v > 0) { labels[i] = v; ids.add(v); } }
        count = ids.size;
      }
      setNuclei(labels, count, `${file.name}${values.size <= 2 ? ' (binary mask, split into connected objects)' : ' (label image)'}`);
    } catch (e) {
      studio.message(e instanceof StudioError ? `${e.message}${e.advice ? ' ' + e.advice : ''}` : `The mask could not be read: ${e.message}`, 'error');
    }
  }

  // ---------- manual review ----------
  function onCanvasClick(ev) {
    if (!st.editing || !st.result || !studio.stack) return;
    const { x, y } = studio.canvasToImage(ev), r = st.result;
    const reach = Math.max(2, (r.parameters.diameter_px || 3));
    let best = -1, bestD = Infinity;
    r.spots.forEach((s, i) => { const d = Math.hypot(s.x - x, s.y - y); if (d < bestD) { bestD = d; best = i; } });
    if (best >= 0 && bestD <= reach) {
      const [gone] = r.spots.splice(best, 1);
      st.edits.push({ action: 'remove', x: gone.x, y: gone.y, source: gone.source, at: new Date().toISOString() });
    } else {
      const m = measureSpot(plane(r.channel), studio.stack.width, studio.stack.height, x, y, r.parameters.sigma_px, cal());
      r.spots.push({ ...m, response: null, source: 'manual' });
      st.edits.push({ action: 'add', x: m.x, y: m.y, at: new Date().toISOString() });
    }
    recompute();
  }

  // ---------- overlay ----------
  studio.overlay = ctx => {
    const s = studio.stack; if (!s) return;
    const lw = Math.max(1, s.width / 500);
    if (st.showNuclei && st.nuclei) {
      const { labels } = st.nuclei, w = s.width, h = s.height;
      const img = ctx.createImageData(w, h), d = img.data;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, l = labels[i]; if (!l) continue;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || labels[i - 1] !== l || labels[i + 1] !== l || labels[i - w] !== l || labels[i + w] !== l) {
          d[i * 4] = 255; d[i * 4 + 1] = 210; d[i * 4 + 2] = 61; d[i * 4 + 3] = 230;
        }
      }
      const tmp = new OffscreenCanvas(w, h); tmp.getContext('2d').putImageData(img, 0, 0); ctx.drawImage(tmp, 0, 0);
    }
    if (st.showSpots && st.result && studio.z === st.result.z && studio.t === st.result.t) {
      const rad = Math.max(2.5, st.result.parameters.diameter_px * 0.9);
      ctx.save(); ctx.lineWidth = lw;
      for (const sp of st.result.spots) {
        ctx.strokeStyle = sp.source === 'manual' ? '#3df2ff' : '#ff3df5';
        ctx.beginPath(); ctx.arc(sp.x + 0.5, sp.y + 0.5, rad, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
  };

  // ---------- exports ----------
  function guard() {
    if (!st.result) return false;
    if (st.stale) { studio.message('The image or plane changed after detection. Run detection again before exporting.', 'error'); return false; }
    return true;
  }
  function resultsJson() {
    const r = st.result, s = studio.stack;
    return JSON.stringify({
      software: SOFTWARE, kind: 'foci_detection', created: new Date().toISOString(),
      image: { name: s.source?.name, sha256: s.source?.sha256, width: s.width, height: s.height, dtype: s.dtype, calibration: s.calibration, processing_steps: s.history.map(h => h.operation) },
      plane: { channel: r.channel, channel_name: r.channel_name, z: r.z, t: r.t },
      parameters: r.parameters, detected_at: r.detectedAt, run_time_ms: +r.ms.toFixed(1),
      nuclei_source: st.nucleiSource, manual_edits: st.edits, summary: r.summary,
      limitations: ['2-D detection on one plane.', 'A spot is a local intensity peak, not a molecule count.', st.nucleiSource && /Otsu/.test(st.nucleiSource) ? 'Nuclei come from a simple threshold, not the trained model. Touching nuclei stay merged.' : null].filter(Boolean),
    }, null, 2) + '\n';
  }
  q('#fociCsv').addEventListener('click', () => guard() && studio.download(`${base()}_c${st.result.channel + 1}_z${st.result.z + 1}_spots.csv`, toCsv(st.result.spots, SPOT_COLUMNS), 'text/csv'));
  q('#nucCsv').addEventListener('click', () => {
    if (!guard()) return;
    if (!st.result.nucleusRows.length) { studio.message('Load or make nuclei first to get per nucleus counts.', 'error'); return; }
    studio.download(`${base()}_c${st.result.channel + 1}_z${st.result.z + 1}_nuclei.csv`, toCsv(st.result.nucleusRows, NUCLEUS_COLUMNS), 'text/csv');
  });
  q('#fociJson').addEventListener('click', () => guard() && studio.download(`${base()}_foci_results.json`, resultsJson(), 'application/json'));
  q('#fociPng').addEventListener('click', () => {
    if (!guard()) return;
    const src = studio.canvas(), out = document.createElement('canvas');
    out.width = src.width; out.height = src.height;
    const ctx = out.getContext('2d'); ctx.drawImage(src, 0, 0); studio.overlay(ctx);
    out.toBlob(b => studio.download(`${base()}_foci_annotated.png`, b, 'image/png'), 'image/png');
  });

  // ---------- wiring ----------
  const help = () => { q('#fociHelp').textContent = FOCI_METHODS[q('#fociMethod').value].help; };
  q('#fociMethod').addEventListener('change', help); help();
  q('#fociChannel').addEventListener('change', e => { e.target.dataset.touched = '1'; showChannelWarning(); });
  q('#nucChannel').addEventListener('change', e => { e.target.dataset.touched = '1'; showChannelWarning(); });
  q('#fociRun').addEventListener('click', run);
  q('#nucSource').addEventListener('change', e => {
    const v = e.target.value;
    q('#nucThresholdRow').hidden = q('#nucThresholdNote').hidden = v !== 'threshold';
    q('#nucFileRow').hidden = v !== 'file';
    if (v === 'none') setNuclei(null, 0, null);
    showChannelWarning();
  });
  q('#nucMake').addEventListener('click', makeThresholdMask);
  q('#nucFile').addEventListener('change', e => { const f = e.target.files[0]; if (f) loadMaskFile(f); e.target.value = ''; });
  q('#showSpots').addEventListener('change', e => { st.showSpots = e.target.checked; studio.redraw(); });
  q('#showNuclei').addEventListener('change', e => { st.showNuclei = e.target.checked; studio.redraw(); });
  q('#fociEdit').addEventListener('click', e => {
    st.editing = !st.editing;
    e.target.setAttribute('aria-pressed', String(st.editing));
    e.target.textContent = st.editing ? 'Stop reviewing' : 'Review spots by clicking';
    studio.canvas().parentElement.classList.toggle('is-reviewing', st.editing);
  });
  studio.canvas().addEventListener('click', onCanvasClick);

  let lastStack = null;
  studio.onChange(stack => {
    q('#fociEmpty').hidden = !!stack; q('#fociBody').hidden = !stack;
    if (!stack) return;
    if (stack !== lastStack) {
      const sizeChanged = !lastStack || lastStack.width !== stack.width || lastStack.height !== stack.height;
      fillChannels();
      showChannelWarning();
      if (sizeChanged && st.nuclei) { q('#nucSource').value = 'none'; q('#nucThresholdRow').hidden = q('#nucThresholdNote').hidden = q('#nucFileRow').hidden = true; setNuclei(null, 0, null); }
      lastStack = stack;
    }
    if (st.result) {
      st.stale = st.result.stackId !== stack || st.result.z !== studio.z || st.result.t !== studio.t;
      renderResults();
    }
  });
  if (studio.stack) { q('#fociEmpty').hidden = true; q('#fociBody').hidden = false; fillChannels(); showChannelWarning(); lastStack = studio.stack; }
}

function escapeHtml(s) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
