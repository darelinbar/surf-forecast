// Scrapes GoSurf (waves, tides, water temperature) and Windguru (wind: WG + GFS, secondary swell: GFS-Wave)
// for Beit Yanai, then writes docs/data.json. Open-Meteo is a labelled backup for wind if Windguru fails.
import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { gosurfForecast, gosurfTides, gosurfWaterTemp, windguruTables, windguruStation } from './extract.mjs';
import { build, windguruPoints } from './build.mjs';
import { emptyHistory, addIssue, addObs, skill, weightsFrom, biasFrom } from './verify.mjs';
import { MODEL_WEIGHTS } from '../docs/surf.js';

const TZ = 'Asia/Jerusalem';
const LAT = 32.39, LON = 34.86;
// For the Open-Meteo wind models, a point just off the beach: at 34.86 ICON-EU picks a land cell 5 km inland,
// where friction cuts the wind (it read 7 knots while the Hadera station measured 13-14).
const WIND_LON = 34.78;
const URLS = {
  forecast: 'https://www.gosurf.co.il/forecast/beit-yanai',
  tides: 'https://www.gosurf.co.il/tides',
  temp: 'https://www.gosurf.co.il/temperature',
  windguruWaves: 'https://www.windguru.cz/771', // Beit Yannai, for the GFS-Wave table
  station: 'https://www.windguru.cz/station/3377', // Hadera Port (IMS), the nearest live wind station
  windguru: 'https://www.windguru.cz/895899', // Beit Yanai, Asa Bro club (WG, GFS, IFS and ICON-WG 1 km)
};
const OUT = new URL('../docs/data.json', import.meta.url);
const VERIFY = new URL('../docs/verify.json', import.meta.url);
const log = (...a) => console.log(new Date().toISOString(), ...a);
const todayYMD = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

async function withRetry(name, fn, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try { const r = await fn(); log(name, 'ok'); return r; }
    catch (e) { log(`${name} attempt ${i} failed:`, e.message); if (i < tries) await new Promise(r => setTimeout(r, 15000 * i)); }
  }
  return null;
}

// Extra wind models, every run: ICON-EU (DWD, 7 km), ARPEGE Europe (Météo-France) and UKMO 10 km.
const OM_WIND = { iconEu: 'icon_eu', arpege: 'arpege_europe', ukmo: 'ukmo_global_deterministic_10km' };
async function openMeteoWindModels() {
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${WIND_LON}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m&models=${Object.values(OM_WIND).join(',')}&wind_speed_unit=kn&timezone=${TZ}&forecast_days=8`);
  const w = await r.json();
  if (!w.hourly?.time) throw new Error('no hourly data: ' + JSON.stringify(w).slice(0, 200));
  const out = {};
  for (const [k, m] of Object.entries(OM_WIND)) {
    const S = w.hourly[`wind_speed_10m_${m}`], D = w.hourly[`wind_direction_10m_${m}`], G = w.hourly[`wind_gusts_10m_${m}`];
    if (!S) continue;
    out[k] = w.hourly.time.map((t, i) => ({ date: t.slice(0, 10), h: +t.slice(11, 13), t: Date.parse(t + ':00Z'), kn: S[i] == null ? null : Math.round(S[i]), gust: G?.[i] == null ? null : Math.round(G[i]), deg: D?.[i] })).filter((p) => p.kn != null);
  }
  return out;
}

async function openMeteoWind() {
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kn&timezone=${TZ}&forecast_days=8`);
  const w = await r.json();
  return w.hourly.time.map((t, i) => ({
    date: t.slice(0, 10), h: +t.slice(11, 13), t: Date.parse(t + ':00Z'),
    kn: Math.round(w.hourly.wind_speed_10m[i]), gust: Math.round(w.hourly.wind_gusts_10m[i]), deg: Math.round(w.hourly.wind_direction_10m[i]),
  }));
}

// Open wave models for a second and third opinion on the waves (free, no key).
const MARINE = { ecmwf: 'ecmwf_wam025', gfs: 'ncep_gfswave025' };
async function openMeteoMarine() {
  const r = await fetch(`https://marine-api.open-meteo.com/v1/marine?latitude=${LAT}&longitude=${LON}&hourly=wave_height,wave_period,wave_peak_period&models=${Object.values(MARINE).join(',')}&timezone=${TZ}&forecast_days=8`);
  const w = await r.json();
  if (!w.hourly?.time) throw new Error('no hourly data: ' + JSON.stringify(w).slice(0, 200));
  const out = {};
  for (const [k, m] of Object.entries(MARINE)) {
    const H = w.hourly[`wave_height_${m}`], PP = w.hourly[`wave_peak_period_${m}`], PM = w.hourly[`wave_period_${m}`];
    if (!H) continue;
    out[k] = w.hourly.time.map((t, i) => ({ date: t.slice(0, 10), h: +t.slice(11, 13), m: H[i], period: PP?.[i] ?? PM?.[i] ?? null })).filter((p) => p.m != null);
  }
  return out;
}

