import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parseDetails, summarize, addDetails } from '../scraper/details.js';

const ld = (obj) => `<html><head><script type="application/ld+json">${JSON.stringify(obj)}</script></head><body></body></html>`;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test('studentski-poslovi style JSON-LD: summary, part-time, hourly pay', () => {
  const d = parseDetails(ld({
    '@context': 'https://schema.org/', '@type': 'JobPosting', title: 'Fizički posao',
    description: '<p>Detaljan opis posla: <strong>fizički posao</strong>, slaganje robe, po&scaron;tuje FIFO pravila.</p>\r\n<p><strong>Predvidivo trajanje posla: </strong>neodređeno</p>',
    employmentType: 'PART_TIME',
    baseSalary: { '@type': 'MonetaryAmount', currency: 'EUR', value: { '@type': 'QuantitativeValue', minValue: 7, maxValue: 8.5, unitText: 'HOUR' } },
  }));
  assert.equal(d.summary, 'Detaljan opis posla: fizički posao, slaganje robe, poštuje FIFO pravila. Predvidivo trajanje posla: neodređeno.');
  assert.equal(d.type, 'Part-time');
  assert.equal(d.pay, '7–8.50 €/h');
});

test('TalentLyft style: HTML-escaped description, @graph, missing @type casing', () => {
  const d = parseDetails(ld({ '@graph': [{ '@type': 'Organization' }, { '@type': 'JobPosting',
    description: '&lt;div&gt;&lt;p&gt;U Ericssonu radi oko 3000 ljudi.&lt;/p&gt;&lt;p&gt;Tražimo studente.&lt;/p&gt;&lt;/div&gt;',
    employmentType: ['INTERN', 'PART_TIME'] }] }));
  assert.equal(d.summary, 'U Ericssonu radi oko 3000 ljudi. Tražimo studente.');
  assert.equal(d.type, 'Internship, Part-time');
  assert.equal(d.pay, undefined);
});

test('falls back to meta description, ignores generic ones and broken JSON', () => {
  assert.deepEqual(parseDetails('<script type="application/ld+json">{oops</script><meta property="og:description" content="Join our quality team in Osijek.">'),
    { summary: 'Join our quality team in Osijek.' });
  assert.deepEqual(parseDetails('<meta name="description" content="Job Application for Developer at Acme">'), {});
  assert.deepEqual(parseDetails('<meta property="og:description" content="Learn more about applying for Quality Technician Jr. at Jabil">'), {});
  assert.equal(parseDetails(ld({ '@type': 'JobPosting', description: '<p>Detaljan opis posla:</p><p>Rad s podru&#x10D;ja STEM</p>' })).summary,
    'Detaljan opis posla: Rad s područja STEM.', 'numeric entities, no ":." artefacts');
  assert.deepEqual(parseDetails('<p>nothing here</p>'), {});
});

test('summarize stops at a sentence end or a word boundary', () => {
  const long = 'The first sentence of this job ad is right here. ' + 'word '.repeat(80);
  assert.equal(summarize(long, 100), 'The first sentence of this job ad is right here.');
  assert.match(summarize('Hi. ' + 'word '.repeat(80), 100), /^Hi\. word .*word…$/, 'a very short first sentence is not enough');
  assert.match(summarize('a'.repeat(10) + ' ' + 'b'.repeat(200), 50), /^a{10}…$/);
});

test('addDetails fetches each page once, caps per run, keeps pasted posts private', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sjf-'));
  const calls = [];
  globalThis.fetch = async (url) => { calls.push(url); return new Response(ld({ '@type': 'JobPosting', description: `About ${url}`, employmentType: 'FULL_TIME' })); };
  const jobs = [
    { id: 'a', url: 'https://x/a', source: 's' },
    { id: 'b', url: 'https://x/b', source: 's', salary: '7 €' },
    { id: 'c', url: 'https://x/c', source: 's', description: 'Feed text. Already here.' },
    { id: 'm', url: 'https://fb/post', source: 'manual', description: 'my private pasted text' },
    { id: 'd', url: 'https://x/d', source: 's' },
  ];
  const out = await addDetails(jobs, { dataDir, max: 2, delay: 0 });
  assert.deepEqual(calls, ['https://x/a', 'https://x/b'], 'feed descriptions and manual posts need no fetch; max 2 per run');
  assert.equal(out[0].summary, 'About https://x/a');
  assert.equal(out[0].jobType, 'Full-time');
  assert.equal(out[2].summary, 'Feed text. Already here.');
  assert.equal(out[3].summary, undefined);
  assert.equal(out[4].summary, undefined, 'over the cap → next run');

  calls.length = 0;
  const again = await addDetails(jobs, { dataDir, max: 2, delay: 0 });
  assert.deepEqual(calls, ['https://x/d'], 'cached pages are not refetched');
  assert.equal(again[1].summary, 'About https://x/b');
  assert.equal(again[1].salary, '7 €', 'feed salary wins');
});
