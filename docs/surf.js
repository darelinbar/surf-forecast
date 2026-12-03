// Surf scoring, units and short Hebrew texts for Beit Yanai. Used by the page and by the Node scripts.
// The beach faces west (about 280°): east wind blows from land to sea (offshore), west wind from sea to land (onshore).
// Every user picks a level and can tune the thresholds; settings live only on their phone (localStorage).

export const CM_PER_FT = 30.48;
export const ft = (cm) => cm / CM_PER_FT;
export const round1 = (x) => Math.round(x * 10) / 10;
const iso = (s) => `⁦${s}⁩`; // keeps "low–high" in order inside Hebrew text
export const rng = (a, b) => (a === b ? `${a}` : iso(`${a}–${b}`));

// ---------- Levels and personal settings ----------
// Heights in feet, wind in knots, period in seconds.
export const LEVELS = {
  beginner: {
    title: 'מתחיל', desc: 'גולש בגלים קטנים, קצף וגלים ראשונים לא שבורים',
    minFt: 1, goodFt: 1.5, primeFt: 2, maxFt: 3.5, goodPeriod: 6, primePeriod: 7, offMax: 10, onMax: 8,
  },
  intermediate: {
    title: 'בינוני', desc: 'יוצא לבד לליין־אפ, תופס גלים לא שבורים ורוכב על הקיר',
    minFt: 1.5, goodFt: 2, primeFt: 3, maxFt: 5, goodPeriod: 6.5, primePeriod: 8, offMax: 10, onMax: 10,
  },
  advanced: {
    title: 'מתקדם', desc: 'מרגיש בבית בגלים חזקים, מעל הראש ובתנאים תובעניים',
    minFt: 1.5, goodFt: 2.5, primeFt: 3, maxFt: 8, goodPeriod: 7, primePeriod: 8, offMax: 10, onMax: 12,
  },
};
// Only the numbers of a level go into a user's settings.
export const levelNumbers = ({ title, desc, ...n }) => n;
export const DEFAULT_PREFS = { level: 'advanced', windModel: 'blend', unit: 'ft', accent: 'ocean', theme: 'auto', name: '', ...levelNumbers(LEVELS.advanced) };
export const prefsFor = (p) => { const { title, desc, ...rest } = p || {}; return { ...DEFAULT_PREFS, ...rest }; };

const DIRS = ['צפונית', 'צפון־מזרחית', 'מזרחית', 'דרום־מזרחית', 'דרומית', 'דרום־מערבית', 'מערבית', 'צפון־מערבית'];
export const dirName = (deg) => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

// ---------- The good window ----------
// Within the same score, which hour is better: bigger waves (up to the user's comfort), longer period, and less wind
// (onshore wind costs much more than offshore). One foot of wave = two points, one second of period = one point,
// five knots of onshore wind = four points.
export function slotValue(s, P = DEFAULT_PREFS) {
  const f = ft((s.waveCm[0] + s.waveCm[1]) / 2);
  let v = s.score * 10 + 2 * Math.min(f, P.maxFt * 0.75) + Math.min(s.period || 0, 14);
  if (s.windKn != null) {
    const side = windSide(s.windDeg);
    v -= side === 'offshore' || side === 'offshoreSouth' || s.windKn <= 4 ? 0.3 * Math.max(0, s.windKn - 5) : 0.8 * s.windKn;
  }
  return v;
}
// The window is the run of daylight slots around the day's best one that are nearly as good (within 2.5 points).
// darel (2026-12-03): Israeli waves are rarely perfect, so the window points to the hours closest to the user's
// settings on any day with surfable waves (at least the user's minimum height), even when the wind is off.
// Only a flat day has no window. hours always holds at least the best slot, so the page has something to describe.
export function peakWindow(light, P = DEFAULT_PREFS) {
  if (!light.length) return { hours: [], kind: 'none' };
  const vals = light.map((s) => slotValue(s, P));
  let bi = 0; vals.forEach((v, i) => { if (v > vals[bi]) bi = i; });
  const best = light[bi];
  const f = ft((best.waveCm[0] + best.waveCm[1]) / 2);
  if (best.score === 0 || f < P.minFt) return { hours: [best.h], kind: 'none' };
  const near = (i) => vals[i] >= vals[bi] - 2.5;
  let a = bi, b = bi;
  while (a > 0 && near(a - 1)) a--;
  while (b < light.length - 1 && near(b + 1)) b++;
  const hours = light.slice(a, b + 1).map((s) => s.h);
  return { hours, kind: a === 0 && b === light.length - 1 && light.length >= 3 ? 'allday' : 'peak' };
}

