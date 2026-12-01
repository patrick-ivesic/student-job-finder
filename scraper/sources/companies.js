// Company career pages via their hiring platform's public job feed (no scraping of HTML layouts).
// Add companies in scraper/companies.json: { "name": "...", "website": "example.com", "ats": "greenhouse|lever|…", "slug": "..." } (website → logo)
import fs from 'fs';
import * as cheerio from 'cheerio';
import { get, clean, stripHtml } from '../http.js';

const iso = (d) => { const t = new Date(d); return isNaN(t) ? undefined : t.toISOString(); };
const decode = (s = '') => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
export const SOURCE = 'company careers';
const job = (c, j) => ({ company: c.name, source: SOURCE, market: 'hr', ...(c.allLevels && { allLevels: true }), ...(c.website && { logoSite: c.website }),
  ...j, id: `co-${c.slug}-${j.id}` });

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
      { json: true, method: 'POST', retries: 1, body: { appliedFacets: {}, limit: 20, offset: 0, searchText: c.search || 'Osijek' } });
    return jobPostings.map((j) => job(c, { id: j.bulletFields?.[0] || j.externalPath, title: j.title,
      url: `https://${c.host}/en-US/${c.site}${j.externalPath}`,
      location: `${c.search || 'Osijek'} (${j.locationsText}, ${j.remoteType || 'Onsite'})`, remote: j.remoteType === 'Remote' }));
  },
  // --- plain HTML careers pages (no hiring platform) ---
  // Odoo website (Gideon Brothers): job cards link to /jobs/<slug>-<id>, title in h3, location in the address block
  async odoo(c) {
    const $ = cheerio.load(await get(c.url));
    return $('a[href*="/jobs/"]').filter((_, a) => $(a).find('h3').length).map((_, a) => {
      const el = $(a);
      const href = el.attr('href');
      return job(c, { id: href.split('-').pop(), title: clean(el.find('h3').text()), url: new URL(href, c.url).href,
        location: clean(el.find('address').text()) || c.location || '' });
    }).get();
  },
  // Radancy/TalentBrew search page (Jabil): 15 results per page; pageUrl with {p} keeps the location filter
  async radancy(c) {
    const out = new Map();
    for (let p = 1; p <= 5; p++) {
      if (p > 1 && !c.pageUrl) break;
      const $ = cheerio.load(await get(p === 1 ? c.url : c.pageUrl.replace('{p}', p)));   // page 1 has no param; later pages need pageUrl
      const before = out.size;
      $('#search-results-list li').each((_, li) => {
        const a = $(li).find('a.search-results-list__job-link');
        const id = a.attr('data-job-id');
        if (!id || out.has(id)) return;
        out.set(id, job(c, { id, title: clean(a.text()), url: new URL(a.attr('href'), c.url).href,
          location: clean($(li).find('.job-location dd, .job-location').last().text()) || c.location || '' }));
      });
      if (out.size === before) break;
    }
    return [...out.values()];
  },
  // Simple page with the open positions as headings between two section titles (Lumen Spei)
  async headings(c) {
    const $ = cheerio.load(await get(c.url));
    const titles = [];
    let inside = false;
    $('h2, h3').each((_, h) => {
      const t = clean($(h).text());
      if (h.tagName === 'h2') { inside = new RegExp(c.startHeading, 'i').test(t); return; }
      if (inside && !new RegExp(c.stopHeading, 'i').test(t)) titles.push(t);
      else if (inside) inside = false;
    });
    return titles.map((t) => job(c, { id: t.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title: t, url: c.url, location: c.location }));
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

const loadList = () => { try { return JSON.parse(fs.readFileSync(new URL('../companies.json', import.meta.url), 'utf8')); } catch { return []; } };

// Company website by name, for jobs carried over from runs before they had a logoSite
export function websiteFor(name) {
  return loadList().find((c) => c.name === name)?.website;
}

// Re-apply today's companies.json settings to a job saved by an earlier run (allLevels may have been switched off)
export function withCompanySettings(j) {
  if (j.source !== SOURCE) return j;
  const { allLevels, ...rest } = j;
  return loadList().find((c) => c.name === j.company)?.allLevels ? { ...rest, allLevels: true } : rest;
}

// One source entry for all companies; a failing company is logged and skipped, not fatal.
export async function companies() {
  const list = loadList();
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
