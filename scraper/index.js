// One scrape run: scrape → classify + dedupe → merge with history → notify → save.
// Rules live in pipeline.js / classify.js (unit-tested); this file only does I/O.
import fs from 'fs';
import * as hr from './sources/croatia.js';
import * as intl from './sources/remote.js';
import { companies, websiteFor, withCompanySettings, SOURCE as COMPANY_SOURCE } from './sources/companies.js';
import * as push from './ntfy.js';
import { filterAndDedupe, mergeHistory, isQuiet, updateSeen, pushQueue, checkHealth } from './pipeline.js';
import { addDetails } from './details.js';
import { addLogos } from './logos.js';

const DRY = process.argv.includes('--dry');   // scrape and write jobs.json, but no pushes and no state changes
const JOBS_FILE = 'data/jobs.json';
const STATE_FILE = 'data/state.json';
const APP_URL = process.env.APP_URL || '';
const MAX_PUSH = 8;
// Settings (GitHub repo variables): NOTIFY_QUIET="22-8" (hours, Zagreb time; "off" = no quiet hours), NOTIFY_MODE="all" | "it"
const QUIET = process.env.NOTIFY_QUIET || '22-8';
const MODE = process.env.NOTIFY_MODE || 'all';

const sources = {
  'studentski-poslovi.hr': hr.studentskiPoslovi, 'posao.hr': hr.posaoHr, 'linkedin.com': hr.linkedin,
  'remotive.com': intl.remotive, 'remoteok.com': intl.remoteOk, 'arbeitnow.com': intl.arbeitnow,
  'jobicy.com': intl.jobicy, 'weworkremotely.com': intl.weWorkRemotely,
  [COMPANY_SOURCE]: companies,
};

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const db = readJson(JOBS_FILE, { jobs: [] });
const state = readJson(STATE_FILE, { seen: {} });
const firstRun = Object.keys(state.seen).length === 0;
const now = new Date().toISOString();
const live = push.enabled && !DRY;

// 1. scrape: every source is isolated, a failure is recorded and shown in the app
const status = {};
const results = await Promise.all(Object.entries(sources).map(async ([name, fn]) => {
  const t = Date.now();
  try {
    const jobs = await fn({ dry: DRY });
    status[name] = { ok: true, raw: jobs.length, ms: Date.now() - t, ...(jobs.skipped && { skipped: true }) };
    return jobs;
  } catch (e) {
    status[name] = { ok: false, error: e.message.slice(0, 200) };
    console.warn(`✗ ${name}: ${e.message}`);
    return [];
  }
}));
const scraped = results.flat();

// manual paste-ins: posts you share to the "<topic>-add" ntfy topic
if (live) {
  try {
    const inbox = await push.readInbox(state.inboxSince);
    state.inboxSince = inbox.next;
    scraped.push(...inbox.jobs);
    status.manual = { ok: true, raw: inbox.jobs.length };
  } catch (e) { status.manual = { ok: false, error: e.message }; }
}

// 2. classify + filter + dedupe, 3. merge with history
const current = filterAndDedupe(scraped);
for (const [name, s] of Object.entries(status)) s.kept = [...current.values()].filter((j) => j.source === name).length;
const scrapedIds = new Set(scraped.map((j) => j.id));   // still listed by their source, even if now rejected
const failedSources = new Set(Object.entries(status).filter(([, s]) => !s.ok).map(([n]) => n));
// 3b. details for the app (summary / pay / job type): each job page fetched once, cached in data/details.json
// jobs from a source that was removed from the list above disappear at once instead of lingering for 7 days
const known = (j) => j.source === 'manual' || j.source in sources;
// 3c. company logos, downloaded once into data/logos so the app only loads its own files
const withSite = (j) => (j.source === COMPANY_SOURCE && !j.logoSite && websiteFor(j.company) ? { ...j, logoSite: websiteFor(j.company) } : j);
const merged = await addLogos((await addDetails(mergeHistory(current, db.jobs.filter(known), { failedSources, refresh: (j) => hr.recheckLinkedIn(withCompanySettings(j)), scrapedIds }))).map(withSite));

// 4. notify (ntfy push)
const { fresh, seen } = updateSeen(state.seen, merged);
state.seen = seen;

