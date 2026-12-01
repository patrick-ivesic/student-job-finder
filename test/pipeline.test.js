import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobKey, filterAndDedupe, mergeHistory, isQuiet, updateSeen, pushQueue, checkHealth } from '../scraper/pipeline.js';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const daysAgo = (d) => new Date(NOW - d * 864e5).toISOString();
const job = (id, extra = {}) => ({ id, title: `Junior developer ${id}`, company: 'Acme', location: 'Osijek', url: `https://x/${id}`, market: 'hr', source: 'a', score: 50, ...extra });

test('jobKey ignores case, accents and punctuation', () => {
  assert.equal(jobKey({ title: 'Čistač/čistačica', company: 'Reklamart d.o.o.' }), jobKey({ title: 'cistac cistacica', company: 'REKLAMART DOO' }));
  assert.notEqual(jobKey({ title: 'Čistač', company: 'A' }), jobKey({ title: 'Kuhar', company: 'A' }), 'Croatian titles must not collapse to the same key');
});

test('filterAndDedupe drops rejected, incomplete and duplicate postings', () => {
  const out = filterAndDedupe([
    job('1'),
    job('1'),                                                        // same id
    job('2', { title: 'Junior Developer 1', company: 'ACME' }),       // same title + company from another board
    job('3', { location: 'Zagreb' }),                                 // on-site outside Osijek
    job('4', { url: '' }),                                            // no link
    job('5', { title: 'Senior Developer' }),
  ]);
  assert.deepEqual([...out.keys()], ['1']);
  assert.equal('keep' in out.get('1'), false, 'internal flag is not published');
});

test('mergeHistory keeps firstSeen, expires old jobs, and survives source outages', () => {
  const previous = [
    job('kept', { firstSeen: daysAgo(3), lastSeen: daysAgo(1) }),
    job('gone-recent', { firstSeen: daysAgo(5), lastSeen: daysAgo(2) }),
    job('gone-old', { firstSeen: daysAgo(20), lastSeen: daysAgo(8) }),
    job('manual', { source: 'manual', firstSeen: daysAgo(20), lastSeen: daysAgo(20) }),
    job('outage', { source: 'down', firstSeen: daysAgo(30), lastSeen: daysAgo(30) }),
  ];
  const current = new Map([['kept', job('kept')], ['new', job('new', { score: 500 })]]);
  const merged = mergeHistory(current, previous, { failedSources: new Set(['down']), now: NOW });
  const ids = merged.map((j) => j.id);
  assert.deepEqual(ids.sort(), ['gone-recent', 'kept', 'manual', 'new', 'outage']);
  const kept = merged.find((j) => j.id === 'kept');
  assert.equal(kept.firstSeen, daysAgo(3));
  assert.equal(kept.lastSeen, new Date(NOW).toISOString());
  assert.equal(mergeHistory(current, previous, { now: NOW })[0].id, 'new', 'sorted by score');
});

test('mergeHistory applies rule changes to carried-over jobs', () => {
  const previous = [
    job('pool', { title: 'Senior Developer', firstSeen: daysAgo(2), lastSeen: daysAgo(1) }),
    job('ok', { firstSeen: daysAgo(2), lastSeen: daysAgo(1) }),
  ];
  assert.deepEqual(mergeHistory(new Map(), previous, { now: NOW }).map((j) => j.id), ['ok']);
});

test('a job its source still lists but the rules now reject is dropped at once, not kept 7 days', () => {
  const previous = [job('li-1', { title: 'Material Handler', allLevels: true, firstSeen: daysAgo(3), lastSeen: daysAgo(1) })];
  assert.equal(mergeHistory(new Map(), previous, { now: NOW }).length, 1);
  assert.deepEqual(mergeHistory(new Map(), previous, { now: NOW, scrapedIds: new Set(['li-1']) }), []);
});

test('filterAndDedupe: same title, company spelled two ways (real LinkedIn pair)', () => {
  const out = filterAndDedupe([
    job('a', { title: 'Junior Software Developer', company: 'MJ Quinn' }),
    job('b', { title: 'JUNIOR SOFTWARE DEVELOPER', company: 'M J QUINN INTEGRATED SERVICES LIMITED' }),
    job('c', { title: 'Junior Software Developer', company: 'Mono d.o.o.' }),
  ]);
  assert.deepEqual([...out.keys()], ['a', 'c']);
});

test('mergeHistory re-applies current settings to carried-over jobs (allLevels switched off)', () => {
  const factory = job('op', { title: 'Material Handler', allLevels: true, firstSeen: daysAgo(3), lastSeen: daysAgo(1) });
  assert.equal(mergeHistory(new Map(), [factory], { now: NOW }).length, 1, 'stale flag alone would keep it');
  const refresh = ({ allLevels, ...j }) => j;
  assert.deepEqual(mergeHistory(new Map(), [factory], { now: NOW, refresh }), []);
});

test('isQuiet handles overnight, daytime and disabled windows', () => {
  assert.equal(isQuiet(23, '22-8'), true);
  assert.equal(isQuiet(3, '22-8'), true);
  assert.equal(isQuiet(8, '22-8'), false);
  assert.equal(isQuiet(12, '22-8'), false);
  assert.equal(isQuiet(10, '9-17'), true);
  assert.equal(isQuiet(17, '9-17'), false);
  assert.equal(isQuiet(23, 'off'), false);
  assert.equal(isQuiet(23, undefined), true, 'default is 22-8');
});

test('updateSeen returns only unseen jobs and prunes ids older than 120 days', () => {
  const { fresh, seen } = updateSeen({ a: daysAgo(1), old: daysAgo(200) }, [job('a'), job('b')], NOW);
  assert.deepEqual(fresh.map((j) => j.id), ['b']);
  assert.deepEqual(Object.keys(seen).sort(), ['a', 'b']);
  assert.equal(seen.a, daysAgo(1));
});

test('pushQueue merges held + fresh, skips manual, honours IT-only mode', () => {
  const jobs = [job('h', { score: 10 }), job('n', { score: 80, it: true }), job('m', { source: 'manual' }), job('x', { score: 30 })];
  const fresh = [jobs[1], jobs[2], jobs[0]];
  const { queue, hadHeld } = pushQueue({ heldIds: ['h', 'deleted'], fresh, jobs });
  assert.deepEqual(queue.map((j) => j.id), ['n', 'h'], 'deduped, manual skipped, best first');
  assert.equal(hadHeld, true);
  assert.deepEqual(pushQueue({ fresh, jobs, mode: 'it' }).queue.map((j) => j.id), ['n']);
  assert.equal(pushQueue({ fresh: [], jobs }).hadHeld, false);
});

test('checkHealth alerts once after 6 bad runs and once on recovery', () => {
  let health = {};
  const alertsSeen = [];
  const run = (status) => { const r = checkHealth(health, status); health = r.health; alertsSeen.push(...r.alerts.map((a) => `${a.type}:${a.name}`)); };
  for (let i = 0; i < 8; i++) run({ a: { ok: false, error: 'x' }, b: { ok: true, raw: 0 }, c: { ok: true, raw: 5 }, skip: { ok: true, raw: 0, skipped: true }, manual: { ok: true, raw: 0 } });
  assert.deepEqual(alertsSeen, ['down:a', 'down:b']);
  run({ a: { ok: true, raw: 3 } });
  assert.deepEqual(alertsSeen, ['down:a', 'down:b', 'up:a']);
  assert.equal(health.skip, undefined);
  assert.equal(health.manual, undefined);
});
