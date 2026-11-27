import fs from 'fs';
import { classify } from './classify.js';
import * as hr from './sources/croatia.js';
import * as intl from './sources/remote.js';
import * as tg from './telegram.js';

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
const state = readJson(STATE_FILE, { tgOffset: 0, seen: {} });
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
let scraped = results.flatMap((r) => r.value || []);

if (tg.enabled && !DRY) {
  try {
    const inbox = await tg.readInbox(state.tgOffset);
    state.tgOffset = inbox.next;
    scraped.push(...inbox.jobs);
    status.telegram = { ok: true, raw: inbox.jobs.length };
  } catch (e) { status.telegram = { ok: false, error: e.message }; }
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
  if (age < (j.source === 'telegram' ? 30 : 7) || failed.has(j.source)) merged.push(j);
}
merged.sort((a, b) => b.score - a.score || (b.posted || b.firstSeen).localeCompare(a.posted || a.firstSeen));

// 4. notify
const fresh = merged.filter((j) => !state.seen[j.id]);
for (const j of merged) state.seen[j.id] ||= now;
for (const [id, t] of Object.entries(state.seen)) if ((Date.now() - new Date(t)) / 864e5 > 120) delete state.seen[id];

if (tg.enabled && !DRY && fresh.length) {
  if (firstRun) {
    await tg.send(`🚀 Student Job Finder is live! Tracking <b>${merged.length}</b> jobs. You'll get a ping for every new one.${APP_URL ? `\n${APP_URL}` : ''}`);
  } else {
    for (const j of fresh.filter((j) => j.source !== 'telegram').slice(0, MAX_PUSH)) await tg.send(`🆕 ${tg.formatJob(j)}`);
    if (fresh.length > MAX_PUSH) await tg.send(`…and <b>${fresh.length - MAX_PUSH}</b> more new jobs${APP_URL ? `: ${APP_URL}` : ''}`);
  }
}

// 5. save
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync(JOBS_FILE, JSON.stringify({ updated: now, status, jobs: merged }, null, 1));
if (!DRY) fs.writeFileSync(STATE_FILE, JSON.stringify(state));

console.table(status);
console.log(`Total ${merged.length} jobs, ${fresh.length} new${firstRun ? ' (first run, seeding)' : ''}.`);
