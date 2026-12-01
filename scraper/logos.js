// Company logos for the app, saved during the scrape so the page never loads third-party images.
// A job can carry `logoUrl` (a feed gave one) or `logoSite` (company homepage: we read its icon link).
// Files live in data/logos/<hash>.<ext>; index.json remembers what each key resolved to, failures are
// retried after a week, and files no current job uses are deleted.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import * as cheerio from 'cheerio';
import { sleep } from './http.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const MAX_BYTES = 80 * 1024;
const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg',
  'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico' };
const RETRY_DAYS = 7;

const keyOf = (j) => (j.logoUrl ? `url:${j.logoUrl}` : j.logoSite ? `site:${j.logoSite}` : null);
const fileName = (key, ext) => `${crypto.createHash('sha1').update(key).digest('hex').slice(0, 16)}.${ext}`;

async function fetchImage(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'image/*' }, signal: AbortSignal.timeout(10000), redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status}`);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES[type]) throw new Error(`not an image: ${type}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > MAX_BYTES) throw new Error(`size ${buf.length}`);
  return { buf, ext: TYPES[type] };
}

// Homepage → best icon: apple-touch-icon (big, square) > largest <link rel=icon> > /favicon.ico
export function pickIcon(html, base) {
  const $ = cheerio.load(html);
  const links = $('link[rel][href]').map((_, el) => ({ rel: $(el).attr('rel').toLowerCase(), href: $(el).attr('href'), sizes: $(el).attr('sizes') || '' })).get();
  const size = (l) => Math.max(0, ...l.sizes.split(/\s+/).map((s) => parseInt(s, 10) || 0));
  const apple = links.filter((l) => l.rel.includes('apple-touch-icon')).sort((a, b) => size(b) - size(a))[0];
  const icon = links.filter((l) => /(^|\s)icon(\s|$)/.test(l.rel)).sort((a, b) => size(b) - size(a) || /svg/.test(b.href) - /svg/.test(a.href))[0];
  return new URL((apple || icon)?.href || '/favicon.ico', base).href;
}

async function resolve(key) {
  if (key.startsWith('url:')) return fetchImage(key.slice(4));
  const site = key.slice(5);
  const home = `https://${site.replace(/^https?:\/\//, '')}/`;
  const res = await fetch(home, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
  return fetchImage(pickIcon(res.ok ? await res.text() : '', res.url || home));
}

export async function addLogos(jobs, { dataDir = 'data', max = 25, delay = 300, now = Date.now() } = {}) {
  const dir = path.join(dataDir, 'logos');
  const indexFile = path.join(dir, 'index.json');
  let index = {};
  try { index = JSON.parse(fs.readFileSync(indexFile, 'utf8')); } catch {}
  fs.mkdirSync(dir, { recursive: true });

  let fetched = 0;
  const keys = [...new Set(jobs.map(keyOf).filter(Boolean))];
  for (const key of keys) {
    const known = index[key];
    const stale = known?.failed && now - new Date(known.at) > RETRY_DAYS * 864e5;
    const missing = known?.file && !fs.existsSync(path.join(dir, known.file));
    if (known && !stale && !missing) continue;
    if (fetched >= max) break;
    if (fetched++) await sleep(delay);
    try {
      const { buf, ext } = await resolve(key);
      const file = fileName(key, ext);
      fs.writeFileSync(path.join(dir, file), buf);
      index[key] = { file, at: new Date(now).toISOString() };
    } catch (e) {
      index[key] = { failed: String(e.message).slice(0, 80), at: new Date(now).toISOString() };
    }
  }

  // forget keys no job uses any more, and delete their files
  const live = new Set(keys);
  for (const k of Object.keys(index)) if (!live.has(k)) delete index[k];
  const used = new Set(Object.values(index).map((v) => v.file).filter(Boolean));
  for (const f of fs.readdirSync(dir)) if (f !== 'index.json' && !used.has(f)) fs.rmSync(path.join(dir, f));
  fs.writeFileSync(indexFile, JSON.stringify(index));
  console.log(`logos: ${used.size} saved, ${fetched} fetched this run`);

  // logoUrl / logoSite stay on the job: next run it may be carried over from jobs.json and must find its file again
  return jobs.map(({ logo, ...j }) => {
    const hit = index[keyOf(j)];
    return hit?.file ? { ...j, logo: `logos/${hit.file}` } : j;
  });
}
