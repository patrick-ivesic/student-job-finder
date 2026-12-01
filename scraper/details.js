// Job details for the app's expandable rows: a short summary, pay and job type.
// Most list feeds don't include them, so each kept job's own page is fetched ONCE and the result cached
// (data/details.json). Pages are read via schema.org JobPosting JSON-LD (studentski-poslovi, TalentLyft, …),
// falling back to the page's meta description.
import fs from 'fs';
import path from 'path';
import * as cheerio from 'cheerio';
import { get, sleep } from './http.js';

const decode = (s = '') => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&scaron;/g, 'š').replace(/&Scaron;/g, 'Š').replace(/&nbsp;/g, ' ')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&amp;/g, '&');
const text = (html = '') => decode(decode(html)).replace(/<(br|\/p|\/li|\/div|\/h\d)\s*\/?>/gi, '. ').replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').replace(/([:;,!?])\./g, '$1').replace(/(\.\s*){2,}/g, '. ').trim();
// Meta descriptions that say nothing about the job itself
const BOILERPLATE = /^(job application for|learn more about applying for|apply (now )?for)/i;

// First sentences up to ~max chars, never cut mid-word.
export function summarize(s, max = 280) {
  const t = text(s);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > max * 0.4 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

const TYPES = { FULL_TIME: 'Full-time', PART_TIME: 'Part-time', INTERN: 'Internship', TEMPORARY: 'Temporary',
  CONTRACTOR: 'Contract', PER_DIEM: 'Per day', VOLUNTEER: 'Volunteer', OTHER: '' };
const UNITS = { HOUR: '/h', DAY: '/day', WEEK: '/week', MONTH: '/month', YEAR: '/year' };
const money = (n) => (Number.isInteger(+n) ? String(+n) : (+n).toFixed(2));

function pay(baseSalary) {
  if (!baseSalary || typeof baseSalary !== 'object') return undefined;
  const v = baseSalary.value ?? {};
  const cur = baseSalary.currency === 'EUR' || !baseSalary.currency ? '€' : ` ${baseSalary.currency}`;
  const [lo, hi] = typeof v === 'object' ? [v.minValue ?? v.value, v.maxValue] : [v];
  if (lo == null || Number.isNaN(+lo)) return undefined;
  const amount = hi && +hi !== +lo ? `${money(lo)}–${money(hi)}` : money(lo);
  return `${amount} ${cur.trim()}${UNITS[v.unitText] || ''}`;
}

function findPosting(node) {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) return node.map(findPosting).find(Boolean);
  if (node['@type'] === 'JobPosting' || (Array.isArray(node['@type']) && node['@type'].includes('JobPosting'))) return node;
  return findPosting(node['@graph']);
}

// html of a job page → { summary, pay, type } (fields may be missing)
export function parseDetails(html) {
  const $ = cheerio.load(html);
  let posting;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (posting) return;
    try { posting = findPosting(JSON.parse($(el).text())); } catch {}
  });
  const out = {};
  if (posting) {
    if (posting.description) out.summary = summarize(posting.description);
    const types = [].concat(posting.employmentType || []).map((t) => TYPES[String(t).toUpperCase()] ?? t).filter(Boolean);
    if (types.length) out.type = [...new Set(types)].join(', ');
    out.pay = pay(posting.baseSalary);
  }
  if (!out.summary) {
    const meta = $('meta[property="og:description"]').attr('content') || $('meta[name="description"]').attr('content') || '';
    if (meta && !BOILERPLATE.test(meta.trim())) out.summary = summarize(meta);
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}

// Feed already gave a description (Greenhouse, Lever, LinkedIn verdicts, …) → no fetch needed.
const needsFetch = (j) => !j.description && j.source !== 'manual' && /^https?:/.test(j.url) && !/google\.com\/search/.test(j.url);

// Adds summary / pay / jobType to jobs. Fetches at most `max` uncached pages per run, sequentially, `delay` ms apart.
export async function addDetails(jobs, { dataDir = 'data', max = 15, delay = 1000, now = Date.now() } = {}) {
  const file = path.join(dataDir, 'details.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const live = new Set(jobs.map((j) => j.id));
  for (const [id, v] of Object.entries(cache)) if (!live.has(id) && now - new Date(v.at) > 30 * 864e5) delete cache[id];

  let fetched = 0;
  for (const j of jobs) {
    if (cache[j.id] || !needsFetch(j) || fetched >= max) continue;
    if (fetched++) await sleep(delay);
    try { cache[j.id] = { at: new Date(now).toISOString(), ...parseDetails(await get(j.url, { timeout: 15000 })) }; }
    catch { /* not cached → retried next run */ }
  }
  if (fetched) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cache));
  }
  const pending = jobs.filter((j) => !cache[j.id] && needsFetch(j)).length;
  console.log(`details: fetched ${fetched} job pages${pending ? `, ${pending} left for later runs` : ''}`);

  return jobs.map((j) => {
    if (j.source === 'manual') return j;                 // pasted posts stay private: no summary from their text
    const d = cache[j.id] || {};
    const summary = d.summary || (j.description ? summarize(j.description) : undefined);
    return { ...j, ...(summary && { summary }), ...(d.pay && !j.salary && { salary: d.pay }), ...(d.type && { jobType: d.type }) };
  });
}
