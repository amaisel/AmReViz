import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { events } from '../../../client/src/data/events.js';
import { reconcile, VERDICTS } from '../src/check.mjs';
import { extractClaims } from '../src/claims.mjs';
import { parseCsv, toCsv } from '../src/csv.mjs';
import { agreement, cohenKappa, formatAgreement, joinLabels, joinRegressions } from '../src/score.mjs';

test('agreement counts exact and supported-vs-flagged matches, and flag recall and precision', () => {
  const a = agreement([
    { key: '1', expected: 'supported', got: 'supported' },
    { key: '2', expected: 'partly', got: 'not_supported' },
    { key: '3', expected: 'not_supported', got: 'not_supported' },
    { key: '4', expected: 'not_supported', got: 'supported' },
    { key: '5', expected: 'supported', got: 'missing' },
  ]);
  assert.equal(a.compared, 4);
  assert.equal(a.skipped, 1);
  assert.equal(a.exact_agreement, 2 / 4);
  assert.equal(a.binary_agreement, 3 / 4);
  assert.equal(a.flag_recall, 2 / 3);
  assert.equal(a.flag_precision, 2 / 2);
  assert.equal(a.confusion.partly.not_supported, 1);
  assert.deepEqual(a.disagreements.map((d) => d.key), ['2', '4']);
});

test('kappa is 1 for perfect agreement and 0 for agreement no better than chance', () => {
  assert.equal(cohenKappa([['supported', 'supported'], ['partly', 'partly']]), 1);
  const chance = cohenKappa([['supported', 'supported'], ['supported', 'partly'], ['partly', 'supported'], ['partly', 'partly']]);
  assert.ok(Math.abs(chance) < 1e-9);
});

test('labels join results by event slug and claim id, leaving out blanks and skips', () => {
  const results = { events: [{ slug: 'e', claims: [{ id: 'description.1', verdict: 'partly' }] }] };
  const rows = joinLabels(results, [
    { event: 'e', claim_id: 'description.1', label: 'partly' },
    { event: 'e', claim_id: 'description.2', label: 'supported' },
    { event: 'e', claim_id: 'date.1', label: '' },
    { event: 'e', claim_id: 'fact.1', label: 'skip' },
    { event: 'e', claim_id: 'fact.2', label: ' Not supported ' },
    { event: 'e', claim_id: 'fact.3', label: 'SKIP' },
  ]);
  assert.deepEqual(rows.map((r) => [r.expected, r.got]), [['partly', 'partly'], ['supported', 'missing'], ['not_supported', 'missing']]);
});

test('a missing answer earns no credit even when the human label is not_supported', () => {
  const claims = reconcile([{ id: 'date.1' }], { claims: [] }, 'source');
  const rows = joinLabels({ events: [{ slug: 'e', claims }] }, [
    { event: 'e', claim_id: 'date.1', label: 'not_supported' },
  ]);
  const score = agreement(rows);
  assert.equal(score.compared, 0);
  assert.equal(score.skipped, 1);
  assert.equal(score.missing, 1);
  assert.equal(score.exact_agreement, null);
  assert.equal(score.flag_recall, null);
  assert.equal(score.confusion.not_supported.not_supported, 0);
  assert.match(formatAgreement('Test', score), /1 missing/);
});

test('regressions skip missing and invalid answers but score evidence downgrades', () => {
  const cases = ['omitted', 'invalid', 'downgraded', 'answered', 'unavailable'].map((id) => ({
    id, event: 'e', expected: 'not_supported',
  }));
  const claims = reconcile(cases.slice(0, 4), {
    claims: [
      { id: 'invalid', verdict: 'unknown' },
      { id: 'downgraded', verdict: 'supported', evidence: 'invented' },
      { id: 'answered', verdict: 'supported', evidence: 'source' },
    ],
  }, 'source');
  const rows = joinRegressions({ events: [{ slug: 'e', claims }] }, cases);
  assert.deepEqual(rows.map((r) => r.got), ['missing', 'missing', 'not_supported', 'supported', 'missing']);
  const score = agreement(rows);
  assert.equal(score.compared, 2);
  assert.equal(score.missing, 3);
  assert.equal(score.exact_agreement, 0.5);
  assert.equal(score.flag_recall, 0.5);
  assert.deepEqual(score.disagreements.map((r) => r.key), ['answered']);
});

test('the label sheet survives a CSV round trip with commas, quotes and line breaks', () => {
  const rows = [{ a: 'one, two', b: 'say "hi"', c: 'line\nbreak' }, { a: '', b: 'x', c: '' }];
  assert.deepEqual(parseCsv(toCsv(rows, ['a', 'b', 'c'])), rows);
});

test('regression cases name real events, use known verdicts and unique ids', () => {
  const { cases } = JSON.parse(readFileSync(new URL('../cases/regressions.json', import.meta.url), 'utf8'));
  const slugs = new Set(events.map((e) => e.slug));
  assert.ok(cases.length >= 10);
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  for (const c of cases) {
    assert.ok(slugs.has(c.event), `${c.id}: no event ${c.event}`);
    assert.ok(VERDICTS.includes(c.expected), `${c.id}: bad expected ${c.expected}`);
    assert.ok(['before', 'current'].includes(c.version));
    if (c.version === 'before') assert.match(c.changedIn, /^[0-9a-f]{7}$/);
  }
});

test('the hand label template has one row per claim', () => {
  const total = events.reduce((n, e) => n + extractClaims(e).length, 0);
  const sheet = parseCsv(readFileSync(new URL('../labels/human.csv', import.meta.url), 'utf8'));
  assert.equal(sheet.length, total);
});

test('agreement exposes valid-label coverage and end-to-end results including absent answers', () => {
  const a = agreement([
    { key: '1', expected: 'supported', got: 'supported' },
    { key: '2', expected: 'not_supported', got: 'not_supported' },
    { key: '3', expected: 'partly', got: 'missing' },
    { key: '4', expected: 'not_supported', got: 'invalid' },
    { key: '5', expected: 'invalid', got: 'supported' },
  ]);
  assert.equal(a.compared, 2);
  assert.equal(a.eligible, 4);
  assert.equal(a.invalid_labels, 1);
  assert.equal(a.coverage, 0.5);
  assert.equal(a.exact_agreement, 1);
  assert.equal(a.exact_all_labeled, 0.5);
  assert.equal(a.binary_all_labeled, 0.5);
  assert.equal(a.flag_recall, 1);
  assert.equal(a.flag_recall_all_labeled, 1 / 3);
  assert.match(formatAgreement('Test', a), /coverage 50%/);
});

test('no model verdicts produces zero coverage, not perfect agreement', () => {
  const a = agreement([{ key: '1', expected: 'partly', got: 'missing' }]);
  assert.equal(a.coverage, 0);
  assert.equal(a.exact_agreement, null);
  assert.equal(a.exact_all_labeled, 0);
  assert.equal(a.flag_recall_all_labeled, 0);
  assert.equal(agreement([]).coverage, null);
  assert.equal(agreement([]).exact_all_labeled, null);
});
