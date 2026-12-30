// "Integrate the findings ... include summed N": the main trials are read by name, and their participants are
// added up from their own abstracts, by arithmetic. Reviews that pool the same trials are never added on top.
import { getJson } from './http.js';

/** Does the question ask for the participants of the studies added up? */
export const totalAsked = (q) => /\b(?:total|summed|combined|overall|cumulative|aggregate)\s+(?:number of\s+)?(?:study\s+)?(?:participants?|patients?|subjects|sample(?: size)?|enrol?lment|N)\b|\bsum(?:med)? of (?:the )?(?:participants|patients|samples?)\b/i.test(String(q));

const int = (s) => Number(String(s).replace(/,/g, ''));
const N = '(\\d{1,3}(?:,\\d{3})+|\\d{2,6})';
const WHO = '(?:(?:[a-z-]+\\s+){0,3})(?:patients|participants|adults|women|men|children|people|subjects|individuals)';
/** The number a trial's abstract says it enrolled or randomised; from the sizes of its two arms when only those are given; else null. */
export function enrolledIn(abstract) {
  const a = String(abstract ?? '').replace(/\s+/g, ' ');
  for (const re of [
    new RegExp(`\\b[Aa] total of ${N} ${WHO}\\b[^.]{0,60}?(?:randomi[sz]|enrol|assigned|included)`),
    new RegExp(`\\b(?:[Oo]f the|[Aa]mong(?: the)?) ${N} ${WHO}\\b[^.]{0,40}?(?:randomi[sz]|enrol|assigned)`),
    new RegExp(`\\b(?:randomly assigned|randomi[sz]ed|enrol?led|assigned)(?: a total of)? ${N} ${WHO}\\b`),
    new RegExp(`\\b${N} ${WHO}\\b[^.]{0,30}? (?:were|underwent) (?:randomly|randomi[sz]\\w+|enrol?led|assigned)`),
  ]) { const m = a.match(re); if (m) return int(m[1]); }
  const arms = a.match(new RegExp(`\\bgroup[;,:]? ${N} patients\\).{0,200}?\\bgroup[;,:]? ${N} patients\\)`));
  if (arms) return int(arms[1]) + int(arms[2]);
  const of = a.match(new RegExp(`\\b\\d[\\d,]* of ${N} (?:patients|participants)\\b.{0,160}?\\b\\d[\\d,]* of ${N} (?:patients|participants)\\b`));
  return of ? int(of[1]) + int(of[2]) : null;
}

/** Trials the sources themselves name ("COAPT, MITRA-FR and RESHAPE-HF2") that are not yet among the ones read by name, most often named first. */
export function trialsNamedIn(papers, have = []) {
  const plain = (s) => s.toLowerCase().replace(/[^a-z\d]/g, '');
  const seen = new Map();
  for (const p of papers) {
    const text = `${p.title}. ${p.abstract ?? ''}`;
    const here = new Set([...text.matchAll(/(?<![\p{L}\d-])[A-Z][A-Za-z]*[A-Z][A-Za-z]*(?:-[A-Z][A-Za-z]*\d*|-\d+|\d)+(?![\p{L}\d-])|(?<![\p{L}\d-])[A-Z]{5,}(?=(?:\s*,\s*[A-Z][\w-]+)*(?:\s*,?\s*(?:and|&)\s+[A-Z][\w-]+)?\s+(?:trials?|stud(?:y|ies)))/gu)].map((m) => m[0]));
    for (const n of here) if (/[A-Z]{3,}\w*-[A-Z]+\d*$/.test(n) && new RegExp(`\\b(?:insights? from|results? (?:from|of)|in|of|and|,)\\s+(?:the\\s+)?${n}`, 'i').test(p.title) || new RegExp(`${n}\\b[^.]{0,60}\\btrials?\\b|\\btrials?\\b[^.]{0,60}\\b${n}\\b`).test(text)) seen.set(n, (seen.get(n) ?? 0) + 1);
  }
  const known = have.map(plain);
  return [...seen].filter(([n]) => !known.includes(plain(n)) && !/^(?:NT-|HbA|SARS|COVID|SGLT|GLP|HFrEF|HFpEF|PCSK|PD-|IL-|TNF|CTLA|HER|BRCA|KCCQ|NCT|SF-|EQ-|PHQ|GAD|HDRS|MADRS|HOMA|CKD-)/i.test(n)).sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 2);
}

