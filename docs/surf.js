// Surf scoring, units and Hebrew texts for Beit Yanai. Used by the page and by the Node scripts.
// The beach faces west (about 280°): east wind blows from land to sea (offshore), west wind from sea to land (onshore).
// Thresholds from darel:
//   good:  waves 2.5 ft and up with period 7 s and up
//   prime: waves 3 ft and up, period 8 s and up, clean offshore wind (east, best with a south component)
//   offshore is fine up to about 10 knots (stronger holds the wave up and closes it out); west and side wind up to about 12 knots.

export const CM_PER_FT = 30.48;
export const ft = (cm) => cm / CM_PER_FT;
export const round1 = (x) => Math.round(x * 10) / 10;
const iso = (s) => `⁦${s}⁩`; // keep "low–high" in order inside Hebrew text
export const rng = (a, b) => (a === b ? `${a}` : iso(`${a}–${b}`));

const DIRS = ['צפונית', 'צפון־מזרחית', 'מזרחית', 'דרום־מזרחית', 'דרומית', 'דרום־מערבית', 'מערבית', 'צפון־מערבית'];
export const dirName = (deg) => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

export function windSide(deg) {
  const d = ((deg % 360) + 360) % 360;
  if (d >= 100 && d <= 160) return 'offshoreSouth'; // SE: the best
  if (d >= 55 && d < 100) return 'offshore';        // E / ENE
  if (d > 160 && d < 215) return 'sideSouth';       // S / SSW
  if (d > 325 || d < 55) return 'sideNorth';        // N
  return 'onshore';                                 // SW..NW
}

// 'glassy' | 'clean' | 'ok' | 'choppy' | 'blown'
export function windQuality(kn, deg) {
  if (kn == null) return null;
  const side = windSide(deg);
  if (kn <= 4) return 'glassy';
  if (side === 'offshore' || side === 'offshoreSouth') return kn <= 10 ? 'clean' : kn <= 14 ? 'ok' : 'choppy';
  return kn <= 7 ? 'ok' : kn <= 12 ? 'choppy' : 'blown';
}

const WIND_ADJ = { glassy: 1, clean: 1, ok: 0, choppy: -1, blown: -2 };

export function waveBase(f, period) {
  if (f < 1) return 0;
  if (f >= 3 && period >= 8) return 4;
  if (f >= 2.5 && period >= 7) return 3;
  if (f >= 1.8) return 2;
  return 1;
}

export const LABELS = ['פלאט', 'חלש', 'בינוני', 'טוב', 'טוב מאוד', 'פריים'];

// slot: { waveCm: [lo, hi], period, windKn, windDeg }
export function scoreSlot(slot) {
  const f = ft((slot.waveCm[0] + slot.waveCm[1]) / 2), fMax = ft(slot.waveCm[1]);
  const base = waveBase(f, slot.period);
  if (base === 0) return 0;
  const q = windQuality(slot.windKn, slot.windDeg);
  let s = base + (q ? WIND_ADJ[q] : 0);
  if (s >= 5 && !(base === 4 && (q === 'glassy' || q === 'clean'))) s = 4;
  // A big stormy sea without clean wind is closeouts and current, not quality surf.
  if (fMax >= 6.5 && q !== 'glassy' && q !== 'clean') s = Math.min(s, 2);
  return Math.max(1, Math.min(5, s));
}

// ---------- Units ----------
// unit: 'ft' or 'm'. Wind is always knots.
export function height(lo, hi, unit) {
  if (unit === 'm') {
    if (hi < 100) return `${rng(lo, hi)} ס״מ`;
    return `${rng(round1(lo / 100), round1(hi / 100))} מ׳`;
  }
  const r = (x) => (x < 1 ? round1(x) : Math.round(x * 2) / 2);
  return `${rng(r(ft(lo)), r(ft(hi)))} פיט`;
}
export const height1 = (cm, unit) => (unit === 'm' ? (cm < 100 ? `${Math.round(cm)} ס״מ` : `${round1(cm / 100)} מ׳`) : `${round1(ft(cm))} פיט`);
export const shortHeight = (cm, unit) => (unit === 'm' ? `${round1(cm / 100)}מ׳` : `${round1(ft(cm))}′`);

