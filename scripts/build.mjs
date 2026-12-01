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

const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const hm = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

export function build({ gosurf, tides, waterC, windguru, openMeteo, todayYMD, generatedAt }) {
  const wg = windguruPoints(windguru?.['WG'], todayYMD);
  const gfs = windguruPoints(windguru?.['GFS 13 km'], todayYMD);
  const ifs = windguruPoints(windguru?.[Object.keys(windguru || {}).find((k) => /^IFS/.test(k))], todayYMD);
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
      // Wind from three Windguru models at this hour. The page shows a weighted blend (WG counts double),
      // so one model that runs hot or cold does not decide the day on its own.
      const pt = (p) => (p ? { kn: p.kn, gust: p.gust, deg: p.deg } : undefined);
      const models = { wg: pt(nearest(wg, d.date, h)), gfs: pt(nearest(gfs, d.date, h)), ifs: pt(nearest(ifs, d.date, h)) };
      for (const k of Object.keys(models)) if (!models[k]) delete models[k];
      let w = blendWind(models), src = 'blend';
      if (!w) { const o = nearest(omWind, d.date, h, 1); w = o && { kn: o.kn, gust: o.gust, deg: o.deg, spread: 0, agree: true }; src = w ? 'Open-Meteo' : null; }
      if (w) Object.assign(slot, { windKn: w.kn, gustKn: w.gust, windDeg: w.deg, windDir: dirName(w.deg), windSrc: src, windSpread: w.spread, windDirSpread: w.dirSpread, modelsAgree: w.agree });
      if (Object.keys(models).length) slot.models = models;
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
  return {
    generatedAt, today: todayYMD, waterC,
    sources: {
      gosurf: !!gosurf?.days?.length, windguru: wg.length > 0, gfs: gfs.length > 0, ifs: ifs.length > 0, swell2: wave.length > 0,
      tides: !!Object.keys(tides || {}).length, openMeteoWind: !wg.length && omWind.length > 0,
    },
    days,
  };
}

