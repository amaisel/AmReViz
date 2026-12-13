# Terra run, 13 Dec 2026: what to look at

GPT-6.1 Terra checked 325 claims from 46 events against each event's cited page
(one page failed to load). It called 143 supported, 110 partly and 72 not
supported, and marked 8 as contradicted by the page. Most of the 72 are pages that
don't cover the event, not wrong facts. The list below is ranked by how likely
the site is wrong. Nothing on the site has been changed.

## 1. Broken citations

- **First Continental Congress**: the NPS Carpenters' Hall link returns 404, so
  the event was not checked.
- **Washington Resigns Commission**: the senate.gov link now shows a "page not
  found" page with HTTP 200. Terra's 5 not-supported verdicts for this event come
  from that. The checker now treats such pages as unavailable.

## 2. The cited page says something different

- **Battle of Camden** casualties: the site has 1,050 Americans; the battle facts
  on the cited page give 1,900. Probably a different count (killed and wounded
  versus including captured), but the two should match or be explained.
- **Battle of the Chesapeake** statNote: the site says De Barras added eight ships
  "after the battle"; the page says his fleet "had arrived in the bay during the
  battle".
- **Battle of Rhode Island**: the site calls the 1st Rhode Island Regiment
  "integrated"; the page calls it "a segregated unit composed of white, Black,
  and Native Americans". A wording choice worth a second look.
- **Siege of Savannah** end date: the site's October 20 matches the page heading,
  but the page's narrative says Lincoln lifted the siege on October 18.
- **Guilford Courthouse** British force: the site's 2,385 matches the battle
  facts; the narrative says 2,100 and doesn't mention Hessians.
- **Oriskany** outcome: the site's "British victory" matches the battle facts; the
  narrative calls it inconclusive.

Likely false alarms:

- **Evacuation of Boston**, "11-month siege": Terra quoted a 1776 letter about
  "ten tedious months". The siege ran April 19, 1775 to March 17, 1776.
- **Sullivan-Clinton Campaign** dates: August 26 matches; the page just doesn't
  give the September 30 end.
- **Treaty of Alliance**, "Treaties signed: 2": Terra's quote wasn't on the page,
  so the checker downgraded it. Both treaties were signed the same day.

## 3. The cited page doesn't cover the event

These events cite a general timeline, a biography or a summary page that barely
mentions them, so most of their claims come back not supported. The fix is a
better source, not new text.

| Event | Not supported | Cited page |
|---|---|---|
| Proclamation of Rebellion | 8 of 8 | NPS revolution timeline |
| Franklin Arrives in France | 8 of 8 | State Dept. Franklin biography |
| The Commons Votes Against the War | 8 of 9 | State Dept. treaty milestone |
| Publication of Common Sense | 5 of 5 | NPS revolution timeline |
| Arnold's Treason Discovered | 5 of 5 | NPS revolution timeline |
| Stamp Act Congress Meets | 5 of 6 | NPS revolution timeline |
| British Evacuation of New York | 4 of 6 | NPS revolution timeline |
| Treaty of Alliance Signed with France | 4 of 8 | National Archives treaty page |
| Congress Ratifies the French Alliance | 3 of 6 | National Archives exhibit |
| Boston Tea Party | 3 of 4 | NPS revolution timeline |

## 4. Specific figures the page doesn't give

Ticonderoga casualties (1 and 48), Cowpens casualties (149 and 868), Stamp Act
Congress colonies (9 of 13) and delegates (27), five "Intolerable" acts, the
Commons division (234 to 215) and the unanimous ratification vote. These may be
right; they need a source that states them.

## 5. Judgments in the significance lines

About 20 of the 72 are interpretive lines ("A colonial rebellion became a European
war") that no source states word for word. No action needed unless you want each
one sourced.

Full verdicts: `check-report.md` and `check.json` in this folder.
