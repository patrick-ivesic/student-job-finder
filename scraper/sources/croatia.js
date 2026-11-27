import * as cheerio from 'cheerio';
import { get, clean } from '../http.js';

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

// moj-posao.net — general board; keyword searches, filtered later by location/entry-level
export async function mojPosao() {
  const jobs = [];
  for (const kw of ['student', 'studentski', 'praksa', 'junior', 'rad od kuće']) {
    const $ = cheerio.load(await get(`https://www.moj-posao.net/Pretraga-Poslova/?keyword=${encodeURIComponent(kw)}`));
    $('.job-card').each((_, el) => {
      const c = $(el);
      const href = c.find('a[href^="/posao/"]').attr('href');
      if (!href) return;
      const path = href.split('?')[0];
      jobs.push({
        id: `mp-${path.split('/')[2]}`,
        title: clean(c.find('h3').first().text()),
        company: c.find('img').attr('alt') || '',
        location: clean(c.find('.info__child:not(.info__end-date)').first().text()),
        url: `https://www.moj-posao.net${path}`,
        deadline: c.find('time').attr('datetime'),
        source: 'moj-posao.net',
        market: 'hr',
      });
    });
    await sleep(800);
  }
  return jobs;
}

// LinkedIn public (guest) job search — no login
export async function linkedin() {
  const queries = [
    ...['student', 'intern', 'praksa', 'junior'].map((k) => ({ k, loc: 'Osijek, Osijek-Baranja, Croatia', market: 'hr' })),
    ...['student', 'junior', 'intern'].map((k) => ({ k, loc: 'Croatia', remote: true, market: 'hr' })),
    ...['junior developer', 'software engineer intern', 'junior software engineer'].map((k) => ({ k, loc: 'European Union', remote: true, market: 'intl' })),
    ...['junior developer', 'software intern'].map((k) => ({ k, loc: 'United Kingdom', remote: true, market: 'intl' })),
  ];
  const jobs = [];
  for (const q of queries) {
    const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(q.k)}&location=${encodeURIComponent(q.loc)}${q.remote ? '&f_WT=2' : ''}&f_TPR=r1209600&start=0`;
    let html;
    try { html = await get(url); } catch (e) { console.warn('linkedin', q.k, e.message); continue; }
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
    await sleep(1500);
  }
  return jobs;
}
