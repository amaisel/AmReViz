import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUserPrompt, checkEvent, evidenceInSource, parseModelJson, reconcile, rollup, SYSTEM_PROMPT } from '../src/check.mjs';
import { extractClaims } from '../src/claims.mjs';
import { selectExcerpt } from '../src/excerpt.mjs';
import { scriptedBackend } from '../src/backends.mjs';
import { EVENT, PAGE_TEXT, reply } from './helpers.mjs';

const claims = extractClaims(EVENT);
const source = { ok: true, text: PAGE_TEXT };

test('model replies are read through code fences and chatter', () => {
  const obj = parseModelJson('Sure!\n```json\n{"claims":[{"id":"date.1","verdict":"supported"}]}\n```');
  assert.equal(obj.claims[0].id, 'date.1');
  assert.throws(() => parseModelJson('no json here'), /no JSON/);
  assert.throws(() => parseModelJson('{"verdicts":[]}'), /claims/);
});

test('evidence must be on the page, allowing for quote marks, dashes, case and ellipses', () => {
  assert.equal(evidenceInSource('"8,906 troops, 1,100 loyalists and 553 children"', PAGE_TEXT), true);
  assert.equal(evidenceInSource('as many as 170 ships in the harbor - far more', PAGE_TEXT), true);
  assert.equal(evidenceInSource('the garrison left the town ... sailed for Halifax', PAGE_TEXT), true);
  assert.equal(evidenceInSource('sailed for Halifax ... the garrison left the town', PAGE_TEXT), false, 'pieces must be in order');
  assert.equal(evidenceInSource('Howe evacuated 8,900 troops', PAGE_TEXT), false, 'a paraphrase is not a quote');
  assert.equal(evidenceInSource('', PAGE_TEXT), false);
});

test('a supported verdict whose quote is not on the page becomes not_supported, and gaps are filled', () => {
  const out = reconcile(
    claims.slice(0, 3),
    {
      claims: [
        { id: 'date.1', verdict: 'supported', evidence: 'Gen. Howe sailed for Halifax on March 17.', note: 'date matches' },
        { id: 'description.1', verdict: 'supported', evidence: 'Howe took 8,900 troops', note: 'invented quote' },
      ],
    },
    PAGE_TEXT,
  );
  assert.equal(out[0].verdict, 'supported');
  assert.equal(out[0].evidence_found, true);
  assert.equal(out[1].verdict, 'not_supported');
  assert.equal(out[1].model_verdict, 'supported');
  assert.equal(out[1].flag, 'evidence_not_in_source');
  assert.equal(out[2].verdict, 'not_supported');
  assert.equal(out[2].flag, 'no_answer');
});

test('event verdict rolls up from its claims', () => {
  const v = (...vs) => vs.map((verdict) => ({ verdict }));
  assert.equal(rollup(v('supported', 'supported')), 'supported');
  assert.equal(rollup(v('supported', 'not_supported')), 'partly');
  assert.equal(rollup(v('partly', 'not_supported')), 'partly');
  assert.equal(rollup(v('not_supported', 'not_supported')), 'not_supported');
});

test('the prompt carries every claim id, the cited source and the fixed reply format', () => {
  const user = buildUserPrompt(EVENT, claims, PAGE_TEXT);
  for (const c of claims) assert.ok(user.includes(`[${c.id}] ${c.text}`));
  assert.ok(user.includes(EVENT.source.url));
  assert.ok(user.includes('553 children'));
  assert.match(SYSTEM_PROMPT, /"verdict":"supported\|partly\|not_supported"/);
  assert.match(SYSTEM_PROMPT, /Do not use your own knowledge/);
});

test('a long shared page is cut down to the paragraphs about this event', () => {
  const filler = Array.from({ length: 200 }, (_, i) => `Paragraph ${i} about the harvest and the price of wheat in distant markets.`).join('\n');
  const text = `${filler}\nThe garrison left Boston with 8,906 troops in March.\n${filler}`;
  const ex = selectExcerpt(text, 'Evacuation of Boston 8,906 troops garrison', 2000);
  assert.ok(ex.length <= 2000);
  assert.match(ex, /8,906 troops/);
});

test('one model call per event; verdicts, counts and quotes come back in the fixed shape', async () => {
  const backend = scriptedBackend([
    reply([
      { id: 'date.1', verdict: 'supported', conflict: false, evidence: 'sailed for Halifax on March 17', note: 'same day' },
      { id: 'description.1', verdict: 'supported', conflict: false, evidence: '8,906 troops, 1,100 loyalists', note: 'figures fit "some"' },
      { id: 'description.2', verdict: 'not_supported', conflict: true, evidence: 'as many as 170 ships in the harbor', note: 'page says up to 170' },
      { id: 'significance.1', verdict: 'partly', conflict: false, evidence: 'The siege had lasted eleven months.', note: 'siege named, not that it ended it' },
    ]),
  ]);
  const r = await checkEvent(EVENT, claims, source, backend);
  assert.equal(backend.calls.length, 1);
  assert.equal(r.verdict, 'partly');
  assert.deepEqual(
    r.claims.map((c) => [c.id, c.verdict]),
    [['date.1', 'supported'], ['description.1', 'supported'], ['description.2', 'not_supported'], ['significance.1', 'partly']],
  );
  assert.equal(r.counts.conflicts, 1);
  assert.equal(r.claims[2].evidence, 'as many as 170 ships in the harbor');
  for (const key of ['id', 'slug', 'title', 'source_url', 'verdict', 'claims']) assert.ok(key in r);
});

