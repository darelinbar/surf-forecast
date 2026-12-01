import { readFile, writeFile } from 'node:fs/promises';
import { build } from '../scripts/build.mjs';
import { daySummary, scoreDays, prefsFor, LEVELS } from '../docs/surf.js';
const g = JSON.parse(await readFile(new URL('./raw-gosurf.json', import.meta.url)));
const w = JSON.parse(await readFile(new URL('./raw-windguru.json', import.meta.url)));
const marine = JSON.parse(await readFile(new URL('./raw-marine.json', import.meta.url)));
const data = build({ gosurf: g.gf, tides: g.td, waterC: g.gf.now.waterC, windguru: w, marine, todayYMD: '2026-12-01', generatedAt: '2026-12-01T15:55:00Z' });
data.alerts = JSON.parse(await readFile(new URL('../config.json', import.meta.url))).alerts;
await writeFile(new URL('../docs/data.json', import.meta.url), JSON.stringify(data, null, 1));
const unit = process.argv[2] || 'ft';
for (const lv of Object.keys(LEVELS)) { const P = prefsFor({ ...LEVELS[lv], level: lv, unit }); console.log('\n#', lv); for (const d of scoreDays(data.days, P)) console.log(d.date, d.score, '|', daySummary(d, P).join(' ')); }
