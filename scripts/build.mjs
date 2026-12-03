// Turns the raw scraped data into docs/data.json: one entry per day, one slot every 3 hours (GoSurf's grid),
// waves from GoSurf, wind from Windguru (WG model, GFS for comparison), secondary swell from Windguru's GFS-Wave.
import { dirName, windSide, windQuality, scoreSlot, LABELS, blendWind } from '../docs/surf.js';

const num = (s) => { if (s == null || s === '') return null; const m = String(s).match(/-?[\d.]+/); return m ? +m[0] : null; };
const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const HE_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

// "Tu1.14h" -> "2026-12-01 14", using today's date to work out the month.
export function windguruPoints(table, todayYMD) {
  if (!table?.dates) return [];
  const out = [];
  // In WG's table the date row starts with two label cells like the data rows; in the other models' tables the
  // date row has no labels, so each data row is longer by two. Line every row up by its own length.
  const at = (row, i) => (row ? row[i + Math.max(0, row.length - table.dates.length)] : undefined);
  table.dates.forEach((d, i) => {
    const m = d && String(d).match(/^[A-Za-z]{2}(\d{1,2})\.(\d{2})h$/);
    if (!m) return;
    let date = null;
    for (let k = -2; k <= 16; k++) { const c = addDays(todayYMD, k); if (+c.slice(8) === +m[1]) { date = c; break; } }
    if (!date) return;
    const kn = num(at(table.WINDSPD, i));
    out.push({
      date, h: +m[2], t: Date.parse(`${date}T${m[2]}:00:00Z`),
      kn, gust: num(at(table.GUST, i)), deg: num(at(table.SMER, i)),
      sw1: num(at(table.SWELL1, i)), sw1p: num(at(table.SWPER1, i)), sw1d: num(at(table.SWDIR1, i)),
      sw2: num(at(table.SWELL2, i)), sw2p: num(at(table.SWPER2, i)), sw2d: num(at(table.SWDIR2, i)),
    });
  });
  return out;
}

