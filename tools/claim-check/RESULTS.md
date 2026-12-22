# Claim checker: before and after the fixes

The checker's first run (Terra through `llm` on agent-vm, 13 Dec 2026) flagged claims on the site
that differed from their cited pages. Each flag was checked against other
sources, the site and the checker were fixed (pull request #17), and the same
model ran again that evening. This page compares the two runs. Every number below
comes from the saved files and reproduces with:

```bash
node src/cli.mjs compare \
  --before runs/2026-12-13-terra/check.json --after runs/2026-12-13-terra-after/check.json \
  --before-reg runs/2026-12-13-terra/regressions.json --after-reg runs/2026-12-13-terra-after/regressions.json
```

## What the fixes did to the flagged claims

| Claim | First run | Rerun |
|---|---|---|
| Camden casualties (was 1,050, now 1,900) | partly, contradicted by the page | supported |
| 1st Rhode Island Regiment (was "integrated") | partly, contradicted by the page | partly, no contradiction |
| French treaties, "Treaties signed: 2" | quote rejected, so not supported | partly, quote accepted |
| Boston evacuation, "11-month siege" | read a 1776 letter's "ten tedious months" as the page's figure | notes correctly that the page gives no length (its quote was one of the 39 below) |
| First Continental Congress (dead link) | not checked | 4 claims checked |
| Washington's resignation (dead link) | 0 of 5 supported | 3 of 5 supported |
| Savannah, Guilford Courthouse, Oriskany | contradicted by the page | still contradicted |
| Chesapeake, De Barras's arrival | contradicted by the page | still contradicted |

The last two rows are expected. For Savannah, Guilford Courthouse and Oriskany
the cited page's summary box and its narrative disagree, so whichever the site
follows, the other contradicts it. The site now follows the narrative, and for
Guilford Courthouse a note gives the range. For the
Chesapeake, the cited page is the one that's wrong: other sources put De
Barras's arrival about five days after the battle. Contradictions overall went
from 8 to 6.

## Totals

| | First run | Rerun |
|---|---|---|
| Events with a readable source | 46 of 47 | 47 of 47 |
| Claims checked | 325 | 332 |
| Model's own verdicts: supported / partly / not supported | 143 / 111 / 71 | 150 / 113 / 69 |
| Final verdicts after the quote check | 143 / 110 / 72 | 132 / 92 / 108 |
| Quotes rejected by the quote check | 1 | 39 |
| Reference cases, model's verdicts: exact agreement, kappa | 80%, 0.67 (15 cases) | 82%, 0.69 (17 cases) |
| Reference cases, final verdicts | 80%, 0.67 | 65%, 0.45 |

Both reference-case rows score against today's cases. The first run's own saved
score was 73%, kappa 0.58, because one reference answer (the Chesapeake timing)
was corrected after it. Two cases were added since; on the 15 both runs share,
the model's verdicts agree 12 times in each run, with the same 3 disagreements.

So on the model's own verdicts, the reference cases show no change between the runs: the move from 80% to
82% comes entirely from the 2 added cases. They also can't pin down the
checker's accuracy. With 15 to 17 cases, 12 of 15 has a 95% interval of about
55% to 93%, 14 of 17 about 59% to 94%, and the rerun's final verdicts, 11 of 17,
about 41% to 83% (lowered by the quote-check bug below). A kappa from so
few cases is just as loose, and the cases come in related before and
current pairs, so the real uncertainty is wider still. The reference verdicts were also
written with a model's help, not hand-checked (see `cases/regressions.json`).
If agreement stays near 80%, measuring it to within about 10 points would
take roughly 60 hand-labelled claims picked at random across all 47 events
(claims on one event share a page, so labelling whole events needs more).
Within 5 points needs most of the 332, so it is simpler to label them all.
`labels/human.csv` lists every claim for that, still unlabelled.

In the first run, one of the 46 readable pages was really a "page not found"
page returned as a normal page. The checker now counts such pages as
unavailable.

## The quote check broke, and the rerun caught it

The model's own verdicts held steady on the reference cases, but the final ones
got worse, because the
quote check threw out 39 quotes. The fix in #17 asked the model to mark gaps in
a quote with "...". The model often put "..." straight after a full stop
("vulnerable to attack....With"), and the matcher split that at the first three
dots, leaving a stray dot that is not on the page. All 39 rejected quotes have
that pattern. On the reference cases, the three remaining disagreements under
the model's own verdicts are the same three as in the first run.

The matcher now treats any run of three or more dots as one gap, with tests
from the rerun's own quotes. The corrected final numbers need the cached pages,
which live on agent-vm. Recheck against the same cache the rerun used (no
`fetch --refresh` since), so the quotes are matched against the text the model
saw. One command there recomputes them with no model calls:

```bash
node src/cli.mjs recheck --results runs/2026-12-13-terra-after/check.json --out results/after-rechecked.json
node src/cli.mjs recheck --results runs/2026-12-13-terra-after/regressions.json --out results/after-rechecked-regressions.json
```

Until then, the model's-verdict rows above are the fairer comparison. Read the
supported and partly counts as a ceiling: some of the 39 quotes may still fail
for other reasons once rechecked.
