import * as cheerio from 'cheerio';
import fs from 'fs';
import path from 'path';
import { get, clean, sleep } from '../http.js';
import { classify } from '../classify.js';

const hrDate = (s) => {
  const m = s?.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])).toISOString() : undefined;
};
const noEmoji = (s) => clean(s.replace(/[\p{Extended_Pictographic}\u{FE0F}]/gu, ''));

// studentski-poslovi.hr — student-only board; Osijek + work-from-home listings
export async function studentskiPoslovi({ delay = 800 } = {}) {
  const jobs = [];
  for (const path of ['poslovi/osijek', 'poslovi/zupanija/osjecko-baranjska', 'poslovi/rad-od-kuce']) {
    for (let page = 1; page <= 3; page++) {
      const $ = cheerio.load(await get(`https://studentski-poslovi.hr/${path}?page=${page}`));
      const cards = $('[data-job-impression]');
      if (!cards.length) break;
      cards.each((_, el) => {
        const c = $(el);
        const id = c.attr('data-job-impression');
        const loc = clean(c.find('.uil-map-marker').parent().text());
        jobs.push({
          id: `sp-${id}`,
          title: noEmoji(c.find('h5').first().text()),
          company: clean(c.find('span.font-medium').first().text()),
          location: path.includes('rad-od-kuce') ? `Rad od kuće${loc ? ', ' + loc : ''}` : loc,
          remote: path.includes('rad-od-kuce'),
          url: c.find('a[href*="/posao/"]').attr('href'),
          salary: clean(c.find('.uil-money-bill').parent().text()) || undefined,
          posted: hrDate(c.find('h5').next('span').text()),
          source: 'studentski-poslovi.hr',
          market: 'hr',
          studentSource: true,
        });
      });
      if (cards.length < 10) break;
      await sleep(delay);
    }
  }
  return jobs;
}

// posao.hr — general Croatian board. Uses the Osječko-baranjska county listing (robots.txt allows /zupanije/,
// not the /poslovi/<filter>/ search), which also includes ads open in all of Croatia (chains hiring students
// at "više lokacija"); those are flagged `nationwide`. Two card layouts: featured (div.intro) and plain rows.
// It's not a student board, so the classifier keeps only student / entry-level / part-time posts.
const NATIONWIDE = /vi[sš]e lokacija|cijela hrvatska|^hrvatska$|^croatia$|cijeloj hrvatskoj/i;
export async function posaoHr({ delay = 1000, maxPages = 12 } = {}) {
  const base = 'https://www.posao.hr/zupanije/osjecko-baranjska/';
  const jobs = new Map();
  for (let page = 1; page <= maxPages; page++) {
    if (page > 1) await sleep(delay);
    const $ = cheerio.load(await get(page === 1 ? base : `${base}stranica/${page}`));
    const before = jobs.size;
    const add = (a, title, company, location, logo) => {
      const href = $(a).attr('href') || '';
      const id = href.match(/\/oglasi\/[^/]+\/(\d+)/)?.[1];
      if (!id || !title || jobs.has(`ph-${id}`)) return;
      const loc = location.replace(/\.{3}$|…$/, '').trim();
      jobs.set(`ph-${id}`, { id: `ph-${id}`, title, company, location: loc, remote: /rad od ku[cć]e|work at home|remote/i.test(loc),
        ...(NATIONWIDE.test(loc) && { nationwide: true }), url: new URL(href, base).href, source: 'posao.hr', market: 'hr',
        ...(logo && { logoUrl: new URL(logo, base).href }) });
    };
    $('div.intro a[href*="/oglasi/"]').each((_, a) => add(a, clean($(a).find('strong').text()),
      $(a).closest('.group').find('.logo img').attr('alt') || '', clean($(a).find('.location_system').not('.date_system').text()),
      $(a).closest('.group').find('.logo img').attr('src')));
    $('a[href*="/oglasi/"]').has('.search_grid').each((_, a) => add(a, clean($(a).find('.title').text()),
      clean($(a).find('.employer').text()), clean($(a).find('.location').text()), $(a).find('.company img').attr('src')));
    if (jobs.size === before) break;                     // past the last page (featured cards repeat on every page)
  }
  return [...jobs.values()];
}

