// International remote boards (public APIs / RSS). Classifier keeps only entry-level IT.
import * as cheerio from 'cheerio';
import { get, clean, stripHtml } from '../http.js';

const iso = (d) => { const t = new Date(d); return isNaN(t) ? undefined : t.toISOString(); };
const base = { market: 'intl', remote: true };

export async function remotive() {
  const { jobs } = await get('https://remotive.com/api/remote-jobs?category=software-dev&limit=300', { json: true });
  return jobs.map((j) => ({ ...base, id: `rv-${j.id}`, title: j.title, company: j.company_name, location: j.candidate_required_location || 'Worldwide',
    url: j.url, posted: iso(j.publication_date), tags: [...(j.tags || []), j.job_type || ''], salary: j.salary || undefined, source: 'remotive.com' }));
}

export async function remoteOk() {
  const data = await get('https://remoteok.com/api', { json: true });
  return data.filter((j) => j.id && j.position).map((j) => ({ ...base, id: `rok-${j.id}`, title: j.position, company: j.company, location: j.location || 'Worldwide',
    url: j.url, posted: iso(j.date), tags: j.tags || [], source: 'remoteok.com' }));
}

export async function arbeitnow() {
  const { data } = await get('https://www.arbeitnow.com/api/job-board-api', { json: true });
  return data.filter((j) => j.remote).map((j) => ({ ...base, id: `an-${j.slug}`, title: j.title, company: j.company_name, location: j.location || 'Europe',
    url: j.url, posted: iso(j.created_at * 1000), tags: [...(j.tags || []), ...(j.job_types || [])], source: 'arbeitnow.com' }));
}

export async function himalayas() {
  const out = [];
  for (const offset of [0, 20, 40, 60, 80]) {
    const { jobs } = await get(`https://himalayas.app/jobs/api?limit=20&offset=${offset}`, { json: true });
    if (!jobs?.length) break;
    out.push(...jobs.map((j) => ({ ...base, id: `hm-${j.guid || j.applicationLink}`, title: j.title, company: j.companyName,
      location: (j.locationRestrictions || []).join(', ') || 'Worldwide', url: j.applicationLink || j.guid,
      posted: iso((j.pubDate || 0) * 1000), tags: [...(j.categories || []), ...(j.seniority || [])], source: 'himalayas.app' })));
  }
  return out;
}

export async function jobicy() {
  const { jobs } = await get('https://jobicy.com/api/v2/remote-jobs?count=100&industry=dev', { json: true });
  return (jobs || []).map((j) => ({ ...base, id: `jc-${j.id}`, title: j.jobTitle, company: j.companyName, location: j.jobGeo || 'Anywhere',
    url: j.url, posted: iso(j.pubDate), tags: [j.jobLevel || '', ...(j.jobType || [])], source: 'jobicy.com' }));
}

export async function weWorkRemotely() {
  const xml = await get('https://weworkremotely.com/categories/remote-programming-jobs.rss');
  const $ = cheerio.load(xml, { xmlMode: true });
  return $('item').map((_, el) => {
    const i = $(el);
    const [company, ...rest] = clean(i.find('title').text()).split(':');
    return { ...base, id: `wwr-${i.find('guid').text()}`, title: clean(rest.join(':')) || company, company: clean(company),
      location: clean(i.find('region').text()) || 'Anywhere', url: i.find('link').text(), posted: iso(i.find('pubDate').text()),
      description: stripHtml(i.find('description').text()), source: 'weworkremotely.com' };
  }).get();
}