// ---------- Forecast reliability ----------
// A percentage, like other forecast apps show. It asks whether the sources agree on the verdict, not on the exact
// number: if every wind model says "clean offshore", 7 vs 9 knots does not matter; if one says clean and another
// says blown out, it does. Same for the waves (flat / small / good / prime, by your own thresholds).
// It also drops the further ahead the day is.
export const QUALITY_NAME = { glassy: 'חלק', clean: 'נקי', ok: 'סביר', choppy: 'צ׳ופי', blown: 'מפורק' };
const WAVE_VERDICT = ['פלאט', 'קטן', 'בינוני', 'טוב', 'פריים'];
const ftOf = (cm) => cm / 30.48;

// Weighted share of sources whose verdict matches the blend's: a match counts 1, one step off counts half.
function agreement(entries, target) {
  let W = 0, A = 0;
  for (const [, w, v] of entries) { W += w; const d = Math.abs(v - target); A += w * (d === 0 ? 1 : d === 1 ? 0.5 : 0); }
  return W ? A / W : 1;
}
function windVerdicts(slot, P) {
  return Object.entries(slot.models || {}).filter(([, m]) => m?.kn != null)
    .map(([k, m]) => { const q = windQuality(m.kn, m.deg, P); return [k, MODEL_WEIGHTS[k] || 1, WIND_ADJ[q], q]; });
}
function waveVerdicts(slot, P) {
  return Object.entries(slot.waveModels || {}).filter(([, m]) => m?.cm != null)
    .map(([k, m]) => { const v = waveBase(ftOf(m.cm), m.period ?? slot.period, P); return [k, k === 'gosurf' ? 2 : 1, v, v]; });
}

export function confidenceParts(slot, leadDays, P = DEFAULT_PREFS) {
  const lead = Math.max(0, leadDays) * 4;
  const wv = windVerdicts(slot, P), vv = waveVerdicts(slot, P);
  const q = windQuality(slot.windKn, slot.windDeg, P);
  const aw = wv.length > 1 && q ? agreement(wv, WIND_ADJ[q]) : null;
  const av = vv.length > 1 ? agreement(vv, waveBase(ftOf((slot.waveCm[0] + slot.waveCm[1]) / 2), slot.period, P)) : null;
  const wind = aw == null ? 10 : (1 - aw) * 50; // a single wind model: nothing to compare
  const waves = av == null ? 0 : (1 - av) * 40;
  const c = Math.max(20, Math.min(98, Math.round(98 - lead - wind - waves)));
  return { c, lead: Math.round(lead), wind: Math.round(wind), waves: Math.round(waves) };
}
export const confidence = (slot, leadDays, P) => confidenceParts(slot, leadDays, P).c;

// Separate figures for waves and wind, for the two halves of the main card.
export function confSplit(slot, parts) {
  const cl = (x) => Math.max(20, Math.min(98, Math.round(98 - parts.lead - x)));
  return { waves: cl(parts.waves), wind: cl(parts.wind) };
}
// What the sources say about one side ('wind' or 'waves'), in one short line.
export function confWhyPart(slot, part, P = DEFAULT_PREFS) {
  const parts = slot.confParts || { wind: 0, waves: 0, lead: 0 };
  const far = parts.lead >= 8 ? ' · התחזית רחוקה' : '';
  if ((parts[part] || 0) < 8) return (part === 'wind' ? 'המודלים מסכימים' : 'המקורות מסכימים') + far;
  const line = confWhy(slot, { wind: part === 'wind' ? parts.wind : 0, waves: part === 'waves' ? parts.waves : 0, lead: 0 }, P);
  return line.replace(/^(הרוח|הגלים): /, '') + far;
}

