// Classification rules:
//  - On-site (incl. hybrid) jobs must be in Osijek.
//  - Remote/online jobs: no location limit.
//  - Croatian sources: any student job.  International sources: only entry-level IT.

const norm = (s = '') => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');

const IT_RE = /\b(software|developer\w*|develop(ment)?|programer\w*|programmer|programiran\w*|programsk\w*|razvoj softvera|software engineer|support engineer|data engineer|qa engineer|test engineer|frontend|front-end|backend|back-end|full[- ]?stack|web|mobile|android|ios|flutter|react|angular|vue|node|javascript|typescript|python|java|kotlin|swift|c\+\+|c#|\.net|php|golang|rust|sql|data|machine learning|\bml\b|\bai\b|devops|cloud|cyber|security|qa|tester|testiranj|test automation|embedded|ugradbeni|it support|helpdesk|sysadmin|sistem ?admin|network|mrez|ux|ui|game dev|unity|unreal|informati|racunal|computer|tech|sap|erp|business intelligence)\b/;
const ENTRY_RE = /\b(intern(ship)?s?|junior|jr\.?|student(ski|ica|i|a)?|trainee|graduate|entry[- ]level|praksa|praktikant|pripravni(k|ca)|apprentice|working student|werkstudent)\b/;
// Part-time is a student signal on Croatian boards, but abroad it says nothing about seniority.
const PART_TIME_RE = /\b(part[- ]time|honorarn\w*|pola radnog)\b/;
// Titles that are not IT even when a tag says "AI" or "data" (AI evaluator, data entry, content gigs).
const NON_IT_TITLE_RE = /\b(writer|evaluator|annotat\w*|translat\w*|transcri\w*|content|copywrit\w*|tutor|sales|marketing|account executive|recruit\w*|customer|data entry)\b/;
// Always-open "send us your CV" posts: not one specific opening, shown in their own tab in the app.
const OPEN_APP_RE = /\b(talent (community|pool|network)|bazi? kandidata|open application|(spontaneous|unsolicited|general|speculative) application|otvorena prijava|otvorene prijave|opca prijava)\b/;
const REMOTE_RE = /\b(remote|rad od kuce|od kuce|online|work from home|wfh|na daljinu|anywhere|telecommut|distributed)\b/;
const HYBRID_RE = /\b(hybrid|hibrid)/;
const SENIOR_RE = /\b(senior|sr\.|lead|principal|staff|head of|director|manager|architect|vp)\b/;
const ENGLISH_RE = /\b(usa|united states|us only|u\.s\.|uk|united kingdom|england|ireland|canada|australia|new zealand|north america)\b/;
const OPEN_RE = /\b(worldwide|anywhere|global|europe|emea|eu\b|european|croatia|hrvatska|cet|cest)\b/;

export function classify(job) {
  const loc = norm(job.location);
  const text = norm(`${job.title} ${job.tags?.join(' ') || ''} ${job.description || ''}`);
  const all = `${text} ${loc}`;

  const title = norm(job.title);
  const tags = norm(job.tags?.join(' ') || '');
  const isIt = (s) => IT_RE.test(s) || /c\+\+|c#|\.net/.test(s);
  const it = isIt(title) || (isIt(tags) && !NON_IT_TITLE_RE.test(title));
  const entry = job.market === 'intl'
    ? ENTRY_RE.test(`${title} ${tags}`)                        // abroad: descriptions mention "mentor juniors" etc., trust title + tags only
    : ENTRY_RE.test(all) || PART_TIME_RE.test(all) || job.studentSource === true;
  const senior = SENIOR_RE.test(title);
  const hybrid = HYBRID_RE.test(all);
  const remote = !hybrid && (job.remote === true || REMOTE_RE.test(loc) || REMOTE_RE.test(title));
  // "Osijek-Baranja" is the county: "Trnava, Osijek-Baranja" (a LinkedIn mismatch) is not Osijek; the county alone counts
  const COUNTY = /osijek[- ]baranj\w*( county| zupanija)?/g;
  const osijek = /osijek/.test(loc.replace(COUNTY, '')) || /^\s*osijek[- ]baranj/.test(loc) || (!loc && /osijek/.test(text));

  let region = 'croatia';
  if (job.market === 'intl') {
    if (OPEN_RE.test(loc) || !loc) region = 'open';
    else if (ENGLISH_RE.test(loc)) region = 'english';
    else region = 'restricted';
  }

  // --- rules ---
  // "više lokacija" / all-of-Croatia ads (chains hiring students everywhere) may include Osijek: allowed when entry-level
  const nationwide = job.nationwide === true && !remote && !osijek;

  let keep;
  if (!remote && !osijek && !nationwide) keep = false;  // on-site outside Osijek
  else if (nationwide) keep = (entry || job.studentSource) && !senior;
  else if (job.market === 'intl') keep = it && entry && !senior && region === 'open';   // abroad: only if open to Croatia (worldwide / Europe / EU)
  else keep = (entry || job.studentSource || job.allLevels) && !senior;   // allLevels: per-company opt-in (companies.json)
  const openApp = OPEN_APP_RE.test(title);
  if (job.source === 'manual') keep = true;             // manual paste-ins always kept

  let score = 0;
  if (it) score += 50;
  if (job.market !== 'intl') score += 30;
  if (osijek) score += 15;
  if (entry) score += 10;
  if (region === 'restricted') score -= 20;
  const ageDays = (Date.now() - new Date(job.posted || Date.now())) / 864e5;
  score += Math.max(0, 14 - ageDays);

  const { openApp: _, ...rest } = job;   // recomputed every run, so a rule change also updates old jobs
  return { ...rest, it, remote, osijek, region, ...(openApp && { openApp: true }), keep: Boolean(keep), score: Math.round(score) };
}
