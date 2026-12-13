// Organelles and dynamics panel: lysosome and vesicle tracking, and the shape of mitochondria,
// ER, Golgi, actin and tubulin, in 2-D or 3-D and over time. Runs in a Web Worker.

import { getPlane, SOFTWARE } from './stack.js?v=6bec6dc6d3';
import { toCsv } from './export.js?v=94da9264b0';
import { MOTION_RULES } from './track.js?v=2aa3d63b80';
import { ORGANELLES, CLASS_RULES } from './network.js?v=0ecf0052bf';

const html = String.raw;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = v => v == null || Number.isNaN(v) ? 'n/a' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : Math.abs(v) < 1e-3 && v !== 0 ? v.toExponential(2) : v.toPrecision(4)) : String(v);

const ANALYSES = {
  lysosomes: { label: 'Lysosomes and vesicles: tracking, speed, path, shape', kind: 'track' },
  mitochondria: { label: 'Mitochondria: fragments, rods, networks, rings', kind: 'network' },
  er: { label: 'Endoplasmic reticulum: tubules, junctions, sheets', kind: 'network' },
  golgi: { label: 'Golgi: fragments and dispersion', kind: 'network' },
  actin: { label: 'Actin: filaments and alignment', kind: 'network' },
  tubulin: { label: 'Tubulin (microtubules): filaments and alignment', kind: 'network' },
};
const MOTION_COLOURS = { directed: '#ff5a36', 'diffusive-like': '#36c5ff', confined: '#ffd23f', stationary: '#b0b0b0', 'too short': '#808080' };
const CLASS_COLOURS = { punctate: [255, 210, 63], rod: [54, 197, 255], network: [255, 61, 245], ring: [80, 255, 120] };