const nearest = (pts, date, h, maxH = 2, pick = (p) => p.kn != null) => {
  const t = Date.parse(`${date}T${String(h).padStart(2, '0')}:00:00Z`);
  let best = null;
  for (const p of pts) if (pick(p) && Math.abs(p.t - t) <= maxH * 3600e3 && (!best || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p;
  return best;
};

// A model's wind at an exact hour: Windguru gives points every 2 hours (05, 07, ...), so 06:00 is the average of
// the two around it instead of whichever comes first. Direction is averaged as a vector.
const windAt = (pts, date, h, maxH = 2) => {
  const t = Date.parse(`${date}T${String(h).padStart(2, '0')}:00:00Z`);
  const ok = pts.filter((p) => p.kn != null && Math.abs(p.t - t) <= maxH * 3600e3);
  const exact = ok.find((p) => p.t === t);
  if (exact) return exact;
  const a = ok.filter((p) => p.t < t).sort((x, y) => y.t - x.t)[0], b = ok.filter((p) => p.t > t).sort((x, y) => x.t - y.t)[0];
  if (!a || !b) return a || b || null;
  const f = (t - a.t) / (b.t - a.t), mix = (x, y) => (x == null || y == null ? x ?? y : Math.round(x + (y - x) * f));
  const r = (d) => (d * Math.PI) / 180;
  const u = (1 - f) * Math.sin(r(a.deg)) * Math.max(a.kn, 1) + f * Math.sin(r(b.deg)) * Math.max(b.kn, 1);
  const v = (1 - f) * Math.cos(r(a.deg)) * Math.max(a.kn, 1) + f * Math.cos(r(b.deg)) * Math.max(b.kn, 1);
  return { kn: mix(a.kn, b.kn), gust: mix(a.gust, b.gust), deg: Math.round(((Math.atan2(u, v) * 180) / Math.PI + 360) % 360) };
};

const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const hm = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

const median = (a) => { const b = a.filter((x) => x != null && isFinite(x)).sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// Waves: GoSurf plus two open wave models (ECMWF WAM and NOAA WaveWatch III, from Open-Meteo Marine).
// The models give open-sea height, GoSurf gives surf height at the beach, so each model is first put on GoSurf's
// scale with one factor for the whole week (the median ratio). After that they can be averaged, and where they
// disagree about when the swell peaks or how big it gets, the reliability % drops.
export const WAVE_WEIGHTS = { gosurf: 2, ecmwf: 1, gfs: 1 };
function blendWaves(days, marine) {
  const models = Object.entries(marine || {}).filter(([, pts]) => pts?.length);
  if (!models.length) return;
  const at = (pts, date, h) => pts.find((p) => p.date === date && p.h === h);
  const scale = {};
  for (const [k, pts] of models) {
    const rh = [], rp = [];
    for (const d of days) for (const s of d.slots) {
      const p = at(pts, d.date, s.h); if (!p) continue;
      const mid = (s.waveCm[0] + s.waveCm[1]) / 2;
      if (p.m > 0.05 && mid > 0) rh.push(mid / (p.m * 100));
      if (p.period > 0 && s.period > 0) rp.push(s.period / p.period);
    }
    if (rh.length >= 8) scale[k] = { h: clamp(median(rh), 0.3, 3), p: clamp(median(rp) ?? 1, 0.6, 1.6) };
  }
  for (const d of days) for (const s of d.slots) {
    const gMid = (s.waveCm[0] + s.waveCm[1]) / 2;
    const src = { gosurf: { cm: Math.round(gMid), period: s.period } };
    for (const [k, pts] of models) {
      const p = at(pts, d.date, s.h);
      if (p && scale[k] && p.m != null) src[k] = { cm: Math.round(p.m * 100 * scale[k].h), period: p.period ? Math.round(p.period * scale[k].p * 10) / 10 : null };
    }
    const list = Object.entries(src);
    if (list.length < 2) continue;
    const W = list.reduce((a, [k]) => a + WAVE_WEIGHTS[k], 0);
    const mid = list.reduce((a, [k, v]) => a + WAVE_WEIGHTS[k] * v.cm, 0) / W;
    const per = list.filter(([, v]) => v.period);
    const pW = per.reduce((a, [k]) => a + WAVE_WEIGHTS[k], 0);
    const period = pW ? per.reduce((a, [k, v]) => a + WAVE_WEIGHTS[k] * v.period, 0) / pW : s.period;
    const f = gMid > 0 ? mid / gMid : 1;
    s.gosurfWaveCm = s.waveCm; s.gosurfPeriod = s.period;
    s.waveCm = [Math.round(s.waveCm[0] * f), Math.round(s.waveCm[1] * f)];
    s.period = Math.round(period * 10) / 10;
    const cms = list.map(([, v]) => v.cm), ps = per.map(([, v]) => v.period);
    s.waveSpread = Math.round(((Math.max(...cms) - Math.min(...cms)) / Math.max(30, mid)) * 100) / 100;
    s.periodSpread = ps.length > 1 ? Math.round((Math.max(...ps) - Math.min(...ps)) * 10) / 10 : 0;
    s.waveModels = src;
  }
}

export function build({ gosurf, tides, waterC, windguru, openMeteo, marine, extraWind, windWeights, windBias, todayYMD, generatedAt }) {
  const wg = windguruPoints(windguru?.['WG'], todayYMD);
  const gfs = windguruPoints(windguru?.['GFS 13 km'], todayYMD);
  const ifs = windguruPoints(windguru?.[Object.keys(windguru || {}).find((k) => /^IFS/.test(k))], todayYMD);
  const icon = windguruPoints(windguru?.[Object.keys(windguru || {}).find((k) => /^ICON/.test(k))], todayYMD);
  const wave = windguruPoints(windguru?.['GFS-Wave 16 km'], todayYMD);
  const omWind = openMeteo?.wind || [];
  const days = [];

  for (const d of gosurf?.days || []) {
    const sm = d.summary.match(/זריחה:\s*(\d{2}:\d{2}).*?שקיעה:\s*(\d{2}:\d{2})/);
    const sunrise = sm?.[1] || '06:00', sunset = sm?.[2] || '17:00';
    const slots = d.rows.map((c) => {
      const h = +c[0];
      const [lo, hi] = (c[2].match(/(\d+)\s*-\s*(\d+)/) || [0, 0, 0]).slice(1).map(Number);
      const period = num(c[7]);
      const slot = {
        h, airC: num(c[1]), waveCm: [lo, hi],
        seaState: c[3], swellCm: num(c[6]), period, swellDir: c[8],
        gosurfWindKmh: num(c[4]), gosurfWindDir: c[5],
      };
      // Wind from four Windguru models and three Open-Meteo ones at this hour. The page shows a weighted blend
      // (WG counts double), so one model that runs hot or cold does not decide the day on its own.
      const pt = (p) => (p ? { kn: p.kn, gust: p.gust, deg: p.deg } : undefined);
      const models = { wg: pt(windAt(wg, d.date, h)), gfs: pt(windAt(gfs, d.date, h)), ifs: pt(windAt(ifs, d.date, h)), icon: pt(windAt(icon, d.date, h)) };
      for (const [k, list] of Object.entries(extraWind || {})) models[k] = pt(windAt(list, d.date, h, 1));
      for (const k of Object.keys(models)) if (!models[k]) delete models[k];
      // Bias correction and weights measured against the Hadera station, once there is enough history (verify.mjs).
      const part = h < 12 ? 'morning' : 'day';
      const ww = windWeights?.[part], wb = windBias?.[part];
      if (wb) for (const [k, m] of Object.entries(models)) if (wb[k]) { m.rawKn = m.kn; m.kn = Math.max(0, Math.round(m.kn - wb[k])); if (m.gust != null) m.gust = Math.max(m.kn, Math.round(m.gust - wb[k])); }
      let w = blendWind(models, ww || undefined), src = 'blend';
      // darel's call (2026-12-03): the number shown is WG, the model he checks on Windguru, with the range of all
      // models beside it. Once the Hadera station has earned the models their weights (ww), the weighted blend
      // takes over. The other models still count in the reliability % either way.
      if (w && !ww && models.wg) w = { ...w, kn: models.wg.kn, gust: models.wg.gust ?? w.gust, deg: models.wg.deg }, src = 'wg';
      if (!w) { const o = nearest(omWind, d.date, h, 1); w = o && { kn: o.kn, gust: o.gust, deg: o.deg, spread: 0, agree: true }; src = w ? 'Open-Meteo' : null; }
      if (w) Object.assign(slot, { windKn: w.kn, gustKn: w.gust, windDeg: w.deg, windDir: dirName(w.deg), windSrc: src, windSpread: w.spread, windDirSpread: w.dirSpread, modelsAgree: w.agree });
      if (Object.keys(models).length) { slot.models = models; const ks = Object.values(models).map((m) => m.kn); slot.windRange = [Math.min(...ks), Math.max(...ks)]; }
      const s2 = nearest(wave, d.date, h, 1.5, (p) => p.sw2 != null && p.sw2 >= 0.2);
      if (s2) slot.swell2 = { cm: Math.round(s2.sw2 * 100), period: s2.sw2p, dir: dirName(s2.sw2d).replace(/ית$/, 'י') };
      if (slot.windKn != null) {
        slot.windSide = windSide(slot.windDeg);
        slot.windQuality = windQuality(slot.windKn, slot.windDeg);
      }
      slot.score = scoreSlot(slot);
      slot.label = LABELS[slot.score];
      // Daylight: from an hour before sunrise to sunset (06:00 counts as dawn patrol).
      slot.daylight = h * 60 >= hm(sunrise) - 60 && h * 60 <= hm(sunset);
      return slot;
    });
    const light = slots.filter((s) => s.daylight);
    const best = Math.max(0, ...light.map((s) => s.score));
    const bestSlots = light.filter((s) => s.score === best);
    const dow = new Date(d.date + 'T12:00:00Z').getUTCDay();
    days.push({
      date: d.date, dayName: d.date === todayYMD ? 'היום' : d.date === addDays(todayYMD, 1) ? 'מחר' : `יום ${HE_DAYS[dow]}`,
      weekday: HE_DAYS[dow], sunrise, sunset, slots, score: best, label: LABELS[best],
      bestHours: bestSlots.map((s) => s.h),
      tides: tides?.[d.date] || [],
      gosurfSummary: d.summary.replace(/\s*☀️.*$/s, '').replace(/צבע הדגל.*$/s, '').replace(/^תחזית גלים ומצב הים[^-]*-\s*/, '').trim(),
    });
  }
  if (marine) {
    blendWaves(days, marine);
    for (const d of days) {
      for (const s of d.slots) { s.score = scoreSlot(s); s.label = LABELS[s.score]; }
      const light = d.slots.filter((s) => s.daylight);
      d.score = Math.max(0, ...light.map((s) => s.score)); d.label = LABELS[d.score];
      d.bestHours = light.filter((s) => s.score === d.score).map((s) => s.h);
    }
  }
  return {
    generatedAt, today: todayYMD, waterC,
    sources: {
      gosurf: !!gosurf?.days?.length, windguru: wg.length > 0, gfs: gfs.length > 0, ifs: ifs.length > 0, icon: icon.length > 0, extraWind: Object.keys(extraWind || {}), swell2: wave.length > 0,
      tides: !!Object.keys(tides || {}).length, waveModels: Object.keys(marine || {}).filter((k) => marine[k]?.length), openMeteoWind: !wg.length && omWind.length > 0,
    },
    days,
  };
}

