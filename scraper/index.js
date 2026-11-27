import fs from 'fs';
import { classify } from './classify.js';
import * as hr from './sources/croatia.js';
import * as intl from './sources/remote.js';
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
    status[name] = { ok: true, raw: jobs.length, ms: Date.now() - t };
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

if (push.enabled && !DRY) {
  if (!state.pushWelcomed) {
    await notify({ title: '🚀 Student Job Finder connected', message: `Tracking ${merged.length} jobs. You'll get a ping for every new one.`, click: APP_URL, tags: ['tada'], actions: appLink });
    state.pushWelcomed = now;
  } else if (!firstRun) {
    const real = fresh.filter((j) => j.source !== 'manual');
    for (const j of real.slice(0, MAX_PUSH)) await notify(push.jobPush(j));
    if (real.length > MAX_PUSH) await notify({ title: `+${real.length - MAX_PUSH} more new jobs`, message: 'Open the app to see them all.', click: APP_URL, tags: ['briefcase'], actions: appLink });
    for (const j of fresh.filter((j) => j.source === 'manual')) await notify({ title: '✅ Added to the app', message: j.title, click: APP_URL, priority: 2 });
  }
}

// 4b. daily reminder (first run after 09:00 Zagreb time): check login-only Student servis ads + 24h digest
const zg = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Zagreb' }); // "YYYY-MM-DD HH:MM:SS"
const today = zg.slice(0, 10);
if (push.enabled && !DRY && state.lastReminder !== today && +zg.slice(11, 13) >= 9) {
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
fs.writeFileSync(JOBS_FILE, JSON.stringify({ updated: now, status, jobs: merged }, null, 1));
if (!DRY) fs.writeFileSync(STATE_FILE, JSON.stringify(state));

console.table(status);
console.log(`Total ${merged.length} jobs, ${fresh.length} new${firstRun ? ' (first run, seeding)' : ''}.`);
