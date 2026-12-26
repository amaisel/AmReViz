// Turns an event record into the list of separate claims a reader sees on its card.
// Each claim gets a stable id (field.index) so results can be compared across runs
// and against hand labels.

import { outcomeLabel } from '../../../client/src/constants/palette.js';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return d ? `${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${y}`;
}

// Abbreviations and initials that end in a period but do not end a sentence.
const NO_BREAK = /(?:\b(?:Gen|Col|Maj|Capt|Lt|Sgt|Gov|Rev|Dr|Mr|Mrs|St|Ft|Mt|No|vs|U\.S|e\.g|i\.e|c)|\b[A-Z])\.$/;

export function splitSentences(text) {
  if (!text) return [];
  const parts = text.split(/(?<=[.!?]['"’”]?)\s+(?=['"‘“]?[A-Z0-9])/);
  const out = [];
  for (const part of parts) {
    if (out.length && NO_BREAK.test(out[out.length - 1])) {
      out[out.length - 1] += ` ${part}`;
    } else {
      out.push(part);
    }
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

function sideNames(event) {
  return {
    american: event.combatants?.american ?? 'American / allied',
    british: event.combatants?.british ?? 'Crown / allied',
  };
}

function pair(label, values, names) {
  const fmt = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : String(n));
  return `${label}: ${fmt(values.american)} (${names.american}), ${fmt(values.british)} (${names.british})`;
}

/**
 * @param {object} event a record from client/src/data/events.js
 * @returns {{id: string, field: string, text: string}[]}
 */
export function extractClaims(event) {
  const claims = [];
  const add = (field, text) => {
    const n = claims.filter((c) => c.field === field).length + 1;
    claims.push({ id: `${field}.${n}`, field, text });
  };

  if (event.endDate && event.endDate !== event.date) {
    add('date', `${event.title} ran from ${formatDate(event.date)} to ${formatDate(event.endDate)}.`);
  } else {
    add('date', `${event.title} took place ${event.date.length === 7 ? 'in' : 'on'} ${formatDate(event.date)}.`);
  }

  for (const fact of event.facts ?? []) add('fact', `${fact.label}: ${fact.value}`);

  const names = sideNames(event);
  if (event.forces) add('figures', pair('Forces engaged', event.forces, names));
  if (event.casualties) add('figures', pair('Casualties', event.casualties, names));

  const outcome = outcomeLabel(event);
  if (event.outcome && outcome) add('outcome', `Outcome: ${outcome}`);

  for (const s of splitSentences(event.description)) add('description', s);
  for (const s of splitSentences(event.statNote)) add('statNote', s);
  for (const s of splitSentences(event.significance)) add('significance', s);

  return claims;
}

/**
 * A regression case's answer describes one page. When the site has since moved
 * the event to another source, the case names the page it was answered against
 * in `sourceUrl`, and the event is checked against that page instead.
 */
export function pinSource(event, cases) {
  const url = cases.find((c) => c.sourceUrl)?.sourceUrl;
  return url ? { ...event, source: { label: 'Page the reference answer was read from', url } } : event;
}
