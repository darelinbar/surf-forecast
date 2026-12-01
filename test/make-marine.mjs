// Builds a stand-in Open-Meteo Marine fixture from the GoSurf fixture: open-sea height about 1.4x the surf height,
// with a different wobble per model so the blend and the reliability % have something to work with.
import { readFile, writeFile } from 'node:fs/promises';
const g = JSON.parse(await readFile(new URL('./raw-gosurf.json', import.meta.url)));
const out = { ecmwf: [], gfs: [] };
let i = 0;
for (const d of g.gf.days) for (const r of d.rows) {
  const [lo, hi] = (r[2].match(/(\d+)\s*-\s*(\d+)/) || [0, 0, 0]).slice(1).map(Number);
  const mid = (lo + hi) / 200, per = parseFloat(r[7]) || 6;
  for (const h of [0, 1, 2]) {
    out.ecmwf.push({ date: d.date, h: +r[0] + h, m: Math.round(mid * 1.5 * (1 + 0.12 * Math.sin(i)) * 100) / 100, period: per * 0.95 });
    out.gfs.push({ date: d.date, h: +r[0] + h, m: Math.round(mid * 1.3 * (1 + 0.25 * Math.cos(i * 1.7)) * 100) / 100, period: per * 0.8 });
  }
  i++;
}
await writeFile(new URL('./raw-marine.json', import.meta.url), JSON.stringify(out));
