# Claim checker

Checks every claim on the 47 event cards against the one page each event cites,
and says for each claim whether that page supports it. It is a test of sourcing,
not of truth: a claim can be right and still not be on its cited page, and a page
can say something the site later decided to soften.

## What it does

1. Splits each event into the claims a reader sees: the date, each fact, the
   force and casualty figures, the outcome, and each sentence of the account,
   the note on the figures and the significance. 336 claims in all, 332 when it
   last ran.
2. Fetches each cited page once (robots.txt honoured, three seconds between
   requests to a host, cached in `.cache/`, which is not committed).
3. Sends one event at a time to a model with the parts of the page that bear on
   it and asks for a fixed JSON verdict per claim: `supported`, `partly` or
   `not_supported`, whether the page contradicts it, a word-for-word quote and a
   one-line note. An event whose page cannot be read is `source_unavailable`.
4. Checks every quote against the page. A `supported` or `partly` verdict whose
   quote is not on the page is turned into `not_supported` and flagged, so a
   verdict always points at text a person can find.

## Backends

| Backend | What it uses | Cost |
|---|---|---|
| `llm` | the `llm` CLI, for example the Azure models on agent-vm (`terra`, `luna`, `sol`, `oss`) | Terra: under $1 for all 47 events (estimate); Luna about a tenth of that |
| `local` | an OpenAI-compatible server on this machine: `mlx_lm.server` (default `http://localhost:8080/v1`) or Ollama (`--base-url http://localhost:11434/v1`) | free |
| `baseline` | no model: a claim passes when one sentence on the page holds all its numbers and most of its words | free |

`local` refuses a server off this machine unless `--allow-remote` is passed. If
the server wants a key, set `CLAIM_CHECK_API_KEY`; the tool never sends a general
`OPENAI_API_KEY`. Error pages that come back with HTTP 200 (such as a "page not
found" page) count as unavailable sources, and a failed `--refresh` keeps the
copy already cached. The tests use a scripted backend and make no network calls.

## Running it on agent-vm

Needs Node 22 or later (`node --version`). No `npm install`: there are no dependencies.

```bash
cd amreviz/tools/claim-check
node src/cli.mjs fetch                                   # cache the 47 pages, list any that fail
node src/cli.mjs regressions --backend llm --model terra # the known cases, scored
node src/cli.mjs check --backend llm --model terra       # all 47 events
node src/cli.mjs check --backend baseline                # the no-model comparison
node src/cli.mjs report --results results/<file>.json > results/report.md
npm test                                                 # unit tests, no network
```

Add `--only slug,slug` to check a few events, `--offline` to use only cached
pages, and `--llm-args "-o reasoning_effort low"` to pass options to `llm`.
Results land in `results/` (not committed); commit one deliberately if it is
worth keeping.

## Scoring

Both scoring commands report coverage over valid reference labels, agreement
conditional on an answered label, and the fraction of all valid labels correctly
answered (missing or invalid verdicts earn no credit). This includes unavailable
sources and omitted or invalid model verdicts. Flag recall is reported both among
answered labels and among all valid labels that should be flagged. Invalid
reference labels are counted separately. The checker still flags unanswered claims
for review. When a model supplies a verdict but its quote fails validation, the
score uses the checker's downgraded verdict.

An asserted contradiction needs a quote found in the cited page, even for a
`not_supported` verdict. The raw model assertion remains in `model_conflict`;
`conflict` requires the quote check to pass. A found quote proves presence,
not entailment or historical truth. The reports distinguish these two counts
and require an accepted quote even when reading older saved results.

There is no record of a hand fact-check of these events to score against. The
July pass that corrected the chronology (pull request #9) was done with Claude
Code, and the December fixes likewise, so their answers are a model's answers.
Two things stand in until hand labels exist:

- **`cases/regressions.json`**: 17 claims with a reference answer. Eleven are
  the site's old wording from git history, each corrected in a named commit; six
  were current when the cases were written. The answers record what the cited page said on 2026-12-13,
  with the passage quoted. They were read through a web reader while building
  this, so treat them as provisional until a person confirms them.
  `node src/cli.mjs regressions` runs them and prints agreement, and
  `node src/cli.mjs score --results <regressions file>` rescores a saved run
  without calling a model.
- **`labels/human.csv`**: every claim, one row each, with an empty `label`
  column. Fill it with `supported`, `partly` or `not_supported` (or `skip`),
  in a spreadsheet if easier, then:

  ```bash
  node src/cli.mjs score --results results/<file>.json --labels labels/human.csv
  ```

  It prints exact agreement, supported-versus-flagged agreement, Cohen's kappa,
  how many of the labelled problems the checker caught, and every disagreement.
  Rows left blank are ignored, so a partial sheet scores what it covers.
  Label against the cached page text where possible, since the live page may
  have changed since the run.

## Results so far

`runs/2026-12-13-terra/` holds the first real run, GPT-6.1 Terra through `llm`
on agent-vm:

- **Regression cases** (15 cases, too few to pin down accuracy; see [RESULTS.md](RESULTS.md)): 73% exact agreement, kappa 0.58, and every claim the
  reference answers flag was flagged. One reference answer was wrong: the
  Chesapeake reinforcement claim was labelled supported, but the cited page puts
  De Barras's arrival during the battle. With that label corrected, the same run
  scores 80% exact, kappa 0.67. The other three disagreements are Terra calling
  the Monmouth and New York claims partly where the label says not supported.
- **Full check**: 325 claims from 46 events (the First Continental Congress page
  returns 404): 143 supported, 110 partly, 72 not supported, 8 contradicted by
  the page. `triage.md` ranks what to look at; most of the 72 come from events
  whose cited page barely covers them.

## What the first run found, and what changed

Every flag in `triage.md` sections 1 and 2 was checked against other sources
(NPS, American Battlefield Trust, National Archives, Mount Vernon, the National
Museum of the U.S. Army). The table and links are in
`runs/2026-12-13-terra/source-review.md`.

- **The site was wrong in 3 places**: Camden casualties (1,050, found in no
  source; now 1,900 with the breakdown), the "integrated" 1st Rhode Island
  Regiment, and the Siege of Savannah end date (now October 18).
- **Good sources disagree in 2**: the British force at Guilford Courthouse (1,900
  to 2,385) and the Oriskany outcome. The site now shows the range and calls
  Oriskany inconclusive.
- **The cited page was wrong in 1**: the Chesapeake page puts De Barras's arrival
  during the battle; he arrived about five days later. That flag is expected to
  stay, and the regression case says so.
- **2 dead citations** were replaced (First Continental Congress, Washington's
  resignation).
- **The checker was wrong in 2** of the triage's likely false alarms. On the
  Boston evacuation it read a 1776 letter's "ten tedious months" as the page's own
  figure, and on the French treaties it quoted the preamble with two states left
  out and no gap marked, so its answer was thrown out. The prompt now separates
  period quotations from the page's own words and asks for gaps to be marked with
  "...". The third, the Sullivan-Clinton end date, was a fair call: the page does
  not give it.

In all six differing claims the checker read its page correctly; for Savannah,
Guilford Courthouse and Oriskany the page's summary box and its narrative
disagree with each other.

### Rerun after the fixes

Done the evening of 13 Dec on agent-vm; results are in `runs/2026-12-13-terra-after/`.
[`RESULTS.md`](RESULTS.md) compares the two runs. The rerun also exposed a bug in
the quote check that the fixes introduced, now fixed; `node src/cli.mjs recheck`
re-applies the quote check to a saved run with no model calls, and the rechecked
rerun is in `runs/2026-12-13-terra-after-rechecked/`.