// One short line on what pulled the % down, biggest first: which sources say what.
export function confWhy(slot, parts, P = DEFAULT_PREFS) {
  const groups = (list, names) => {
    const by = {};
    for (const [k, , , label] of list) (by[label] ||= []).push(names[k] || k);
    return Object.entries(by).sort((a, b) => b[1].length - a[1].length).map(([label, ks]) => `${label} לפי ${ks.join(', ')}`).join('; ');
  };
  const items = [
    ['wind', parts.wind, () => `הרוח: ${groups(windVerdicts(slot, P).map(([k, w, v, q]) => [k, w, v, QUALITY_NAME[q]]), MODEL_NAMES)}`],
    ['waves', parts.waves, () => `הגלים: ${groups(waveVerdicts(slot, P).map(([k, w, v]) => [k, w, v, WAVE_VERDICT[v]]), { gosurf: 'GoSurf', ecmwf: 'ECMWF', gfs: 'NOAA' })}`],
    ['lead', parts.lead, () => 'התחזית רחוקה'],
  ].filter(([, v]) => v >= 8).sort((a, b) => b[1] - a[1]);
  return items.length ? items.map(([, , f]) => f()).join(' · ') : 'כל המקורות מסכימים';
}
export const confLabel = (c) => (c >= 80 ? 'גבוהה' : c >= 60 ? 'בינונית' : 'נמוכה');

// ---------- Wind models ----------
// Weighted blend of the Windguru models. WG is Windguru's own blend and darel's main model, so it counts double.
// ICON-EU, ARPEGE (Météo-France) and UKMO (UK Met Office, 10 km) come from Open-Meteo and catch the sea breeze better.
export const MODEL_WEIGHTS = { wg: 2, gfs: 1, ifs: 1, icon: 1, iconEu: 1, arpege: 1, ukmo: 1 };
export const MODEL_NAMES = { wg: 'WG', gfs: 'GFS', ifs: 'IFS', icon: 'ICON', iconEu: 'ICON-EU', arpege: 'ARPEGE', ukmo: 'UKMO' };
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
export function blendWind(models, weights = MODEL_WEIGHTS) {
  const list = Object.entries(models || {}).filter(([k, m]) => m && m.kn != null && weights[k]);
  if (!list.length) return null;
  let W = 0, kn = 0, gust = 0, gw = 0, u = 0, v = 0;
  for (const [k, m] of list) {
    const w = weights[k];
    W += w; kn += w * m.kn;
    if (m.gust != null) { gust += w * m.gust; gw += w; }
    // Direction: average the wind vectors, so 350° and 10° give 0°, not 180°.
    const r = (m.deg * Math.PI) / 180;
    u += w * Math.max(m.kn, 1) * Math.sin(r); v += w * Math.max(m.kn, 1) * Math.cos(r);
  }
  const deg = Math.round(((Math.atan2(u, v) * 180) / Math.PI + 360) % 360);
  const kns = list.map(([, m]) => m.kn);
  const spread = Math.max(...kns) - Math.min(...kns);
  const strong = list.filter(([, m]) => m.kn >= 6);
  const dirSpread = strong.length > 1 ? Math.max(...strong.flatMap(([, a]) => strong.map(([, b]) => angDiff(a.deg, b.deg)))) : 0;
  return { kn: Math.round(kn / W), gust: gw ? Math.round(gust / gw) : null, deg, spread, dirSpread, agree: spread < 5 && dirSpread < 60, n: list.length };
}

export function windSide(deg) {
  const d = ((deg % 360) + 360) % 360;
  if (d >= 100 && d <= 160) return 'offshoreSouth'; // SE: the best
  if (d >= 55 && d < 100) return 'offshore';        // E / ENE
  if (d > 160 && d < 215) return 'sideSouth';       // S / SSW
  if (d > 325 || d < 55) return 'sideNorth';        // N
  return 'onshore';                                 // SW..NW
}
export const SIDE_LABEL = { offshoreSouth: 'אופשור', offshore: 'אופשור', sideSouth: 'רוח צד', sideNorth: 'רוח צד', onshore: 'רוח ים' };

