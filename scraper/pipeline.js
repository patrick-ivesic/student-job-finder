// Pure steps of a scrape run (no I/O), so each rule can be unit-tested. index.js wires them together.
import { classify } from './classify.js';

const DAY = 864e5;
const ageDays = (iso, now) => (now - new Date(iso)) / DAY;

// Same job posted on two boards: match on title + company, ignoring case, accents and punctuation.
export const jobKey = (j) => `${j.title}|${j.company || ''}`.toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^\p{L}\p{N}|]/gu, '');

// Company names vary between posts ("MJ Quinn" vs "M J QUINN INTEGRATED SERVICES LIMITED"): drop legal suffixes,
// then treat one name starting with the other as the same company.
const companyKey = (c = '') => jobKey({ title: '', company: c.replace(/\b(limited|ltd|llc|plc|inc|gmbh|ag|d\.?\s?o\.?\s?o|j\.?\s?d\.?\s?o\.?\s?o|obrt)\b\.?/gi, '') }).slice(1);
const sameCompany = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

// Classify raw postings, drop rejected ones and duplicates (first source wins).
export function filterAndDedupe(raw) {
  const byId = new Map();
  const byTitle = new Map();   // title key -> company keys already kept
  for (const r of raw) {
    if (!r.title || !r.url) continue;
    const { keep, ...j } = classify(r);
    if (!keep || byId.has(j.id)) continue;
    const t = jobKey({ title: j.title, company: '' });
    const c = companyKey(j.company);
    if ((byTitle.get(t) || []).some((k) => sameCompany(k, c))) continue;
    byId.set(j.id, j);
    byTitle.set(t, [...(byTitle.get(t) || []), c]);
  }
  return byId;
}

// Merge this run with the previous jobs.json. A job that disappeared stays for 7 days (manual paste-ins 30),
// or indefinitely while its source is failing, so an outage doesn't wipe the list.
// Carried-over jobs are re-classified, so a rule fix removes old false positives on the next run.
// `refresh` re-applies today's per-source settings first (e.g. a company that no longer opts into allLevels).
// `scrapedIds`: every id a source returned this run. A job still listed but now rejected by the rules goes at once.
export function mergeHistory(current, previous, { failedSources = new Set(), now = Date.now(), refresh = (j) => j, scrapedIds = new Set() } = {}) {
  const nowIso = new Date(now).toISOString();
  const old = new Map(previous.map((j) => [j.id, j]));
  const merged = [...current.values()].map((j) => ({ ...j, firstSeen: old.get(j.id)?.firstSeen || nowIso, lastSeen: nowIso }));
  for (const j of previous) {
    if (current.has(j.id) || scrapedIds.has(j.id)) continue;
    if (!(ageDays(j.lastSeen, now) < (j.source === 'manual' ? 30 : 7) || failedSources.has(j.source))) continue;
    const { keep, ...again } = classify(refresh(j));
    if (keep) merged.push(again);
  }
  return merged.sort((a, b) => b.score - a.score || (b.posted || b.firstSeen).localeCompare(a.posted || a.firstSeen));
}

// "22-8" → quiet from 22:00 to 07:59; "9-17" works too; "off" or junk → never quiet.
export function isQuiet(hour, spec = '22-8') {
  const [start, end] = String(spec).split('-').map(Number);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  return start > end ? hour >= start || hour < end : hour >= start && hour < end;
}

// Mark every current job as seen; forget ids not seen for 120 days so state.json stays small.
export function updateSeen(seen, jobs, now = Date.now()) {
  const nowIso = new Date(now).toISOString();
  const fresh = jobs.filter((j) => !seen[j.id]);
  const next = { ...seen };
  for (const j of jobs) next[j.id] ||= nowIso;
  for (const [id, t] of Object.entries(next)) if (ageDays(t, now) > 120) delete next[id];
  return { fresh, seen: next };
}

// Jobs to push this run: ones held back during quiet hours plus new ones, deduped, best first.
// mode "it" = only IT jobs. Manual paste-ins get their own confirmation instead.
export function pushQueue({ heldIds = [], fresh, jobs, mode = 'all' }) {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const held = heldIds.map((id) => byId.get(id)).filter(Boolean);
  const wanted = (j) => j.source !== 'manual' && (mode === 'it' ? j.it : true);
  const queue = [...new Map([...held, ...fresh].filter(wanted).map((j) => [j.id, j])).values()];
  return { queue: queue.sort((a, b) => b.score - a.score), hadHeld: held.length > 0 };
}

// A source that fails or returns nothing for `threshold` runs in a row raises one alert, and one more on recovery.
export function checkHealth(health, status, threshold = 6) {
  const next = structuredClone(health || {});
  const alerts = [];
  for (const [name, s] of Object.entries(status)) {
    if (name === 'manual' || s.skipped) continue;
    const h = (next[name] ||= { bad: 0, alerted: false });
    if (!s.ok || s.raw === 0) {
      h.bad++;
      if (h.bad >= threshold && !h.alerted) { alerts.push({ type: 'down', name, status: s }); h.alerted = true; }
    } else {
      if (h.alerted) alerts.push({ type: 'up', name, status: s });
      next[name] = { bad: 0, alerted: false };
    }
  }
  return { health: next, alerts };
}
