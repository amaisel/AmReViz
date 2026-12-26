# The American Revolution — an interactive history

[![CI](https://github.com/amaisel/AmReViz/actions/workflows/ci.yml/badge.svg)](https://github.com/amaisel/AmReViz/actions/workflows/ci.yml)

A map-led walk through the American Revolution, from the Stamp Act Congress in
1765 to Washington’s resignation in 1783. Forty-seven events, each pinned to
where it happened and linked to a public source to read further, plus a data
view for the numbers behind them.

**[Open it →](https://am-re-viz.vercel.app)**

![The explore view: a period parchment chart of the eastern seaboard, its
cartouche reading "The United States of America, declared July 4 1776", with
the Declaration of Independence selected and its story card
beside it](docs/screenshots/explore-desktop.jpg)

---

## What it does

**The story runs along the map, not under it.** Each step moves the chart to the
place the event happened and the card beside it carries the account, the
estimates, and a link to the source. Move with `←` `→`, the scroll wheel, the
Prev/Next buttons, or press Play and let it run.

**The map is drawn, not tiled.** There is no basemap service behind it. The
parchment is CSS. The map draws on US Atlas, World Atlas and Natural Earth
for an 18th-century engraved chart, with the thirteen colonies
outlined over it. When the story crosses the Atlantic — Franklin at Passy, the
Commons vote, the treaty itself — the frame widens to put both shores on screen
at once.

**The numbers are separated from the narrative.** The data view carries
troop strength, colonial trade, casualties by engagement, and a battle
comparison, each captioned with what the figures do and do not cover.

| | |
|---|---|
| ![The data view](docs/screenshots/data-desktop.jpg) | ![Dark mode at Yorktown](docs/screenshots/explore-desktop-dark.jpg) |

On a phone the map and the narrative share the screen rather than taking turns:
a bottom sheet sits at just over half the viewport, with the map above it and
the opening paragraph above the fold. Swipe sideways to move through the story,
drag the sheet up to read the rest.

<img src="docs/screenshots/explore-mobile.jpg" alt="The mobile layout: the map
above, the Battle of Long Island card in a bottom sheet below" width="320">

## Why I built this

I wanted to see how much a static site could carry when the history is told
through place and every event links to a source, in the run-up to the Revolution's
250th anniversary. The parts that took the most work are the ones a quick demo
skips: checking claims against public sources, saying what a figure does not cover,
and making the map and charts usable from a keyboard or a screen reader.

## The sourcing

Every one of the 47 events links to a public source — the National Park
Service, the American Battlefield Trust, the National Archives, the Office of
the Historian, Mount Vernon, the Gotham Center, or, for four events, Wikipedia. The aggregate figures come from
the Department of Veterans Affairs, the Army Center of Military History, and the
Census Bureau's historical statistics.

The estimates are handled carefully, and the reasoning is worth reading before
quoting a number: war-wide totals are **not** the sum of the engagements listed,
casualty counts mix killed, wounded, missing and captured, and the two
comparison columns are labelled "American / allied" and "Crown / allied"
because neither side was one nationality.

**[docs/DATA.md](docs/DATA.md)** sets out where each figure comes from and what
it does and does not cover.

[`tools/claim-check`](tools/claim-check) checks the sourcing mechanically: it
splits the 47 events into claims (332 in the published run) and asks a model whether each
event’s cited page supports each claim. A verdict of "supported" or "partly"
needs a word-for-word quote from that page. It runs against a hosted model
through the `llm` CLI or a local one, and scores itself against cases with
reference answers. In the second run the cited pages fully supported 149 of
the 332 claims, partly supported 110 and did not support 73. Since that run I
have edited some event text and replaced 12 of the citations, so those counts
describe the earlier version. [`RESULTS.md`](tools/claim-check/RESULTS.md) shows what its first run
found, what was fixed on the site and in the checker, and how a second run
compares.

## Accessibility

The app targets WCAG 2.2 AA and is tested against it rather than assumed to
meet it, though no automated suite can show full conformance: axe (with its
WCAG 2.2 target-size rule on) runs over every view in both themes at both
widths. A separate sweep checks text contrast, including chart labels. It
skips disabled controls and text over gradients or images. The latter were
checked separately by sampling rendered pixels.

It is fully keyboard operable, honours `prefers-reduced-motion` down to the
map's flights between events, announces each step to screen readers, gives
every chart a data table, and carries no meaning in colour alone: event types
have distinct symbols, chart series have stroke patterns or a hatch, and a marker's
accessible name includes the event’s side or the battle’s outcome.

**[docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)** records what is committed
to, how it is verified, and what is still open.

## Running it

Use npm and Node.js 20.19 or later in the 20.x series, or Node.js 22.12 or
later. Start at the repo root.

```bash
cd client
npm install
npm run dev        # http://localhost:5173
```

For the checks, stay in `client/` or open a second terminal there. Install
Playwright’s Chromium before the first run.

```bash
npx playwright install --with-deps chromium
npm run lint       # eslint, must be clean
npm run build      # must be clean
npm test           # runs the suite with its own server on 5174
npm run walkthrough   # the end-to-end walk through the whole app
```

The suite starts its own dev server on port 5174, so `npm run dev` can keep
running on 5173 alongside it. Set `AMREVIZ_TEST_URL` to point it at a server
you are already running instead.

`npm run walkthrough` is the repeatable pass over the whole thing: in from the
welcome screen, through all 47 events and 4 interludes in order, the explore
controls, every chart and its table in the data view, and a deep link. It
checks the sheet, navigation, controls and data view on a phone viewport.
It fails on uncaught exceptions and unexpected console errors.
`npm run walkthrough:shots` saves screenshots at selected stops in
`client/test-results/walkthrough/`.

Map geometry under `client/src/data/geo/` is generated, not hand-edited.
To fetch the source data and rebuild it, run this from `client/`.

```bash
node scripts/build-geo-data.mjs   # rewrites baseMap.js + colonyShapes.js
```

## How it is built

React 19 and Vite 7, with Leaflet for the map, Recharts for the charts, and
Framer Motion for transitions. No backend — the events and metrics are static
modules, and the whole thing deploys as a static site.

```
client/
  src/components/   Explore view, map, cards, charts, mobile sheet
  src/constants/    palette.js for event types, outcomes, charts and sides
  src/styles/       the stylesheets, one per area, imported in order by App.css
  src/data/         events, interludes, metrics, image credits, generated geometry
  src/hooks/        hash routing, reduced motion, event images
  tests/            Playwright: UX, accessibility, colour
  scripts/          regenerate map geometry and event images
```

Two files are worth knowing about before changing anything visual.
`client/src/constants/palette.js` sets the colours for event types, outcomes,
charts and sides. The suite checks badge contrast in both themes.
[`docs/ENGINEERING-LOG.md`](docs/ENGINEERING-LOG.md) is a running account of
what has been measured, what was tried and reverted, and why — read it before
re-litigating a decision.

## Reuse

The source material is drawn from US federal government publications and
public-history organisations; follow the link on each event or chart for the
provenance of a specific figure. Event images come from Wikimedia Commons and
each links to its Commons file page. The [image manifest](client/src/data/eventImages.json)
records individual credits and rights for the bundled files.

The code is MIT licensed — see [LICENSE](LICENSE).
