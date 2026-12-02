// Small statistics library for group comparisons. Each function matches the
// scipy.stats function named beside it, which the reference tests check.

export function mean(x) { return x.reduce((a, b) => a + b, 0) / x.length; }

export function variance(x) { // sample variance, ddof = 1
  if (x.length < 2) return NaN;
  const m = mean(x); return x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1);
}

export function quantile(x, p) { // numpy default, linear interpolation
  const s = [...x].sort((a, b) => a - b), k = p * (s.length - 1), lo = Math.floor(k), hi = Math.ceil(k);
  return s[lo] + (s[hi] - s[lo]) * (k - lo);
}

export function describe(x) {
  const v = x.filter(Number.isFinite);
  if (!v.length) return { n: 0 };
  return { n: v.length, mean: mean(v), sd: Math.sqrt(variance(v)), median: quantile(v, 0.5), q1: quantile(v, 0.25), q3: quantile(v, 0.75), min: Math.min(...v), max: Math.max(...v) };
}

// ---------- special functions ----------

function logGamma(z) { // Lanczos, g = 7
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1; let a = c[0]; const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

function betacf(a, b, x) { // continued fraction for the incomplete beta (Numerical Recipes)
  const MAXIT = 300, EPS = 3e-16, FPMIN = 1e-300;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d;
    const del = d * c; h *= del; if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

export function incompleteBeta(a, b, x) { // regularised I_x(a, b)
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}

export function studentTTwoSided(t, df) { return incompleteBeta(df / 2, 0.5, df / (df + t * t)); }

function erfc(x) { // complementary error function, |error| < 1.2e-7 (Numerical Recipes erfcc)
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
export function normalTwoSided(z) { return erfc(Math.abs(z) / Math.SQRT2); }

// ---------- tests ----------

// scipy.stats.ttest_ind(a, b, equal_var=False)
export function welchT(a, b) {
  if (a.length < 2 || b.length < 2) return null;
  const va = variance(a) / a.length, vb = variance(b) / b.length;
  const t = (mean(a) - mean(b)) / Math.sqrt(va + vb);
  const df = (va + vb) ** 2 / (va * va / (a.length - 1) + vb * vb / (b.length - 1));
  return { test: 'Welch two-sample t-test, two-sided', t, df, p: studentTTwoSided(t, df) };
}

// scipy.stats.mannwhitneyu(a, b, alternative='two-sided', method='asymptotic', use_continuity=True)
export function mannWhitney(a, b) {
  const n1 = a.length, n2 = b.length;
  if (!n1 || !n2) return null;
  const all = [...a.map(v => [v, 0]), ...b.map(v => [v, 1])].sort((p, q) => p[0] - q[0]);
  const ranks = new Float64Array(all.length); let tie = 0;
  for (let i = 0; i < all.length;) {
    let j = i; while (j + 1 < all.length && all[j + 1][0] === all[i][0]) j++;
    const r = (i + j) / 2 + 1; for (let k = i; k <= j; k++) ranks[k] = r;
    const tc = j - i + 1; tie += tc ** 3 - tc; i = j + 1;
  }
  let r1 = 0; all.forEach((p, i) => { if (p[1] === 0) r1 += ranks[i]; });
  const U1 = r1 - n1 * (n1 + 1) / 2, n = n1 + n2, mu = n1 * n2 / 2;
  const sd = Math.sqrt(n1 * n2 / 12 * ((n + 1) - tie / (n * (n - 1))));
  const U = Math.max(U1, n1 * n2 - U1);
  const z = sd > 0 ? (U - mu - 0.5) / sd : 0;
  return { test: 'Mann-Whitney U, two-sided, normal approximation with continuity correction', U: U1, z, p: z <= 0 ? 1 : Math.min(1, normalTwoSided(z)) }; // scipy clips 2 x sf(z) at 1
}

// Hedges' g with the small-sample correction.
export function hedgesG(a, b) {
  if (a.length < 2 || b.length < 2) return null;
  const sp = Math.sqrt(((a.length - 1) * variance(a) + (b.length - 1) * variance(b)) / (a.length + b.length - 2));
  const d = (mean(a) - mean(b)) / sp;
  return d * (1 - 3 / (4 * (a.length + b.length) - 9));
}