// 'glassy' | 'clean' | 'ok' | 'choppy' | 'blown'
export function windQuality(kn, deg, P = DEFAULT_PREFS) {
  if (kn == null) return null;
  const side = windSide(deg);
  if (kn <= 4) return 'glassy';
  if (side === 'offshore' || side === 'offshoreSouth') return kn <= P.offMax ? 'clean' : kn <= P.offMax + 4 ? 'ok' : 'choppy';
  return kn <= Math.round(P.onMax * 0.6) ? 'ok' : kn <= P.onMax ? 'choppy' : 'blown';
}

const WIND_ADJ = { glassy: 1, clean: 1, ok: 0, choppy: -1, blown: -2 };
export const LABELS = ['פלאט', 'חלש', 'בינוני', 'טוב', 'טוב מאוד', 'פריים'];

const avgFt = (s) => ft((s.waveCm[0] + s.waveCm[1]) / 2);

export function waveBase(f, period, P = DEFAULT_PREFS) {
  if (f < 1) return 0;
  if (f > P.maxFt) return 1;
  if (f >= P.primeFt && period >= P.primePeriod) return 4;
  if (f >= P.goodFt && period >= P.goodPeriod) return 3;
  if (f >= P.minFt) return 2;
  return 1;
}

// slot: { waveCm: [lo, hi], period, windKn, windDeg }
export function scoreSlot(slot, P = DEFAULT_PREFS) {
  const f = avgFt(slot), fMax = ft(slot.waveCm[1]);
  const base = waveBase(f, slot.period, P);
  if (base === 0) return 0;
  const q = windQuality(slot.windKn, slot.windDeg, P);
  let s = base + (q ? WIND_ADJ[q] : 0);
  if (s >= 5 && !(base === 4 && (q === 'glassy' || q === 'clean'))) s = 4;
  if (f > P.maxFt) s = 1;
  // A big stormy sea without clean wind is closeouts and current, not quality surf.
  if (fMax >= 6.5 && q !== 'glassy' && q !== 'clean') s = Math.min(s, 2);
  return Math.max(1, Math.min(5, s));
}

// The same forecast scored for one user.
export function scoreDays(days, P, todayYMD) {
  return days.map((d) => {
    const lead = todayYMD ? Math.round((Date.parse(d.date) - Date.parse(todayYMD)) / 864e5) : 0;
    const slots = d.slots.map((s0) => {
      let s = s0;
      if (P.windModel && P.windModel !== 'blend' && s0.models?.[P.windModel]) {
        const m = s0.models[P.windModel];
        s = { ...s0, windKn: m.kn, gustKn: m.gust, windDeg: m.deg };
      }
      return { ...s, windQuality: windQuality(s.windKn, s.windDeg, P), score: scoreSlot(s, P), conf: confidence(s0, lead, P), confParts: confidenceParts(s0, lead, P) };
    });
    const light = slots.filter((s) => s.daylight);
    const score = Math.max(0, ...light.map((s) => s.score));
    const win = peakWindow(light, P);
    const bestHours = win.hours;
    const bs = light.filter((s) => bestHours.includes(s.h));
    // Halfway between the window's average and its weakest hour, so one hour where the models split shows up.
    const conf = bs.length ? Math.round((bs.reduce((a, s) => a + s.conf, 0) / bs.length + Math.min(...bs.map((s) => s.conf))) / 2) : null;
    return { ...d, slots, score, bestHours, windowKind: win.kind, conf };
  });
}

// ---------- Units ----------
export function height(lo, hi, unit) {
  if (unit === 'm') return hi < 100 ? `${rng(lo, hi)} ס״מ` : `${rng(round1(lo / 100), round1(hi / 100))} מ׳`;
  const r = (x) => (x < 1 ? round1(x) : Math.round(x * 2) / 2);
  return `${rng(r(ft(lo)), r(ft(hi)))} פיט`;
}
// Big number + unit, like "3.5" + "ft".
export function bigHeight(s, unit) {
  const cm = (s.waveCm[0] + s.waveCm[1]) / 2;
  if (unit === 'm') return cm < 100 ? [`${Math.round(cm / 10) * 10}`, 'ס״מ'] : [`${round1(cm / 100)}`, 'מ׳'];
  return [`${Math.round(ft(cm) * 2) / 2}`, 'פיט'];
}
export const height1 = (cm, unit) => (unit === 'm' ? (cm < 100 ? `${Math.round(cm)} ס״מ` : `${round1(cm / 100)} מ׳`) : `${round1(ft(cm))} פיט`);
export const toUnit = (f, unit) => (unit === 'm' ? round1(f * CM_PER_FT / 100) : f);
export const fromUnit = (x, unit) => (unit === 'm' ? round1((x * 100) / CM_PER_FT) : x);

