#!/usr/bin/env node
// amreviz claim checker. Run `node src/cli.mjs help` for usage.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { events as allEvents } from '../../../client/src/data/events.js';
import { createBackend } from './backends.mjs';
import { checkEvent, tally } from './check.mjs';
import { extractClaims } from './claims.mjs';
import { parseCsv, toCsv } from './csv.mjs';
import { agreement, formatAgreement, joinLabels, joinRegressions } from './score.mjs';
import { SourceFetcher } from './source.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache', 'sources');
const RESULTS = join(ROOT, 'results');

const HELP = `amreviz claim checker

  node src/cli.mjs fetch [--refresh] [--only slug,slug]
      Download and cache every cited page (no model). Reports which sources are reachable.

  node src/cli.mjs check --backend llm --model terra [--only slug,slug] [--out file]
  node src/cli.mjs check --backend local --model <name> [--base-url http://localhost:8080/v1]
  node src/cli.mjs check --backend baseline
      Check every event's claims against its cited page. Writes results/<time>-<backend>.json.

  node src/cli.mjs regressions --backend ...
      Run the claims in cases/regressions.json (old wording from git history and
      current wording with known answers) and score them.

  node src/cli.mjs label-sheet > labels/human.csv
      Write every claim as a CSV row with an empty label column for hand labels.

  node src/cli.mjs score --results results/<file>.json --labels labels/human.csv
      Agreement between a run and hand labels (supported, partly, not_supported; blank or skip to leave out).

  node src/cli.mjs score --results results/<regressions file>.json
      Rescore a saved regressions run against cases/regressions.json, with no model calls.

  node src/cli.mjs report --results results/<file>.json
      Per-event table in Markdown.

Options
  --backend llm|local|baseline   llm = the llm CLI; local = OpenAI-compatible server on this machine;
                                 baseline = word overlap, no model
  --model NAME                   llm model alias (terra, luna, sol, oss) or the local server's model name
  --llm-args "..."               extra arguments passed to llm, e.g. "-o reasoning_effort low"
  --base-url URL                 local server (default http://localhost:8080/v1, mlx_lm.server; Ollama is :11434/v1)
  --allow-remote                 let --base-url point off this machine
  --offline                      use cached pages only; never fetch
  --refresh                      refetch pages even when cached
  --max-chars N                  source text sent per event (default 12000)
  --delay-ms N                   gap between requests to one host (default 3000)
`;

function parseArgs(argv) {
  const [command = 'help', ...rest] = argv;
  const opts = { command };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const key = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) opts[key] = true;
    else {
      opts[key] = next;
      i++;
    }
  }
  return opts;
}

function pickEvents(only) {
  if (!only) return allEvents;
  const want = new Set(String(only).split(',').map((s) => s.trim()));
  const picked = allEvents.filter((e) => want.has(e.slug) || want.has(String(e.id)));
  const missing = [...want].filter((w) => !picked.some((e) => e.slug === w || String(e.id) === w));
  if (missing.length) throw new Error(`no event with slug or id: ${missing.join(', ')}`);
  return picked;
}

function fetcherFor(opts) {
  const log = (m) => process.stderr.write(`${m}\n`);
  return new SourceFetcher({
    cacheDir: CACHE,
    refresh: Boolean(opts.refresh),
    offline: Boolean(opts.offline),
    minIntervalMs: Number(opts.delayMs ?? 3000),
    log,
  });
}

function backendFor(opts) {
  return createBackend({
    backend: opts.backend ?? 'baseline',
    model: opts.model === true ? undefined : opts.model,
    baseUrl: opts.baseUrl,
    allowRemote: Boolean(opts.allowRemote),
    extraArgs: typeof opts.llmArgs === 'string' ? opts.llmArgs.split(/\s+/).filter(Boolean) : [],
  });
}

async function save(path, data) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data, null, 2) + '\n');
}

const stamp = () => new Date().toISOString().replace(/[:]/g, '').replace(/\.\d+Z$/, 'Z');
const slugOf = (name) => name.replace(/[^a-z0-9.-]+/gi, '-');