async function main() {
  const browser = await chromium.launch();
  // Windguru prints hours in the browser's time zone, and GitHub runs on UTC, so pin Israel time.
  const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', locale: 'he-IL', timezoneId: TZ });
  const page = await ctx.newPage();
  const open = async (url, wait) => { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }); await page.locator(wait).first().waitFor({ timeout: 30000 }); };

  const gosurf = await withRetry('GoSurf forecast', async () => {
    await open(URLS.forecast, 'tr.chart_tr');
    const g = await page.evaluate(gosurfForecast);
    if (g.days.length < 3) throw new Error('too few days: ' + g.days.length);
    return g;
  });
  const tides = await withRetry('GoSurf tides', async () => { await open(URLS.tides, 'text=גאות'); return page.evaluate(gosurfTides); });
  let waterC = gosurf?.now?.waterC ?? null;
  if (waterC == null) waterC = await withRetry('GoSurf water temp', async () => { await open(URLS.temp, 'text=בית ינאי'); return page.evaluate(gosurfWaterTemp, 'בית ינאי'); });
  const windguru = await withRetry('Windguru', async () => {
    await open(URLS.windguru, 'table.tabulka');
    // The lower model tables (ICON) can load only once scrolled into view.
    for (let y = 1; y <= 4; y++) { await page.evaluate((f) => window.scrollTo(0, document.body.scrollHeight * f), y / 4); await page.waitForTimeout(700); }
    await page.waitForFunction(() => document.querySelectorAll('table.tabulka').length >= 4, null, { timeout: 30000 }).catch(() => {});
    const t = await page.evaluate(windguruTables);
    if (!t.WG?.WINDSPD) throw new Error('WG table missing; got ' + Object.keys(t).join(', '));
    return t;
  });
  // The Asa Bro spot has no wave model table, so the secondary swell still comes from the older Beit Yannai spot.
  if (windguru && !Object.keys(windguru).some((k) => /^GFS-Wave/.test(k))) {
    const wave = await withRetry('Windguru waves', async () => {
      await open(URLS.windguruWaves, 'table.tabulka');
      await page.waitForFunction(() => document.querySelectorAll('table.tabulka').length >= 3, null, { timeout: 20000 }).catch(() => {});
      const t = await page.evaluate(windguruTables);
      const k = Object.keys(t).find((n) => /^GFS-Wave/.test(n));
      if (!k) throw new Error('GFS-Wave table missing');
      return { [k]: t[k] };
    });
    if (wave) Object.assign(windguru, wave);
  }
  const station = await withRetry('Hadera station', async () => {
    await page.goto(URLS.station, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => /\d°\s+[\d.]+\s*knots\s+max:\s*\d/.test(document.body.innerText), null, { timeout: 40000 });
    const s = await page.evaluate(windguruStation);
    if (!s) throw new Error('no reading on the station page: ' + JSON.stringify((await page.evaluate(() => document.body.innerText)).match(/.{0,60}knots\s+max.{0,20}/s)?.[0]));
    return s;
  }, 2);
  await browser.close();
  const omWind = windguru ? null : await withRetry('Open-Meteo', openMeteoWind);
  const marine = await withRetry('Open-Meteo Marine', openMeteoMarine);
  const extraWind = await withRetry('Open-Meteo wind models', openMeteoWindModels);

  let previous = null;
  try { previous = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
  if (!gosurf && !previous) throw new Error('GoSurf failed and there is no earlier data');

  // Forecast-vs-station history, and the model weights it earns.
  let hist = emptyHistory();
  try { hist = JSON.parse(await readFile(VERIFY, 'utf8')); } catch {}
  const nowLocal = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date()).replace(' ', 'T');
  if (station && !station.t) station.t = nowLocal;
  if (station && Math.abs(Date.parse(station.t + ':00Z') - Date.parse(nowLocal + ':00Z')) < 2 * 3600e3) log('station', JSON.stringify(addObs(hist, station)));
  if (windguru) {
    const key = (re) => Object.keys(windguru).find((k) => re.test(k));
    const pts = {};
    for (const [k, re] of [['wg', /^WG/], ['gfs', /^GFS \d/], ['ifs', /^IFS/], ['icon', /^ICON/]]) if (key(re)) pts[k] = windguruPoints(windguru[key(re)], todayYMD);
    Object.assign(pts, extraWind || {});
    addIssue(hist, nowLocal, pts);
  }
  const sk = skill(hist);
  const windWeights = weightsFrom(sk, MODEL_WEIGHTS);
  const windBias = biasFrom(sk);
  await writeFile(VERIFY, JSON.stringify(hist));

  let data;
  if (gosurf) {
    data = build({ gosurf, tides, waterC, windguru, openMeteo: omWind ? { wind: omWind } : null, marine, extraWind, windWeights, windBias, todayYMD, generatedAt: new Date().toISOString() });
  } else {
    // Keep the last good forecast, but say so on the page.
    data = { ...previous, sources: { ...previous.sources, gosurf: false } };
  }
  data.verify = { station: hist.station, obs: hist.obs.length, skill: sk, weights: windWeights, bias: windBias };
  data.alerts = JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8')).alerts;
  await writeFile(OUT, JSON.stringify(data, null, 1));
  log('wrote data.json', JSON.stringify(data.sources));
  if (!gosurf || !windguru) process.exitCode = 1;
}

main().catch(e => { console.error(e); process.exit(1); });