// ---------- Short explanations per slot ----------
export function periodText(p) {
  if (p == null) return '';
  if (p < 6) return 'גלי רוח קצרים וחלשים, הים מבולגן ובלי כוח';
  if (p < 7) return 'פריוד בינוני, גלים רכים ופחות מסודרים';
  if (p < 8) return 'פריוד טוב לחוף שלנו, גלים עם כוח שנשברים יפה';
  if (p < 10) return 'סוואל איכותי: סטים מסודרים עם הרבה כוח';
  return 'גראונד־סוואל ארוך: סטים חזקים עם הפסקות ארוכות ביניהם';
}

export function swellDirText(he) {
  if (!he) return '';
  if (/^מערבי/.test(he)) return 'מגיע ישר לחוף, הכיוון הכי טוב לבית ינאי';
  if (/צפון מערבי/.test(he)) return 'מגיע בזווית מצפון, עובד טוב בבית ינאי';
  if (/דרום מערבי/.test(he)) return 'מגיע בזווית מדרום, מעט פחות מסודר';
  if (/צפוני|דרומי/.test(he)) return 'זווית חדה, הרבה מהאנרגיה עוברת לאורך החוף';
  return '';
}

export function windText(kn, deg) {
  if (kn == null) return '';
  const side = windSide(deg), q = windQuality(kn, deg);
  if (q === 'glassy') return 'כמעט בלי רוח, ים זכוכית';
  if (side === 'offshoreSouth') return q === 'clean' ? 'אופשור דרום־מזרחי, הרוח הכי טובה: מחליקה את הגל ומחזיקה אותו' : 'אופשור חזק מדי, מחזיק את הגל וסוגר אותו';
  if (side === 'offshore') return q === 'clean' ? 'אופשור (מהחוף לים): מחליק את פני הגל' : 'אופשור חזק מדי, הגלים נסגרים וקשה לתפוס';
  if (side === 'onshore') return q === 'ok' ? 'רוח ים חלשה, קצת מרקם על המים' : q === 'choppy' ? 'רוח ים, הים צ׳ופי ומבולגן' : 'רוח ים חזקה, הים מפורק';
  return q === 'ok' ? 'רוח צד חלשה, כמעט לא מפריעה' : q === 'choppy' ? 'רוח צד, מוסיפה זרם ומרקם' : 'רוח צד חזקה, זרם חזק וים מפורק';
}

export function wetsuit(c) {
  if (c == null) return '';
  if (c >= 25) return 'בגד ים או לייקרה';
  if (c >= 22) return 'לייקרה או טופ 2 מ״מ';
  if (c >= 19) return 'חליפה 3/2';
  if (c >= 16) return 'חליפה 4/3';
  return 'חליפה 5/4 ונעלי ניאופרן';
}

// ---------- Day texts ----------
const hh = (h) => `${String(h).padStart(2, '0')}:00`;
const part = (h) => (h < 11 ? 'בבוקר' : h < 14 ? 'בצהריים' : h < 18 ? 'אחר הצהריים' : 'בערב');
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

// One line under the day's title.
export function headline(day, unit) {
  const light = day.slots.filter((s) => s.daylight);
  if (!light.length) return '';
  const top = light.filter((s) => s.score === day.score);
  const s = top[0];
  const when = top.length === light.length ? 'כל היום' : part(s.h);
  if (day.score === 0) return 'ים שטוח, יום למנוחה או לשחייה.';
  let t = `${LABELS[day.score]} ${when}: ${height(s.waveCm[0], s.waveCm[1], unit)}, פריוד ${s.period} שניות`;
  if (s.windKn != null) t += `, רוח ${s.windDir} ${s.windKn} קשר`;
  t += '.';
  const worse = light.find((x) => x.h > top[top.length - 1].h && x.score < day.score);
  if (worse) t += worse.windQuality === 'choppy' || worse.windQuality === 'blown' ? ` מ־${hh(worse.h)} הרוח מתחזקת והים מתקלקל.` : ` מ־${hh(worse.h)} התנאים נחלשים.`;
  return t;
}

