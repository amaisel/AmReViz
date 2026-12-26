// Agreement between the checker's verdicts and a set of reference labels.

import { VERDICTS } from './check.mjs';

const flagged = (v) => v !== 'supported';

export function cohenKappa(pairs, classes = VERDICTS) {
  const n = pairs.length;
  if (n === 0) return null;
  const agree = pairs.filter(([a, b]) => a === b).length / n;
  let chance = 0;
  for (const c of classes) {
    chance += (pairs.filter(([a]) => a === c).length / n) * (pairs.filter(([, b]) => b === c).length / n);
  }
  return chance === 1 ? 1 : (agree - chance) / (1 - chance);
}

/**
 * @param {{key:string, expected:string, got:string}[]} rows expected = reference label, got = checker verdict
 */
export function agreement(rows) {
  const eligible = rows.filter((r) => VERDICTS.includes(r.expected));
  const usable = eligible.filter((r) => VERDICTS.includes(r.got));
  const n = usable.length;
  const confusion = Object.fromEntries(VERDICTS.map((e) => [e, Object.fromEntries(VERDICTS.map((g) => [g, 0]))]));
  for (const r of usable) confusion[r.expected][r.got]++;
  const exact = usable.filter((r) => r.expected === r.got).length;
  const binary = usable.filter((r) => flagged(r.expected) === flagged(r.got)).length;
  const shouldFlag = usable.filter((r) => flagged(r.expected));
  const didFlag = usable.filter((r) => flagged(r.got));
  const bothFlag = usable.filter((r) => flagged(r.expected) && flagged(r.got));
  const allShouldFlag = eligible.filter((r) => flagged(r.expected));
  return {
    eligible: eligible.length,
    invalid_labels: rows.length - eligible.length,
    coverage: eligible.length ? n / eligible.length : null,
    exact_all_labeled: eligible.length ? exact / eligible.length : null,
    binary_all_labeled: eligible.length ? binary / eligible.length : null,
    flag_recall_all_labeled: allShouldFlag.length ? bothFlag.length / allShouldFlag.length : null,
    compared: n,
    skipped: rows.length - n,
    missing: eligible.filter((r) => r.got === 'missing').length,
    exact_agreement: n ? exact / n : null,
    binary_agreement: n ? binary / n : null,
    kappa: cohenKappa(usable.map((r) => [r.expected, r.got])),
    flag_recall: shouldFlag.length ? bothFlag.length / shouldFlag.length : null,
    flag_precision: didFlag.length ? bothFlag.length / didFlag.length : null,
    confusion,
    disagreements: usable.filter((r) => r.expected !== r.got),
  };
}

function scoredVerdicts(results) {
  const got = new Map();
  for (const ev of results.events) {
    for (const c of ev.claims) {
      // A missing answer has a conservative fallback for review only.
      // Keep real verdicts, including those downgraded by the evidence check.
      if (c.flag !== 'no_answer') got.set(`${ev.slug}#${c.id}`, c.verdict);
    }
  }
  return got;
}

export function joinRegressions(results, cases) {
  const got = scoredVerdicts(results);
  return cases.map((c) => ({ key: c.id, expected: c.expected, got: got.get(`${c.event}#${c.id}`) ?? 'missing' }));
}

/** "Not supported", " Partly " and "SUPPORTED" become the verdict names. */
export function normalizeLabel(label) {
  return String(label ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

/** Joins a results file with labels keyed by event slug and claim id. */
export function joinLabels(results, labels) {
  const got = scoredVerdicts(results);
  return labels
    .map((l) => ({ ...l, label: normalizeLabel(l.label) }))
    .filter((l) => l.label && l.label !== 'skip')
    .map((l) => ({ key: `${l.event}#${l.claim_id}`, expected: l.label, got: got.get(`${l.event}#${l.claim_id}`) ?? 'missing' }));
}

const pct = (x) => (x == null ? 'n/a' : `${(x * 100).toFixed(0)}%`);

export function formatAgreement(title, a) {
  const lines = [
    `${title}`,
    `  compared ${a.compared} of ${a.eligible} valid labels, coverage ${pct(a.coverage)}${a.skipped ? ` (skipped ${a.skipped}, ${a.missing} missing)` : ''}`,
    `  answered-only exact agreement ${pct(a.exact_agreement)}, supported-vs-flagged agreement ${pct(a.binary_agreement)}, kappa ${a.kappa == null ? 'n/a' : a.kappa.toFixed(2)}`,
    `  flags: caught ${pct(a.flag_recall)} of the claims the labels flag; ${pct(a.flag_precision)} of the checker's flags agree with a label`,
    `  all valid labels: exact match ${pct(a.exact_all_labeled)}, supported-vs-flagged match ${pct(a.binary_all_labeled)}, flag recall ${pct(a.flag_recall_all_labeled)} (absent answers earn no credit)`,
    '  confusion (rows = label, columns = checker):',
    `    ${''.padEnd(14)}${VERDICTS.map((v) => v.padStart(14)).join('')}`,
    ...VERDICTS.map((e) => `    ${e.padEnd(14)}${VERDICTS.map((g) => String(a.confusion[e][g]).padStart(14)).join('')}`),
  ];
  if (a.disagreements.length) {
    lines.push('  disagreements:');
    for (const d of a.disagreements) lines.push(`    ${d.key}: label ${d.expected}, checker ${d.got}`);
  }
  return lines.join('\n');
}
