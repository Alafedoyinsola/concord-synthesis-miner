// Questions about named ClinicalTrials.gov records ("Summarize status mix and total enrollment for NCT...,
// NCT...") are answered from the records themselves: the counts and sums are worked out here, not drafted.
import { cached, clip, getJson, UpstreamError } from './http.js';
import { stem, words } from './question.js';

const SOURCE = 'ClinicalTrials.gov';
export const nctIds = (text) => [...new Set((String(text).match(/\bNCT\d{8}\b/gi) ?? []).map((s) => s.toUpperCase()))];
const RECORD = /\b(?:records?|status(?:es)?|enrol?lments?|enrol?led|participants?|sample sizes?|registr(?:y|ation|ered)|phases?|sponsors?|recruit\w*|terminated|withdrawn)\b/i;

/** The records a question is about: two or more named, or one named along with something a record states. */
export const recordIds = (q) => { const ids = nctIds(q); return ids.length > 1 || (ids.length && RECORD.test(q)) ? ids.slice(0, 20) : []; };

const low = (s) => (s ? String(s).toLowerCase().replace(/_/g, ' ') : null);
const PHASE = { EARLY_PHASE1: 'early phase 1', PHASE1: 'phase 1', PHASE2: 'phase 2', PHASE3: 'phase 3', PHASE4: 'phase 4' };

async function record(id) {
  return cached(`nct|${id}`, 6 * 3600_000, async () => {
    const r = await getJson(SOURCE, `https://clinicaltrials.gov/api/v2/studies/${id}?format=json`, { allow404: true, timeoutMs: 10000 })
      .catch((e) => { if (e instanceof SyntaxError) return null; throw e; }); // a 404 page that is not JSON
    const p = r?.protocolSection;
    if (!p) return null;
    const d = p.designModule ?? {};
    return {
      id, title: p.identificationModule?.briefTitle ?? id, status: low(p.statusModule?.overallStatus) ?? 'status not stated', why: p.statusModule?.whyStopped ?? null,
      start: p.statusModule?.startDateStruct?.date ?? null, end: p.statusModule?.completionDateStruct?.date ?? null,
      n: d.enrollmentInfo?.count ?? null, estimated: d.enrollmentInfo?.type === 'ESTIMATED', type: low(d.studyType), phase: (d.phases ?? []).map((x) => PHASE[x]).filter(Boolean).join('/'),
      conditions: p.conditionsModule?.conditions ?? [], interventions: (p.armsInterventionsModule?.interventions ?? []).map((x) => x.name).filter(Boolean),
      sponsor: p.sponsorCollaboratorsModule?.leadSponsor?.name ?? null, results: Boolean(r.hasResults), url: `https://clinicaltrials.gov/study/${id}`,
    };
  });
}

/** What the question itself says of a record: "NCT01956747 (COMPLETED, n=100)". */
export function stated(question, id) {
  const m = String(question).match(new RegExp(`${id}\\s*[([:]([^)\\];]*)`, 'i'))?.[1];
  if (!m) return {};
  const n = m.match(/\b(?:n|enrol?lment)\s*[=:]\s*(\d[\d,]*)/i)?.[1];
  const s = m.match(/\b(not[_ ]yet[_ ]recruiting|active[_, ]+not[_ ]recruiting|enrolling[_ ]by[_ ]invitation|recruiting|terminated|completed|withdrawn|suspended|unknown)\b/i)?.[1];
  return { n: n ? Number(n.replace(/,/g, '')) : null, status: s ? low(s).replace(/[ ,]+/g, ' ') : null };
}

const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const num = (n) => n.toLocaleString('en-US');
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const flat = (s) => String(s).replace(/,/g, '');