// A few sentences that pull everything together: size, period, swell, wind over the day, tide, and how it will feel.
export function daySummary(day, unit, waterC) {
  const light = day.slots.filter((s) => s.daylight);
  if (!light.length) return [];
  const out = [];
  const focus = day.score > 0 ? light.filter((s) => day.bestHours.includes(s.h)) : light;
  const lo = Math.min(...focus.map((s) => s.waveCm[0])), hi = Math.max(...focus.map((s) => s.waveCm[1]));
  const per = focus.map((s) => s.period).filter((x) => x != null);
  const pAvg = per.length ? avg(per) : null;
  const fAvg = ft(avg(focus.map((s) => (s.waveCm[0] + s.waveCm[1]) / 2)));
  const dayHi = Math.max(...light.map((s) => s.waveCm[1]));
  const fMax = ft(dayHi);
  const dirs = [...new Set(focus.map((s) => s.swellDir).filter(Boolean))];
  const when = focus.length === light.length ? '' : `${part(focus[0].h)} `;

  // 1. The swell itself.
  if (fAvg < 1) {
    out.push(`הים כמעט שטוח (${height(lo, hi, unit)}). אם יש משהו, זה גלי חוף קטנים שמתאימים ללונג או לסופטבורד בלבד.`);
  } else {
    let s = `${when ? when.trim() + ' ' : ''}הגלים יהיו בגובה ${height(lo, hi, unit)}, עם פריוד של ${per.length ? rng(Math.min(...per), Math.max(...per)) : '?'} שניות`;
    s += dirs.length ? ` מכיוון ${dirs.join(' ו')}.` : '.';
    if (pAvg < 6) s += ' זה ים של גלי רוח: גלים צפופים, רכים ומפוצלים, הרבה קצף. קל לצאת החוצה, אבל קשה לחבר רייד ארוך.';
    else if (pAvg < 7) s += ' הגלים יגיעו עם קצת כוח, אבל עדיין לא מסודרים לגמרי. יהיו פיקים פה ושם, לא קירות ארוכים.';
    else if (pAvg < 8) s += ' זה פריוד טוב לבית ינאי: הגלים יגיעו בסטים, יתרוממו יפה על הסנדבר ויישברו עם כוח.';
    else s += ' זה סוואל איכותי עם הרבה אנרגיה: סטים מסודרים עם הפסקות ביניהם, גלים שמתרוממים מהר ונשברים חזק. בסטים הפדלינג החוצה יהיה עבודה.';
    const later = light.filter((x) => x.h > focus[focus.length - 1].h);
    const laterHi = later.length ? Math.max(...later.map((x) => x.waveCm[1])) : 0;
    if (laterHi > hi * 1.3) s += ` בהמשך היום הים גדל עד ${height1(laterHi, unit)}.`;
    else if (later.length && laterHi < hi * 0.7) s += ' בהמשך היום הים נחלש.';
    if (fMax >= 6.5) s += ' בשיא זה ים כבד עם זרם צד חזק, מתאים למנוסים בלבד.';
    out.push(s);
  }

  // 2. Wind across the day and what it does to the wave.
  const w = light.filter((s) => s.windKn != null);
  if (w.length) {
    const first = w.find((s) => focus.includes(s)) || w[0], last = w[w.length - 1];
    let s = `${part(first.h)} הרוח ${first.windDir} ${first.windKn} קשר (משבים ${first.gustKn})`;
    if (last !== first && (Math.abs(last.windKn - first.windKn) >= 4 || windSide(last.windDeg) !== windSide(first.windDeg))) {
      s += `, ו${part(last.h)} היא ${last.windKn > first.windKn + 3 ? 'מתחזקת ל' : last.windKn < first.windKn - 3 ? 'נחלשת ל' : 'עוברת ל'}${last.windDir} ${last.windKn} קשר.`;
    } else s += ', ונשארת דומה לאורך היום.';
    out.push(s);
    const q = first.windQuality, side = windSide(first.windDeg);
    if (q === 'glassy') out.push('בלי רוח, פני המים יהיו חלקים כמו זכוכית: הגל ישמור על צורה נקייה ויהיה קל לקרוא אותו.');
    else if ((side === 'offshore' || side === 'offshoreSouth') && q === 'clean') out.push('האופשור מחליק את פני הגל ומחזיק את השפה שלו: קירות נקיים, שבירה מאוחרת וחדה יותר, ותרסיס יפה מאחורי הגל.' + (side === 'offshoreSouth' ? ' הרכיב הדרומי הוא בדיוק מה שאוהבים בבית ינאי.' : ''));
    else if (side === 'offshore' || side === 'offshoreSouth') out.push('האופשור חזק מדי: הוא מחזיק את הגל, שמתרומם מאוחר ונסגר בבת אחת. יהיה קשה להיכנס לגלים, והתרסיס יסנוור בטייק־אוף.');
    else if (q === 'ok') out.push('הרוח חלשה מספיק כדי שהים יישאר גליש, עם קצת מרקם על המים.');
    else out.push(side === 'onshore' ? 'רוח מהים מפרקת את הגל: הוא יישבר מוקדם ורך יותר, עם קצף וחתכים על הפנים, והליין־אפ יהיה מבולגן.' : 'רוח הצד תיצור זרם לאורך החוף ומרקם על פני הגל. תצטרכו לחתור כל הזמן כדי להישאר במקום.');
  } else out.push('אין עדיין תחזית רוח מ־Windguru ליום הזה.');

  // 3. Secondary swell.
  const sw2 = light.map((s) => s.swell2).filter(Boolean);
  if (sw2.length) {
    const s2 = sw2[0];
    out.push(`יש גם סוואל משני ${s2.dir} (${height1(s2.cm, unit)}, ${s2.period} שניות). ${s2.period > (pAvg || 0) ? 'הוא ארוך יותר מהסוואל הראשי ויכול להוסיף סטים חזקים מדי פעם.' : 'הוא מתערבב עם הסוואל הראשי ויכול ליצור פיקים מפוזרים וים קצת מבולבל.'}`);
  }

  // 4. Tide near the best hours.
  const sr = mins(day.sunrise) - 60, ss = mins(day.sunset);
  const dayTides = (day.tides || []).filter((t) => mins(t.time) >= sr && mins(t.time) <= ss);
  if (dayTides.length) {
    const txt = dayTides.map((t) => `${t.type === 'low' ? 'שפל' : 'גאות'} ב־${t.time}`).join(', ');
    const low = dayTides.find((t) => t.type === 'low');
    out.push(`${txt}. ההפרש בים התיכון קטן (כ־20 ס״מ), אבל ${low ? `סביב השפל הגל נוטה להישבר מהר וחלול יותר, ובגאות הוא רך יותר` : 'בגאות הגל נוטה להיות קצת רך יותר'}.`);
  }

  // 5. Model agreement.
  const bestSlots = light.filter((s) => day.bestHours.includes(s.h));
  if (bestSlots.some((s) => s.modelsAgree === false)) out.push('שימו לב: WG ו־GFS לא מסכימים על הרוח בשעות הטובות, אז כדאי לבדוק שוב קרוב יותר ליום.');

  // 6. Bottom line.
  if (day.score >= 2) {
    const b = bestSlots[0];
    const board = fAvg < 2 ? 'לונג או פיש' : fAvg < 4 ? 'שורטבורד או פיש' : 'שורטבורד עם קצת יותר נפח';
    out.push(`השורה התחתונה: ${LABELS[day.score]}. הזמן ללכת הוא ${rng(hh(b.h), hh(Math.min(bestSlots[bestSlots.length - 1].h + 3, 24)))}, עם ${board}${waterC != null ? ` ו${wetsuit(waterC)}` : ''}.`);
  } else if (day.score === 1) out.push('השורה התחתונה: חלש. אם מתחשק לגלוש, לונג או סופטבורד, בלי ציפיות.');
  else out.push('השורה התחתונה: לא יום גלישה.');
  return out;
}
