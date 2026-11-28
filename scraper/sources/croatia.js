import * as cheerio from 'cheerio';
import fs from 'fs';
import { get, clean } from '../http.js';
import { classify } from '../classify.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hrDate = (s) => {
  const m = s?.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])).toISOString() : undefined;
};
const noEmoji = (s) => clean(s.replace(/[\p{Extended_Pictographic}\u{FE0F}]/gu, ''));

// studentski-poslovi.hr — student-only board; Osijek + work-from-home listings
export async function studentskiPoslovi() {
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
      const before = jobs.length;
      if (cards.length < 10 || before === 0) break;
      await sleep(800);
    }
  }
  return jobs;
}

// moj-posao.net — the site ignores keyword params; only the "locations" filter works.
// One request returns every Osijek listing; a card can hold several positions (one link + h3 each).
export async function mojPosao() {
  const $ = cheerio.load(await get('https://www.moj-posao.net/Pretraga-Poslova/?locations=Osijek'));
  const jobs = [];
  $('.job-card').each((_, el) => {
    const c = $(el);
    const company = c.find('img').attr('alt') || '';
    const location = clean(c.find('.info__child:not(.info__end-date)').first().text());
    const deadline = c.find('time').attr('datetime');
    c.find('a[href^="/posao/"]').each((__, a) => {
      const path = $(a).attr('href').split('?')[0];
      const title = clean($(a).find('h3').text() || $(a).text());
      if (!title) return;
      jobs.push({ id: `mp-${path.split('/')[2]}`, title, company, location, deadline,
        url: `https://www.moj-posao.net${path}`, source: 'moj-posao.net', market: 'hr' });
    });
  });
  return jobs;
}

// LinkedIn public (guest) job search — no login
export async function linkedin() {
  // LinkedIn rate-limits shared CI IPs hard → run at most every 2 h, 9 single-keyword searches, 4 s apart.
  const META = 'data/linkedin-meta.json';
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(META, 'utf8')); } catch {}
  if (Date.now() - new Date(meta.lastRun || 0) < 2 * 36e5) { console.log('linkedin: skipped (runs every 2h)'); return Object.assign([], { skipped: true }); }
  fs.mkdirSync('data', { recursive: true });
  fs.writeFileSync(META, JSON.stringify({ lastRun: new Date().toISOString() }));
  const queries = [
    ...['student', 'praksa', 'junior'].map((k) => ({ k, loc: 'Osijek, Osijek-Baranja, Croatia', market: 'hr' })),
    ...['student', 'junior'].map((k) => ({ k, loc: 'Croatia', remote: true, market: 'hr' })),
    ...['junior developer', 'software engineer intern'].map((k) => ({ k, loc: 'European Union', remote: true, market: 'intl' })),
    ...['junior developer', 'software intern'].map((k) => ({ k, loc: 'United Kingdom', remote: true, market: 'intl' })),
  ];
  const jobs = [];
  for (const q of queries) {
    const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(q.k)}&location=${encodeURIComponent(q.loc)}${q.remote ? '&f_WT=2' : ''}&f_TPR=r1209600&start=0`;
    let html;
    try { html = await get(url); } catch (e) {
      if (!/429/.test(e.message)) { console.warn('linkedin', q.k, e.message); continue; }
      await sleep(15000);                                   // one polite retry after a 429
      try { html = await get(url); } catch (e2) { console.warn('linkedin', q.k, e2.message); continue; }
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
        source: 'linkedin.com',
        market: q.market,
      });
    });
    await sleep(4000);
  }
  return verifyWorkMode(jobs);
}

// LinkedIn's "remote" filter lets hybrid / in-office jobs through. For every remote-labelled job that
// would pass our rules, read the posting itself and decide. Verdicts are cached in data/ so each job
// is fetched once; unverified jobs are held back until a later run (rate limit: ~1 request / 3 s).
const VERDICTS = 'data/linkedin-verdicts.json';
const MAX_FETCH = 25;
const STRONG_REMOTE = /\b(fully remote|100\s?% remote|remote[- ]first|work from anywhere|work from home|potpuno remote|rad od kuće|rad na daljinu)\b/i;
const ON_SITE = /\b(hybrid|hibrid\w*|in[- ]office|on[- ]?site|in[- ]person|office[- ]based|days? (a|per) week (in|at|from) (the |our )?(office|hub|hq)|(based|located) (in|at|out of) our .{0,30}(office|hub|hq|headquarters)|relocat\w+)\b|\blocation:\s*(?!remote)[A-ZČĆŽŠĐ]/i;

export function workMode(text) {
  const onsite = ON_SITE.test(text);
  if (STRONG_REMOTE.test(text) && !/\b(hybrid|hibrid)/i.test(text)) return 'remote';
  return onsite ? 'onsite' : 'remote';   // no evidence against LinkedIn's label → trust it
}

async function verifyWorkMode(jobs) {
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(VERDICTS, 'utf8')); } catch {}
  for (const [id, v] of Object.entries(cache)) if (Date.now() - new Date(v.at) > 60 * 864e5) delete cache[id];
  let fetched = 0, blocked = false;
  const out = [];
  for (const j of jobs) {
    if (!j.remote) { out.push(j); continue; }
    if (!cache[j.id] && !classify(j).keep) continue;          // would be dropped anyway → don't spend a request
    if (!cache[j.id]) {
      if (blocked || fetched >= MAX_FETCH) continue;          // hold back until verified
      try {
        const $ = cheerio.load(await get(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${j.id.slice(3)}`));
        const text = clean($('.show-more-less-html__markup').text());
        if (!text) continue;
        cache[j.id] = { mode: workMode(text), at: new Date().toISOString(), desc: text.slice(0, 500) };
        fetched++;
        await sleep(3000);
      } catch (e) { if (/429/.test(e.message)) blocked = true; continue; }
    }
    const v = cache[j.id];
    out.push(v.mode === 'remote' ? { ...j, description: v.desc }
      : { ...j, remote: false, location: j.location.replace(/^Remote · /, ''), description: v.desc });
  }
  fs.mkdirSync('data', { recursive: true });
  fs.writeFileSync(VERDICTS, JSON.stringify(cache));
  console.log(`linkedin: verified ${fetched} postings${blocked ? ' (rate-limited, rest next run)' : ''}`);
  return out;
}
