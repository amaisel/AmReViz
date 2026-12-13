// Picks the parts of a long source page that bear on an event, so one shared page
// (the NPS timeline is cited by seven events) does not swamp the prompt.

const STOP = new Set(
  'the and for with that this from were was had have has his her their them they into over under after before during about which while there where when what would could also only been being than then some more most other such into upon onto its it’s it\'s are not but all any one two three four five six seven eight nine ten'.split(' '),
);

export function terms(text) {
  const words = (text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[a-z]+|\d[\d,]*/g) ?? [])
    .map((w) => w.replace(/,/g, ''))
    .filter((w) => (/^\d/.test(w) ? true : w.length >= 4 && !STOP.has(w)));
  return new Set(words);
}

/**
 * @param {string} text plain text, one paragraph per line
 * @param {string} query title and claims of the event
 * @param {number} maxChars
 */
export function selectExcerpt(text, query, maxChars = 12000) {
  if (text.length <= maxChars) return text;
  const want = terms(query);
  const paras = text.split('\n').map((p, i) => {
    const have = terms(p);
    let hits = 0;
    for (const t of have) if (want.has(t)) hits += /^\d/.test(t) ? 3 : 1;
    return { i, p, score: hits / Math.sqrt(1 + p.length / 400) };
  });
  const chosen = new Set();
  let used = 0;
  for (const para of [...paras].sort((a, b) => b.score - a.score)) {
    if (para.score === 0) break;
    // a neighbour on each side keeps a figure next to the sentence that explains it
    for (const j of [para.i, para.i - 1, para.i + 1]) {
      if (j < 0 || j >= paras.length || chosen.has(j)) continue;
      if (used + paras[j].p.length + 1 > maxChars) continue;
      chosen.add(j);
      used += paras[j].p.length + 1;
    }
    if (used >= maxChars * 0.95) break;
  }
  if (chosen.size === 0) return text.slice(0, maxChars);
  const order = [...chosen].sort((a, b) => a - b);
  const out = [];
  order.forEach((j, k) => {
    if (k > 0 && j !== order[k - 1] + 1) out.push('[...]');
    out.push(paras[j].p);
  });
  return out.join('\n');
}
