import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { addLogos, pickIcon } from '../scraper/logos.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const img = (type = 'image/png', body = PNG) => new Response(body, { headers: { 'content-type': type } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sjf-logos-'));

test('pickIcon prefers the biggest apple-touch-icon, then the biggest icon, then /favicon.ico', () => {
  const base = 'https://acme.hr/';
  assert.equal(pickIcon(`<link rel="icon" href="/f32.png" sizes="32x32"><link rel="apple-touch-icon" href="/a120.png" sizes="120x120">
    <link rel="apple-touch-icon" href="/a180.png" sizes="180x180">`, base), 'https://acme.hr/a180.png');
  assert.equal(pickIcon('<link rel="shortcut icon" href="f16.ico"><link rel="icon" href="https://cdn.acme.hr/f192.png" sizes="192x192">', base),
    'https://cdn.acme.hr/f192.png');
  assert.equal(pickIcon('<title>no icons</title>', base), 'https://acme.hr/favicon.ico');
});

test('addLogos downloads feed logos and site icons once, links them, skips non-images', async () => {
  const dataDir = tmp();
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (url === 'https://cdn.example/a.png') return img();
    if (url === 'https://acme.hr/') return new Response('<link rel="apple-touch-icon" href="/touch.png">', { headers: { 'content-type': 'text/html' } });
    if (url === 'https://acme.hr/touch.png') return img('image/png; charset=binary');
    if (url === 'https://cdn.example/page') return new Response('<html>', { headers: { 'content-type': 'text/html' } });
    return new Response('', { status: 404 });
  };
  const jobs = [
    { id: '1', logoUrl: 'https://cdn.example/a.png' },
    { id: '2', logoUrl: 'https://cdn.example/a.png' },          // same logo, fetched once
    { id: '3', logoSite: 'acme.hr' },
    { id: '4', logoUrl: 'https://cdn.example/page' },           // not an image
    { id: '5' },
  ];
  const out = await addLogos(jobs, { dataDir, delay: 0 });
  assert.match(out[0].logo, /^logos\/[0-9a-f]{16}\.png$/);
  assert.equal(out[1].logo, out[0].logo);
  assert.match(out[2].logo, /^logos\/.+\.png$/);
  assert.equal(out[3].logo, undefined);
  assert.equal(out[4].logo, undefined);
  assert.equal(calls.filter((u) => u === 'https://cdn.example/a.png').length, 1);
  assert.ok(fs.existsSync(path.join(dataDir, out[0].logo)));
  assert.equal(out[0].logoUrl, 'https://cdn.example/a.png', 'source kept so a carried-over job finds its file next run');

  calls.length = 0;
  await addLogos(jobs, { dataDir, delay: 0 });
  assert.deepEqual(calls, [], 'cached, and the failed one waits a week before retrying');
});

test('addLogos rejects oversized images and deletes files no job uses any more', async () => {
  const dataDir = tmp();
  globalThis.fetch = async (url) => (url.includes('big') ? img('image/png', Buffer.alloc(200 * 1024)) : img());
  const first = await addLogos([{ id: 'a', logoUrl: 'https://x/small.png' }, { id: 'b', logoUrl: 'https://x/big.png' }], { dataDir, delay: 0 });
  assert.ok(first[0].logo);
  assert.equal(first[1].logo, undefined, 'over 80 KB');
  const file = path.join(dataDir, first[0].logo);
  await addLogos([{ id: 'c', logoUrl: 'https://x/other.png' }], { dataDir, delay: 0 });
  assert.equal(fs.existsSync(file), false, 'unused logo removed');
  const index = JSON.parse(fs.readFileSync(path.join(dataDir, 'logos', 'index.json'), 'utf8'));
  assert.deepEqual(Object.keys(index), ['url:https://x/other.png']);
});

test('caps downloads per run', async () => {
  const dataDir = tmp();
  globalThis.fetch = async () => img();
  const jobs = Array.from({ length: 5 }, (_, i) => ({ id: String(i), logoUrl: `https://x/${i}.png` }));
  const out = await addLogos(jobs, { dataDir, delay: 0, max: 3 });
  assert.equal(out.filter((j) => j.logo).length, 3);
});
