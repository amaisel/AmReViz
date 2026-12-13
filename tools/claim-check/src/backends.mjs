// Model backends. Each one is an object with a name and complete({system, user, context}) -> string.
//
//   llm       the `llm` CLI (Simon Willison's), e.g. Azure models configured on agent-vm
//   local     an OpenAI-compatible server on this machine: mlx_lm.server, Ollama, llama.cpp
//   baseline  no model at all: a word-overlap matcher, to show what the model adds
//   scripted  canned replies, for tests

import { spawn } from 'node:child_process';
import { terms } from './excerpt.mjs';

export function llmBackend({ model, extraArgs = [], bin = 'llm', timeoutMs = 300000, spawnImpl = spawn }) {
  if (!model) throw new Error('the llm backend needs --model (for example terra)');
  return {
    name: `llm:${model}`,
    complete({ system, user }) {
      return new Promise((resolve, reject) => {
        const child = spawnImpl(bin, ['-m', model, '-s', system, ...extraArgs], { stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        const timer = setTimeout(() => {
          child.kill('SIGTERM');
          reject(new Error(`llm timed out after ${timeoutMs / 1000}s`));
        }, timeoutMs);
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (err += d));
        child.on('error', (e) => {
          clearTimeout(timer);
          reject(e.code === 'ENOENT' ? new Error(`"${bin}" not found on PATH`) : e);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve(out);
          else reject(new Error(`llm exited ${code}: ${err.trim().split('\n').slice(-3).join(' ')}`));
        });
        // If llm exits before reading its input, the write fails with EPIPE; the
        // close handler above reports the exit, so the write error is not fatal.
        child.stdin.on('error', () => {});
        child.stdin.end(user);
      });
    },
  };
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function localBackend({ model, baseUrl = 'http://localhost:8080/v1', allowRemote = false, apiKey = process.env.CLAIM_CHECK_API_KEY, fetchImpl = fetch, timeoutMs = 600000 }) {
  const url = new URL(baseUrl);
  if (!allowRemote && !LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(`--base-url ${url.host} is not on this machine; pass --allow-remote if you mean to send source text there`);
  }
  return {
    name: `local:${model ?? 'default'}`,
    async complete({ system, user }) {
      const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          // Only a key set for this tool; never a general OPENAI_API_KEY.
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`local server answered HTTP ${res.status}`);
      const body = await res.json();
      return body.choices?.[0]?.message?.content ?? '';
    },
  };
}

function numbersIn(text) {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''));
}

function sentences(text) {
  return text
    .split('\n')
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/))
    .filter((s) => s.length > 20);
}

/**
 * A model-free reference point. A claim counts as supported when one source sentence
 * holds every number in the claim and most of its content words; that is a stricter
 * and dumber test than a reader would apply, which is the point of comparing against it.
 */
export function baselineBackend() {
  return {
    name: 'baseline',
    async complete({ context }) {
      const pool = sentences(context.sourceText);
      const claims = context.claims.map((claim) => {
        const want = terms(claim.text);
        const nums = numbersIn(claim.text).filter((n) => n.length >= 2);
        let best = { score: 0, sentence: '', numsHit: 0 };
        for (const s of pool) {
          const have = terms(s);
          let hit = 0;
          for (const t of want) if (have.has(t)) hit++;
          const sNums = new Set(numbersIn(s));
          const numsHit = nums.filter((n) => sNums.has(n)).length;
          const score = want.size ? hit / want.size : 0;
          if (score + numsHit > best.score + best.numsHit) best = { score, sentence: s, numsHit };
        }
        const allNums = nums.length === 0 || best.numsHit === nums.length;
        let verdict = 'not_supported';
        if (best.score >= 0.5 && allNums) verdict = 'supported';
        else if (best.score >= 0.3 || best.numsHit > 0) verdict = 'partly';
        return {
          id: claim.id,
          verdict,
          conflict: false,
          evidence: verdict === 'not_supported' ? '' : best.sentence.slice(0, 300),
          note: `word overlap ${(best.score * 100).toFixed(0)}%, numbers matched ${best.numsHit}/${nums.length}`,
        };
      });
      return JSON.stringify({ claims });
    },
  };
}

/** Replies from a list (in order) or a function of the request. */
export function scriptedBackend(replies) {
  const queue = Array.isArray(replies) ? [...replies] : null;
  const calls = [];
  return {
    name: 'scripted',
    calls,
    async complete(req) {
      calls.push(req);
      const next = queue ? queue.shift() : replies(req);
      if (next instanceof Error) throw next;
      if (next === undefined) throw new Error('scripted backend ran out of replies');
      return typeof next === 'string' ? next : JSON.stringify(next);
    },
  };
}

export function createBackend(opts) {
  switch (opts.backend) {
    case 'llm':
      return llmBackend(opts);
    case 'local':
      return localBackend(opts);
    case 'baseline':
      return baselineBackend();
    default:
      throw new Error(`unknown backend "${opts.backend}" (use llm, local or baseline)`);
  }
}
