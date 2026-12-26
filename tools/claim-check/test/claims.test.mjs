import { test } from 'node:test';
import assert from 'node:assert/strict';
import { events } from '../../../client/src/data/events.js';
import { pinSource, extractClaims, splitSentences, formatDate } from '../src/claims.mjs';

test('every one of the 47 events yields a date claim and uniquely numbered claims', () => {
  assert.equal(events.length, 47);
  for (const e of events) {
    const claims = extractClaims(e);
    assert.ok(claims.length >= 3, `${e.slug} has only ${claims.length} claims`);
    assert.equal(claims[0].field, 'date');
    assert.equal(new Set(claims.map((c) => c.id)).size, claims.length, `${e.slug} repeats a claim id`);
    for (const c of claims) assert.ok(c.text.trim().length > 0);
  }
});

test('sentences split on full stops but not on titles or initials', () => {
  assert.deepEqual(splitSentences('Gen. Howe left. E. Alexander stayed. "Go," he said. It ended.'), [
    'Gen. Howe left.',
    'E. Alexander stayed.',
    '"Go," he said.',
    'It ended.',
  ]);
});

test('figures use the event\'s own names for the two sides', () => {
  const trenton = events.find((e) => e.slug === 'battle-of-trenton');
  const figures = extractClaims(trenton).filter((c) => c.field === 'figures');
  assert.equal(figures.length, 2);
  assert.match(figures[0].text, /Continental Army/);
  assert.match(figures[0].text, /Hessian garrison/);
});

test('date claims read as a reader would say them', () => {
  assert.equal(formatDate('1781-05-10'), 'May 10, 1781');
  assert.equal(formatDate('1776-12'), 'December 1776');
  const pensacola = events.find((e) => e.slug === 'spanish-gulf-campaign-culminates-at-pensacola');
  assert.match(extractClaims(pensacola)[0].text, /to May 10, 1781\.$/);
});

test('a regression case is checked against the page its answer was read from', () => {
  const event = { slug: 'x', source: { label: 'New page', url: 'https://new.example/' } };
  assert.equal(pinSource(event, [{ id: 'a' }]), event);
  assert.equal(pinSource(event, [{ id: 'a', sourceUrl: 'https://old.example/' }]).source.url, 'https://old.example/');
});
