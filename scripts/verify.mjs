// Checks the wind models against what the Hadera Port station (IMS, via Windguru) actually measured,
// and turns that into a weight per model. Everything lives in docs/verify.json, committed by the workflow.
//
// Each run saves a compact copy of every model's wind forecast for the next two days, and the station reading
// at that moment. A reading is compared with the forecast each model gave about a day earlier (18-30 h before;
// that is how far ahead people plan a session), or with the latest one if there is nothing that old yet.
// Times are Israel local time written as "YYYY-MM-DDTHH:MM", like the rest of the data.

const H = 3600e3;
const ms = (s) => Date.parse(s + ':00Z');
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
export const KEEP_ISSUES_DAYS = 3, KEEP_OBS_DAYS = 45, MIN_OBS = 40, MIN_BIAS_OBS = 15, WINDOW_DAYS = 30;
const clampBias = (b) => Math.max(-5, Math.min(5, b));

export function emptyHistory() { return { station: 'Hadera Port (IMS)', issues: [], obs: [] }; }

// points: { wg: [{t, kn, deg}], gfs: [...], ... } with t in ms of local time.
export function addIssue(hist, issued, points) {
  const t0 = ms(issued), pts = {};
  for (const [k, list] of Object.entries(points)) {
    const near = list.filter((p) => p.kn != null && p.t >= t0 - 3 * H && p.t <= t0 + 50 * H);
    if (near.length) pts[k] = near.map((p) => [Math.round((p.t - t0) / H), p.kn, p.deg]);
  }
  hist.issues = hist.issues.filter((i) => ms(i.issued) > t0 - KEEP_ISSUES_DAYS * 24 * H && i.issued !== issued);
  hist.issues.push({ issued, pts });
}

function valueAt(issue, k, t) {
  const pts = issue.pts[k]; if (!pts) return null;
  const off = (t - ms(issue.issued)) / H;
  let a = null, b = null;
  for (const p of pts) { if (p[0] <= off && (!a || p[0] > a[0])) a = p; if (p[0] >= off && (!b || p[0] < b[0])) b = p; }
  if (!a || !b) return null;
  if (a === b || b[0] === a[0]) return { kn: a[1], deg: a[2] };
  if (b[0] - a[0] > 4) return null;
  const f = (off - a[0]) / (b[0] - a[0]);
  return { kn: Math.round((a[1] + (b[1] - a[1]) * f) * 10) / 10, deg: f < 0.5 ? a[2] : b[2] };
}

// obs: { t: 'YYYY-MM-DDTHH:MM', kn, gust, deg }
export function addObs(hist, obs) {
  if (!obs || obs.kn == null) return null;
  const t = ms(obs.t);
  if (hist.obs.some((o) => Math.abs(ms(o.t) - t) < 0.5 * H)) return null; // one reading per run slot
  const pick = (lo, hi) => hist.issues.filter((i) => { const age = (t - ms(i.issued)) / H; return age >= lo && age <= hi; })
    .sort((x, y) => Math.abs((t - ms(x.issued)) / H - 24) - Math.abs((t - ms(y.issued)) / H - 24))[0];
  const issue = pick(18, 30) || hist.issues.filter((i) => ms(i.issued) <= t).sort((x, y) => ms(y.issued) - ms(x.issued))[0];
  const fc = {};
  if (issue) for (const k of Object.keys(issue.pts)) { const v = valueAt(issue, k, t); if (v) fc[k] = v; }
  const entry = { ...obs, lead: issue ? Math.round((t - ms(issue.issued)) / H) : null, fc };
  hist.obs = hist.obs.filter((o) => ms(o.t) > t - KEEP_OBS_DAYS * 24 * H);
  hist.obs.push(entry);
  return entry;
}

// Mean absolute speed error per model, split into morning (until 12:00) and the rest of the day.
export function skill(hist, now) {
  const t = now ? ms(now) : Math.max(0, ...hist.obs.map((o) => ms(o.t)));
  const recent = hist.obs.filter((o) => ms(o.t) > t - WINDOW_DAYS * 24 * H && Object.keys(o.fc || {}).length);
  const out = {};
  for (const [part, test] of [['morning', (h) => h < 12], ['day', (h) => h >= 12]]) {
    const rows = recent.filter((o) => test(+o.t.slice(11, 13)));
    const models = {};
    for (const o of rows) for (const [k, v] of Object.entries(o.fc)) {
      const m = (models[k] ||= { n: 0, errs: [], dirErr: 0, dirN: 0 });
      m.n++; m.errs.push(v.kn - o.kn);
      if (o.kn >= 5 && v.deg != null && o.deg != null) { m.dirN++; m.dirErr += angDiff(v.deg, o.deg); }
    }
    for (const m of Object.values(models)) {
      // bias: how many knots the model runs high (+) or low (-) on average. mae: its error after that is taken off,
      // which is what is left once the correction is applied. rawMae: before the correction, for comparison.
      const bias = m.errs.reduce((a, e) => a + e, 0) / m.n;
      m.bias = Math.round(bias * 10) / 10;
      m.rawMae = Math.round((m.errs.reduce((a, e) => a + Math.abs(e), 0) / m.n) * 10) / 10;
      const b = m.n >= MIN_BIAS_OBS ? clampBias(bias) : 0;
      m.mae = Math.round((m.errs.reduce((a, e) => a + Math.abs(e - b), 0) / m.n) * 10) / 10;
      m.dirMae = m.dirN ? Math.round(m.dirErr / m.dirN) : null;
      delete m.errs; delete m.dirErr; delete m.dirN;
    }
    out[part] = { n: rows.length, models };
  }
  return out;
}

// Weights for the blend: until there are enough readings, the starting weights (WG counts double).
// After that, each model counts in inverse proportion to its error, so the one that hits most decides most.
export function weightsFrom(sk, defaults) {
  const res = {};
  for (const [part, s] of Object.entries(sk || {})) {
    const ms_ = Object.entries(s.models).filter(([, m]) => m.n >= MIN_OBS * 0.8);
    if (s.n < MIN_OBS || ms_.length < 2) { res[part] = null; continue; }
    const inv = Object.fromEntries(ms_.map(([k, m]) => [k, 1 / Math.max(0.8, m.mae)]));
    const avg = Object.values(inv).reduce((a, b) => a + b, 0) / ms_.length;
    res[part] = Object.fromEntries(Object.entries(defaults).map(([k, d]) => [k, inv[k] ? Math.round(Math.min(3, Math.max(0.3, (inv[k] / avg) * 1.25)) * 100) / 100 : d * 0.5]));
  }
  return res;
}

// Bias correction (what Surfline-style "corrected" forecasts do): once a model has 15 readings in a part of the day,
// its average error there is taken off its forecast before the blend. Capped at 5 knots either way.
export function biasFrom(sk) {
  const res = {};
  for (const [part, s] of Object.entries(sk || {})) {
    const b = Object.fromEntries(Object.entries(s.models).filter(([, m]) => m.n >= MIN_BIAS_OBS && Math.abs(m.bias) >= 0.5).map(([k, m]) => [k, Math.round(clampBias(m.bias) * 10) / 10]));
    res[part] = Object.keys(b).length ? b : null;
  }
  return res;
}
