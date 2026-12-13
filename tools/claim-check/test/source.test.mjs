import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { htmlToText, looksLikeNotFound, robotsAllows, SourceFetcher, USER_AGENT } from '../src/source.mjs';
import { PAGE_HTML } from './helpers.mjs';

test('page text keeps the article and drops scripts, navigation and footers', () => {
  const text = htmlToText(PAGE_HTML);
  assert.match(text, /“8,906 troops, 1,100 loyalists and 553 children”/);
  assert.match(text, /170 ships in the harbor — far more/);
  assert.match(text, /March 17\./);
  assert.doesNotMatch(text, /tracking|Menu with|Copyright|color: red/);
  assert.ok(text.split('\n').length >= 4, 'paragraphs stay on their own lines');
});

test('robots.txt rules: longest match wins, missing file allows', () => {
  const robots = 'User-agent: *\nDisallow: /search\nDisallow: /private/\nAllow: /private/ok\n';
  assert.equal(robotsAllows(robots, '/learn/page.htm'), true);
  assert.equal(robotsAllows(robots, '/search?q=x'), false);
  assert.equal(robotsAllows(robots, '/private/x'), false);
  assert.equal(robotsAllows(robots, '/private/ok/page'), true);
  assert.equal(robotsAllows('', '/anything'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /a\nAllow: /a\n', '/a/b'), true);
});

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const route = routes[url];
    const r = typeof route === 'function' ? route(calls.filter((c) => c.url === url).length) : route;
    if (!r) return new Response('missing', { status: 404 });
    return new Response(r.body ?? '', { status: r.status ?? 200 });
  };
  return { impl, calls };
}

async function fetcher(routes, extra = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'claim-check-'));
  const fake = fakeFetch(routes);
  return { f: new SourceFetcher({ cacheDir: dir, fetchImpl: fake.impl, minIntervalMs: 0, ...extra }), fake, dir };
}

test('a page is fetched once, with the tool\'s user agent, then served from the cache', async () => {
  const { f, fake } = await fetcher({
    'https://example.org/robots.txt': { body: 'User-agent: *\nDisallow: /search' },
    'https://example.org/page': { body: PAGE_HTML },
  });
  const first = await f.get('https://example.org/page');
  const second = await f.get('https://example.org/page');
  assert.equal(first.ok, true);
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.equal(second.text, first.text);
  const pageCalls = fake.calls.filter((c) => c.url.endsWith('/page'));
  assert.equal(pageCalls.length, 1);
  assert.equal(pageCalls[0].init.headers['user-agent'], USER_AGENT);
});

test('a page robots.txt disallows is reported unavailable, not fetched', async () => {
  const { f, fake } = await fetcher({
    'https://example.org/robots.txt': { body: 'User-agent: *\nDisallow: /' },
    'https://example.org/page': { body: PAGE_HTML },
  });
  const r = await f.get('https://example.org/page');
  assert.equal(r.ok, false);
  assert.match(r.error, /robots/);
  assert.equal(fake.calls.filter((c) => c.url.endsWith('/page')).length, 0);
});

test('a 503 is retried and a 404 is not', async () => {
  const { f, fake } = await fetcher({
    'https://example.org/flaky': (n) => (n === 1 ? { status: 503 } : { body: PAGE_HTML }),
    'https://example.org/gone': { status: 404 },
  });
  assert.equal((await f.get('https://example.org/flaky')).ok, true);
  const gone = await f.get('https://example.org/gone');
  assert.equal(gone.ok, false);
  assert.equal(gone.status, 404);
  assert.equal(fake.calls.filter((c) => c.url.endsWith('/gone')).length, 1);
});

test('offline mode reads the cache and never touches the network or writes', async () => {
  const { f, fake, dir } = await fetcher({ 'https://example.org/page': { body: PAGE_HTML } }, { offline: true });
  const r = await f.get('https://example.org/page');
  assert.equal(r.ok, false);
  assert.equal(fake.calls.length, 0);
  assert.deepEqual(await readdir(dir), []);
});

test('an error page served with HTTP 200 counts as unavailable', async () => {
  const soft404 = `<html><head><title>Page Not Found | Example</title></head><body><nav>${'Menu link. '.repeat(40)}</nav><main><h1>Requested Page Not Found (404)</h1><p>${'Try the search box or the site map to find what you were looking for. '.repeat(4)}</p></main></body></html>`;
  const { f } = await fetcher({ 'https://example.org/moved': { body: soft404 } });
  const res = await f.get('https://example.org/moved');
  assert.equal(res.ok, false);
  assert.match(res.error, /not found/);
  assert.equal(looksLikeNotFound(PAGE_HTML, htmlToText(PAGE_HTML)), false);
  assert.equal(looksLikeNotFound('<title>History</title>', 'The page you requested cannot be found.'), true);
  assert.equal(looksLikeNotFound('<title>Battle</title>', 'Around 404 men took part in the raid.'), false);
  assert.equal(looksLikeNotFound('<title>404 | Example</title>', 'x'), true);
});

test('a failed refetch keeps the good cached copy, and offline shows a cached failure', async () => {
  let up = true;
  const { f, dir } = await fetcher({
    'https://example.org/page': () => (up ? { body: PAGE_HTML } : { status: 404 }),
    'https://example.org/gone': { status: 404 },
  });
  assert.equal((await f.get('https://example.org/page')).ok, true);
  await f.get('https://example.org/gone');
  up = false;
  const refresh = new SourceFetcher({ cacheDir: dir, fetchImpl: async () => new Response('', { status: 404 }), minIntervalMs: 0, refresh: true });
  const kept = await refresh.get('https://example.org/page');
  assert.equal(kept.ok, true);
  assert.match(kept.refresh_error, /404/);
  const offline = new SourceFetcher({ cacheDir: dir, offline: true });
  assert.equal((await offline.get('https://example.org/page')).ok, true);
  const gone = await offline.get('https://example.org/gone');
  assert.equal(gone.ok, false);
  assert.equal(gone.status, 404);
});
