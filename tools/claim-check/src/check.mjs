// The core of the checker: one model call per event, a fixed JSON verdict per claim,
// and a check that every quoted evidence span really is in the source.

import { selectExcerpt } from './excerpt.mjs';

export const VERDICTS = ['supported', 'partly', 'not_supported'];
export const EVENT_VERDICTS = ['supported', 'partly', 'not_supported', 'source_unavailable', 'model_error'];

export const SYSTEM_PROMPT = `You check a history website's claims against the one source page each claim cites.
Judge only what the SOURCE text says. Do not use your own knowledge of history, even when you are sure the source is wrong or incomplete.

For each claim give one verdict:
- "supported": the source states it. Numbers must match the source, allowing the hedges the claim itself uses ("some", "nearly", "over", "about") when the source figure fits them. A judgement (why the event mattered) is supported only if the source makes the same judgement.
- "partly": the source supports some of the claim, and another part is missing from the source or differs from it.
- "not_supported": the source does not state the claim, or says something different.

Set "conflict" to true only when the source states something that contradicts the claim, not when it is merely silent.
"evidence" must be copied word for word from the source, at most 300 characters, and must be the passage your verdict rests on. Use "" when the source says nothing relevant. If you leave out words inside the quote, mark each gap with "..."; every piece between the gaps must still be word for word, or the quote is rejected.
Words the source quotes from a period letter, diary, speech or document are that writer's words, not the source's own statement. Do not treat a period writer's phrasing (for example "ten tedious months") as the source stating a figure, and do not set "conflict" from such a quote alone.
"note" is one short sentence saying what matches or what differs.

Reply with only this JSON object, no prose and no code fence:
{"claims":[{"id":"<claim id>","verdict":"supported|partly|not_supported","conflict":false,"evidence":"<verbatim quote>","note":"<one sentence>"}]}
Include every claim id exactly once.`;

export function buildUserPrompt(event, claims, excerpt) {
  const lines = [
    `EVENT: ${event.title} (${event.date}${event.endDate ? ` to ${event.endDate}` : ''})`,
    `SOURCE: ${event.source.label} <${event.source.url}>`,
    '',
    'CLAIMS:',
    ...claims.map((c) => `[${c.id}] ${c.text}`),
    '',
    'SOURCE TEXT:',
    '"""',
    excerpt,
    '"""',
  ];
  return lines.join('\n');
}