/** A term with its narrower wordings loosened, as registries write it: "secondary mitral regurgitation" is also "mitral regurgitation". */
export const wider = (g) => [...new Set(g.slice(0, 4).flatMap((t) => [t, t.replace(/\b(?:edge-to-edge|secondary|functional|severe|chronic|acute|symptomatic|advanced|early|minimally invasive)\s+/gi, '').trim()]))].filter((t) => t.length > 2).slice(0, 7);
/** Is the paper about the subject, in its own wording: most words of one of the subject's names are there. */
export const onSubject = (g, text) => { const split = (s) => s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []; const hay = new Set(split(text)); return wider(g ?? []).some((t) => { const ws = split(t); return ws.length > 0 && ws.every((w) => hay.has(w)); }); };

/** The registered randomised trials of a narrow question, largest first, by their short names; [] when the field is wide or the registry is silent. */
export async function registeredTrials(concepts) {
  if (concepts.length < 2) return [];
  const say = (g) => wider(g).map((t) => t.replace(/[()]/g, ' ')).join(' OR ');
  const r = await getJson('ClinicalTrials.gov', `https://clinicaltrials.gov/api/v2/studies?pageSize=60&countTotal=true&fields=NCTId,Acronym,EnrollmentCount,ReferencePMID&query.intr=${encodeURIComponent(say(concepts[0]))}&query.cond=${encodeURIComponent(say(concepts[1]))}&filter.advanced=${encodeURIComponent('AREA[DesignAllocation]RANDOMIZED AND AREA[OverallStatus](COMPLETED OR ACTIVE_NOT_RECRUITING OR UNKNOWN OR TERMINATED)')}&sort=EnrollmentCount:desc`, { timeoutMs: 5000, attempts: 1 }).catch(() => null);
  return shortNames(r);
}
export function shortNames(r) {
  if (!r?.studies || r.totalCount > 60) return [];
  return [...new Set(r.studies.map((s) => s.protocolSection).filter((p) => (p?.designModule?.enrollmentInfo?.count ?? 0) >= 150 && (p.referencesModule?.references?.length ?? 0) >= 3)
    .map((p) => String(p.identificationModule?.acronym ?? '').trim().toUpperCase()).filter((n) => /^[A-Z][A-Z\d-]{3,}$/.test(n)))].slice(0, 6);
}

/** The line that adds the trials up, citing each; '' when fewer than two of them state a number. */
export function sayTotal(used) {
  const trials = used.map((p, i) => ({ p, at: i + 1 })).filter((x) => x.p.trial && x.p.kind === 'randomised trial').map((x) => ({ ...x, n: enrolledIn(x.p.abstract) })).filter((x) => x.n);
  if (trials.length < 2) return '';
  const sum = trials.reduce((s, x) => s + x.n, 0), f = (n) => n.toLocaleString('en-US');
  const pooled = used.map((p, i) => ({ p, at: i + 1 })).filter((x) => /review|meta/.test(x.p.kind));
  return `Summed N of the main randomised trials: ${trials.map((x) => `${x.p.trial} ${f(x.n)} [${x.at}]`).join(' + ')} = ${f(sum)} participants, added up from the numbers in their own abstracts.${pooled.length ? ` Reviews ${pooled.map((x) => `[${x.at}]`).join('')} are not added, because a review pools trials such as these a second time.` : ''} Observational studies, if cited, are not counted either.`;
}

/** PubMed numbers for sources known only by DOI, when the question asks for PMIDs. */
export async function withPmids(papers) {
  const id = (p) => p.pmid ?? p.url?.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/)?.[1] ?? null;
  const lacking = papers.filter((p) => !id(p) && p.doi);
  const got = lacking.length ? await getJson('Europe PMC', `https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&pageSize=25&query=${encodeURIComponent(lacking.map((p) => `DOI:"${p.doi}"`).join(' OR '))}`, { timeoutMs: 5000, attempts: 1 }).catch(() => null) : null;
  const by = new Map((got?.resultList?.result ?? []).filter((r) => r.pmid && r.doi).map((r) => [r.doi.toLowerCase(), String(r.pmid)]));
  return papers.map((p) => { const n = id(p) ?? by.get(String(p.doi ?? '').toLowerCase()); return n ? { ...p, pmid: n, url: `https://pubmed.ncbi.nlm.nih.gov/${n}/` } : p; });
}