export function mount(studio, root) {
  const st = { result: null, kind: null, at: null, stale: false, show: true };
  const q = s => root.querySelector(s);
  root.innerHTML = html`
    <p class="ws-muted">Tracks moving puncta such as lysosomes, and measures the shape of mitochondria, ER, Golgi, actin and tubulin. Works on one plane, a projection or the whole 3-D volume, at one time point or across all of them.</p>
    <div id="orgEmpty" class="st-note">Open an image first. Time-lapse images need more than one time point for tracking.</div>
    <div id="orgBody" hidden>
      <div class="st-ops">
        <div class="st-op">
          <h3>What to analyse</h3>
          <div class="st-row"><label>Analysis <select id="orgKind">${Object.entries(ANALYSES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label></div>
          <div class="st-row">
            <label>Channel <select id="orgChannel"></select></label>
            <label>Space <select id="orgSpace">
              <option value="plane">2-D, the plane on screen</option>
              <option value="mip">2-D, maximum projection over z</option>
              <option value="3d">3-D, the whole volume</option>
            </select></label>
            <label>Time <select id="orgTime"><option value="one">This time point</option><option value="all">All time points</option></select></label>
          </div>
          <div class="st-row">
            <label title="Seconds between time points. Read from the file when it records it.">Frame interval (s) <input id="orgDt" type="number" min="0" step="any" placeholder="not recorded"></label>
          </div>
          <p class="ws-muted" id="orgUnits"></p>
        </div>
        <div class="st-op" id="orgTrackOpts">
          <h3>Tracking settings</h3>
          <div class="st-row">
            <label>Spot diameter (px) <input id="orgDiam" type="number" min="1" max="30" step="0.5" value="4"></label>
            <label id="orgZDiamL">Spot z diameter (planes) <input id="orgZDiam" type="number" min="1" max="30" step="0.5" value="3"></label>
            <label>Sensitivity <input id="orgSens" type="number" min="1" max="20" step="0.5" value="5"></label>
          </div>
          <div class="st-row">
            <label><span id="orgMaxDL">Largest step between frames</span> <input id="orgMaxD" type="number" min="0.1" step="any" value="5"></label>
            <label>Bridge gaps of up to (frames) <input id="orgGap" type="number" min="0" max="10" step="1" value="2"></label>
            <label>Shortest track kept (points) <input id="orgMinLen" type="number" min="2" max="1000" step="1" value="5"></label>
          </div>
        </div>
        <div class="st-op" id="orgNetOpts" hidden>
          <h3>Shape settings</h3>
          <div class="st-row">
            <label>Smoothing (px) <input id="orgSmooth" type="number" min="0" max="5" step="0.1" value="1"></label>
            <label>Smallest object (px) <input id="orgMinSize" type="number" min="1" step="1" value="6"></label>
            <label>Remove end spurs shorter than (px) <input id="orgSpur" type="number" min="0" max="20" step="1" value="3"></label>
          </div>
          <div class="st-row"><label><input type="checkbox" id="orgRidge"> Ridge filter for thin tubules (2-D only)</label></div>
        </div>
      </div>
      <div class="st-row"><button class="ws-btn small" type="button" id="orgRun">Run</button></div>
      <div class="st-op" id="orgResults" hidden>
        <h3 id="orgResTitle">Results</h3>
        <p class="st-note" id="orgStale" hidden>The image or settings changed after this analysis. Run it again before exporting.</p>
        <dl class="st-meta" id="orgSummary"></dl>
        <div id="orgPlot"></div>
        <div class="st-table-wrap"><table class="st-table" id="orgTable"></table></div>
        <div class="st-row"><label><input type="checkbox" id="orgShow" checked> Show on the image</label></div>
        <div class="st-row" id="orgExports"></div>
      </div>
      <details class="st-defs"><summary>How each measurement is defined</summary>
        <dl>
          <dt>Speed</dt><dd>Distance between linked positions divided by the time between them. Micrometres per second when the file records pixel size and frame interval, otherwise pixels per frame.</dd>
          <dt>Linking</dt><dd>Spots in consecutive time points are paired so that the summed squared distance is smallest (Hungarian method), never beyond the largest step. Tracks that stop and restart close by within the gap limit are joined.</dd>
          <dt>Straightness</dt><dd>Net displacement divided by path length. 1 for a straight path.</dd>
          <dt>MSD and alpha</dt><dd>Mean squared displacement against time lag. Alpha is the slope on log axes over the first lags. D is MSD at the first lag divided by 2 x dimensions x lag.</dd>
          <dt>Motion class</dt><dd>${esc(MOTION_RULES)}</dd>
          <dt>Spot size and shape</dt><dd>Pixels above half the spot's height over its local background, and the ratio of its longest to shortest axis. Size trend is the slope of size over time divided by the mean size.</dd>
          <dt>Skeleton</dt><dd>A one-pixel-wide centre line that keeps every object's connections and holes. Its length is the sum of steps between pixels (1, √2 or √3 times the pixel size), so it reads a few percent long on curves.</dd>
          <dt>Branches, junctions, loops</dt><dd>Junctions are points where three or more branches meet. Loops are independent closed paths: branches minus nodes plus connected parts.</dd>
          <dt>Object class</dt><dd>${esc(CLASS_RULES)}</dd>
          <dt>ER sheet core fraction</dt><dd>Share of ER pixels lying deeper than half the sheet width from the edge, so only regions wider than the sheet width count. A guide, not a sheet segmentation.</dd>
          <dt>Golgi dispersion</dt><dd>Size-weighted mean distance of fragments from their common centre.</dd>
          <dt>Order parameter</dt><dd>From the structure tensor: 1 when all fibres are parallel, near 0 when directions are random. In 3-D it is the nematic order of the fibre directions.</dd>
          <dt>Fission and fusion candidates</dt><dd>An object that overlaps two or more objects in the next time point, or the reverse. Overlap is not proof of fission or fusion. Check each event by eye.</dd>
        </dl>
      </details>
    </div>`;

  const s = () => studio.stack;
  const kind = () => ANALYSES[q('#orgKind').value].kind;
  const num = (id, d) => { const v = parseFloat(q(id).value); return Number.isFinite(v) ? v : d; };
  const base = () => (studio.stack?.source?.name || 'image').replace(/\.[^.]+$/, '');

  function syncOptions() {
    const S = s(), k = q('#orgKind').value, isTrack = kind() === 'track';
    q('#orgTrackOpts').hidden = !isTrack; q('#orgNetOpts').hidden = isTrack;
    if (!isTrack) {
      const p = ORGANELLES[k];
      q('#orgSmooth').value = p.smooth; q('#orgMinSize').value = p.minSize; q('#orgSpur').value = p.minSpur; q('#orgRidge').checked = !!p.ridge;
    }
    if (!S) return;
    const has3d = S.sizeZ > 1;
    q('#orgSpace').querySelector('[value="3d"]').disabled = !has3d;
    q('#orgSpace').querySelector('[value="mip"]').disabled = !has3d;
    if (!has3d) q('#orgSpace').value = 'plane';
    q('#orgTime').querySelector('[value="all"]').disabled = S.sizeT < 2;
    if (S.sizeT < 2) q('#orgTime').value = 'one';
    if (isTrack && S.sizeT > 1) q('#orgTime').value = 'all';
    q('#orgZDiamL').hidden = q('#orgSpace').value !== '3d';
    q('#orgRidge').disabled = q('#orgSpace').value === '3d';
    const cal = S.calibration;
    q('#orgMaxDL').textContent = cal?.x ? `Largest step between frames (${cal.unit || 'µm'})` : 'Largest step between frames (px)';
    q('#orgUnits').textContent = `Lengths in ${cal?.x ? (cal.unit || 'µm') : 'pixels (no pixel size in the file)'}. Time in ${calT() ? 'seconds' : 'frames (no frame interval)'}.`;
  }
  const calT = () => { const v = parseFloat(q('#orgDt').value); return Number.isFinite(v) && v > 0 ? v : null; };

  function sync() {
    const S = s();
    q('#orgEmpty').hidden = !!S; q('#orgBody').hidden = !S;
    if (!S) return;
    const ch = q('#orgChannel'), keep = ch.value;
    ch.innerHTML = S.channels.map((c, i) => `<option value="${i}">${esc(c.name || `Channel ${i + 1}`)}</option>`).join('');
    if (keep && +keep < S.sizeC) ch.value = keep;
    if (st.at && st.at.stack !== S) { q('#orgDt').value = ''; st.stale = true; }
    if (!q('#orgDt').value && S.calibration?.t) q('#orgDt').value = +S.calibration.t.toPrecision(6);
    syncOptions();
    if (st.result) q('#orgStale').hidden = !st.stale;
  }
  ['#orgKind', '#orgSpace', '#orgTime', '#orgDt'].forEach(id => q(id).addEventListener('change', syncOptions));

  function frameData(S, c, space, t) {
    if (space === '3d') return Array.from({ length: S.sizeZ }, (_, z) => Float32Array.from(getPlane(S, { c, z, t })));
    if (space === 'mip') {
      const out = Float32Array.from(getPlane(S, { c, z: 0, t }));
      for (let z = 1; z < S.sizeZ; z++) { const p = getPlane(S, { c, z, t }); for (let i = 0; i < out.length; i++) if (p[i] > out[i]) out[i] = p[i]; }
      return [out];
    }
    return [Float32Array.from(getPlane(S, { c, z: studio.z, t }))];
  }

  q('#orgRun').addEventListener('click', async () => {
    const S = s(); if (!S) return;
    const c = +q('#orgChannel').value, space = q('#orgSpace').value, times = q('#orgTime').value === 'all' ? Array.from({ length: S.sizeT }, (_, t) => t) : [studio.t];
    const isTrack = kind() === 'track';
    if (isTrack && times.length < 2) { studio.message('Tracking needs at least two time points. Choose "All time points" on a time-lapse image.', 'error'); return; }
    const calibration = { ...(S.calibration || {}), t: calT() };
    if (!calibration.x) { calibration.x = null; calibration.y = null; calibration.z = null; }
    const frames = times.map(t => frameData(S, c, space, t));
    const is3d = space === '3d';
    let out;
    if (isTrack) {
      const opts = { is3d, diameter: num('#orgDiam', 4), zDiameter: num('#orgZDiam', 3), sensitivity: num('#orgSens', 5), maxDistance: num('#orgMaxD', 5), maxGap: Math.round(num('#orgGap', 2)), minLength: Math.round(num('#orgMinLen', 5)), calibration: calibration.x || calibration.t ? calibration : null };
      out = await studio.task(`Tracking spots over ${frames.length} time points…`, 'trackParticles', [is3d ? frames : frames.map(f => f[0]), S.width, S.height, opts]);
    } else {
      const opts = { organelle: q('#orgKind').value, smooth: num('#orgSmooth', 1), minSize: Math.round(num('#orgMinSize', 6)), minSpur: Math.round(num('#orgSpur', 3)), ridge: q('#orgRidge').checked && !is3d, calibration: calibration.x || calibration.t ? calibration : null };
      out = await studio.task(`Measuring ${ORGANELLES[opts.organelle].label.toLowerCase()} in ${frames.length} time point(s)…`, 'analyzeNetwork', [frames, S.width, S.height, opts]);
    }
    if (!out) return;
    st.result = out; st.kind = isTrack ? 'track' : 'network'; st.stale = false;
    st.at = { stack: S, c, space, times, z: studio.z, is3d, analysis: q('#orgKind').value, calibration };
    render(); studio.redraw();
    studio.message(isTrack ? `Found ${out.tracks.length} tracks.` : `Measured ${out.frames.reduce((a, f) => a + f.summary.objects, 0)} objects over ${out.frames.length} time point(s).`);
  });

  // ---------- results ----------
  function plot(values, { xs = null, xLabel = '', yLabel = '', bars = false } = {}) {
    const W = 360, H = 150, L = 46, B = 30, vals = values.filter(Number.isFinite);
    if (!vals.length) return '';
    const max = Math.max(...vals) || 1, n = values.length;
    const X = i => L + (n === 1 ? (W - L - 10) / 2 : i * (W - L - 10) / (n - 1)), Y = v => H - B - v / max * (H - B - 10);
    const marks = bars
      ? values.map((v, i) => `<rect x="${L + i * (W - L - 10) / n + 1}" y="${Y(v)}" width="${Math.max(1, (W - L - 10) / n - 2)}" height="${H - B - Y(v)}" fill="currentColor" opacity="0.7"/>`).join('')
      : `<polyline fill="none" stroke="currentColor" stroke-width="2" points="${values.map((v, i) => `${X(i)},${Y(v)}`).join(' ')}"/>`;
    const xt = xs ? `<text x="${L}" y="${H - 12}" font-size="10">${esc(fmt(xs[0]))}</text><text x="${W - 10}" y="${H - 12}" font-size="10" text-anchor="end">${esc(fmt(xs[xs.length - 1]))}</text>` : '';
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(yLabel)} against ${esc(xLabel)}" class="st-plot"><line x1="${L}" y1="${H - B}" x2="${W - 10}" y2="${H - B}" stroke="currentColor" opacity="0.4"/><line x1="${L}" y1="10" x2="${L}" y2="${H - B}" stroke="currentColor" opacity="0.4"/>${marks}<text x="${L - 4}" y="14" font-size="10" text-anchor="end">${esc(fmt(max))}</text><text x="${L - 4}" y="${H - B}" font-size="10" text-anchor="end">0</text>${xt}<text x="${(W + L) / 2}" y="${H - 2}" font-size="10" text-anchor="middle">${esc(xLabel)}</text><text x="10" y="${(H - B) / 2}" font-size="10" transform="rotate(-90 10 ${(H - B) / 2})" text-anchor="middle">${esc(yLabel)}</text></svg>`;
  }

  function render() {
    const r = st.result; q('#orgResults').hidden = !r; if (!r) return;
    q('#orgStale').hidden = !st.stale;
    const dl = items => items.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(fmt(v))}</dd>`).join('');
    const ex = q('#orgExports');
    if (st.kind === 'track') {
      const u = r.summary.units;
      q('#orgResTitle').textContent = 'Tracks';
      q('#orgSummary').innerHTML = dl([['Time points', r.summary.timepoints], ['Spots per time point (mean)', r.summary.spots_per_timepoint_mean], ['Tracks', r.summary.tracks], [`Median of mean speeds (${u.speed})`, r.summary.median_of_mean_speed], [`Median of max speeds (${u.speed})`, r.summary.median_max_speed], ['Median straightness', r.summary.median_straightness], ['Median alpha', r.summary.median_alpha], ...Object.entries(r.summary.motion_counts).map(([k, v]) => [`Tracks: ${k}`, v])]);
      const speeds = r.tracks.map(t => t.meanSpeed).filter(Number.isFinite);
      const nb = 12, mx = Math.max(...speeds, 1e-12), hist = new Array(nb).fill(0); speeds.forEach(v => hist[Math.min(nb - 1, Math.floor(v / mx * nb))]++);
      q('#orgPlot').innerHTML = speeds.length ? plot(hist, { bars: true, xs: [0, mx], xLabel: `mean speed per track (${u.speed})`, yLabel: 'tracks' }) : '';
      const cols = ['id', 'length', 'start', 'end', 'meanSpeed', 'maxSpeed', 'pathLength', 'netDisplacement', 'straightness', 'alpha', 'motion', 'meanSize', 'sizeTrendPerTime', 'meanAspect'];
      q('#orgTable').innerHTML = `<caption class="ws-muted">First ${Math.min(50, r.tracks.length)} of ${r.tracks.length} tracks</caption><thead><tr>${cols.map(c => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${r.tracks.slice(0, 50).map(t => `<tr>${cols.map(c => `<td>${esc(fmt(t[c]))}</td>`).join('')}</tr>`).join('')}</tbody>`;
      ex.innerHTML = '<button class="ws-btn small" type="button" data-x="tracks">Tracks CSV</button><button class="ws-btn ghost small" type="button" data-x="points">Track points CSV</button><button class="ws-btn ghost small" type="button" data-x="json">Settings and summary (JSON)</button>';
    } else {
      const f = r.frames, last = f[f.length - 1].summary, u = last.units;
      q('#orgResTitle').textContent = `${ORGANELLES[r.organelle].label}${f.length > 1 ? ` over ${f.length} time points` : ''}`;
      const items = [['Objects', last.objects], [`Total size (${u.size})`, last.total_size], [`Skeleton length (${u.length})`, last.total_skeleton_length], ['Branches', last.branches], ['Junctions', last.junctions], ['Loops', last.loops], [`Mean branch length (${u.length})`, last.mean_branch_length], ['Median elongation', last.median_elongation],
        ...Object.entries(last.class_counts).map(([k, v]) => [`Class ${k}`, v])];
      if (last.sheet_core_fraction != null) items.push(['Sheet core fraction', last.sheet_core_fraction], [`Junctions per ${u.length}`, last.junctions_per_length]);
      if (last.dispersion_mean_distance != null) items.push([`Dispersion (${u.length})`, last.dispersion_mean_distance], ['Largest fragment share', last.largest_fragment_fraction]);
      if (last.orientation) items.push(['Order parameter', last.orientation.order_parameter], ...(last.orientation.dominant_angle_deg != null ? [['Dominant angle (degrees)', last.orientation.dominant_angle_deg]] : []), ['Mean coherency', last.orientation.mean_coherency], [`Filament length per ${u.size}`, last.filament_length_density]);
      if (f.length > 1) items.push(['Fission candidates (all steps)', r.events.reduce((a, e) => a + e.fission, 0)], ['Fusion candidates (all steps)', r.events.reduce((a, e) => a + e.fusion, 0)]);
      q('#orgSummary').innerHTML = `<dt>Shown</dt><dd>${f.length > 1 ? 'last time point' : 'this time point'}</dd>` + dl(items);
      q('#orgPlot').innerHTML = f.length > 1 ? plot(r.perFrame.map(p => p.objects), { xs: [r.perFrame[0].t + 1, r.perFrame[r.perFrame.length - 1].t + 1], xLabel: 'time point', yLabel: 'objects' }) : '';
      const rows = f[f.length - 1].rows, cols = ['id', 'class', 'size', 'skeleton_length', 'branches', 'junctions', 'loops', 'holes', 'elongation', 'mean_branch_length'];
      q('#orgTable').innerHTML = `<caption class="ws-muted">First ${Math.min(50, rows.length)} of ${rows.length} objects${f.length > 1 ? ' at the last time point' : ''}</caption><thead><tr>${cols.map(c => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, 50).map(o => `<tr>${cols.map(c => `<td>${esc(fmt(o[c]))}</td>`).join('')}</tr>`).join('')}</tbody>`;
      ex.innerHTML = '<button class="ws-btn small" type="button" data-x="objects">Objects CSV</button><button class="ws-btn ghost small" type="button" data-x="frames">Per time point CSV</button><button class="ws-btn ghost small" type="button" data-x="json">Settings and summary (JSON)</button>';
    }
  }

  q('#orgExports').addEventListener('click', ev => {
    const x = ev.target.closest('[data-x]')?.dataset.x; const r = st.result; if (!x || !r) return;
    if (st.stale) { studio.message('The image changed after this analysis. Run it again first.', 'error'); return; }
    const S = st.at.stack, tag = { image: S.source?.name, image_sha256: S.source?.sha256, channel: st.at.c + 1, space: st.at.space };
    const T = t => st.at.times[t] + 1;
    if (x === 'tracks') studio.download(`${base()}_tracks.csv`, toCsv(r.tracks.map(t => { const { points, steps, msd, ...rest } = t; return { ...tag, ...rest, start: T(rest.start), end: T(rest.end) }; })), 'text/csv');
    if (x === 'points') studio.download(`${base()}_track_points.csv`, toCsv(r.tracks.flatMap(t => t.points.map(p => ({ ...tag, track: t.id, time_point: T(p.t), x: p.x, y: p.y, z: st.at.is3d ? p.z : null, size_px: p.voxels, aspect: p.aspect, intensity: p.intensity })))), 'text/csv');
    if (x === 'objects') studio.download(`${base()}_${r.organelle}_objects.csv`, toCsv(r.frames.flatMap(f => f.rows.map(o => ({ ...tag, time_point: T(f.t), ...o })))), 'text/csv');
    if (x === 'frames') studio.download(`${base()}_${r.organelle}_per_time_point.csv`, toCsv(r.perFrame.map((p, i) => ({ ...tag, ...p, t: T(p.t), ...(i ? { fission_candidates_from_previous: r.events[i - 1].fission, fusion_candidates_from_previous: r.events[i - 1].fusion } : {}) }))), 'text/csv');
    if (x === 'json') studio.download(`${base()}_${st.kind === 'track' ? 'tracks' : r.organelle}.json`, JSON.stringify({
      software: SOFTWARE, kind: st.kind === 'track' ? 'particle_tracking' : 'organelle_shape', status: 'Experimental: validated on synthetic data only', created: new Date().toISOString(),
      image: { name: S.source?.name, sha256: S.source?.sha256, calibration: st.at.calibration, processing_steps: S.history.map(h => h.operation) },
      selection: { channel: st.at.c, space: st.at.space, time_points: st.at.times.map(t => t + 1), z: st.at.space === 'plane' ? st.at.z + 1 : null },
      parameters: st.kind === 'track' ? r.parameters : r.parameters, summary: st.kind === 'track' ? r.summary : r.frames.map(f => ({ t: T(f.t), ...f.summary })), events: st.kind === 'track' ? undefined : r.events,
    }, null, 2), 'application/json');
  });
  q('#orgShow').addEventListener('change', e => { st.show = e.target.checked; studio.redraw(); });

  // ---------- overlay ----------
  studio.overlays.push(ctx => {
    const r = st.result, S = s();
    if (!r || !st.show || st.stale || !S || st.at.stack !== S) return;
    const ti = st.at.times.indexOf(studio.t);
    if (st.kind === 'track') {
      ctx.save(); ctx.lineWidth = Math.max(1, S.width / 600);
      for (const t of r.tracks) {
        const pts = t.points.filter(p => ti < 0 || p.t <= ti); if (pts.length < 1) continue;
        ctx.strokeStyle = MOTION_COLOURS[t.motion] || '#fff'; ctx.beginPath();
        pts.forEach((p, i) => i ? ctx.lineTo(p.x + 0.5, p.y + 0.5) : ctx.moveTo(p.x + 0.5, p.y + 0.5)); ctx.stroke();
        const cur = pts[pts.length - 1]; if (ti >= 0 && cur.t === ti) { ctx.beginPath(); ctx.arc(cur.x + 0.5, cur.y + 0.5, 2 * ctx.lineWidth + 1, 0, 2 * Math.PI); ctx.stroke(); }
      }
      ctx.restore(); return;
    }
    const fi = ti >= 0 ? ti : r.frames.length - 1, sk = r.overlays[fi]?.skeleton, rows = r.frames[fi]?.rows; if (!sk) return;
    const w = S.width, h = S.height, n = w * h, img = ctx.createImageData(w, h), px = img.data;
    const planes = sk.length / n, zs = st.at.space === '3d' ? (planes > 1 ? [Math.min(studio.z, planes - 1)] : [0]) : [0];
    for (const z of zs) for (let i = 0; i < n; i++) if (sk[z * n + i]) { px[i * 4] = 255; px[i * 4 + 1] = 255; px[i * 4 + 2] = 255; px[i * 4 + 3] = 255; }
    const tmp = new OffscreenCanvas(w, h); tmp.getContext('2d').putImageData(img, 0, 0); ctx.drawImage(tmp, 0, 0);
    ctx.save(); ctx.font = `${Math.max(8, w / 80)}px sans-serif`;
    for (const o of rows || []) { if (st.at.space === '3d' && Math.abs(o.z - studio.z) > 2) continue; const [R, G, B] = CLASS_COLOURS[o.class]; ctx.fillStyle = `rgb(${R},${G},${B})`; ctx.fillText(o.class[0].toUpperCase(), o.x + 2, o.y - 2); }
    ctx.restore();
  });

  studio.onChange(() => { if (st.at && st.at.stack !== s()) st.stale = true; sync(); if (st.result) render(); });
  sync();
}
