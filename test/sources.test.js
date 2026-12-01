// Parser tests: fetch is stubbed with trimmed copies of each site's markup (test/fixtures), so these run offline
// and fail loudly when a selector or field mapping breaks.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.NTFY_TOPIC = 'test-topic';   // ntfy.js reads it at import time
const { studentskiPoslovi, posaoHr, linkedin } = await import('../scraper/sources/croatia.js');
const { remotive, weWorkRemotely } = await import('../scraper/sources/remote.js');
const { adapters } = await import('../scraper/sources/companies.js');
const ntfy = await import('../scraper/ntfy.js');

const fixture = (f) => fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const realFetch = globalThis.fetch;
let calls;
// routes: [[test(url, init), body | status number | (url) => body]]
const stubFetch = (routes) => {
  globalThis.fetch = async (url, init = {}) => {
    calls.push(String(url));
    const hit = routes.find(([match]) => match(String(url), init));
    if (!hit) return new Response('not found', { status: 404 });
    const body = typeof hit[1] === 'function' ? hit[1](String(url)) : hit[1];
    return typeof body === 'number' ? new Response('', { status: body }) : new Response(typeof body === 'string' ? body : JSON.stringify(body));
  };
};
const has = (...parts) => (url) => parts.every((p) => url.includes(p));
beforeEach(() => { calls = []; });
afterEach(() => { globalThis.fetch = realFetch; });

test('studentski-poslovi.hr: cards, dates, emoji, salary, work-from-home path', async () => {
  stubFetch([[has('page=1'), fixture('studentski-poslovi.html')]]);
  const jobs = await studentskiPoslovi({ delay: 0 });
  assert.equal(jobs.length, 6, '2 cards × 3 listing paths, stops when a page has < 10 cards');
  assert.equal(calls.length, 3);
  const [shop, lab] = jobs;
  assert.deepEqual({ ...shop }, {
    id: 'sp-1201', title: 'Rad u trgovini', company: 'Trgovina d.o.o.', location: 'Osijek', remote: false,
    url: 'https://studentski-poslovi.hr/posao/1201-rad-u-trgovini', salary: '6,50 €/h', posted: '2026-11-28T00:00:00.000Z',
    source: 'studentski-poslovi.hr', market: 'hr', studentSource: true,
  });
  assert.equal(lab.salary, undefined);
  assert.equal(lab.posted, '2026-11-30T00:00:00.000Z', 'date without spaces');
  const home = jobs.at(-1);
  assert.equal(home.remote, true);
  assert.equal(home.location, 'Rad od kuće, Osijek');
});

test('posao.hr: featured + plain cards, county-only listing, stops when a page adds nothing new', async () => {
  stubFetch([[has('posao.hr/zupanije/osjecko-baranjska/'), fixture('posao-hr.html')]]);
  const jobs = await posaoHr({ delay: 0 });
  assert.equal(calls.length, 2, 'page 2 repeats page 1 → stop');
  assert.ok(calls.every((u) => !u.includes('/poslovi/')), 'stays out of the robots.txt-disallowed search');
  assert.deepEqual(jobs.map((j) => j.id), ['ph-900001', 'ph-900002', 'ph-900003', 'ph-900004']);
  assert.equal(jobs[3].nationwide, true, '"više lokacija" ad from a nationwide chain');
  assert.equal(jobs[1].nationwide, undefined);
  const [featured, dev, home] = jobs;
  assert.equal(featured.company, 'Acme d.o.o.');
  assert.equal(featured.location, 'Split, Osijek, Zagreb');
  assert.equal(dev.title, 'Junior programer (m/ž)');
  assert.equal(dev.company, 'Softver d.o.o.');
  assert.equal(dev.url, 'https://www.posao.hr/oglasi/junior-programer-m-z/900002/');
  assert.equal(home.location, 'Rad od kuće', 'truncation dots removed');
  assert.equal(home.remote, true);
});

test('LinkedIn: parses cards and rejects "remote" jobs whose posting says hybrid', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sjf-'));
  stubFetch([
    [has('seeMoreJobPostings', 'junior%20developer', 'European%20Union'), fixture('linkedin-search.html')],
    [has('seeMoreJobPostings'), '<ul></ul>'],
    [has('jobPosting/4100000001'), '<div class="show-more-less-html__markup">Fully remote, work from anywhere in the EU.</div>'],
    [has('jobPosting/4100000002'), '<div class="show-more-less-html__markup">Hybrid: 3 days a week in our Berlin office.</div>'],
  ]);
  const jobs = await linkedin({ delay: 0, dataDir });
  const remote = jobs.find((j) => j.id === 'li-4100000001');
  assert.equal(remote.title, 'Junior Developer');
  assert.equal(remote.company, 'Acme Software');
  assert.equal(remote.url, 'https://hr.linkedin.com/jobs/view/junior-developer-4100000001', 'tracking params stripped');
  assert.equal(remote.remote, true);
  assert.equal(remote.posted, '2026-11-29T00:00:00.000Z');
  const hybrid = jobs.find((j) => j.id === 'li-4100000002');
  assert.equal(hybrid.remote, false);
  assert.equal(hybrid.location, 'European Union');
  assert.ok(fs.existsSync(path.join(dataDir, 'linkedin-meta.json')));

  // verdicts are cached → a second run (after the 2 h throttle) doesn't refetch postings
  fs.rmSync(path.join(dataDir, 'linkedin-meta.json'));
  calls = [];
  await linkedin({ delay: 0, dataDir });
  assert.equal(calls.filter((u) => u.includes('jobPosting/')).length, 0);
});

