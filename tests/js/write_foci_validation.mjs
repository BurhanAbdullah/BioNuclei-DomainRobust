// Writes docs/validation/foci_synthetic.json from the synthetic scenarios. SYNTHETIC data only.
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { SCENARIOS, runScenario } from './foci_synthetic.mjs';
const seeds = [1, 2, 3, 4, 5];
const out = { kind: 'synthetic', note: 'Synthetic Gaussian spots with Poisson shot noise and Gaussian read noise. These numbers describe behaviour on synthetic images only. They are not a validation on real microscopy data.', generated: new Date().toISOString(), node: process.version, cpu: os.cpus()[0]?.model, seeds, match_radius_px: 2, scenarios: [] };
for (const sc of SCENARIOS) {
  const runs = seeds.map(s => runScenario(sc, s));
  const mean = k => runs.reduce((a, r) => a + r[k], 0) / runs.length;
  out.scenarios.push({ name: sc.name, image: sc.image, detect: sc.detect, peak_to_noise: runs[0].peak_to_noise,
    precision: +mean('precision').toFixed(4), recall: +mean('recall').toFixed(4), f1: +mean('f1').toFixed(4),
    count_error_per_seed: runs.map(r => r.count_error), truth_per_seed: runs.map(r => r.truth),
    localisation_rmse_px: (() => { const v = runs.map(r => r.localisation_rmse_px).filter(x => x != null); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(3) : null; })(), mean_ms: +mean('ms').toFixed(1) });
}
writeFileSync(new URL('../../docs/validation/foci_synthetic.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
for (const s of out.scenarios) console.log(`${s.name} | P ${s.precision} R ${s.recall} F1 ${s.f1} | count err ${s.count_error_per_seed.join(',')} | RMSE ${s.localisation_rmse_px} px | ${s.mean_ms} ms`);