async function cmdFetch(opts) {
  const fetcher = fetcherFor(opts);
  const urls = [...new Set(pickEvents(opts.only).map((e) => e.source.url))];
  let ok = 0;
  for (const url of urls) {
    const r = await fetcher.get(url);
    if (r.ok) ok++;
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.cached ? 'cached ' : 'fetched'} ${r.ok ? `${r.text.length} chars` : r.error}  ${url}`);
  }
  console.log(`\n${ok} of ${urls.length} sources available`);
}

async function runChecks(events, claimsFor, opts, label) {
  const backend = backendFor(opts);
  const fetcher = fetcherFor(opts);
  const out = resolve(opts.out ?? join(RESULTS, `${stamp()}-${label}-${slugOf(backend.name)}.json`));
  const run = {
    tool: 'amreviz claim-check',
    kind: label,
    backend: backend.name,
    started_at: new Date().toISOString(),
    max_chars: Number(opts.maxChars ?? 12000),
    events: [],
  };
  for (const [i, event] of events.entries()) {
    const claims = claimsFor(event);
    const source = await fetcher.get(event.source.url);
    process.stderr.write(`[${i + 1}/${events.length}] ${event.slug} (${claims.length} claims) ... `);
    const result = await checkEvent(event, claims, source, backend, { maxChars: run.max_chars });
    process.stderr.write(`${result.verdict}\n`);
    run.events.push(result);
    await save(out, run); // keep partial progress if a long run is interrupted
  }
  run.finished_at = new Date().toISOString();
  run.summary = summarize(run);
  await save(out, run);
  return { run, out };
}

function summarize(run) {
  const byVerdict = {};
  for (const ev of run.events) byVerdict[ev.verdict] = (byVerdict[ev.verdict] ?? 0) + 1;
  return { events: run.events.length, event_verdicts: byVerdict, claims: tally(run.events.flatMap((e) => e.claims)) };
}

async function cmdCheck(opts) {
  const { run, out } = await runChecks(pickEvents(opts.only), extractClaims, opts, 'check');
  console.log(JSON.stringify(run.summary, null, 2));
  console.log(`\nwrote ${out}`);
}

async function cmdRegressions(opts) {
  const { cases } = JSON.parse(await readFile(join(ROOT, 'cases', 'regressions.json'), 'utf8'));
  const bySlug = new Map();
  for (const c of cases) {
    if (!bySlug.has(c.event)) bySlug.set(c.event, []);
    bySlug.get(c.event).push(c);
  }
  const events = pickEvents([...bySlug.keys()].join(','));
  const claimsFor = (e) => bySlug.get(e.slug).map((c) => ({ id: c.id, field: c.version, text: c.claim }));
  const { run, out } = await runChecks(events, claimsFor, opts, 'regressions');
  const a = agreement(joinRegressions(run, cases));
  run.score = a;
  await save(out, run);
  console.log(formatAgreement(`Regression cases (${run.backend})`, a));
  console.log(`\nwrote ${out}`);
}

async function cmdLabelSheet() {
  const rows = allEvents.flatMap((e) =>
    extractClaims(e).map((c) => ({ event: e.slug, claim_id: c.id, claim: c.text, source_url: e.source.url, label: '', note: '' })),
  );
  process.stdout.write(toCsv(rows, ['event', 'claim_id', 'claim', 'source_url', 'label', 'note']));
}

async function loadLabels(path) {
  const text = await readFile(path, 'utf8');
  if (path.endsWith('.json')) return JSON.parse(text).labels ?? [];
  return parseCsv(text);
}

async function cmdScore(opts) {
  if (!opts.results) throw new Error('score needs --results');
  const results = JSON.parse(await readFile(opts.results, 'utf8'));
  if (!opts.labels) {
    if (results.kind !== 'regressions') throw new Error('score needs --labels unless --results is a regressions run');
    // Rescore a saved regressions run against the current cases and scorer.
    const { cases } = JSON.parse(await readFile(join(ROOT, 'cases', 'regressions.json'), 'utf8'));
    console.log(formatAgreement(`Regression cases (${results.backend}, rescored)`, agreement(joinRegressions(results, cases))));
    return;
  }
  const labels = await loadLabels(opts.labels);
  const rows = joinLabels(results, labels);
  if (rows.length === 0) {
    console.log(`No labelled claims in ${opts.labels} yet. Fill the label column (supported, partly or not_supported) and run this again.`);
    return;
  }
  console.log(formatAgreement(`${results.backend} against ${opts.labels}`, agreement(rows)));
}

async function cmdReport(opts) {
  if (!opts.results) throw new Error('report needs --results');
  const run = JSON.parse(await readFile(opts.results, 'utf8'));
  const lines = [
    `# Claim check: ${run.backend}, ${run.started_at.slice(0, 10)}`,
    '',
    '| Event | Verdict | Supported | Partly | Not supported | Conflicts |',
    '|---|---|---|---|---|---|',
  ];
  for (const ev of run.events) {
    const t = ev.counts ?? {};
    lines.push(`| ${ev.title} | ${ev.verdict.replace('_', ' ')} | ${t.supported ?? ''} | ${t.partly ?? ''} | ${t.not_supported ?? ''} | ${t.conflicts ?? ''} |`);
  }
  const flagged = run.events.flatMap((ev) => ev.claims.filter((c) => c.verdict !== 'supported').map((c) => ({ ev, c })));
  if (flagged.length) {
    lines.push('', '## Claims the source does not fully support', '');
    for (const { ev, c } of flagged) {
      const quote = c.evidence ? ` Source: "${c.evidence}"` : '';
      const why = c.flag === 'evidence_not_in_source' ? ' (the quoted evidence was not found on the page)' : '';
      lines.push(`- **${ev.title}** [${c.id}] ${c.verdict.replace('_', ' ')}${c.conflict ? ', conflicts' : ''}${why}: ${c.text}  ${c.note}${quote}`);
    }
  }
  console.log(lines.join('\n'));
}

const COMMANDS = { fetch: cmdFetch, check: cmdCheck, regressions: cmdRegressions, 'label-sheet': cmdLabelSheet, score: cmdScore, report: cmdReport };

const opts = parseArgs(process.argv.slice(2));
const fn = COMMANDS[opts.command];
if (!fn) {
  console.log(HELP);
  process.exit(opts.command === 'help' ? 0 : 1);
}
fn(opts).catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
