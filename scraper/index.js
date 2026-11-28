import fs from 'fs';
import { classify } from './classify.js';
import * as hr from './sources/croatia.js';
import * as intl from './sources/remote.js';
import { companies, SOURCE as COMPANY_SOURCE } from './sources/companies.js';
import * as push from './ntfy.js';

const DRY = process.argv.includes('--dry');
const JOBS_FILE = 'data/jobs.json';
const STATE_FILE = 'data/state.json';
const APP_URL = process.env.APP_URL || '';
const MAX_PUSH = 8;

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const key = (j) => `${j.title}|${j.company}`.toLowerCase().replace(/[^a-z0-9|]/g, '');

const sources = {
  'studentski-poslovi.hr': hr.studentskiPoslovi, 'moj-posao.net': hr.mojPosao, 'linkedin.com': hr.linkedin,
  'remotive.com': intl.remotive, 'remoteok.com': intl.remoteOk, 'arbeitnow.com': intl.arbeitnow,
  'himalayas.app': intl.himalayas, 'jobicy.com': intl.jobicy, 'weworkremotely.com': intl.weWorkRemotely,
  [COMPANY_SOURCE]: companies,
};

const db = readJson(JOBS_FILE, { jobs: [] });
const state = readJson(STATE_FILE, { seen: {} });
const firstRun = Object.keys(state.seen).length === 0;
const now = new Date().toISOString();

// 1. scrape
const status = {};
const results = await Promise.allSettled(Object.entries(sources).map(async ([name, fn]) => {
  const t = Date.now();
  try {
    const jobs = await fn();
    status[name] = { ok: true, raw: jobs.length, ms: Date.now() - t, ...(jobs.skipped && { skipped: true }) };
    return jobs;
  } catch (e) {
    status[name] = { ok: false, error: e.message.slice(0, 200) };
    console.warn(`✗ ${name}: ${e.message}`);
    return [];
  }
}));
const scraped = results.flatMap((r) => r.value || []);

// manual paste-ins: posts you share to the "<topic>-add" ntfy topic
if (push.enabled && !DRY) {
  try {
    const inbox = await push.readInbox(state.inboxSince);
    state.inboxSince = inbox.next;
    scraped.push(...inbox.jobs);
    status.manual = { ok: true, raw: inbox.jobs.length };
  } catch (e) { status.manual = { ok: false, error: e.message }; }
}

// 2. classify + filter + dedupe
const byId = new Map();
const byKey = new Set();
for (const raw of scraped) {
  if (!raw.title || !raw.url) continue;
  const j = classify(raw);
  if (!j.keep) continue;
  delete j.keep;
  if (byId.has(j.id) || byKey.has(key(j))) continue;
  byId.set(j.id, j);
  byKey.add(key(j));
}
for (const [name, s] of Object.entries(status)) s.kept = [...byId.values()].filter((j) => j.source === name).length;

// 3. merge with history (keep jobs still listed, or seen in the last 7 days / manual ones for 30)
const old = new Map(db.jobs.map((j) => [j.id, j]));
const merged = [];
for (const j of byId.values()) merged.push({ ...j, firstSeen: old.get(j.id)?.firstSeen || now, lastSeen: now });
const failed = new Set(Object.entries(status).filter(([, s]) => !s.ok).map(([n]) => n));
for (const j of db.jobs) {
  if (byId.has(j.id)) continue;
  const age = (Date.now() - new Date(j.lastSeen)) / 864e5;
  if (age < (j.source === 'manual' ? 30 : 7) || failed.has(j.source)) merged.push(j);
}
merged.sort((a, b) => b.score - a.score || (b.posted || b.firstSeen).localeCompare(a.posted || a.firstSeen));

// 4. notify (ntfy push)
const fresh = merged.filter((j) => !state.seen[j.id]);
for (const j of merged) state.seen[j.id] ||= now;
for (const [id, t] of Object.entries(state.seen)) if ((Date.now() - new Date(t)) / 864e5 > 120) delete state.seen[id];

const notify = async (msg) => { try { await push.send(msg); } catch (e) { console.warn('push', e.message); } };
const appLink = APP_URL ? [{ action: 'view', label: 'Open app', url: APP_URL }] : [];