// LinkedIn public (guest) job search — no login.
// LinkedIn rate-limits shared CI IPs hard → run at most every 2 h, 9 single-keyword searches a few seconds apart,
// and stop at the first 429 instead of waiting it out (the next run picks up where this one left off).
// Options: dry (don't record the run, so a local --dry doesn't pause CI's schedule), delay (ms between requests), dataDir.
export async function linkedin({ dry = false, delay = 4000, dataDir = 'data' } = {}) {
  const META = path.join(dataDir, 'linkedin-meta.json');
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(META, 'utf8')); } catch {}
  if (Date.now() - new Date(meta.lastRun || 0) < 2 * 36e5) { console.log('linkedin: skipped (runs every 2h)'); return Object.assign([], { skipped: true }); }
  if (!dry) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(META, JSON.stringify({ lastRun: new Date().toISOString() }));
  }
  const queries = [
    ...['student', 'praksa', 'junior'].map((k) => ({ k, loc: 'Osijek, Osijek-Baranja, Croatia', market: 'hr' })),
    ...['student', 'junior'].map((k) => ({ k, loc: 'Croatia', remote: true, market: 'hr' })),
    ...['junior developer', 'software engineer intern'].map((k) => ({ k, loc: 'European Union', remote: true, market: 'intl' })),
    // no UK searches: UK "remote" internships are tied to a UK city and need UK residence
  ];
  const jobs = [];
  let searched = 0;
  for (const q of queries) {
    if (searched++) await sleep(delay);
    const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(q.k)}&location=${encodeURIComponent(q.loc)}${q.remote ? '&f_WT=2' : ''}&f_TPR=r1209600&start=0`;
    let html;
    try { html = await get(url); } catch (e) {
      console.warn('linkedin', q.k, e.message);
      if (e.status === 429) { console.warn(`linkedin: rate-limited after ${searched - 1} searches, rest next run`); return verifyWorkMode(jobs, { delay, dataDir, blocked: true }); }
      continue;
    }
    const $ = cheerio.load(html);
    $('li').each((_, el) => {
      const c = $(el);
      const urn = c.find('[data-entity-urn]').attr('data-entity-urn');
      if (!urn) return;
      const loc = clean(c.find('.job-search-card__location').text());
      jobs.push({
        id: `li-${urn.split(':').pop()}`,
        title: clean(c.find('.base-search-card__title').text()),
        company: clean(c.find('.base-search-card__subtitle').text()),
        location: q.remote ? `Remote · ${loc}` : loc,
        remote: !!q.remote,
        url: (c.find('a.base-card__full-link').attr('href') || '').split('?')[0],
        posted: c.find('time').attr('datetime') ? new Date(c.find('time').attr('datetime')).toISOString() : undefined,
        logoUrl: c.find('img[data-delayed-url]').attr('data-delayed-url') || undefined,
        source: 'linkedin.com',
        market: q.market,
      });
    });
  }
  return verifyWorkMode(jobs, { delay, dataDir });
}

// LinkedIn's "remote" filter lets hybrid / in-office jobs through. For every remote-labelled job that
// would pass our rules, read the posting itself and decide. Verdicts are cached in data/ so each job
// is fetched once; unverified jobs are held back until a later run (rate limit: ~1 request / 3 s).
const MAX_FETCH = 25;
const STRONG_REMOTE = /\b(fully remote|100\s?% remote|remote[- ]first|work from anywhere|work from home|potpuno remote|rad od kuće|rad na daljinu)\b/i;
const ON_SITE = /\b(hybrid|hibrid\w*|in[- ]office|on[- ]?site|in[- ]person|office[- ]based|days? (a|per) week (in|at|from) (the |our )?(office|hub|hq)|(based|located) (in|at|out of) our .{0,30}(office|hub|hq|headquarters)|relocat\w+)\b|\blocation:\s*(?!remote)[A-ZČĆŽŠĐ]/i;

const SAYS_REMOTE = /\b(remote\w*|work(ing)? from (home|anywhere)|home[- ]?office|telecommut\w*|od kuće|na daljinu|daljinski)\b/i;

// The ad itself must say remote: LinkedIn's label alone let store and office jobs through ("Studentski posao u JYSKu").
export function workMode(text) {
  if (STRONG_REMOTE.test(text) && !/\b(hybrid|hibrid)/i.test(text)) return 'remote';
  return SAYS_REMOTE.test(text) && !ON_SITE.test(text) ? 'remote' : 'onsite';
}
// Every run, for LinkedIn jobs saved earlier: re-check "remote" against the ad text stored with the job,
// so a job LinkedIn no longer lists can't keep an outdated remote label for its last 7 days.
export function recheckLinkedIn(j) {
  if (j.source !== 'linkedin.com' || !j.remote || workMode(j.description || '') === 'remote') return j;
  return { ...j, remote: false, location: (j.location || '').replace(/^Remote · /, '') };
}
const VERDICT_VERSION = 2;   // bump when workMode changes, so cached verdicts are re-checked

async function verifyWorkMode(jobs, { delay, dataDir, blocked = false }) {
  const VERDICTS = path.join(dataDir, 'linkedin-verdicts.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(VERDICTS, 'utf8')); } catch {}
  for (const [id, v] of Object.entries(cache)) if (Date.now() - new Date(v.at) > 60 * 864e5 || v.v !== VERDICT_VERSION) delete cache[id];
  let fetched = 0;
  const out = [];
  for (const j of jobs) {
    if (!j.remote) { out.push(j); continue; }
    if (!cache[j.id] && !classify(j).keep) continue;          // would be dropped anyway → don't spend a request
    if (!cache[j.id]) {
      if (blocked || fetched >= MAX_FETCH) continue;          // hold back until verified
      try {
        if (fetched) await sleep(delay);
        const $ = cheerio.load(await get(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${j.id.slice(3)}`));
        const text = clean($('.show-more-less-html__markup').text());
        if (!text) continue;
        cache[j.id] = { v: VERDICT_VERSION, mode: workMode(text), at: new Date().toISOString(), desc: text.slice(0, 500) };
        fetched++;
      } catch (e) { if (e.status === 429) blocked = true; continue; }
    }
    const v = cache[j.id];
    out.push(v.mode === 'remote' ? { ...j, description: v.desc }
      : { ...j, remote: false, location: j.location.replace(/^Remote · /, ''), description: v.desc });
  }
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(VERDICTS, JSON.stringify(cache));
  console.log(`linkedin: verified ${fetched} postings${blocked ? ' (rate-limited, rest next run)' : ''}`);
  return out;
}
