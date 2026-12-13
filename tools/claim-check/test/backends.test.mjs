import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { baselineBackend, createBackend, llmBackend, localBackend } from '../src/backends.mjs';
import { checkEvent } from '../src/check.mjs';
import { extractClaims } from '../src/claims.mjs';
import { EVENT, PAGE_TEXT } from './helpers.mjs';

function fakeSpawn(stdoutText, code = 0) {
  const seen = {};
  const impl = (bin, args) => {
    seen.bin = bin;
    seen.args = args;
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    let input = '';
    child.stdin.on('data', (d) => (input += d));
    child.stdin.on('end', () => {
      seen.stdin = input;
      child.stdout.end(stdoutText);
      child.stderr.end();
      setImmediate(() => child.emit('close', code));
    });
    child.kill = () => {};
    return child;
  };
  return { impl, seen };
}

test('llm backend passes the model and system prompt as flags and the claims on stdin', async () => {
  const { impl, seen } = fakeSpawn('{"claims":[]}');
  const b = llmBackend({ model: 'terra', extraArgs: ['-o', 'reasoning_effort', 'low'], spawnImpl: impl });
  assert.equal(b.name, 'llm:terra');
  assert.equal(await b.complete({ system: 'SYS', user: 'USER' }), '{"claims":[]}');
  assert.equal(seen.bin, 'llm');
  assert.deepEqual(seen.args, ['-m', 'terra', '-s', 'SYS', '-o', 'reasoning_effort', 'low']);
  assert.equal(seen.stdin, 'USER');
});

test('llm backend reports a failing exit', async () => {
  const { impl } = fakeSpawn('', 1);
  await assert.rejects(llmBackend({ model: 'terra', spawnImpl: impl }).complete({ system: '', user: '' }), /exited 1/);
  assert.throws(() => llmBackend({}), /needs --model/);
});

test('local backend talks to an OpenAI-compatible server on this machine only', async () => {
  assert.throws(() => localBackend({ model: 'm', baseUrl: 'https://api.example.com/v1' }), /not on this machine/);
  let sent;
  const b = localBackend({
    model: 'qwen',
    baseUrl: 'http://localhost:11434/v1/',
    fetchImpl: async (url, init) => {
      sent = { url, body: JSON.parse(init.body) };
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    },
  });
  assert.equal(await b.complete({ system: 'S', user: 'U' }), 'ok');
  assert.equal(sent.url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(sent.body.model, 'qwen');
  assert.equal(sent.body.temperature, 0);
  assert.deepEqual(sent.body.messages.map((m) => m.role), ['system', 'user']);
});

test('baseline needs every number and most words in one sentence, and quotes that sentence', async () => {
  const claims = [
    { id: 'a', field: 'x', text: 'The fleet carried 8,906 troops and 1,100 loyalists.' },
    { id: 'b', field: 'x', text: 'Washington crossed the Delaware on Christmas night.' },
  ];
  const r = await checkEvent(EVENT, claims, { ok: true, text: PAGE_TEXT }, baselineBackend());
  assert.equal(r.claims[0].verdict, 'supported');
  assert.equal(r.claims[0].evidence_found, true);
  assert.equal(r.claims[1].verdict, 'not_supported');
});

test('baseline runs end to end over a real event record', async () => {
  const r = await checkEvent(EVENT, extractClaims(EVENT), { ok: true, text: PAGE_TEXT }, baselineBackend());
  assert.ok(['supported', 'partly', 'not_supported'].includes(r.verdict));
  assert.equal(r.claims.length, extractClaims(EVENT).length);
});

test('unknown backends are refused by name', () => {
  assert.throws(() => createBackend({ backend: 'openai' }), /unknown backend/);
});

test('llm exiting before it reads its input is reported, not a crash', async () => {
  const impl = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.stdin.end = () => {
      setImmediate(() => child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })));
      setImmediate(() => child.emit('close', 2));
    };
    child.kill = () => {};
    return child;
  };
  await assert.rejects(llmBackend({ model: 'nope', spawnImpl: impl }).complete({ system: '', user: 'x'.repeat(10) }), /exited 2/);
});

test('local backend sends only a key set for this tool', async () => {
  const headers = [];
  const fetchImpl = async (url, init) => {
    headers.push(init.headers);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  };
  const saved = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'sk-general';
  try {
    await localBackend({ model: 'm', apiKey: undefined, fetchImpl }).complete({ system: 'S', user: 'U' });
    await localBackend({ model: 'm', apiKey: 'tool-key', fetchImpl }).complete({ system: 'S', user: 'U' });
  } finally {
    if (saved === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = saved;
  }
  assert.equal(headers[0].authorization, undefined);
  assert.equal(headers[1].authorization, 'Bearer tool-key');
});
