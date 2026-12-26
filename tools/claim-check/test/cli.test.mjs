import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

test('legacy reports distinguish the model assertion from quote-verified conflicts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'claim-check-'));
  try {
    const file = join(dir, 'old.json');
    writeFileSync(file, JSON.stringify({
      backend: 'fixture', started_at: '2026-12-13T00:00:00Z',
      events: [{ title: 'Example', slug: 'example', verdict: 'not_supported',
        counts: { supported: 0, partly: 0, not_supported: 2, conflicts: 2 },
        claims: [
          { id: 'a', text: 'Invented contradiction', verdict: 'not_supported',
            model_verdict: 'not_supported', conflict: true, evidence_found: false,
            evidence: 'not on the page', note: 'model assertion' },
          { id: 'b', text: 'Actual quote', verdict: 'not_supported',
            model_verdict: 'not_supported', conflict: true, evidence_found: true,
            evidence: 'on the page', note: 'model assertion' },
        ] }],
    }));
    const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
    const compare = JSON.parse(execFileSync(process.execPath,
      [cli, 'compare', '--before', file, '--after', file], { encoding: 'utf8' }));
    assert.equal(compare.before.conflicts, 1);
    assert.equal(compare.before.model_conflicts, 2);
    const report = execFileSync(process.execPath, [cli, 'report', '--results', file], { encoding: 'utf8' });
    assert.match(report, /\| Example \| not supported \| 0 \| 0 \| 2 \| 1 \|/);
    assert.match(report, /\[a\] not supported \(model alleged a contradiction; quote not verified\)/);
    assert.match(report, /\[b\] not supported, conflicts/);
    assert.doesNotMatch(report, /Source: "not on the page"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
