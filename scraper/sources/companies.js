// Company career pages via their hiring platform's public job feed (no scraping of HTML layouts).
// Add companies in scraper/companies.json: { "name": "...", "ats": "greenhouse|lever|workable|teamtailor|recruitee|personio|smartrecruiters|bamboohr", "slug": "..." }
import fs from 'fs';
import * as cheerio from 'cheerio';
import { get, clean, stripHtml } from '../http.js';

const iso = (d) => { const t = new Date(d); return isNaN(t) ? undefined : t.toISOString(); };
const decode = (s = '') => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
export const SOURCE = 'company careers';
const job = (c, j) => ({ company: c.name, source: SOURCE, market: 'hr', ...j, id: `co-${c.slug}-${j.id}` });

const adapters = {
  async greenhouse(c) {
    const { jobs } = await get(`https://boards-api.greenhouse.io/v1/boards/${c.slug}/jobs?content=true`, { json: true });
    return jobs.map((j) => job(c, { id: j.id, title: j.title, url: j.absolute_url, location: j.location?.name || '',
      posted: iso(j.updated_at), description: stripHtml(decode(j.content)) }));
  },
  async lever(c) {
    const list = await get(`https://api.lever.co/v0/postings/${c.slug}?mode=json`, { json: true });
    return list.map((j) => job(c, { id: j.id, title: j.text, url: j.hostedUrl,
      location: [j.categories?.location, j.workplaceType === 'remote' && 'Remote'].filter(Boolean).join(' · '),
      remote: j.workplaceType === 'remote', posted: iso(j.createdAt), tags: [j.categories?.commitment || ''],
      description: (j.descriptionPlain || '').slice(0, 600) }));
  },
  async workable(c) {
    const { jobs } = await get(`https://apply.workable.com/api/v1/widget/accounts/${c.slug}`, { json: true });
    return jobs.map((j) => job(c, { id: j.shortcode, title: j.title, url: j.url || j.shortlink,
      location: [j.city, j.country, j.telecommuting && 'Remote'].filter(Boolean).join(', '),
      remote: !!j.telecommuting, posted: iso(j.published_on || j.created_at), tags: [j.employment_type || '', j.experience || ''] }));
  },
  async teamtailor(c) {
    const $ = cheerio.load(await get(`https://${c.host || `${c.slug}.teamtailor.com`}/jobs.rss`), { xmlMode: true });
    return $('item').map((_, el) => {
      const i = $(el);
      const xml = $.xml(el);
      const city = [...xml.matchAll(/<tt:city>([^<]*)<\/tt:city>/g)].map((m) => m[1]).join(', ');
      const remote = /<remoteStatus>(fully|remote)/i.test(xml);
      return job(c, { id: i.find('guid').text() || i.find('link').text(), title: clean(i.find('title').text()), url: i.find('link').text(),
        location: [city, remote && 'Remote'].filter(Boolean).join(' · '), remote, posted: iso(i.find('pubDate').text()),
        description: stripHtml(i.find('description').text()) });
    }).get();
  },
  // TalentLyft (Span, Ericsson Nikola Tesla, Barrage…): undocumented but public HTML fragment; needs the XHR header
  async talentlyft(c) {
    const base = `https://${c.slug}.talentlyft.com`;
    const html = await get(`${base}/JobList?layoutId=Jobs-1&websiteUrl=${base}&themeId=${c.themeId || 2}&language=${c.lang || 'en'}&subdomain=${c.slug}&page=1&pageSize=200&contains=`,
      { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
    const $ = cheerio.load(html);
    return $('a.jobs__box').map((_, a) => {
      const el = $(a);
      const location = clean(el.find('.jobs__box__text').text());
      return job(c, { id: el.attr('data-job-id'), title: clean(el.find('h3').text()), url: el.attr('href'),
        location, remote: /remote/i.test(location) && !/hybrid/i.test(location) });
    }).get();
  },
  // Workday (Infobip): POST search API; searchText narrows to Osijek, locations come back as "4 Locations"
  async workday(c) {
    const { jobPostings = [] } = await get(`https://${c.host}/wday/cxs/${c.tenant}/${c.site}/jobs`,
      { json: true, method: 'POST', body: { appliedFacets: {}, limit: 20, offset: 0, searchText: c.search || 'Osijek' } });
    return jobPostings.map((j) => job(c, { id: j.bulletFields?.[0] || j.externalPath, title: j.title,
      url: `https://${c.host}/en-US/${c.site}${j.externalPath}`,
      location: `${c.search || 'Osijek'} (${j.locationsText}, ${j.remoteType || 'Onsite'})`, remote: j.remoteType === 'Remote' }));
  },
  async recruitee(c) {
    const { offers } = await get(`https://${c.slug}.recruitee.com/api/offers/`, { json: true });
    return offers.map((j) => job(c, { id: j.id, title: j.title, url: j.careers_url,
      location: [j.city, j.country, j.remote && 'Remote'].filter(Boolean).join(', '), remote: !!j.remote,
      posted: iso(j.published_at), description: stripHtml(j.description) }));
  },
  async personio(c) {
    const host = c.host || `${c.slug}.jobs.personio.de`;
    const $ = cheerio.load(await get(`https://${host}/xml`), { xmlMode: true });
    return $('position').map((_, el) => {
      const p = $(el);
      const id = p.children('id').text();
      return job(c, { id, title: clean(p.children('name').text()), url: `https://${host}/job/${id}`,
        location: clean(p.children('office').text()), posted: iso(p.children('createdAt').text()),
        tags: [p.children('seniority').text(), p.children('schedule').text()],
        description: stripHtml(p.find('value').first().text()) });
    }).get();
  },
  async smartrecruiters(c) {
    const { content } = await get(`https://api.smartrecruiters.com/v1/companies/${c.slug}/postings?limit=100${c.query || ''}`, { json: true });
    return content.map((j) => job(c, { id: j.id, title: j.name, url: `https://jobs.smartrecruiters.com/${c.slug}/${j.id}`,
      location: [j.location?.city, j.location?.country?.toUpperCase(), j.location?.remote && 'Remote'].filter(Boolean).join(', '),
      remote: !!j.location?.remote, posted: iso(j.releasedDate), tags: [j.experienceLevel?.label || '', j.typeOfEmployment?.label || ''] }));
  },
  async bamboohr(c) {
    const { result } = await get(`https://${c.slug}.bamboohr.com/careers/list`, { json: true });
    return result.map((j) => job(c, { id: j.id, title: j.jobOpeningName, url: `https://${c.slug}.bamboohr.com/careers/${j.id}`,
      location: [j.location?.city, j.location?.country, j.isRemote && 'Remote'].filter(Boolean).join(', '), remote: !!j.isRemote }));
  },
};

// One source entry for all companies; a failing company is logged and skipped, not fatal.
export async function companies() {
  let list = [];
  try { list = JSON.parse(fs.readFileSync(new URL('../companies.json', import.meta.url), 'utf8')); } catch {}
  if (!list.length) return Object.assign([], { skipped: true });   // no companies configured yet
  const out = [];
  const failed = [];
  for (const c of list) {
    try { out.push(...(await adapters[c.ats](c))); }
    catch (e) { failed.push(`${c.name}: ${e.message.slice(0, 80)}`); }
  }
  if (failed.length) console.warn('companies failed:', failed.join(' | '));
  if (list.length && failed.length === list.length) throw new Error(`all ${list.length} company feeds failed`);
  return out;
}
export { adapters };