// Settings (GitHub repo variables): NOTIFY_QUIET="22-8" (hours, Zagreb time; "off" = no quiet hours), NOTIFY_MODE="all" | "it"
const zg = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Zagreb' }); // "YYYY-MM-DD HH:MM:SS"
const today = zg.slice(0, 10);
const hour = +zg.slice(11, 13);
const [qs, qe] = (process.env.NOTIFY_QUIET || '22-8').split('-').map(Number);   // "off" → NaN → never quiet
const quiet = Number.isFinite(qs) && Number.isFinite(qe) && (qs > qe ? hour >= qs || hour < qe : hour >= qs && hour < qe);
const wanted = (j) => (process.env.NOTIFY_MODE === 'it' ? j.it : true);

if (push.enabled && !DRY) {
  if (!state.pushWelcomed) {
    await notify({ title: '🚀 Student Job Finder connected', message: `Tracking ${merged.length} jobs. You'll get a ping for every new one.`, click: APP_URL, tags: ['tada'], actions: appLink });
    state.pushWelcomed = now;
  } else if (!firstRun) {
    // new jobs found during quiet hours wait in state.held and go out together in the morning
    const held = (state.held || []).map((id) => merged.find((j) => j.id === id)).filter(Boolean);
    const queue = [...new Map([...held, ...fresh.filter((j) => j.source !== 'manual')].filter(wanted).map((j) => [j.id, j])).values()]
      .sort((a, b) => b.score - a.score);
    if (quiet) {
      state.held = queue.map((j) => j.id);
    } else {
      if (held.length) await notify({ title: `🌅 ${queue.length} new job${queue.length === 1 ? '' : 's'} overnight`, message: queue.slice(0, 5).map((j) => `• ${j.title}`).join('\n'), click: APP_URL, tags: ['briefcase'], actions: appLink });
      else {
        for (const j of queue.slice(0, MAX_PUSH)) await notify(push.jobPush(j));
        if (queue.length > MAX_PUSH) await notify({ title: `+${queue.length - MAX_PUSH} more new jobs`, message: 'Open the app to see them all.', click: APP_URL, tags: ['briefcase'], actions: appLink });
      }
      state.held = [];
    }
    for (const j of fresh.filter((j) => j.source === 'manual')) await notify({ title: '✅ Added to the app', message: j.title, click: APP_URL, priority: 2 });
  }

  // health: a source that fails or returns nothing for 6 runs in a row (~3 h) → one alert, and one when it recovers
  state.health ||= {};
  for (const [name, s] of Object.entries(status)) {
    if (name === 'manual' || s.skipped) continue;
    const h = (state.health[name] ||= { bad: 0, alerted: false });
    if (!s.ok || s.raw === 0) {
      h.bad++;
      if (h.bad >= 6 && !h.alerted) {
        await notify({ title: `⚠️ Source down: ${name}`, message: s.ok ? 'It returned no jobs for ~3 hours. The site layout or API probably changed.' : `Failing for ~3 hours: ${s.error}`, tags: ['warning'], priority: 3 });
        h.alerted = true;
      }
    } else {
      if (h.alerted) await notify({ title: `✅ ${name} works again`, message: `${s.raw} jobs scanned this run.`, tags: ['white_check_mark'], priority: 2 });
      state.health[name] = { bad: 0, alerted: false };
    }
  }
}

// 4b. daily reminder (first run after 09:00 Zagreb time): check login-only Student servis ads + 24h digest
if (push.enabled && !DRY && state.lastReminder !== today && hour >= 9) {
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
const publicJobs = merged.map((j) => (j.source === 'manual' ? { ...j, description: undefined } : j));
fs.writeFileSync(JOBS_FILE, JSON.stringify({ updated: now, status, jobs: publicJobs }, null, 1));
if (!DRY) fs.writeFileSync(STATE_FILE, JSON.stringify(state));

console.table(status);
console.log(`Total ${merged.length} jobs, ${fresh.length} new${firstRun ? ' (first run, seeding)' : ''}.`);
