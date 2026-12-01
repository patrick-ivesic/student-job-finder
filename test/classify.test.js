import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../scraper/classify.js';
import { workMode, recheckLinkedIn } from '../scraper/sources/croatia.js';

const hr = (title, location, extra = {}) => classify({ title, location, market: 'hr', ...extra });
const intl = (title, location, extra = {}) => classify({ title, location, market: 'intl', remote: true, ...extra });

test('on-site jobs are kept only in Osijek', () => {
  assert.equal(hr('Student - rad u trgovini', 'Osijek', { studentSource: true }).keep, true);
  assert.equal(hr('Student - rad u trgovini', 'Zagreb', { studentSource: true }).keep, false);
  assert.equal(hr('Junior developer', 'Zagreb, Osijek').keep, true, 'multi-city listing that includes Osijek');
  assert.equal(hr('Junior developer', 'Đakovo').keep, false);
  // "Osijek-Baranja" is the county name: LinkedIn put a Slovak job in "Trnava, Osijek-Baranja, Croatia"
  assert.equal(hr('Brigádnik DBPŠ/DPČ (študenti a dohodári)', 'Trnava, Osijek-Baranja, Croatia').keep, false);
  assert.equal(hr('Student job', 'Osijek, Osijek-Baranja, Croatia').keep, true);
  assert.equal(hr('Student job', 'Osijek-Baranja, Croatia').keep, true, 'county only');
});

test('remote jobs are kept anywhere, hybrid counts as on-site', () => {
  assert.equal(hr('Junior developer', 'Remote · Zagreb', { remote: true }).keep, true);
  assert.equal(hr('Junior developer (hybrid)', 'Zagreb').keep, false);
  assert.equal(hr('Rad od kuće - student', 'Rad od kuće', { remote: true, studentSource: true }).keep, true);
});

test('Croatian general boards need an entry-level signal', () => {
  assert.equal(hr('Konobar (m/ž)', 'Osijek').keep, false);
  assert.equal(hr('Tehničar održavanja - pripravnik (m/ž)', 'Osijek').keep, true);
  assert.equal(hr('Senior Java Developer', 'Osijek').keep, false);
});

test('international: only entry-level IT in open or English-speaking markets', () => {
  assert.equal(intl('Junior Software Engineer', 'Worldwide').keep, true);
  assert.equal(intl('Software Engineer Intern', 'United Kingdom').region, 'english');
  assert.equal(intl('Junior Software Engineer', 'France').keep, false, 'region-restricted');
  // UK/US-city "remote" internships need residence there (real LinkedIn rows)
  assert.equal(intl('Software Engineering Internship', 'Remote · Dundee, Scotland, United Kingdom').keep, false);
  assert.equal(intl('Junior Software Engineer', 'Remote · London Area, United Kingdom').keep, false);
  assert.equal(intl('Junior Software Engineer', 'Remote (Europe)').keep, true);
  assert.equal(intl('Senior Software Engineer', 'Worldwide').keep, false);
  assert.equal(intl('Junior Account Executive', 'Worldwide').keep, false, 'not IT');
});

test('IT detection', () => {
  for (const t of ['C# developer', '.NET intern', 'SAP BI junior specijalist', 'Junior QA tester', 'Programer početnik', 'Studentska developerska praksa', 'Programerka (m/ž)'])
    assert.equal(hr(t, 'Osijek').it, true, t);
  for (const t of ['Konobar', 'Prodavač u trgovini', 'Spares Engineer'])
    assert.equal(hr(t, 'Osijek').it, false, t);
});