// ---------- Short texts ----------
export function reason(s, P = DEFAULT_PREFS) {
  const f = avgFt(s), q = s.windQuality ?? windQuality(s.windKn, s.windDeg, P), side = s.windKn != null ? windSide(s.windDeg) : null;
  if (f < 1) return 'כמעט שטוח.';
  if (f > P.maxFt) return 'גדול מדי בשביל ההגדרות שלך.';
  if (q === 'blown') return 'יותר מדי רוח בשביל גל נקי.';
  if ((side === 'offshore' || side === 'offshoreSouth') && q === 'choppy') return 'אופשור חזק סוגר את הגל.';
  if (s.period < 6) return 'גלי רוח קצרים ומבולגנים.';
  if (q === 'choppy') return side === 'onshore' ? 'רוח ים מבלגנת את הגל.' : 'רוח צד מוסיפה זרם ומרקם.';
  if ((q === 'glassy' || q === 'clean') && s.period >= P.primePeriod) return 'הסוואל ארוך ונקי.';
  if (q === 'glassy') return 'ים זכוכית, בלי רוח.';
  if (q === 'clean') return side === 'offshoreSouth' ? 'אופשור דרום־מזרחי מחליק את הגל.' : 'אופשור מחליק את הגל.';
  if (f < P.minFt) return 'קטן, אבל אפשר לתפוס משהו.';
  return 'גודל טוב בשבילך.';
}

export function periodText(p) {
  if (p == null) return '';
  if (p < 6) return 'גלי רוח קצרים, חלשים ומבולגנים';
  if (p < 7) return 'בינוני, גלים רכים';
  if (p < 8) return 'טוב לבית ינאי, גלים עם כוח';
  if (p < 10) return 'סוואל איכותי, סטים מסודרים';
  return 'סוואל ארוך, סטים חזקים ומרווחים';
}
export function windText(kn, deg, P = DEFAULT_PREFS) {
  if (kn == null) return '';
  const side = windSide(deg), q = windQuality(kn, deg, P);
  if (q === 'glassy') return 'כמעט בלי רוח, ים זכוכית';
  if (side === 'offshore' || side === 'offshoreSouth') return q === 'clean' ? 'מחליקה את פני הגל' : 'חזקה מדי, סוגרת את הגל';
  if (side === 'onshore') return q === 'ok' ? 'רוח ים חלשה, קצת מרקם' : q === 'choppy' ? 'הים צ׳ופי' : 'הים מפורק';
  return q === 'ok' ? 'כמעט לא מפריעה' : q === 'choppy' ? 'זרם ומרקם' : 'זרם חזק וים מפורק';
}
// Wetsuit: the water temperature sets the base, then wind and cold air make it feel colder (darel, 2026-12-03:
// on a day with a strong cold wind, 22-23° water still calls for a 2 mm fullsuit or a 3/2).
// Each knot above 8 takes off a quarter degree; air more than 3° colder than the water takes off another 0.3° a degree.
export function wetsuitFor(waterC, windKn, airC) {
  if (waterC == null) return { text: '', why: '' };
  const chill = Math.max(0, ((windKn ?? 0) - 8) * 0.25), cold = airC != null ? Math.max(0, (waterC - airC - 3) * 0.3) : 0;
  const e = waterC - chill - cold;
  const text = e >= 25 ? 'לייקרה' : e >= 23 ? 'טופ 2 מ״מ' : e >= 21 ? 'שורטי 2 מ״מ' : e >= 19 ? 'ארוכה 2 מ״מ או 3/2' : e >= 16 ? '4/3' : '5/4';
  const why = chill + cold >= 1 ? (chill >= cold ? `בגלל רוח של ${windKn} קשר` : `בגלל אוויר קר (${airC}°)`) : '';
  return { text, why };
}
export const wetsuit = (c) => wetsuitFor(c).text;