/** Lenient JSON extraction: strips code fences and leading chatter, takes the outermost object. */
export function parseModelJson(raw) {
  const s = String(raw).replace(/```(?:json)?/gi, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in reply');
  const obj = JSON.parse(s.slice(start, end + 1));
  if (!Array.isArray(obj.claims)) throw new Error('reply has no "claims" array');
  return obj;
}

export function normalizeForMatch(s) {
  return String(s)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’ʼ′`]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Every piece of the quote (split at an ellipsis) must appear in the source, in order.
 * A run of three or more dots counts as one gap, so a sentence's own full stop
 * followed by an ellipsis ("attack....With") splits cleanly instead of leaving a
 * stray dot on the next piece.
 */
export function evidenceInSource(evidence, sourceText) {
  if (!evidence || !evidence.trim()) return false;
  const hay = normalizeForMatch(sourceText);
  const pieces = normalizeForMatch(evidence)
    .split(/\s*(?:\[\.\.\.\]|\.{3,})\s*/) // NFKC has already turned … into ...
    .map((p) => p.replace(/^["']|["']$/g, '').trim())
    .filter((p) => p.length > 0);
  if (pieces.length === 0) return false;
  let from = 0;
  for (const piece of pieces) {
    const at = hay.indexOf(piece, from);
    if (at < 0) return false;
    from = at + piece.length;
  }
  return true;
}

/** Applies the evidence rule and fills gaps, so every claim leaves with a well-formed verdict. */
export function reconcile(claims, reply, sourceText) {
  const byId = new Map();
  for (const item of reply.claims) {
    if (item && typeof item.id === 'string' && !byId.has(item.id)) byId.set(item.id, item);
  }
  return claims.map((claim) => {
    const item = byId.get(claim.id);
    if (!item || !VERDICTS.includes(item.verdict)) {
      return { ...claim, verdict: 'not_supported', model_verdict: item?.verdict ?? null, model_conflict: item?.conflict === true, conflict: false, evidence: '', evidence_found: false, note: 'The model gave no valid verdict for this claim.', flag: 'no_answer' };
    }
    const evidence = typeof item.evidence === 'string' ? item.evidence.trim().slice(0, 400) : '';
    return applyEvidenceRule({
      ...claim,
      model_verdict: item.verdict,
      model_conflict: item.conflict === true,
      evidence,
      note: typeof item.note === 'string' ? item.note.trim() : '',
    }, sourceText);
  });
}

function applyEvidenceRule(c, sourceText) {
  const found = evidenceInSource(c.evidence, sourceText);
  // Older saved reports stored the model's raw conflict assertion in conflict.
  const modelConflict = c.model_conflict ?? (c.conflict === true);
  const out = {
    ...c, verdict: c.model_verdict, model_conflict: modelConflict,
    conflict: modelConflict && found, evidence_found: found,
  };
  delete out.flag;
  // A claim of contradiction must identify a passage, even when the model says
  // not_supported. Silence alone can still justify not_supported without a quote.
  if (!found && (c.model_verdict !== 'not_supported' || modelConflict)) {
    out.verdict = 'not_supported';
    out.flag = 'evidence_not_in_source';
  }
  return out;
}

/**
 * Re-applies the evidence rule to a saved result, using the model's own verdicts,
 * conflict assertions and quotes, without calling a model again.
 */
export function recheckEvidence(claimResults, sourceText) {
  return claimResults.map((c) => {
    if (c.flag === 'no_answer' || !VERDICTS.includes(c.model_verdict)) return c;
    return applyEvidenceRule(c, sourceText);
  });
}

export function rollup(claimResults) {
  const n = claimResults.length;
  const sup = claimResults.filter((c) => c.verdict === 'supported').length;
  const part = claimResults.filter((c) => c.verdict === 'partly').length;
  if (sup === n) return 'supported';
  if (sup === 0 && part === 0) return 'not_supported';
  return 'partly';
}

// A saved legacy conflict assertion may predate the evidence gate.
export const verifiedConflict = (c) => c.conflict === true && c.evidence_found === true;
export const modelConflict = (c) => c.model_conflict ?? (c.conflict === true);

export function tally(claimResults) {
  const t = { supported: 0, partly: 0, not_supported: 0, conflicts: 0, model_conflicts: 0, evidence_not_in_source: 0 };
  for (const c of claimResults) {
    t[c.verdict] = (t[c.verdict] ?? 0) + 1;
    if (verifiedConflict(c)) t.conflicts++;
    if (modelConflict(c)) t.model_conflicts++;
    if (c.flag === 'evidence_not_in_source') t.evidence_not_in_source++;
  }
  return t;
}

/**
 * @param {object} event
 * @param {{id:string, field:string, text:string}[]} claims
 * @param {{ok:boolean, text?:string, error?:string, status?:number}} source
 * @param {{name:string, complete:(req:object)=>Promise<string>}} backend
 */
export async function checkEvent(event, claims, source, backend, { maxChars = 12000 } = {}) {
  const base = { id: event.id, slug: event.slug, title: event.title, source_url: event.source.url };
  if (!source.ok) {
    return { ...base, verdict: 'source_unavailable', source_error: source.error ?? `HTTP ${source.status}`, claims: [] };
  }
  const excerpt = selectExcerpt(source.text, [event.title, ...claims.map((c) => c.text)].join(' '), maxChars);
  const user = buildUserPrompt(event, claims, excerpt);
  const context = { event, claims, sourceText: source.text, excerpt };

  let reply;
  let lastError;
  for (let attempt = 0; attempt < 2 && !reply; attempt++) {
    const prompt = attempt === 0 ? user : `${user}\n\nYour previous reply could not be parsed (${lastError}). Reply with only the JSON object.`;
    let raw;
    try {
      raw = await backend.complete({ system: SYSTEM_PROMPT, user: prompt, context });
    } catch (err) {
      // The backend itself failed (timeout, missing binary, HTTP error): retrying won't help.
      return { ...base, verdict: 'model_error', model_error: String(err?.message ?? err), claims: [] };
    }
    try {
      reply = parseModelJson(raw);
    } catch (err) {
      lastError = String(err?.message ?? err);
    }
  }
  if (!reply) return { ...base, verdict: 'model_error', model_error: lastError, claims: [] };

  const results = reconcile(claims, reply, source.text);
  return {
    ...base,
    verdict: rollup(results),
    excerpt_chars: excerpt.length,
    source_chars: source.text.length,
    counts: tally(results),
    claims: results,
  };
}