test('regressions from real scrapes', () => {
  // Himalayas tagged a Hindi writing gig "AI-Evaluator" → must not count as IT
  const writer = intl('Bilingual Hindi Writer - Evaluator', 'Worldwide', { tags: ['Bilingual-Writer', 'AI-Evaluator', 'Entry-level'] });
  assert.equal(writer.it, false);
  assert.equal(writer.keep, false);
  // a tag still makes a neutral title IT
  assert.equal(intl('Associate', 'Worldwide', { tags: ['Python', 'Entry-level'] }).it, true);
  // "Part-Time" abroad is not an entry-level signal (WeWorkRemotely contract gig)
  assert.equal(intl('Full-Stack Engineer', 'Anywhere', { description: 'Part-Time AI code evaluation, $50–$100 per hour' }).keep, false);
  // ...and a senior posting that mentions juniors in its description stays out
  assert.equal(intl('Backend Engineer', 'Worldwide', { description: 'You will mentor junior engineers.' }).keep, false);
  // on Croatian boards part-time still counts
  assert.equal(hr('Prodavač - pola radnog vremena', 'Osijek').keep, true);
  // always-open "send your CV" posts are tagged for their own tab, not mixed into the job list
  assert.equal(hr('Join Our Talent Community', 'Osijek', { allLevels: true }).openApp, true);
  assert.equal(hr('Pridružite se našoj bazi kandidata za radnike u proizvodnji!', 'Osijek', { allLevels: true }).openApp, true);
  assert.equal(hr('Pridružite se našoj bazi kandidata za radnike u proizvodnji!', 'Osijek').keep, false, 'still needs to pass the normal rules');
  const gideon = hr('Open Application (job/internship)', 'Zagreb/Osijek');
  assert.equal(gideon.keep && gideon.openApp, true, 'open internship applications stay, in their own tab');
  assert.equal('openApp' in hr('Junior developer', 'Osijek', { openApp: true }), false, 'recomputed, never carried over');
});

test('company jobs without allLevels: only trainee / junior / student posts', () => {
  const co = (title) => hr(title, 'Osijek, Croatia', { source: 'company careers' }).keep;
  for (const t of ['Graduate Trainee Program Tooling Technician', 'Quality Technician Jr.', 'Studentska developerska praksa'])
    assert.equal(co(t), true, t);
  for (const t of ['CNC Operater (m/ž)', 'Tooling Engineer', 'Injection molding operator', 'Material Handler'])
    assert.equal(co(t), false, t);
});

test('nationwide ads ("više lokacija") count only when they are student / entry-level', () => {
  const nw = (title, location = 'više lokacija') => hr(title, location, { source: 'posao.hr', nationwide: true }).keep;
  assert.equal(nw('Studentski posao (m/ž)'), true);
  assert.equal(nw('Prodavač - blagajnik, pola radnog vremena'), true);
  assert.equal(nw('Mesar (m/ž)'), false);
  assert.equal(nw('Senior student coordinator'), false);
  assert.equal(hr('Studentski posao (m/ž)', 'više lokacija').keep, false, 'without the flag, an unknown location is not Osijek');
});

test('IT jobs rank above non-IT', () => {
  assert.ok(hr('Junior developer', 'Osijek').score > hr('Student - trgovina', 'Osijek', { studentSource: true }).score);
});

test('manual paste-ins are always kept', () => {
  assert.equal(hr('Some post', '', { source: 'manual' }).keep, true);
});

test('work mode read from LinkedIn job descriptions', () => {
  assert.equal(workMode('Internship based at our London HQ. You will work in person.'), 'onsite');
  assert.equal(workMode('Flexible hybrid working model'), 'onsite');
  assert.equal(workMode('Location: Zagreb, Split'), 'onsite');
  assert.equal(workMode('This is a fully remote role, work from anywhere in Europe.'), 'remote');
  assert.equal(workMode('Location: Remote (EU)'), 'remote');
  assert.equal(workMode('We are looking for a junior Python developer.'), 'onsite', 'the ad must say remote itself');
  assert.equal(workMode('Tražimo studente za rad u našoj trgovini JYSK.'), 'onsite', 'store job labelled remote by LinkedIn');
  assert.equal(workMode('Mogućnost rada od kuće ili na daljinu.'), 'remote');
});

test('saved LinkedIn jobs: "remote" re-checked against the stored ad text every run', () => {
  const li = (description) => ({ id: 'li-1', source: 'linkedin.com', title: 'Studentski posao u JYSKu', market: 'hr',
    location: 'Remote · Zagreb, Zagreb, Croatia', remote: true, description });
  const store = recheckLinkedIn(li('Tražimo studente za rad u našoj trgovini.'));
  assert.equal(store.remote, false);
  assert.equal(store.location, 'Zagreb, Zagreb, Croatia');
  assert.equal(classify(store).keep, false, 'on-site in Zagreb → dropped');
  assert.equal(recheckLinkedIn(li('Posao je u potpunosti na daljinu.')).remote, true);
  const other = { source: 'studentski-poslovi.hr', remote: true, location: 'Rad od kuće' };
  assert.equal(recheckLinkedIn(other), other, 'other sources untouched');
});