test('LinkedIn: stops at the first 429, and --dry does not pause the 2-hourly schedule', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sjf-'));
  stubFetch([[has('linkedin.com'), 429]]);
  const jobs = await linkedin({ delay: 0, dataDir, dry: true });
  assert.deepEqual(jobs, []);
  assert.equal(calls.length, 1, 'no further searches after a 429');
  assert.equal(fs.existsSync(path.join(dataDir, 'linkedin-meta.json')), false);
});

test('Remotive JSON API', async () => {
  stubFetch([[has('remotive.com'), { jobs: [{ id: 7, title: 'Junior Python Developer', company_name: 'Snake', candidate_required_location: '', url: 'https://remotive.com/7', publication_date: '2026-11-30T08:00:00', tags: ['python'], job_type: 'full_time' }] }]]);
  const [j] = await remotive();
  assert.equal(j.id, 'rv-7');
  assert.equal(j.location, 'Worldwide', 'empty location means worldwide');
  assert.equal(j.market, 'intl');
  assert.deepEqual(j.tags, ['python', 'full_time']);
});

test('WeWorkRemotely RSS: "Company: Title: more" split', async () => {
  stubFetch([[has('weworkremotely.com'), fixture('weworkremotely.rss')]]);
  const [j] = await weWorkRemotely();
  assert.equal(j.company, 'Acme');
  assert.equal(j.title, 'Junior Frontend Developer: React');
  assert.equal(j.location, 'Anywhere in the World');
  assert.equal(j.description, 'Build React apps.');
  assert.equal(j.posted, '2026-11-30T10:00:00.000Z');
});

test('companies.json: every entry has a name, slug and a supported adapter', () => {
  const list = JSON.parse(fixture('../../scraper/companies.json'));
  assert.ok(list.length > 0);
  for (const c of list) {
    assert.ok(c.name && c.slug, JSON.stringify(c));
    assert.equal(typeof adapters[c.ats], 'function', `${c.name}: unknown ats "${c.ats}"`);
  }
  assert.equal(new Set(list.map((c) => c.slug)).size, list.length, 'slugs are unique (they prefix job ids)');
});

const company = (extra) => ({ name: 'Example', slug: 'example', ...extra });

test('Teamtailor RSS: cities and remote status', async () => {
  stubFetch([[has('careers.example.com/jobs.rss'), fixture('teamtailor.rss')]]);
  const [qa, data] = await adapters.teamtailor(company({ host: 'careers.example.com' }));
  assert.equal(qa.id, 'co-example-101');
  assert.equal(qa.location, 'Osijek, Zagreb');
  assert.equal(qa.remote, false);
  assert.equal(qa.source, 'company careers');
  assert.equal(data.remote, true);
  assert.equal(data.location, 'Remote');
});

test('TalentLyft fragment: needs the XHR header, hybrid is not remote', async () => {
  stubFetch([[(url, init) => url.includes('span.talentlyft.com/JobList') && init.headers['X-Requested-With'] === 'XMLHttpRequest', fixture('talentlyft.html')]]);
  const [praksa, support] = await adapters.talentlyft(company({ name: 'Span', slug: 'span' }));
  assert.equal(praksa.title, 'Studentska praksa – .NET');
  assert.equal(praksa.location, 'Osijek, Croatia');
  assert.equal(praksa.company, 'Span');
  assert.equal(support.remote, false);
});

test('SmartRecruiters API and allLevels opt-in', async () => {
  stubFetch([[has('api.smartrecruiters.com/v1/companies/Mono/postings'), { content: [{ id: '99', name: 'Developer', releasedDate: '2026-11-20T00:00:00Z', location: { city: 'Osijek', country: 'hr', remote: false }, experienceLevel: { label: 'Entry Level' }, typeOfEmployment: { label: 'Full-time' } }] }]]);
  const [j] = await adapters.smartrecruiters(company({ slug: 'Mono', allLevels: true }));
  assert.equal(j.url, 'https://jobs.smartrecruiters.com/Mono/99');
  assert.equal(j.location, 'Osijek, HR');
  assert.equal(j.allLevels, true);
});

test('Workday: retries once on 429, then parses', async () => {
  let n = 0;
  stubFetch([[has('/wday/cxs/'), () => (n++ ? { jobPostings: [{ title: 'Software Engineer Intern', externalPath: '/job/Osijek/Intern_R1', locationsText: '4 Locations', bulletFields: ['R1'] }] } : 429)]]);
  const c = company({ name: 'Infobip', host: 'x.wd3.myworkdayjobs.com', tenant: 'x', site: 'Careers', search: 'Osijek' });
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => realTimeout(fn, 0);   // skip the retry wait
  try {
    const [j] = await adapters.workday(c);
    assert.equal(n, 2);
    assert.equal(j.id, 'co-example-R1');
    assert.equal(j.location, 'Osijek (4 Locations, Onsite)');
  } finally { globalThis.setTimeout = realTimeout; }
});

test('ntfy inbox: shared posts become manual jobs', async () => {
  stubFetch([[has('/test-topic-add/json'), fixture('ntfy-inbox.ndjson')]]);
  const { jobs, next } = await ntfy.readInbox();
  assert.equal(next, 'msgB');
  assert.equal(jobs.length, 2, 'non-message events ignored');
  const [fb, bar] = jobs;
  assert.equal(fb.title, 'Tražimo studenta za rad od kuće');
  assert.equal(fb.url, 'https://facebook.com/groups/123/posts/456');
  assert.equal(fb.remote, true);
  assert.equal(bar.title, 'Konobar Osijek');
  assert.equal(bar.location, 'Osijek');
  assert.match(bar.url, /^https:\/\/www\.google\.com\/search\?q=/, 'no link → search fallback');
  assert.equal(bar.source, 'manual');
});
