// Decides whether this wake-up should fetch. GitHub starts scheduled runs late or drops them, so the workflow
// knocks often and this script fetches only when an update slot (Israel time) has passed since the last fetch,
// or retries after 30 minutes when a source failed last time. Prints "run=yes|no" for $GITHUB_OUTPUT.
import { readFile } from 'node:fs/promises';

const SLOTS = ['05:00', '08:00', '11:00', '14:00', '17:00', '20:00', '23:00'];
const RETRY_MIN = 30;
const parts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
const stamp = (d) => { const p = parts(d); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };

const now = new Date(), nowS = stamp(now);
let data = null, last = '0000-00-00 00:00', lastMs = 0;
try { data = JSON.parse(await readFile(new URL('../docs/data.json', import.meta.url), 'utf8')); lastMs = Date.parse(data.generatedAt); last = stamp(new Date(lastMs)); } catch {}
const passed = SLOTS.filter(s => s <= nowS.slice(11));
const slot = passed.length ? `${nowS.slice(0, 10)} ${passed[passed.length - 1]}` : null;
const missed = slot !== null && last < slot;
const partial = data && (!data.sources?.gosurf || !data.sources?.windguru) && (now - lastMs) / 60000 >= RETRY_MIN;
const due = !data || missed || partial;
console.error(`Israel time ${nowS}, last fetch ${last}, latest slot ${slot ?? 'none'} -> ${due ? 'fetch' : 'skip'}`);
console.log(`run=${due ? 'yes' : 'no'}`);
