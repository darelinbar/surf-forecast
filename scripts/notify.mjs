// Sends a push notification (ntfy.sh, free, no sign-up) when a good day shows up in the forecast.
// One alert per day and level: a day is announced once, and again only if its score goes up.
// State lives in docs/alerts-state.json so it survives between runs.
import { readFile, writeFile } from 'node:fs/promises';
import { LABELS, DEFAULT_PREFS, scoreDays, alertText, peakWindow } from '../docs/surf.js';

const TZ = 'Asia/Jerusalem';
const SITE = process.env.SITE_URL || '';
const data = JSON.parse(await readFile(new URL('../docs/data.json', import.meta.url), 'utf8'));
const { topic, minScore } = data.alerts || {};
if (!topic) { console.log('no alerts topic configured'); process.exit(0); }
const STATE = new URL('../docs/alerts-state.json', import.meta.url);
let state = {};
try { state = JSON.parse(await readFile(STATE, 'utf8')); } catch {}

const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
const today = `${p.year}-${p.month}-${p.day}`, hourNow = +p.hour;
const HE_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const rel = (ymd) => {
  const diff = Math.round((Date.parse(ymd) - Date.parse(today)) / 864e5);
  return diff === 0 ? 'היום' : diff === 1 ? 'מחר' : `ביום ${HE_DAYS[new Date(ymd + 'T12:00:00Z').getUTCDay()]}`;
};

const sent = [];
for (const d of scoreDays(data.days, DEFAULT_PREFS)) {
  if (d.date < today) continue;
  // Only slots still ahead of us count.
  const upcoming = d.slots.filter(s => s.daylight && (d.date > today || s.h + 2 > hourNow));
  const best = Math.max(0, ...upcoming.map(s => s.score));
  if (best < minScore || (state[d.date] ?? -1) >= best) continue;
  const win = peakWindow(upcoming, DEFAULT_PREFS);
  const day = { ...d, score: best, bestHours: win.hours, windowKind: win.kind };
  const title = `${rel(d.date)}: ${LABELS[best]} בבית ינאי`;
  const body = alertText(day, DEFAULT_PREFS);
  const r = await fetch('https://ntfy.sh/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, title, message: body, priority: best >= 5 ? 5 : best >= 4 ? 4 : 3, tags: ['ocean'], ...(SITE ? { click: `${SITE}#d-${d.date}` } : {}) }),
  });
  if (!r.ok) { console.log('ntfy failed', r.status, await r.text()); continue; }
  state[d.date] = best;
  sent.push(`${d.date} ${LABELS[best]}`);
}
// Forget past days.
for (const k of Object.keys(state)) if (k < today) delete state[k];
await writeFile(STATE, JSON.stringify(state, null, 1) + '\n');
console.log('alerts sent:', sent.join(', ') || 'none');