export async function answerRecords(question, ids) {
  const got = await Promise.allSettled(ids.map(record));
  const unread = ids.filter((_, i) => got[i].status === 'rejected');
  if (unread.length === ids.length) throw got[0].reason instanceof UpstreamError ? got[0].reason : new UpstreamError(SOURCE, 'could not be read');
  const missing = ids.filter((_, i) => got[i].status === 'fulfilled' && !got[i].value);
  const rs = got.map((g) => g.value).filter(Boolean);
  const gaps = [missing.length && `ClinicalTrials.gov has no record for ${list(missing)}.`, unread.length && `${list(unread)} could not be read just now, so the figures leave ${unread.length > 1 ? 'them' : 'it'} out.`].filter(Boolean).join(' ');
  if (!rs.length) return { answer: `${gaps} Nothing can be summarised.`, source_count: 0, sources: [], brief: 'No such trial records', method: 'records', studies: [] };

  const ref = (r) => `[${rs.indexOf(r) + 1}]`;
  const refs = (xs) => xs.map(ref).join('');
  const groups = Object.entries(rs.reduce((g, r) => { (g[r.status] ??= []).push(r); return g; }, {})).sort((a, b) => b[1].length - a[1].length);
  const sized = rs.filter((r) => r.n != null);
  const sum = (xs) => xs.reduce((t, r) => t + r.n, 0);
  const total = sum(sized);
  const est = sized.filter((r) => r.estimated);
  const act = sized.filter((r) => !r.estimated);
  const one = rs.length === 1;
  const out = [];
  out.push(one
    ? `${rs[0].id} is ${rs[0].status}${rs[0].n != null ? `, with ${rs[0].estimated ? 'a planned' : 'an actual'} enrollment of ${num(rs[0].n)}` : ''} [1].`
    : `The ${rs.length} records have a combined enrollment of ${num(total)}${sized.length > 1 ? ` (${sized.map((r) => num(r.n)).join(' + ')})` : ''}, and their status mix is ${list(groups.map(([s, g]) => `${g.length} ${s}`))} ${refs(rs)}.`);
  if (!one) out.push(`By status: ${groups.map(([s, g]) => { const k = g.filter((r) => r.n != null); return `${s}, ${k.length ? `${num(sum(k))} participants${total ? ` (${Math.round((sum(k) / total) * 100)}%)` : ''}` : 'enrollment not stated'} ${refs(g)}`; }).join('; ')}.`);
  if (!one && est.length && act.length) out.push(`Only ${num(sum(act))} of these are people actually enrolled ${refs(act)}; the other ${num(sum(est))} ${est.length > 1 ? 'are targets' : 'is a target'} that may change ${refs(est)}.`);
  else if (!one && est.length) out.push(`All of these are planned figures, not people enrolled so far ${refs(est)}.`);
  if (sized.length < rs.length) out.push(`No enrollment is stated for ${list(rs.filter((r) => r.n == null).map((r) => r.id))}.`);
  for (const r of rs.filter((x) => x.why)) out.push(`${r.id} was ${/terminated|withdrawn|suspended/.test(r.status) ? r.status : 'stopped'}; the stated reason: "${clip(r.why, 180)}" ${ref(r)}.`);
  const kinds = rs.map((r) => [r.phase || (r.type === 'interventional' ? 'interventional, no phase' : r.type)].join(''));
  if (!one) out.push(`They differ in what they study, so the total is a count and not a pooled sample: ${rs.map((r, i) => `${r.id} (${kinds[i] ?? 'type not stated'}${r.interventions.length ? `; ${clip(r.interventions.slice(0, 2).join(', '), 70)}` : ''}) ${ref(r)}`).join('; ')}.`);
  else out.push(`It is ${/^[aeiou]/.test(kinds[0] ?? '') ? 'an' : 'a'} ${kinds[0] ?? ''} study of ${clip(list(rs[0].conditions.slice(0, 4)), 160)}${rs[0].interventions.length ? `, testing ${clip(list(rs[0].interventions.slice(0, 3)), 120)}` : ''}${rs[0].sponsor ? `, sponsored by ${rs[0].sponsor}` : ''}${rs[0].start ? `, started ${rs[0].start}` : ''} [1].`);
  // the topic the question puts in quotes, against what each record says it studies
  const topic = question.match(/[`"“']([a-z][^`"”']{2,50})[`"”']/i)?.[1];
  if (topic && !one) {
    const need = words(topic).map(stem);
    const names = (r) => [r.title, ...r.conditions].some((t) => { const bag = new Set(words(t).map(stem)); return need.every((w) => bag.has(w)); });
    const off = rs.filter((r) => !names(r));
    if (off.length && off.length < rs.length) out.push(`${list(off.map((r) => `${r.id} (listed for ${clip(r.conditions.slice(0, 3).join(', '), 110)})`))} ${off.length > 1 ? 'do' : 'does'} not list "${topic}" by that name, so ${off.length > 1 ? 'they are' : 'it is'} broader than the topic ${refs(off)}.`);
  }
  // figures the question gives, checked against the registry
  const wrong = []; let told = 0;
  for (const r of rs) {
    const s = stated(question, r.id);
    if (s.n != null || s.status) told++;
    if (s.n != null && s.n !== r.n) wrong.push(`${r.id} is given as n=${s.n}, the registry now says ${r.n ?? 'nothing'} ${ref(r)}`);
    if (s.status && s.status !== flat(r.status)) wrong.push(`${r.id} is given as ${s.status}, the registry now says ${r.status} ${ref(r)}`);
  }
  if (wrong.length) out.push(`The question differs from the registry: ${wrong.join('; ')}.`);
  else if (told) out.push(`The figures given in the question match the registry${told < rs.length ? ` for the ${told} ${told > 1 ? 'records' : 'record'} where they are stated` : ''}.`);
  const posted = rs.filter((r) => r.results);
  out.push(`How certain: high for status and enrollment, which come straight from the registry; ${posted.length ? `results are posted for ${list(posted.map((r) => r.id))} ${refs(posted)} but are not assessed here` : 'no results are posted, so nothing can be said about effects'}.`);
  if (gaps) out.push(gaps);
  return {
    answer: `${out.join(' ')}\n\nBasis: ${rs.length} ClinicalTrials.gov ${one ? 'record' : 'records'}, read today; counts and sums are calculated from them.\n\n${rs.map((r, i) => `[${i + 1}] ${r.id}: ${clip(r.title, 140)}. ${cap(r.status)}; enrollment ${r.n ?? 'not stated'}${r.n != null ? ` (${r.estimated ? 'estimated' : 'actual'})` : ''}. ${r.url}`).join('\n')}`,
    source_count: rs.length, sources: rs.map((r) => r.url), brief: clip(one ? `${rs[0].id}: ${rs[0].status}, n=${rs[0].n ?? '?'}` : `${rs.length} trial records, total enrollment ${total}`, 80), method: 'records',
    studies: rs.map((r) => ({ title: r.title, id: r.id, status: r.status, enrollment: r.n, enrollment_type: r.n == null ? null : r.estimated ? 'estimated' : 'actual', phase: r.phase || null, conditions: r.conditions, url: r.url })),
  };
}