const hh = (h) => `${String(h).padStart(2, '0')}:00`;
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// The peak: from the window's first slot (not before sunrise) to three hours after its last (not after sunset).
// '' when the day has no window that meets the user's "good" bar; 'דומה כל היום' when every daylight hour is as good.
export const windowText = (day) => {
  if (day.windowKind === 'none' || !day.bestHours.length) return '';
  if (day.windowKind === 'allday') return 'דומה כל היום';
  const start = Math.max(day.bestHours[0] * 60, mins(day.sunrise));
  const end = Math.min((day.bestHours[day.bestHours.length - 1] + 3) * 60, mins(day.sunset));
  return rng(hm(start), hm(end));
};

// A few full sentences about the window the hero card shows (or the whole day): the waves, what the wind does to
// them, the tide, and a word when the sources disagree. The time of the window itself is on the hero card.
export function daySummary(day, P) {
  const light = day.slots.filter((s) => s.daylight);
  if (!light.length) return [];
  if (day.score === 0 || day.windowKind === 'none') return ['הים שטוח היום, אין גלים לגלישה. יום למנוחה או לשחייה.'];
  const focus = light.filter((s) => day.bestHours.includes(s.h));
  const b = focus[0];
  const out = [];
  const pAvg = focus.reduce((a, s) => a + s.period, 0) / focus.length;
  const feel = pAvg < 6 ? 'גלי רוח צפופים ורכים' : pAvg < 7 ? 'גלים רכים עם פיקים פה ושם' : pAvg < 8 ? 'גלים עם כוח שנשברים יפה' : 'סטים מסודרים עם הרבה כוח';
  const when = day.windowKind === 'allday' ? 'לאורך כל היום' : 'בחלון הטוב ביותר עבורך';
  out.push(`${when} צפויים גלים בגובה ${height(Math.min(...focus.map((s) => s.waveCm[0])), Math.max(...focus.map((s) => s.waveCm[1])), P.unit)} מכיוון ${b.swellDir}, עם פריוד של \u2066${Math.round(pAvg * 10) / 10}\u2069 שניות: ${feel}.`);

  if (b.windKn != null) {
    const later = light.find((s) => s.h > focus[focus.length - 1].h && (s.windQuality === 'choppy' || s.windQuality === 'blown'));
    let w = `הרוח ${dirName(b.windDeg)}, ${b.windKn} קשר: ${windText(b.windKn, b.windDeg, P)}`;
    if (later && day.windowKind !== 'allday') w += `. מ־${hh(later.h)} היא מתחזקת`;
    out.push(w + '.');
  }
  const sr = mins(day.sunrise) - 60, ss = mins(day.sunset);
  const low = (day.tides || []).find((t) => t.type === 'low' && mins(t.time) >= sr && mins(t.time) <= ss);
  if (low) out.push(`שפל ב־${low.time}: סביבו הגל שובר מהר יותר.`);
  if (day.conf != null && day.conf < 60) { const lo = focus.filter((s) => s.confParts).sort((x, y) => x.conf - y.conf)[0]; out.push(`אמינות נמוכה (\u2066${day.conf}%\u2069). ${lo ? confWhy(lo, lo.confParts, P) + '. ' : ''}כדאי לבדוק שוב קרוב יותר.`); }
  return out;
}

// One-liner for push alerts.
export function alertText(day, P) {
  const b = day.slots.find((s) => s.daylight && day.bestHours.includes(s.h));
  if (!b) return '';
  return `${windowText(day)} · ${height(b.waveCm[0], b.waveCm[1], P.unit)} · ${b.period} שנ׳${b.windKn != null ? ` · ${dirName(b.windDeg)} ${b.windKn} קשר` : ''}. ${reason(b, P)}`.replace(/[⁦⁩]/g, '');
}
