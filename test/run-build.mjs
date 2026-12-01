import { readFile, writeFile } from 'node:fs/promises';
import { build } from '../scripts/build.mjs';
import { headline, daySummary } from '../docs/surf.js';
const g = JSON.parse(await readFile(new URL('./raw-gosurf.json', import.meta.url)));
const w = JSON.parse(await readFile(new URL('./raw-windguru.json', import.meta.url)));
const data = build({ gosurf: g.gf, tides: g.td, waterC: g.gf.now.waterC, windguru: w, todayYMD: '2026-12-01', generatedAt: '2026-12-01T15:55:00Z' });
data.alerts = JSON.parse(await readFile(new URL('../config.json', import.meta.url))).alerts;
await writeFile(new URL('../docs/data.json', import.meta.url), JSON.stringify(data, null, 1));
const unit = process.argv[2] || 'ft';
for (const d of data.days.slice(1, 3)) { console.log('\n##', d.date, d.score, headline(d, unit)); daySummary(d, unit, data.waterC).forEach(x => console.log(' -', x)); }
