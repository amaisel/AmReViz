import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../src/args.mjs';

test('value options take the next argument even when it starts with --', () => {
  const o = parseArgs(['check', '--backend', 'llm', '--llm-args', '--no-stream', '--offline']);
  assert.equal(o.command, 'check');
  assert.equal(o.llmArgs, '--no-stream');
  assert.equal(o.offline, true);
  assert.equal(o.noStream, undefined);
  assert.equal(parseArgs(['check', '--model=terra']).model, 'terra');
  assert.throws(() => parseArgs(['check', '--model']), /needs a value/);
});
