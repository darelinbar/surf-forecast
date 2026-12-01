// In-page extractors. Each runs inside the browser via page.evaluate, so they must be self-contained.

// GoSurf forecast page: one block per day, 8 rows (every 3 hours).
export function gosurfForecast() {
  const days = [];
  for (const hd of document.querySelectorAll('h2')) {
    const m = hd.textContent.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (!m) continue;
    let box = hd;
    for (let i = 0; i < 8 && box && !box.querySelector('tr.chart_tr'); i++) box = box.parentElement;
    if (!box || !box.querySelector('tr.chart_tr')) continue;
    const rows = [...box.querySelectorAll('tr.chart_tr')].map(tr => {
      const c = [...tr.children].filter(td => td.tagName === 'TD').map(td => td.innerText.replace(/\s+/g, ' ').trim());
      return c;
    });
    const texts = [...box.querySelectorAll('div,p')].map(x => x.innerText || '').filter(t => t.startsWith('תחזית גלים ומצב הים'));
    texts.sort((a, b) => a.length - b.length);
    days.push({ date: `${m[3]}-${m[2]}-${m[1]}`, rows, summary: texts[0] || '' });
  }
  const now = {};
  for (const td of document.querySelectorAll('td')) {
    const t = td.innerText.replace(/\s+/g, ' ').trim();
    let mm;
    if ((mm = t.match(/^מים ([\d.]+)°/))) now.waterC = +mm[1];
    if ((mm = t.match(/^דגל בחוף (דגל \S+)/))) now.flag = mm[1];
  }
  return { days, now };
}

// GoSurf tides page: per day, list of [type, time, cm].
export function gosurfTides() {
  const text = document.body.innerText;
  const out = {};
  const parts = text.split(/\n(?=[^\n]*\d{2}\/\d{2}\/\d{4}\s*\n)/);
  for (const part of parts) {
    const m = part.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (!m) continue;
    const ev = [...part.matchAll(/(גאות|שפל)\s*\n\s*(\d{2}:\d{2})\s*\n\s*(\d+)\s*ס״מ/g)].map(x => ({ type: x[1] === 'גאות' ? 'high' : 'low', time: x[2], cm: +x[3] }));
    if (ev.length) out[`${m[3]}-${m[2]}-${m[1]}`] = ev;
  }
  return out;
}

// GoSurf water temperature page: today's value for a beach.
export function gosurfWaterTemp(beach) {
  const m = document.body.innerText.match(new RegExp(beach + '\\s+([\\d.]+)°'));
  return m ? +m[1] : null;
}

// Windguru spot page: every model table, keyed by model name ("WG", "GFS 13 km", "GFS-Wave 16 km", ...).
export function windguruTables() {
  const res = {};
  document.querySelectorAll('[id^=div_wgfcst]').forEach(box => {
    const t = box.querySelector('table.tabulka');
    if (!t) return;
    const name = box.innerText.trim().split(/\s{2,}|\n/)[0].trim();
    const rows = {};
    for (const r of t.rows) {
      const id = (r.id.match(/_\d+_\d+_(.+)$/) || [])[1];
      if (!id) continue;
      rows[id] = [...r.cells].map(c => {
        const s = c.querySelector('span[title]');
        const dm = s && s.getAttribute('title').match(/\((\d+)°\)/);
        return dm ? +dm[1] : c.textContent.trim();
      });
    }
    // The first cell of each row is a label (or "Updated"), the date row tells us how many leading cells to skip.
    res[name] = rows;
  });
  return res;
}

// The Windguru station page shows the latest reading as text: "ESE 102°", "9.3 knots", "max: 11.9", plus the time.
// The time's format follows the browser locale, so it is optional (the caller then uses the run time).
export function windguruStation() {
  const t = document.body.innerText;
  const m = t.match(/(\d{1,3})°\s+([\d.]+)\s*knots\s+max:\s*([\d.]+)/);
  if (!m) return null;
  const a = t.match(/(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2}):\d{2}/);
  const b = !a && t.match(/(\d{1,2})\.(\d{1,2})\.(\d{4}),? (\d{2}:\d{2}):\d{2}/);
  const p2 = (x) => String(x).padStart(2, '0');
  const time = a ? `${a[1]}-${a[2]}-${a[3]}T${a[4]}` : b ? `${b[3]}-${p2(b[2])}-${p2(b[1])}T${b[4]}` : null;
  return { t: time, kn: +m[2], gust: +m[3], deg: +m[1] };
}