test('an unreadable reply gets one retry, then the event is marked model_error', async () => {
  const good = reply(claims.map((c) => ({ id: c.id, verdict: 'not_supported', evidence: '', note: '' })));
  const once = scriptedBackend(['I think it is fine.', good]);
  assert.equal((await checkEvent(EVENT, claims, source, once)).verdict, 'not_supported');
  assert.match(once.calls[1].user, /could not be parsed/);

  const never = scriptedBackend(['nope', new Error('rate limited')]);
  const r = await checkEvent(EVENT, claims, source, never);
  assert.equal(r.verdict, 'model_error');
  assert.match(r.model_error, /rate limited/);
});

test('an unavailable source is reported as such and the model is not called', async () => {
  const backend = scriptedBackend([]);
  const r = await checkEvent(EVENT, claims, { ok: false, status: 403, error: 'HTTP 403' }, backend);
  assert.equal(r.verdict, 'source_unavailable');
  assert.equal(r.source_error, 'HTTP 403');
  assert.equal(backend.calls.length, 0);
});

test('a backend failure is not retried as a parse error', async () => {
  const failing = scriptedBackend([new Error('llm timed out after 300s'), 'never used']);
  const r = await checkEvent(EVENT, claims, source, failing);
  assert.equal(r.verdict, 'model_error');
  assert.match(r.model_error, /timed out/);
  assert.equal(failing.calls.length, 1);
});

// From the 2026-12-13 Terra run: the treaty quote dropped "Delaware, Maryland,"
// without marking the gap, so a fair verdict was thrown out.
test('a quote with a silent gap fails, and the same quote with "..." passes', () => {
  const page = 'Connecticut, New York, New Jersey, Pennsylvania, Delaware, Maryland, Virginia, North Carolina';
  assert.equal(evidenceInSource('New Jersey, Pennsylvania, Virginia, North Carolina', page), false);
  assert.equal(evidenceInSource('New Jersey, Pennsylvania, ... Virginia, North Carolina', page), true);
});

test('the prompt asks for marked gaps and separates period quotations from the page', () => {
  assert.match(SYSTEM_PROMPT, /mark each gap with "\.\.\."/);
  assert.match(SYSTEM_PROMPT, /period letter, diary, speech or document are that writer's words/);
  assert.match(SYSTEM_PROMPT, /do not set "conflict" from such a quote alone/);
});

// From the rerun on the evening of 2026-12-13: 39 quotes were thrown out because the model ended a
// sentence and then marked a gap ("attack....With"), leaving a stray dot.
test('a full stop followed by an ellipsis counts as one gap', () => {
  const page = 'Boston Harbor vulnerable to attack. With his only recourse taken away, Howe had one choice left.';
  assert.equal(evidenceInSource('vulnerable to attack....With his only recourse', page), true);
  assert.equal(evidenceInSource('vulnerable to attack.…With his only recourse', page), true);
  assert.equal(evidenceInSource('vulnerable to attack [...] Howe had one choice', page), true);
  assert.equal(evidenceInSource('With his only recourse....vulnerable to attack', page), false, 'pieces must still be in order');
  assert.equal(evidenceInSource('vulnerable to attack....Howe had two choices', page), false, 'each piece must still be on the page');
});

test('recheck re-applies the quote rule to saved verdicts without a model', async () => {
  const { recheckEvidence } = await import('../src/check.mjs');
  const page = 'The siege ended. The garrison sailed for Halifax.';
  const saved = [
    { id: 'a', model_verdict: 'supported', verdict: 'not_supported', flag: 'evidence_not_in_source', evidence: 'The siege ended....The garrison sailed', evidence_found: false },
    { id: 'b', model_verdict: 'partly', verdict: 'partly', evidence: 'The army marched home', evidence_found: true },
    { id: 'c', model_verdict: 'not_supported', verdict: 'not_supported', evidence: '', evidence_found: false },
    { id: 'd', model_verdict: null, verdict: 'not_supported', flag: 'no_answer', evidence: '' },
  ];
  const [a, b, c, d] = recheckEvidence(saved, page);
  assert.equal(a.verdict, 'supported');
  assert.equal(a.flag, undefined);
  assert.equal(b.verdict, 'not_supported');
  assert.equal(b.flag, 'evidence_not_in_source');
  assert.equal(c.verdict, 'not_supported');
  assert.equal(d.flag, 'no_answer');
});

test('an alleged conflict needs evidence found in the page, including not_supported verdicts', () => {
  const input = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const out = reconcile(input, { claims: [
    { id: 'a', verdict: 'not_supported', conflict: true, evidence: 'invented words' },
    { id: 'b', verdict: 'partly', conflict: true, evidence: '' },
    { id: 'c', verdict: 'not_supported', conflict: true, evidence: 'source passage' },
    { id: 'd', verdict: 'not_supported', conflict: false, evidence: '' },
  ] }, 'source passage');
  assert.deepEqual(out.map(c => c.conflict), [false, false, true, false]);
  assert.deepEqual(out.map(c => c.model_conflict), [true, true, true, false]);
  assert.equal(out[0].flag, 'evidence_not_in_source');
  assert.equal(out[1].flag, 'evidence_not_in_source');
  assert.equal(out[3].flag, undefined, 'source silence may justify not_supported');
});

test('rechecking a conflict preserves the raw assertion and can restore it when evidence is found', async () => {
  const { recheckEvidence } = await import('../src/check.mjs');
  const legacy = [{ id: 'a', model_verdict: 'not_supported', verdict: 'not_supported',
    conflict: true, evidence: 'source passage', evidence_found: true }];
  const [missing] = recheckEvidence(legacy, 'another page');
  assert.equal(missing.conflict, false);
  assert.equal(missing.model_conflict, true);
  assert.equal(missing.flag, 'evidence_not_in_source');
  const [found] = recheckEvidence([missing], 'source passage');
  assert.equal(found.conflict, true);
  assert.equal(found.model_conflict, true);
  assert.equal(found.flag, undefined);
});