const notify = async (msg) => { try { await push.send(msg); } catch (e) { console.warn('push', e.message); } };
const appLink = APP_URL ? [{ action: 'view', label: 'Open app', url: APP_URL }] : [];
const zg = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Zagreb' }); // "YYYY-MM-DD HH:MM:SS"
const today = zg.slice(0, 10);
const hour = +zg.slice(11, 13);

if (live) {
  if (!state.pushWelcomed) {
    await notify({ title: '🚀 Student Job Finder connected', message: `Tracking ${merged.length} jobs. You'll get a ping for every new one.`, click: APP_URL, tags: ['tada'], actions: appLink });
    state.pushWelcomed = now;
  } else if (!firstRun) {
    // new jobs found during quiet hours wait in state.held and go out together in the morning
    const { queue, hadHeld } = pushQueue({ heldIds: state.held, fresh, jobs: merged, mode: MODE });
    if (isQuiet(hour, QUIET)) {
      state.held = queue.map((j) => j.id);
    } else {
      if (hadHeld) await notify({ title: `🌅 ${queue.length} new job${queue.length === 1 ? '' : 's'} overnight`, message: queue.slice(0, 5).map((j) => `• ${j.title}`).join('\n'), click: APP_URL, tags: ['briefcase'], actions: appLink });
      else {
        for (const j of queue.slice(0, MAX_PUSH)) await notify(push.jobPush(j));
        if (queue.length > MAX_PUSH) await notify({ title: `+${queue.length - MAX_PUSH} more new jobs`, message: 'Open the app to see them all.', click: APP_URL, tags: ['briefcase'], actions: appLink });
      }
      state.held = [];
    }
    for (const j of fresh.filter((j) => j.source === 'manual')) await notify({ title: '✅ Added to the app', message: j.title, click: APP_URL, priority: 2 });
  }

  // health: a source that fails or returns nothing for 6 runs in a row (~3 h) → one alert, and one when it recovers
  const { health, alerts } = checkHealth(state.health, status);
  state.health = health;
  for (const a of alerts) {
    if (a.type === 'down') await notify({ title: `⚠️ Source down: ${a.name}`, message: a.status.ok ? 'It returned no jobs for ~3 hours. The site layout or API probably changed.' : `Failing for ~3 hours: ${a.status.error}`, tags: ['warning'], priority: 3 });
    else await notify({ title: `✅ ${a.name} works again`, message: `${a.status.raw} jobs scanned this run.`, tags: ['white_check_mark'], priority: 2 });
  }
}

// 4b. daily reminder (first run after 09:00 Zagreb time): check login-only Student servis ads + 24h digest
if (live && state.lastReminder !== today && hour >= 9) {
  const last24 = merged.filter((j) => Date.now() - new Date(j.firstSeen) < 864e5);
  await notify({
    title: '☀️ Dobro jutro! Daily job check',
    message: [
      `📊 Last 24h: ${last24.length} new jobs (${last24.filter((j) => j.it).length} IT) · ${merged.length} total`,
      ...last24.filter((j) => j.it).slice(0, 3).map((j) => `• ${j.title}`),
      '',
      '🔒 Student servis Osijek ads need your AAI login. Tap a button to check them.',
      '↪️ Found a good post? Share it to your "-add" topic in the ntfy app.',
    ].join('\n'),
    click: APP_URL,
    tags: ['sunny'],
    actions: [
      { action: 'view', label: 'Student servis', url: 'https://www.stucos.unios.hr/studentski-servis/oglasi-za-posao/' },
      { action: 'view', label: 'Facebook', url: 'https://www.facebook.com/pages/Studentski-servis-Osijek-Studentski-centar-u-Osijeku/138315679674425' },
      ...appLink,
    ],
  });
  state.lastReminder = today;
}

// 5. save
fs.mkdirSync('data', { recursive: true });
// jobs.json is public (site + repo): keep the text of posts you pasted in private, only title + link are published
const publicJobs = merged.map((j) => (j.source === 'manual' ? { ...j, description: undefined, summary: undefined } : j));
fs.writeFileSync(JOBS_FILE, JSON.stringify({ updated: now, status, jobs: publicJobs }, null, 1));
if (!DRY) fs.writeFileSync(STATE_FILE, JSON.stringify(state));

console.table(status);
console.log(`Total ${merged.length} jobs, ${fresh.length} new${firstRun ? ' (first run, seeding)' : ''}.`);
