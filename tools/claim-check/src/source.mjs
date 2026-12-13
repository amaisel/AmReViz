// Fetches a cited page once, politely, and keeps its plain text in a local cache.
// The cache is gitignored: the page text belongs to the publisher, and only short
// quoted evidence spans ever leave it.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const USER_AGENT = 'amreviz-claim-check/0.1 (one request per page, cached)';

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  hellip: '…', eacute: 'é', egrave: 'è', aacute: 'á', oacute: 'ó', ccedil: 'ç',
};

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, name) => {
    if (name[0] === '#') {
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[name.toLowerCase()] ?? m;
  });
}

const BLOCK = /<\/?(p|div|section|article|li|ul|ol|h[1-6]|tr|td|th|table|br|blockquote|dd|dt|figcaption|header|footer)\b[^>]*>/gi;

/** Plain text of an HTML page, one paragraph per line, page chrome removed where it is marked up as such. */
const NOT_FOUND = /\b(page|file|content)\s+(was\s+)?not\s+found\b|\b404\s*(error|not found)|page (you requested )?(cannot|can't|could not) be found|no longer (exists|available)/i;

/**
 * Some sites answer a missing page with HTTP 200 and an error page. Treat it as
 * unavailable when the title says so, or when a short page says so.
 */
export function looksLikeNotFound(html, text) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
  if (NOT_FOUND.test(title) || /^\s*404\b/.test(title)) return true;
  return text.length < 1500 && NOT_FOUND.test(text);
}

export function htmlToText(html) {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer|form|iframe|template)\b[\s\S]*?<\/\1>/gi, ' ');
  const main = s.match(/<main\b[\s\S]*?<\/main>/i) ?? s.match(/<article\b[\s\S]*?<\/article>/i);
  if (main && main[0].length > 2000) s = main[0];
  s = s.replace(BLOCK, '\n').replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** True when robots.txt lets a generic crawler fetch this path. Missing or unreadable robots.txt allows. */
export function robotsAllows(robotsTxt, path) {
  const groups = [];
  let current = null;
  for (const raw of robotsTxt.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [, key, value] = m;
    if (key.toLowerCase() === 'user-agent') {
      if (!current || current.rules.length) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value.toLowerCase());
    } else if (current && /^(dis)?allow$/i.test(key)) {
      current.rules.push({ allow: key.toLowerCase() === 'allow', path: value });
    }
  }
  const group = groups.find((g) => g.agents.includes('amreviz-claim-check')) ?? groups.find((g) => g.agents.includes('*'));
  if (!group) return true;
  let best = { allow: true, len: -1 };
  for (const rule of group.rules) {
    if (!rule.path) continue;
    const re = new RegExp('^' + rule.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (!re.test(path)) continue;
    // Longest match wins; on a tie, Allow wins (RFC 9309).
    if (rule.path.length > best.len || (rule.path.length === best.len && rule.allow)) best = { allow: rule.allow, len: rule.path.length };
  }
  return best.allow;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SourceFetcher {
  /**
   * @param {object} opts
   * @param {string} opts.cacheDir
   * @param {typeof fetch} [opts.fetchImpl]
   * @param {number} [opts.minIntervalMs] gap between requests to the same host
   * @param {boolean} [opts.refresh] ignore cached copies
   * @param {boolean} [opts.offline] read the cache only; never touch the network
   */
  constructor({ cacheDir, fetchImpl = fetch, minIntervalMs = 3000, refresh = false, offline = false, log = () => {} }) {
    this.cacheDir = cacheDir;
    this.offline = offline;
    this.fetchImpl = fetchImpl;
    this.minIntervalMs = minIntervalMs;
    this.refresh = refresh;
    this.log = log;
    this.lastHit = new Map();
    this.robots = new Map();
  }

  cachePath(url) {
    return join(this.cacheDir, createHash('sha256').update(url).digest('hex').slice(0, 24) + '.json');
  }

  async politeGet(url) {
    const host = new URL(url).host;
    const wait = (this.lastHit.get(host) ?? 0) + this.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastHit.set(host, Date.now());
    return this.fetchImpl(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml' },
      redirect: 'follow',
      signal: AbortSignal.timeout(30000),
    });
  }

  async allowedByRobots(url) {
    const { origin, pathname, search } = new URL(url);
    if (!this.robots.has(origin)) {
      let txt = '';
      try {
        const res = await this.politeGet(`${origin}/robots.txt`);
        if (res.ok) txt = await res.text();
      } catch {
        txt = '';
      }
      this.robots.set(origin, txt);
    }
    return robotsAllows(this.robots.get(origin), pathname + search);
  }

  /** @returns {Promise<{url: string, ok: boolean, status?: number, text?: string, error?: string, fetchedAt: string, cached: boolean}>} */
  async get(url) {
    const path = this.cachePath(url);
    let hit = null;
    try {
      hit = JSON.parse(await readFile(path, 'utf8'));
    } catch {
      // not cached yet
    }
    if (hit?.ok && !this.refresh) return { ...hit, cached: true };
    // Offline, a cached failure (a 404, say) is more useful than "not cached".
    if (this.offline) return hit ? { ...hit, cached: true } : { url, ok: false, error: 'not cached (--offline)', fetchedAt: new Date().toISOString(), cached: false };
    const result = await this.download(url);
    // A failed refetch neither replaces nor hides a good copy.
    if (!result.ok && hit?.ok) {
      this.log(`  refetch of ${url} failed (${result.error}); using the cached copy`);
      return { ...hit, cached: true, refresh_error: result.error };
    }
    await mkdir(this.cacheDir, { recursive: true });
    await writeFile(path, JSON.stringify(result));
    return { ...result, cached: false };
  }

  async download(url) {
    const fetchedAt = new Date().toISOString();
    try {
      if (!(await this.allowedByRobots(url))) {
        return { url, ok: false, error: 'disallowed by robots.txt', fetchedAt };
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await this.politeGet(url);
        if (res.status === 429 || res.status >= 500) {
          this.log(`  ${res.status} from ${url}, retrying`);
          await sleep(this.minIntervalMs * 2 ** (attempt + 1));
          continue;
        }
        if (!res.ok) return { url, ok: false, status: res.status, error: `HTTP ${res.status}`, fetchedAt };
        const html = await res.text();
        const text = htmlToText(html);
        if (looksLikeNotFound(html, text)) return { url, ok: false, status: res.status, error: 'page says it was not found', fetchedAt };
        if (text.length < 200) return { url, ok: false, status: res.status, error: 'page has almost no text', fetchedAt };
        return { url, ok: true, status: res.status, text, fetchedAt };
      }
      return { url, ok: false, error: 'gave up after repeated 429/5xx', fetchedAt };
    } catch (err) {
      return { url, ok: false, error: String(err?.message ?? err), fetchedAt };
    }
  }
}
