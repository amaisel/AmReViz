# Claim checker: before and after the fixes

The checker's first run (Terra through `llm` on agent-vm, 13 Dec 2026) flagged claims on the site
that differed from their cited pages. Each flag was checked against other
sources, the site and the checker were fixed (pull request #17), and the same
model ran again that evening. The rerun exposed a bug in the quote check, so
its saved answers were then rechecked with the fixed check, with no model calls
(`runs/2026-12-13-terra-after-rechecked/`). This page compares the first run
with the rechecked rerun. Every number below comes from the saved files and
reproduces with:

```bash
node src/cli.mjs compare \
  --before runs/2026-12-13-terra/check.json --after runs/2026-12-13-terra-after-rechecked/check.json \
  --before-reg runs/2026-12-13-terra/regressions.json --after-reg runs/2026-12-13-terra-after-rechecked/regressions.json
```

The site has changed since: some event text was corrected and eight events now cite
other pages. The checker has not run again, so these results describe the earlier
text and citations.

Pointing `--after` at `runs/2026-12-13-terra-after/` gives the rerun's numbers
before the recheck.

## What the fixes did to the flagged claims

| Claim | First run | Rerun, rechecked |
|---|---|---|
| Camden casualties (was 1,050, now 1,900) | partly, contradicted by the page | supported |
| 1st Rhode Island Regiment (was "integrated") | partly, contradicted by the page | partly, no contradiction |
| French treaties, "Treaties signed: 2" | quote rejected, so not supported | partly, quote accepted |
| Boston evacuation, "11-month siege" | read a 1776 letter's "ten tedious months" as the page's figure | partly; notes correctly that the page gives no length |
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
from 8 to 6: Camden, Rhode Island and Boston cleared, and one new one appeared
(the Kings Mountain figures). The Sullivan-Clinton dates are contradicted in
both runs.

## Totals

| | First run | Rerun, rechecked | Rerun as saved |
|---|---|---|---|
| Events with a readable source | 46 of 47 | 47 of 47 | 47 of 47 |
| Claims checked | 325 | 332 | 332 |
| Model's own verdicts: supported / partly / not supported | 143 / 111 / 71 | 150 / 113 / 69 | 150 / 113 / 69 |
| Final verdicts after the quote check | 143 / 110 / 72 | 149 / 110 / 73 | 132 / 92 / 108 |
| Quotes rejected by the quote check | 1 | 4 | 39 |
| Reference cases, final verdicts: exact agreement, kappa | 80%, 0.67 (15 cases) | 82%, 0.69 (17 cases) | 65%, 0.45 |

### Coverage and contradiction evidence

Using the same 17 reference cases, the first run answered 15 (88% coverage):
12 correct out of 17 (71% of all labels), or 12 of 15 (80% answered-only
agreement). The rechecked rerun answered all 17 and matched 14 (82%).
The two absent cases were added later, so the coverage difference is not
evidence of improved model reliability.

The as-saved rerun made six model contradiction assertions, but only five
had a quote accepted by that run's evidence check. The Kings Mountain figure
was the rejected one. In the rechecked rerun all six have an accepted quote.
The first run's eight also have accepted quotes. The new report distinguishes
model assertions from quote-verified contradictions, without altering the
historical files. Quote presence still does not establish entailment; the
source caches would be needed for a new independent quote check.

Every reference-case figure scores against today's cases. The first run's own saved
score was 73%, kappa 0.58, because one reference answer (the Chesapeake timing)
was corrected after it. Two cases were added since; on the 15 both runs share,
the final verdicts agree 12 times in each run, with the same 3 disagreements.

So the reference cases show no change between the first run and the rechecked
rerun: the move from 80% to
82% comes entirely from the 2 added cases. They also can't pin down the
checker's accuracy. With 15 to 17 cases, 12 of 15 has a 95% interval of about
55% to 93%, and 14 of 17 about 59% to 94%. A kappa from so
few cases is just as loose, and the cases come in related before and
current pairs, so the real uncertainty is wider still. The reference verdicts were also
written with a model's help, not hand-checked (see `cases/regressions.json`).
If agreement stays near 80%, measuring it to within about 10 points would
take roughly 50 hand-labelled claims picked at random across all 47 events
(claims on one event share a page, so labelling whole events needs more).
Within 5 points needs about 140 of the 332. `labels/human.csv` lists every
current claim for that, still unlabelled.

In the first run, one of the 46 readable pages was really a "page not found"
page returned as a normal page. The checker now counts such pages as
unavailable.

## The quote check broke, and the rerun caught it

As saved, the rerun's final verdicts looked worse than the first run's, because
the quote check threw out 39 quotes. The fix in #17 asked the model to mark gaps
in a quote with "...". The model often put "..." straight after a full stop
("vulnerable to attack....With"), and the matcher split that at the first three
dots, leaving a stray dot that is not on the page. All 39 rejected quotes have
that pattern.

The matcher now treats any run of three or more dots as one gap, with tests
from the rerun's own quotes. `node src/cli.mjs recheck` re-applied the fixed
check to the saved answers on agent-vm, against the same 41 cached pages the
rerun used (none had changed since, per the agent-vm session). 35 quotes now pass
and 4 still fail, so those 4 claims stay downgraded. All 4 have
the "...." pattern too, so the fix is not what stops them: some other piece of
each quote is not word for word on the page. Checking which needs the cached
pages, and it hasn't been done. The model's verdicts and quotes are unchanged
from the saved rerun; only the quote check's result differs.
