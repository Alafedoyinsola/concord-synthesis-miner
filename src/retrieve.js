// Chooses which studies to read: on topic first, then stronger designs, then citations and recency.
import { overviewAsked, overviews, withOverviews } from './overview.js';
import { UpstreamError } from './http.js';
import { HARMS_ASKED, stem, words } from './question.js';
import { namedPapers, namedSources } from './named.js';
import { arxiv, crossref, europePmc, nistDocument, nistIds, openAlex, publicationDetails, pubMed } from './sources/papers.js';

const DESIGN = { 'systematic review or meta-analysis': 3, 'randomised trial': 2, review: 1.5, study: 1, preprint: 0.5 };
export const MAX_SOURCES = 7;

const PREPRINT_DOI = /^10\.(?:48550|1101|2139|21203|31234|31219|26434|20944|36227)\//;
/** A record of a preprint, whatever its database calls it: some arXiv records arrive labelled as articles. */
export const isPreprint = (p) => p.kind === 'preprint' || Boolean(p.repository) || PREPRINT_DOI.test(p.doi ?? '') || /\b(?:arxiv|biorxiv|medrxiv|ssrn)\b/i.test(p.journal ?? '');
// computing publishes on arXiv first and its records keep that DOI, so a well-cited one is read, and the answer says so
const citedArxiv = (p) => /^10\.48550\//.test(p.doi ?? '') && p.cites >= 100;

const squash = (text) => ` ${words(text).flatMap((w) => (w.includes('-') ? [w, ...w.split('-')] : [w])).map(stem).join(' ')} `;
const phrase = (t) => ` ${words(t).map(stem).join(' ')} `;

/** Share of the question's concepts that `text` names, by any of each concept's synonyms. */
export function coverage(concepts, text) {
  const hay = squash(text);
  const plain = ` ${words(text).map(stem).join(' ')} `;
  const bag = new Set(hay.trim().split(' '));
  // a phrase also counts when all its words appear, in any order ("aging under cycling" for "cycle aging")
  const loose = (t) => { const ws = words(t).map(stem).filter((w) => w.length > 1); return ws.length > 1 && ws.every((w) => bag.has(w) || (w.length >= 4 && [...bag].some((b) => b.length >= 4 && (b.startsWith(w.slice(0, 4)) && (b.startsWith(w) || w.startsWith(b) || w.slice(0, -1) === b.slice(0, w.length - 1)))))); };
  return concepts.filter((c) => c.some((t) => hay.includes(phrase(t)) || plain.includes(phrase(t)) || loose(t))).length / concepts.length;
}

const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+');
/**
 * A title that treats the topic as the cause of something else: "impacts of climate change",
 * "adaptation to climate change", "climate change-related factors and diabetes". Such a paper is
 * about the topic's effects, so it does not answer a question about what drives the topic.
 */
export function asExposure(title, topic) {
  return topic.some((t) => {
    const T = reEsc(t);
    return new RegExp(`\\b(?:impacts?|effects?|influences?|consequences?|implications?|burden|context|risks?) of (?:the )?(?:\\w+ )?${T}\\b|\\b(?:under|amid|amidst|adaptation|adapting|adapt|response|responses|resilience|vulnerability|exposure)(?: [\\w-]+){0,4} (?:to |of )?(?:a )?(?:changing )?${T}\\b|\\b${T}(?:-|\\s+)(?:related|associated|induced|driven|sensitive|impacts?|hazards?|effects?|adaptation|exposures?)\\b|\\b${T}(?: [\\w-]+){0,2} (?:impacts?|effects?|hazards?)\\b|\\bhow (?:the )?${T} (?:\\w+s)\\b|\\b${T},? and (?:[\\w-]+ ){0,3}(?:health|diseases?|infections?|wellbeing|well-being|mortality|outcomes?|disorders?|illness)\\b|\\b${T} (?:anxiety|distress|worry|perceptions?|awareness|attitudes?|beliefs?|literacy|scenarios?|conditions)\\b|\\b${T},? and (?:[\\w-]+ ){0,3}(?:diabetes|cancers?|asthma|allerg\\w*|obesity|pregnancy|children|nutrition|food security|migration|conflict)\\b|\\b${T}-\\s`, 'i').test(title);
  });
}

// asks what something does to something else, not how to measure it
const EFFECT_Q = /\b(?:affects?|effects?|impacts?|influences?|depends? on|dependence)\b/i;
const METHOD_Q = /\b(?:measur\w*|estimat\w*|monitor\w*|sens(?:e|or|ing)\w*|predict\w*|methods?)\b/i;
/** A title on how to find out a quantity the question names ("junction temperature estimation"), not on its effect. */
export function asMeasured(title, concepts) {
  if (/\b(?:effects?|influences?|impacts?|dependen(?:t|ce|cy)|characteri[sz]ation|comparison)\b/i.test(title)) return false;
  const ts = concepts.flat().map((t) => `${reEsc(t)}s?`).join('|');
  const M = '(?:measur\\w*|estimat\\w*|monitor\\w*|extract\\w*|reconstruct\\w*|sensing|sensors?|detection|predict\\w*|calculat\\w*)';
  return new RegExp(`\\b${M}(?: [\\w-]+){0,3} (?:${ts})(?![\\w-])|\\b(?:${ts})(?: [\\w-]+){0,2} ${M}\\b`, 'i').test(title);
}

const EFFECT_REVIEW = /\b(?:effective\w*|efficacy)\b/i;
// a title about causes: preferred when the question asks what drives something
const CAUSE_TITLE = /\b(?:drivers?|driving|causes?|causal|determinants?|attribut\w*|contribut\w*|sources?|anthropogenic|emissions?|forcing|mechanisms?|factors?)\b/i;

// country names and their adjectives in common use, for spotting a study of one place
const COUNTRIES = (() => {
  const dn = new Intl.DisplayNames(['en'], { type: 'region' });
  const out = [];
  for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) { const c = String.fromCharCode(a, b); let n; try { n = dn.of(c); } catch { continue; } if (n && n !== c && !/^(?:unknown|pseudo|world|european union|eurozone|united nations)/i.test(n)) out.push(n.replace(/\s*\(.*\)/, '')); }
  return [...new Set([...out, 'USA', 'UK', 'Turkey', 'Czech Republic', 'Ivory Coast'])];
})();
const PLACE = new RegExp(`\\b(?:${COUNTRIES.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`);
/** A study of one country or case, by its title, that the question did not ask about. */
export const oneplace = (title, question = '') => { const m = title.match(PLACE)?.[0]; return m ? !question.toLowerCase().includes(m.toLowerCase()) : /\bcase stud(?:y|ies) (?:of|in|from)\b|:\s*(?:the|a) case of\b/i.test(title) && !/\bcase stud/i.test(question); };

// questions on work and the economy: medicine's reviews of its own staff or tools do not answer them
const ECONOMY_Q = /\b(?:job markets?|labou?r markets?|jobs|employment|unemployment|wages?|inequality|economic growth|gdp|inflation|housing|international trade|tariffs?|taxation|minimum wage|productivity)\b/i;
const HEALTH_Q = /\b(?:health\w*|medic\w*|clinic\w*|patients?|nurs\w*|hospitals?|diseases?|disorders?|mental|surg\w*|pharm\w*|care|therap\w*|drugs?|burnout|well-?being|stress|depression|mortality)\b/i;
export const economyQuestion = (question = '') => ECONOMY_Q.test(question) && !HEALTH_Q.test(question);
const MEDICAL = /\b(?:health\w*|medic\w*|clinic\w*|patients?|nurs\w*|hospitals?|radiolog\w*|surg\w*|surgeons?|pharmac\w*|disease|biomed\w*|dent\w*|jmir)\b/i;

const isPlace = (group) => group.some((t) => COUNTRIES.some((n) => n.toLowerCase() === t.toLowerCase()));
/**
 * The country an economy question names is a preference, not a demand: the field's main papers use its
 * data without naming it in the title, and a title search on it finds oddities.
 */
export function withoutPlace(ask) {
  if (!economyQuestion(ask.question)) return ask;
  const concepts = ask.concepts.filter((g) => !isPlace(g));
  if (!concepts.length || concepts.length === ask.concepts.length) return ask;
  return { ...ask, concepts, terms: concepts.map((g) => g[0]), place: ask.concepts.find(isPlace).filter((t) => t.length > 2) };
}

/** The voltage class a question on a device names, as papers write it: "1200 V", "1200-V", "1.2 kV". */
export function ratingIn(question = '') {
  const m = String(question).replace(/[`"]/g, '').match(/\b(\d+(?:\.\d+)?)[\s-]?(k?)V\b(?!\s*(?:to|vs))/);
  if (!m) return null;
  const v = Number(m[1]) * (m[2] ? 1000 : 1);
  if (v < 100) return null;
  const one = (n, u) => `${String(n).replace('.', '\\.')}[\\s-]?${u}`;
  return { text: `${v} V`, re: new RegExp(`(?<![\\d.])(?:${one(v, 'V')}|${one(v / 1000, 'kV')})\\b`) };
}

/** A quoted subject and the field named after it: "surface code threshold" (quantum computing). */
export function quotedSubject(question) {
  const m = String(question ?? '').match(/["“]([^"”]{8,120})["”](?:\s*\(([^()]{3,60})\))?/);
  return m && words(m[1]).length >= 3 ? { subject: m[1], field: m[2] ?? null } : null;
}
/** The field only says where the subject belongs: as a wording of the subject it brings in the whole field. */
export function withoutField(concepts, question) {
  const field = quotedSubject(question)?.field;
  if (!field) return concepts;
  const same = (t) => words(t).join(' ') === words(field).join(' ');
  const left = concepts.map((g) => g.filter((t) => !same(t))).filter((g) => g.length);
  return left.length ? left : concepts;
}
const MEASURE = /^(?!\d+g$)[~≈<>≤≥±]?\s*[-−]?\d[\d.,]*\s*(?:(?:to|vs\.?|versus|and|[-–])\s*[-−]?\d[\d.,]*\s*)?(?:°\s*[CFK]?|deg(?:rees?)?\s*[CFK]?(?:elsius)?|[kmgtµμn]?(?:v|w|a|hz|pa|g|m|l|s|j|wh|k|ev|bar|ohm|mol)|kwh|mwh|rpm|ppm|ppb|psi|%|volts?|amps?|watts?|hours?|days?|years?)$/i;
/** A bare measurement ("25 degC", "1200 V") is a condition of the study, not a subject to search for. */
export function withoutMeasures(concepts) {
  const left = concepts.map((g) => g.filter((t) => !MEASURE.test(String(t).trim()))).filter((g) => g.length);
  return left.length && left.flat().length < concepts.flat().length ? left : concepts;
}
/** Papers holding most words of the quoted subject, when enough of them do. */
export function onQuoted(papers, question) {
  const q = quotedSubject(question);
  if (!q) return papers;
  const want = [...new Set(words(q.subject).filter((w) => w.length > 3).map((w) => w.slice(0, 6)))];
  const on = papers.filter((p) => { const t = `${p.title} ${p.abstract}`.toLowerCase(); return want.filter((w) => t.includes(w)).length >= want.length * 0.7; });
  return on.length >= 4 ? on : papers;
}
/** A publisher's note on another paper has no findings of its own. */
export const isNote = (title) => /^(?:(?:author|publisher)(?:['’]?s)?\s+)?(?:correction|erratum|corrigendum|retraction(?: note)?|expression of concern)\b\s*(?:to\b|:|$)/i.test(String(title).trim());

export function rank(papers, { concepts, recent, leading, causeOf, from, to, peerReviewed, question, place }, now = new Date().getFullYear()) {
  const seen = new Set();
  const economy = economyQuestion(question);
  const rating = ratingIn(question);
  const effectAsked = question && EFFECT_Q.test(question) && !METHOD_Q.test(question);
  // one paper found twice: PubMed gives no citation count, so the copy kept takes the other's
  const cites = new Map();
  for (const p of papers) if (p.doi) cites.set(p.doi, Math.max(cites.get(p.doi) ?? 0, p.cites));
  const scored = onQuoted(papers, question).map((p) => (p.doi ? { ...p, cites: cites.get(p.doi) } : p))
    .filter((p) => !['retracted', 'protocol'].includes(p.kind) && !isNote(p.title) && p.abstract.length > 200)
    .filter((p) => { const k = words(p.title).join(' '); const dup = seen.has(k) || (p.doi && seen.has(p.doi)); seen.add(k); if (p.doi) seen.add(p.doi); return !dup; })
    // limits the question itself sets on what may be read
    .filter((p) => (!from || p.year >= from) && (!to || (p.year && p.year <= to)) && (!peerReviewed || ((!isPreprint(p) || citedArxiv(p)) && !/\bmeeting abstracts\b/i.test(p.journal ?? ''))))
    // "what drives X": a paper on what X drives answers another question
    .filter((p) => !causeOf || !asExposure(p.title, concepts.flat()))
    .map((p) => {
      const inTitle = coverage(concepts, p.title);
      const inAll = coverage(concepts, `${p.title} ${p.abstract}`);
      const age = p.year ? Math.max(0, now - p.year) : 15;
      const score = inTitle * 7 + inAll * 5 + (DESIGN[p.kind] ?? 1) * 0.9 + Math.min(2.4, Math.log10(1 + p.cites) * 0.8) - Math.min(recent ? 4 : 2, age * (recent ? 0.35 : 0.12))
        + (leading ? Math.log10(1 + p.cites) * 1.5 : 0) // the leading studies are the ones the field cites
        + (causeOf && CAUSE_TITLE.test(p.title) ? 3 : 0) - (question && oneplace(p.title, question) ? 3 : 0) - (effectAsked && asMeasured(p.title, concepts) ? 5 : 0)
        + (economy ? Math.log10(1 + p.cites) * 1.2 - (MEDICAL.test(`${p.title} ${p.journal ?? ''}`) ? 8 : 0) : 0)
        + (rating && rating.re.test(`${p.title} ${p.abstract}`) ? 3 : 0)
        + (place && coverage([place], `${p.title} ${p.abstract}`) ? 3 : 0)
        - (p.repository && !p.cites && p.kind !== 'preprint' ? 2 : 0) - (/zenodo/i.test(p.journal ?? '') && !p.cites ? 3 : 0); // self-deposited and cited by nobody
      // "ex-post evaluations on the effectiveness of X": a review of what X achieves need not name the outcome in its title
      const onEffect = concepts.length === 2 && inAll === 1 && inTitle === 0.5 && p.kind === 'systematic review or meta-analysis' && EFFECT_REVIEW.test(p.title) && EFFECT_REVIEW.test(question ?? '') && coverage(concepts.slice(0, 1), p.title) === 1;
      return { ...p, inTitle: onEffect ? 1 : inTitle, inAll, score: score + (onEffect ? 3 : 0) };
    })
    .sort((a, b) => b.score - a.score)
    // "what drives X": titles naming causes, when there are enough of them
    .filter((p, _, all) => !causeOf || all.filter((x) => CAUSE_TITLE.test(x.title)).length < 3 || CAUSE_TITLE.test(p.title));
  // several concepts, most specific first: papers whose title is about the first one lead, and the
  // rest only fill up (a title naming just the side concepts is usually about something else)
  if (concepts.length >= 3) {
    const lead = scored.filter((p) => p.inAll >= 0.5 && coverage([concepts[0]], p.title) === 1);
    // the field's landmark (by far the most cited paper on the main concept) is always read
    const top = [...lead].sort((x, y) => y.cites - x.cites)[0];
    if (top && top.cites >= 300 && top.inAll >= 0.66 && lead.indexOf(top) > 2) { lead.splice(lead.indexOf(top), 1); lead.splice(2, 0, top); }
    if (lead.length >= 4) return [...lead, ...scored.filter((p) => !lead.includes(p) && p.inAll >= 0.8 && p.inTitle >= 0.6)];
  }
  // a title naming the topic marks a paper about it; looser matches are used only when those are few
  const strict = scored.filter((p) => p.inAll >= 0.8 && p.inTitle >= (concepts.length <= 2 ? 1 : 0.6));
  if (strict.length >= 3) return strict;
  const fair = scored.filter((p) => p.inAll >= (concepts.length <= 2 ? 1 : 0.66) && p.inTitle >= (concepts.length <= 2 ? 0.5 : 0.33));
  if (fair.length >= 3 || concepts.length <= 2) return fair;
  // many concepts (common in engineering questions): papers naming at least half of them, one in the title
  const wide = scored.filter((p) => p.inAll >= 0.5 && p.inTitle > 0);
  return wide.length > fair.length ? wide : fair;
}

const esc = (t) => (/^[a-z0-9]+$/i.test(t) ? t : `"${t}"`);

/** Each term in the singular and the plural: the databases match phrases as written ("SGLT2 inhibitor" misses "SGLT2 inhibitors"). */
export function bothNumbers(ts) {
  const out = new Set();
  for (const t of ts) {
    out.add(t);
    const last = t.split(/\s+/).pop();
    if (last.length < 4 || !/^[a-z-]+$/i.test(last)) continue;
    if (/(?:ss|us|is|ics|ness|ity|ing|ism|ed)$/i.test(last)) continue;
    if (/[^aeiou]ies$/i.test(t)) out.add(t.replace(/ies$/i, 'y'));
    else if (/s$/i.test(t)) out.add(t.slice(0, -1));
    else out.add(/[^aeiou]y$/i.test(t) ? t.replace(/y$/i, 'ies') : /(?:x|ch|sh)$/i.test(t) ? `${t}es` : `${t}s`);
  }
  return [...out];
}
const field = (cs, f) => cs.map((c) => `(${bothNumbers(c.slice(0, 7)).map((t) => `${f}:${esc(t)}`).join(' OR ')})`).join(' AND ');
const REVIEWS = '(PUB_TYPE:"meta-analysis" OR PUB_TYPE:"systematic review" OR TITLE:"meta-analysis" OR TITLE:"systematic review")';

const pm = (cs, f) => cs.map((c) => `(${bothNumbers(c.slice(0, 7)).map((t) => `"${t}"[${f}]`).join(' OR ')})`).join(' AND ');

/** The main concept as named, and its shortest wording of two words or more: the shorter finds more. */
export function mainWordings(concept) {
  const short = concept.slice(1).filter((t) => words(t).length > 1 || t.includes('-')).sort((a, b) => a.length - b.length);
  const inside = short.find((t) => concept[0].includes(t));
  return [...new Set([concept[0], inside ?? concept[1]].filter(Boolean))];
}

// a database that is down is left alone for five minutes, so an outage does not slow every answer
const rest = new Map();
const resting = (name) => (rest.get(name) ?? 0) > Date.now();

// what titles call the aspects questions most often list
const ASPECT_WORDS = [[/environment|climate|emission/, ['environmental', 'emissions', 'carbon', 'life cycle', 'decarbonization']], [/safe|risk|accident/, ['safety', 'accident', 'accidents', 'risk', 'mortality']], [/econom|cost|financ|viab/, ['economic', 'economics', 'cost', 'costs', 'levelized cost', 'investment']]];
export const aspectWords = (group) => [...new Set([...group, ...ASPECT_WORDS.filter(([re]) => re.test(group[0])).flatMap(([, w]) => w)])];

/** Sources for a question on two separate things: the most cited reviews of each in turn, then papers on both. */
export function eachSide(sides, both, ask, landmarks = []) {
  const others = ask.concepts.filter((g) => !ask.pair.includes(g));
  const ranked = sides.map((list, i) => rank(list, { ...ask, concepts: [ask.pair[i]] }).filter((p) => p.inTitle === 1)
    .map((p) => ({ ...p, score: p.score + Math.log10(1 + p.cites) * 2 + coverage(others, `${p.title} ${p.abstract}`) * 2 })).sort((a, b) => b.score - a.score));
  if (ranked.some((l) => !l.length)) return both;
  const out = [];
  const add = (p) => { if (p && !out.some((x) => (x.doi && x.doi === p.doi) || x.title === p.title)) out.push(p); };
  // after the first of each, only papers that also deal with the outcome asked about
  const fits = (p) => p && (!others.length || coverage(others, `${p.title} ${p.abstract}`) > 0);
  for (const l of ranked) add(l[0]);
  for (const l of ranked) add(l.slice(1).find(fits));
  for (const p of landmarks.filter((x) => /review|meta/.test(x.kind) && x.abstract?.length > 200 && fits(x)).slice(0, 2)) add(p);
  for (const l of ranked) add(l.slice(1).filter(fits)[1]);
  for (const p of [...both, ...ranked.flat().filter(fits)]) add(p);
  return out;
}

const COMMON = new Set('which these their there with from that this have been they than also more most such paper study research propose proposed present presents results based using used approach analysis different while between into through provide provides both show shows significant however other'.split(' ').map(stem));
/** Words at least half of the texts use, without the terms asked about and those any abstract uses. */
function shared(texts, terms) {
  if (texts.length < 3) return [];
  const own = new Set(terms.flatMap((t) => words(t).map(stem)));
  const n = new Map();
  for (const t of texts) for (const w of new Set(words(t).filter((x) => x.length > 3).map(stem))) if (!own.has(w) && !COMMON.has(w)) n.set(w, (n.get(w) ?? 0) + 1);
  return [...n].filter(([, k]) => k >= Math.max(2, texts.length * 0.4)).sort((x, y) => y[1] - x[1]).slice(0, 20).map(([w]) => w);
}

const COMPARES = /\b(?:compar\w+|versus|vs\.?|survey|review|sok|systemati[sz]ation|benchmark\w*|trade-?offs?|state of the art)\b/i;
/** The word two things compared have in common ("optimistic rollups", "zk rollups"): surveys are titled by it alone. */
export function sharedKind([a, b]) {
  const last = (t) => words(t).pop() ?? '';
  const [x, y] = [last(a[0]), last(b[0])];
  return x.length > 3 && stem(x) === stem(y) && words(a[0]).length > 1 && words(b[0]).length > 1 ? x : null;
}

/**
 * Sources for "A versus B": papers dealing with both, and for each side papers titled by it, in turn,
 * those that also deal with what the two are compared on first. A search for everything at once finds
 * the papers on one side only.
 */
export function comparedSides(papers, ask) {
  const others = ask.on;
  const text = (p) => `${p.title} ${p.abstract}`;
  const slight = (p) => (/^(?:poster|demo|wip|short paper|extended abstract)\b/i.test(p.title) ? 6 : 0);
  const value = (p) => p.score - slight(p) + Math.log10(1 + p.cites) * 1.5 + (COMPARES.test(p.title) ? 4 : 0) + others.filter((g) => coverage([g], text(p)) === 1).length * 4;
  const sorted = (list) => list.map((p) => ({ ...p, score: value(p) })).sort((a, b) => b.score - a.score);
  const [a, b] = ask.versus;
  const kind = sharedKind(ask.versus);
  const all = [...new Map([a, b, ...(kind ? [[kind]] : [])].flatMap((g) => rank(papers, { ...ask, concepts: [g] })).map((p) => [p.url ?? p.title, p])).values()];
  const names = (g, p) => coverage([g], p.title) === 1;
  // a third design set against the two in its abstract, or a hybrid of them, tells little of either
  const third = (p) => /\bhybrid\b/i.test(p.title) || !(COMPARES.test(p.title) || names(a, p) || names(b, p));
  const onBoth = sorted(all.filter((p) => coverage([a], text(p)) === 1 && coverage([b], text(p)) === 1));
  const both = onBoth.filter((p) => !third(p));
  // a side's name can mean something else in another field ("monolithic" solar cells): the words papers
  // on both use tell the field apart
  const field = shared(onBoth.slice(0, 10).map(text), [a, b, ...others].flat());
  const near = (p) => { if (field.length < 6) return 1; const has = new Set(words(text(p)).map(stem)); return field.filter((w) => has.has(w)).length / field.length; };
  const sides = [a, b].map((g, i) => sorted(all.filter((p) => names(g, p) && !names([a, b][1 - i], p) && !third(p) && near(p) >= 0.25).map((p) => ({ ...p, score: p.score + near(p) * 4 }))));
  if (!both.length && sides.some((l) => !l.length)) return [];
  const out = [];
  const next = (l) => { const p = l.find((x) => !out.some((y) => y.title === x.title || (y.doi && y.doi === x.doi))); if (p) out.push(p); };
  for (const l of [both, both]) next(l);
  // each side's papers first on a point none chosen for that side deals with yet
  const fresh = (i) => { const open = others.filter((g) => !out.some((p) => names([a, b][i], p) && coverage([g], text(p)) === 1)); return open.length ? [...sides[i].filter((p) => open.some((g) => coverage([g], text(p)) === 1)), ...sides[i]] : sides[i]; };
  for (let i = 0; i < 6; i++) for (const l of [() => fresh(1), () => fresh(0), () => both]) next(l());
  return out.length >= 4 ? out : [...out, ...onBoth.filter((p) => !out.some((x) => x.title === p.title))];
}

/**
 * Sources for a question that lists aspects to consider: about the main topic by title, two for each
 * aspect in turn (naming it in the title, well cited and broad ones first), then the rest.
 */
// tests of pain in the laboratory or in healthy people do not show whether a treatment helps patients
const NOT_PATIENTS = /\b(?:pressure pain|pain thresholds?|hypoalgesi\w*|asymptomatic|pain-free|healthy (?:adults|participants|volunteers|subjects)|experimental(?:ly)?[- ]induced)\b/i;
export function byAspect(papers, ask) {
  if (ask.family) papers = papers.filter((p) => !NOT_PATIENTS.test(p.title));
  const groups = ask.aspects.map(aspectWords);
  const ranked = rank(papers, { ...ask, concepts: ask.concepts.slice(0, 1) }).filter((p) => p.inTitle === 1)
    .map((p) => ({ ...p, score: p.score + Math.log10(1 + p.cites) * 1.5 + coverage(groups, `${p.title} ${p.abstract}`) * 4 }))
    .sort((a, b) => b.score - a.score);
  const picked = [];
  for (let round = 0; round < 2; round++) for (const g of groups) { const p = ranked.find((x) => !picked.includes(x) && coverage([g], x.title) === 1); if (p) picked.push(p); }
  return [...picked, ...ranked.filter((p) => !picked.includes(p) && coverage(groups, `${p.title} ${p.abstract}`) >= 0.5)];
}

/**
 * A class of things is not one member of it: of the papers whose title names the same narrower term
 * (one drug of the class asked about), only the best two keep their place while others are to be had.
 */
export function varied(papers, { concepts, question = '' }) {
  const asked = new Set(words(question).map(stem));
  const narrow = (concepts[0] ?? []).filter((t) => /^[a-z]{7,}$/i.test(t) && !asked.has(stem(t)));
  if (!narrow.length) return papers;
  const seen = new Map();
  const first = []; const later = [];
  for (const p of papers) {
    const t = narrow.find((n) => words(p.title).map(stem).includes(stem(n)));
    const n = t ? (seen.get(t) ?? 0) + 1 : 0;
    if (t) seen.set(t, n);
    (n > 2 ? later : first).push(p);
  }
  // a much weaker paper is not worth the variety
  const good = first.filter((p) => p.score == null || p.score >= (papers[0]?.score ?? 0) - 6);
  return [...good, ...later, ...first.filter((p) => !good.includes(p))];
}

/**
 * A question with several parts ("conduction and switching losses of X") is not answered by papers on
 * one of them: each concept no title among those to be read names gets its best paper on X that does.
 */
export function everyPart(papers, pool, ask, size = MAX_SOURCES) {
  const [main, ...parts] = ask.concepts;
  if (parts.length < 2) return papers;
  const read = papers.slice(0, size);
  const names = (g, p) => coverage([g], p.title) === 1;
  const about = rank(pool, { ...ask, concepts: [main] }).filter((p) => names(main, p));
  const extra = [];
  for (const g of parts) {
    const have = [...read.slice(0, size - 2), ...extra].filter((p) => names(main, p) && names(g, p)).length;
    if (have) continue;
    const best = about.filter((p) => !extra.includes(p) && names(g, p))
      .map((p) => ({ p, v: p.score + coverage(parts, `${p.title} ${p.abstract}`) * 5 })).sort((a, b) => b.v - a.v)[0]?.p;
    if (best) extra.push(best);
  }
  if (!extra.length) return papers;
  const same = (a, b) => a.url === b.url || a.title === b.title;
  const kept = papers.filter((p) => !extra.some((x) => same(x, p)));
  return [...kept.slice(0, size - extra.length), ...extra, ...kept.slice(size - extra.length)];
}

/** Fills in venues and citation counts when the question asks for them; without a reply they stay unstated. */
async function withDetails(papers, wanted) {
  if (!wanted) return papers;
  const more = await publicationDetails(papers.map((p) => p.doi).filter(Boolean)).catch((e) => { console.error(`publication details failed: ${e.message}`); return new Map(); });
  // PubMed and arXiv give no count at all: their 0 means unknown
  return papers.map((p) => { const d = more.get(p.doi); return { ...p, journal: p.journal ?? d?.journal ?? null, cites: d?.cites ?? p.cites, citesKnown: d?.cites != null || !['PubMed', 'arXiv'].includes(p.via) }; });
}

const RECONCILE = /\b(?:reconcil\w+|differ(?:ing|ent)?|disagree\w*|conflict\w*|inconsisten\w+|discrepan\w+|contradict\w*|mixed|heterogene\w+)\b/i;
// a trial corrected and published again (PREDIMED, 2018) loses its trial label, and the retracted first version keeps it
const TRIALS = '(PUB_TYPE:"Randomized Controlled Trial" OR (PUB_TYPE:"Corrected and Republished Article" AND ABSTRACT:"randomly assigned")) NOT PUB_TYPE:"Retracted Publication"';
const MARKERS = /\b(?:plasma|serum|biomarkers?|metabolit\w*|immunomodulat\w*|rationale|design)\b/i; // side studies of a trial
const FAMILIES = [['cardiovascular disease', 'cardiovascular events', 'cardiovascular complications', 'cardiovascular outcomes', 'coronary heart disease', 'myocardial infarction', 'stroke'], ['mortality', 'death', 'survival'], ['fracture', 'fractures'], ['dementia', 'cognitive decline', "alzheimer's disease"]];
/** An outcome's terms with the other names main trials use for it. */
export const widerOutcome = (g) => { const f = FAMILIES.find((x) => g.some((t) => x.includes(t) || (/cardiovascular|coronary/.test(t) && x[0].startsWith('cardio')))); return f ? [...new Set([g[0], ...f])].slice(0, 7) : g; };
export const wantsTrials = ({ question = '', aspects }) => !aspects?.length && (RECONCILE.test(question) || namedSources(question).trials.length > 0) && HEALTH_TOPIC.test(question);
export const HEALTH_TOPIC = /\b(?:cardi\w*|heart|strokes?|mortality|cancers?|diabet\w*|patients?|diseases?|depression|dementia|infections?|blood pressure|cholesterol|weight loss|fractures?|diets?|vitamins?|drugs?|therap\w*|treatments?|vaccin\w*|supplement\w*|events)\b/i;
/** The best reviews with up to two landmark trials beside them, placed third and fourth so that they are read. */
export function withTrials(papers, trials, ask) {
  const same = (a, b) => (a.doi && a.doi === b.doi) || words(a.title).join(' ') === words(b.title).join(' ');
  const run = trials.map((p) => (p.kind === 'study' && /\brandomly assigned\b/i.test(p.abstract) ? { ...p, kind: 'randomised trial' } : p));
  // the outcome under any of its names: "cardiovascular events" is "cardiovascular disease" in the title of the main trial
  const outcome = ask.concepts[1] ? widerOutcome(ask.concepts[1]) : null;
  const good = rank(run, { ...ask, concepts: ask.concepts.slice(0, 1) }).filter((p) => (!outcome || coverage([outcome], p.title) === 1) && p.kind === 'randomised trial' && p.cites >= 100 && !MARKERS.test(p.title)).sort((a, b) => b.cites - a.cites).slice(0, 2);
  if (!good.length) return papers;
  const rest = papers.filter((p) => !good.some((t) => same(t, p)));
  return [...rest.slice(0, 2), ...good, ...rest.slice(2)];
}

const sameName = (a, b) => { const [x, y] = [a, b].map((t) => words(t).join(' ')); return x === y || (Math.min(x.length, y.length) > 25 && (x.startsWith(`${y} `) || y.startsWith(`${x} `))); };
/** Up to two of the field's best-known papers, read third and fourth: real records only, on the question and well cited. */
export function withLandmarks(papers, found, ask) {
  const ok = found.filter((p) => p.cites >= 50 && p.abstract.length > 200 && !['retracted', 'protocol'].includes(p.kind) && (!ask.from || p.year >= ask.from) && (!ask.to || p.year <= ask.to)
    && (!ask.peerReviewed || !isPreprint(p) || citedArxiv(p)) && coverage(ask.concepts, `${p.title} ${p.abstract}`) >= 0.5);
  const good = ok.filter((p, i) => ok.findIndex((x) => sameName(x.title, p.title)) === i).slice(0, 2);
  if (!good.length) return papers;
  const rest = papers.filter((p) => !good.some((g) => (g.doi && g.doi === p.doi) || sameName(g.title, p.title)));
  return [...rest.slice(0, 2), ...good, ...rest.slice(2)];
}

/** What the searches that answered found; an error only when none did. */
export async function anyOf(runs) {
  const done = await Promise.allSettled(runs);
  if (done.every((d) => d.status === 'rejected')) throw done[0].reason;
  for (const d of done) if (d.status === 'rejected') console.error(`one search left out: ${d.reason.message}`);
  return done.filter((d) => d.status === 'fulfilled').map((d) => d.value);
}

/** Citation counts by DOI for papers whose own database gives none. */
export async function countCites(papers, look = publicationDetails) {
  const lacking = papers.filter((p) => p.doi && !p.cites).slice(0, 50);
  const got = lacking.length ? await look([...new Set(lacking.map((p) => p.doi))]).catch(() => new Map()) : new Map();
  for (const p of lacking) p.cites = got.get(p.doi)?.cites ?? p.cites;
  return papers;
}

/** A search for any wording of a concept whose words all stand in the title, in any order. */
export const looseTitle = (g) => `(${g.slice(0, 4).map((t) => `(${words(t).map((w) => `TITLE:"${w}"`).join(' AND ')})`).join(' OR ')})`;

const HARM_TITLES = ['adverse events', 'adverse effects', 'side effects', 'safety', 'harms', 'overdiagnosis', 'muscle symptoms', 'intolerance', 'tolerability'];
/** One or two much-cited reviews of the harms, read beside the evidence of benefit when the question asks for both. */
export function withHarms(papers, found, ask, now = new Date().getFullYear()) {
  const about = (p) => HARM_TITLES.some((h) => p.title.toLowerCase().includes(h));
  const rate = (p) => p.cites / Math.max(2, now - (p.year ?? now - 15) + 1);
  const good = found.filter((p) => about(p) && p.abstract.length > 200 && p.cites >= 20 && !/^(?:withdrawn|retracted)|\bprotocol\b/i.test(p.title) && coverage(ask.concepts.slice(0, 1), p.title) === 1)
    .filter((p, i, all) => all.findIndex((x) => sameName(x.title, p.title)) === i).sort((a, b) => rate(b) - rate(a)).slice(0, 2);
  if (!good.length) return papers;
  const rest = papers.filter((p) => !good.some((g) => (g.doi && g.doi === p.doi) || sameName(g.title, p.title)));
  return [...rest.slice(0, 4), ...good, ...rest.slice(4)];
}

/** The main trial of the very question (many times more cited than what stands before it) goes ahead of small or new papers. */
export function mainTrialFirst(papers, ask, now = new Date().getFullYear()) {
  if (ask.pair || ask.family || ask.latest || !HEALTH_TOPIC.test(ask.question ?? '')) return papers;
  const rate = (p) => (p.cites ?? 0) / Math.max(1, now - (p.year ?? now - 15) + 1);
  const at = papers.findIndex((p) => p.kind === 'randomised trial' && p.cites >= 300 && !MARKERS.test(p.title) && coverage(ask.concepts, `${p.title} ${p.abstract}`) === 1);
  if (at < 1) return papers;
  const t = papers[at];
  const small = (p) => !p.named && p.cites < 100 && rate(p) * 5 < rate(t);
  const to = papers.findIndex(small);
  return to < 0 || to >= at ? papers : [...papers.slice(0, to), t, ...papers.slice(to).filter((p) => p !== t)];
}

/** The review the field leans on most now, and the leading one of the past three years, read first: an older pooled analysis is often superseded. */
export function withCurrent(papers, pool, ask, now = new Date().getFullYear()) {
  if (ask.pair || ask.family || ask.aspects?.length || ask.to || !HEALTH_TOPIC.test(ask.question ?? '')) return papers;
  const rate = (p) => p.cites / Math.max(1, now - p.year + 1);
  const good = rank(pool, ask).filter((p) => p.kind === 'systematic review or meta-analysis' && p.inTitle === 1 && p.year >= now - 6 && p.cites >= 40 && !/\b(?:versus|vs\.?|combination|compared with|in combination|asian|white|black)\b/i.test(p.title)).sort((a, b) => rate(b) - rate(a));
  const lead = [good[0], good.find((p) => p !== good[0] && p.year >= now - 2)].filter(Boolean);
  return [...lead, ...papers.filter((p) => !lead.some((g) => (g.doi && g.doi === p.doi) || sameName(g.title, p.title)))];
}

/**
 * The most cited reviews of the very relation asked about, read first. PubMed and Europe PMC are asked
 * for reviews, but hold few outside life science, and there the search by relevance alone can miss them.
 */
export function withReviews(papers, found, ask) {
  const isReview = (p) => p.kind === 'systematic review or meta-analysis';
  const onIt = (p) => coverage(ask.concepts.slice(0, 1), p.title) === 1 && coverage(ask.concepts, `${p.title} ${p.abstract}`) === 1;
  const have = papers.slice(0, 5).filter((p) => isReview(p) && onIt(p)).length;
  if (have >= 2) return papers;
  const now = new Date().getFullYear();
  const rate = (p) => p.cites / Math.max(2, now - (p.year ?? now - 15) + 1);
  // "use and participation" names the outcome "political participation" as well as a title can
  const named = (p) => { const bag = new Set(words(p.title).map(stem)); return ask.concepts.slice(1).every((g) => g.some((t) => bag.has(stem(words(t).at(-1) ?? '')))) ? 1 : 0; };
  const good = rank(found, ask).filter((p) => isReview(p) && onIt(p) && p.cites >= 10 && !papers.slice(0, 5).some((x) => sameName(x.title, p.title))).sort((a, b) => named(b) - named(a) || rate(b) - rate(a)).slice(0, 2 - have);
  return good.length ? [...good, ...papers.filter((p) => !good.some((g) => (g.doi && g.doi === p.doi) || sameName(g.title, p.title)))] : papers;
}

const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('took too long')), ms); })]).finally(() => clearTimeout(t)); };

export async function retrieve(given) {
  const own = withoutMeasures(withoutField(given.concepts ?? [], given.question));
  const asked = !given.concepts || own === given.concepts ? given : { ...given, concepts: own, terms: own.map((g) => g[0]) };
  // studies the question names are looked up beside the main search, not after it, and even while that database rests
  // (health questions have searches of their own for reviews and trials)
  const broad = !HEALTH_TOPIC.test(asked.question ?? '') && overviewAsked(asked.question);
  const wide = broad ? within(overviews(broad, asked.concepts), 7000).catch((e) => { console.error(`overview search left out: ${e.message}`); return []; }) : [];
  const byName = asked.question ? within(namedPapers(asked.trials?.length ? `${asked.question} (${asked.trials.map((t) => `${t} trial`).join(', ')})` : asked.question, asked.concepts), 13000).catch((e) => { console.error(`named sources left out: ${e.message}`); return []; }) : Promise.resolve([]);
  const placed = withoutPlace(asked);
  const ask = wantsTrials(placed) && placed.concepts.length > 1 ? { ...placed, concepts: placed.concepts.map((g, i) => (i === 1 ? widerOutcome(g) : g)) } : placed;
  const { terms, concepts, from = null, to = null } = ask;
  const epYears = from ? ` AND PUB_YEAR:[${from} TO ${to ?? 3000}]` : '';
  const pmYears = from ? ` AND ${from}:${to ?? 3000}[dp]` : '';
  const failed = [];
  const read = [];
  const get = async (name, run) => {
    try {
      if (resting(name)) throw new Error('skipped after a recent failure');
      const r = await run();
      if (!read.includes(name)) read.push(name);
      return r;
    } catch (err) {
      if (!resting(name)) { if (!/HTTP 429/.test(err.message)) rest.set(name, Date.now() + 300_000); console.error(`${name} failed: ${err.message}`); }
      if (!failed.includes(name)) failed.push(name);
      return [];
    }
  };
  const harmful = !HARMS_ASKED.test(ask.question ?? '') || !HEALTH_TOPIC.test(ask.question) || !concepts.length ? Promise.resolve([]) : within(Promise.all([
    get('Europe PMC', () => europePmc(`${field(concepts.slice(0, 1), 'TITLE')} AND (${HARM_TITLES.map((h) => `TITLE:"${h}"`).join(' OR ')}) AND (${REVIEWS} OR TITLE:"overdiagnosis")`, 15, { cited: true })),
    get('PubMed', () => pubMed([`${pm(concepts.slice(0, 1), 'ti')} AND (${HARM_TITLES.map((h) => `"${h}"[ti]`).join(' OR ')}) AND (meta-analysis[pt] OR systematic review[pt])`]).then(countCites)),
  ]).then((r) => r.flat()), 11000).catch(() => []);
  // run beside the main search, not after it
  const compared = ask.versus ? within(Promise.all([
    get('OpenAlex', () => openAlex(ask.versus.map((g) => g[0]), from, { cited: true })),
    ...(sharedKind(ask.versus) ? [[], ['comparison']].map((x) => get('OpenAlex', () => openAlex([...ask.versus.map((g) => words(g[0]).slice(0, -1).join(' ')), ...x], from, { titled: [sharedKind(ask.versus)] }))) : []),
    ...ask.versus.flatMap((g) => [get('OpenAlex', () => openAlex([g[0]], from, { cited: true, titled: g.slice(0, 5) })), ...ask.on.slice(0, 4).map((o) => get('OpenAlex', () => openAlex([o.reduce((x, y) => (x.startsWith(`${y} `) ? y : x), o[0])], from, { titled: g.slice(0, 5) })))]),
  ]), 8000).catch(() => []) : null;
  const pool = (await Promise.all([
    get('PubMed', () => pubMed([`${pm(concepts, 'ti')} AND (systematic review[pt] OR meta-analysis[pt])${pmYears}`, `${pm(concepts, 'tiab')} AND ${pm(concepts.slice(0, 1), 'ti')}${pmYears}`,
      // the same current reviews as below, for when Europe PMC is slow
      ...(from || !concepts[1] || !HEALTH_TOPIC.test(ask.question ?? '') ? [] : [`${pm(concepts.slice(0, 1), 'ti')} AND (${concepts[1].slice(0, 4).map((t) => `(${words(t).map((w) => `${w}[ti]`).join(' AND ')})`).join(' OR ')}) AND meta-analysis[pt] AND ${new Date().getFullYear() - 6}:3000[dp]`])])),
    get('Europe PMC', async () => (await anyOf([
      europePmc(`${field(concepts, 'TITLE')} AND ${REVIEWS}${epYears}`),
      europePmc(`${field(concepts.slice(0, 2), 'TITLE')} AND ${field(concepts, 'TITLE_ABS')}${epYears}`),
      // the reviews the field itself cites most, which a relevance search can miss
      europePmc(`${field(concepts.slice(0, 2), 'TITLE')} AND ${REVIEWS}${epYears}`, 8, { cited: true }),
      // titles split a phrase ("Cardiovascular, mortality, and kidney outcomes"), so here its words are enough
      ...(from || !concepts[1] || !HEALTH_TOPIC.test(ask.question ?? '') ? [] : [6, 2].map((back) => europePmc(`${field(concepts.slice(0, 1), 'TITLE')} AND ${looseTitle(concepts[1])} AND ${REVIEWS} AND PUB_YEAR:[${new Date().getFullYear() - back} TO 3000]`, 8, { cited: true }))),
    ])).flat()),
  ])).flat();
  // PubMed says nothing of which papers the field cites: OpenAlex gives the counts it lacks
  await within(countCites(pool), 4000).catch(() => {});
  let best = rank(pool, ask);
  let landmarks = [];
  let reviews = [];
  // few well-matched reviews usually means the subject is outside life science
  if (economyQuestion(ask.question) || (quotedSubject(ask.question) && !HEALTH_TOPIC.test(ask.question)) || best.filter((p) => /review/.test(p.kind) && p.inTitle >= 0.6 && p.inAll > 0.99).length < 4) {
    // papers the plan remembers by title count only when the index really holds them
    const either = (g) => `(${g.slice(0, 4).map((t) => `"${t.replace(/["()]/g, ' ')}"`).join(' OR ')})`;
    const pooled = concepts.length <= 3 && !ask.versus ? get('OpenAlex', () => openAlex([(concepts.length > 1 ? concepts.slice(1) : concepts).map(either).join(' AND ')], from, { cited: true, reviews: true, titled: concepts[0].slice(0, 4) })) : Promise.resolve([]);
    const known = Promise.all((ask.known ?? []).map((t) => get('OpenAlex', async () => (await openAlex([t], null, { titled: [t], cited: true })).find((p) => sameName(p.title, t)))));
    const wide = await Promise.all([get('OpenAlex', () => openAlex(terms, from)), get('Crossref', () => crossref(terms, from)), get('arXiv', () => arxiv(terms)),
      ...(ask.leading || economyQuestion(ask.question) ? [get('OpenAlex', () => openAlex(terms, from, { cited: true }))] : []),
      ...(ask.place ? [get('OpenAlex', () => openAlex([...terms, ask.place[0]], from, { cited: true }))] : []),
      // the main concept alone: all terms at once can miss the central paper on it
      ...(concepts.length >= 3 && !ask.versus ? mainWordings(concepts[0]).map((t) => get('OpenAlex', () => openAlex([t], from))) : []),
      ...(ratingIn(ask.question) && concepts.length > 1 ? concepts.slice(1, 4).map((g) => get('OpenAlex', () => openAlex([`${ratingIn(ask.question).text} ${concepts[0][0]}`, g[0]], from))) : []),
      // and with each other part of the question on its own
      ...(concepts.length >= 3 && !ask.versus ? concepts.slice(1, 4).map((g) => get('OpenAlex', () => openAlex([concepts[0][0], g[0]], from))) : [])]);
    pool.push(...wide.flat());
    best = rank(pool, ask);
    landmarks = (await known).flat().filter(Boolean);
    reviews = await pooled;
    // still thin: search again on the two most specific concepts only, and rank on those
    if (best.length < 3 && concepts.length > 2) {
      const two = terms.slice(0, 2);
      const more = await Promise.all([get('OpenAlex', () => openAlex(two, from)), get('Crossref', () => crossref(two, from)), get('arXiv', () => arxiv(two))]);
      pool.push(...more.flat());
      const again = rank(pool, { ...ask, concepts: concepts.slice(0, 2) });
      if (again.length > best.length) best = again;
    }
  }
  if (ask.aspects?.length) {
    // by relevance, and the papers the field itself cites most, which a relevance search can miss
    const more = await Promise.all(ask.family ? ask.aspects.map((g) => get('Europe PMC', () => europePmc(`${field([concepts[0], g], 'TITLE')} AND ${REVIEWS}${epYears}`, 12, { cited: true }))) : ask.aspects.flatMap((g) => [false, true].map((cited) => get('OpenAlex', () => (cited ? openAlex([aspectWords(g)[1] ?? g[0]], from, { cited, titled: concepts[0].slice(0, 3) }) : openAlex([terms[0], g[0]], from))))));
    const chosen = byAspect([...pool, ...more.flat()], ask);
    if (chosen.length >= 4) best = chosen;
  }
  if (ask.pair) {
    const sides = await Promise.all(ask.pair.map((g) => Promise.all([
      get('Europe PMC', () => europePmc(`${field([g], 'TITLE')} AND ${REVIEWS}${epYears}`, 12, { cited: true })),
      get('OpenAlex', () => openAlex([g[0]], from, { cited: true, reviews: true, titled: g.slice(0, 4) })),
    ]).then((r) => r.flat())));
    best = eachSide(sides, best, ask, landmarks);
  }
  if (ask.versus) {
    const found = await compared;
    const chosen = comparedSides([...pool, ...found.flat()], ask);
    if (chosen.length >= 4) best = chosen; else ask.versus = null;
  }
  // asked to reconcile differing results: reviews blur them, so the most cited trials are read too
  if (wantsTrials(ask)) best = withTrials(best, await get('Europe PMC', () => europePmc(`${field(concepts.slice(0, 1), 'TITLE')}${concepts[1] ? ` AND ${field(concepts.slice(1, 2).map(widerOutcome), 'TITLE_ABS')}` : ''} AND ${TRIALS}${epYears}`, 20, { cited: true })), ask);
  if (!read.length || (failed.length > 2 && !best.length)) throw new UpstreamError(failed.join(', '), 'no study database could be read');
  // a question on NIST standards: the documents themselves, as named in the question or by the papers
  // found, are read ahead of papers about them
  if (/\b(?:NIST|FIPS)\b/i.test(ask.question ?? '')) {
    const ids = nistIds([ask.question, ask.question, ...best.slice(0, 12).map((p) => `${p.title}. ${p.abstract}`)], { min: 2 }); // one passing mention is not enough
    const docs = (await Promise.all(ids.map((id) => nistDocument(id).catch(() => null)))).filter(Boolean);
    best = [...docs, ...best.filter((p) => !docs.some((d) => d.doi === p.doi))];
  }
  // "the latest findings": work of the past five years first, when there is enough of it
  if (ask.latest && !from) {
    const fresh = best.filter((p) => p.year >= new Date().getFullYear() - 5);
    if (fresh.length >= 5) best = [...fresh, ...best.filter((p) => !fresh.includes(p))];
  }
  best = varied(best, ask);
  if (!ask.aspects?.length && !ask.pair && !ask.versus && best.length) best = everyPart(best, pool, ask);
  if (landmarks.length && !ask.pair) best = withLandmarks(best, landmarks, ask);
  if (reviews.length && !ask.pair && !ask.versus) best = withReviews(best, reviews, ask);
  best = mainTrialFirst(withCurrent(best, pool, ask), ask);
  if (broad) best = withOverviews(best, (await wide).filter((p) => (!ask.from || p.year >= ask.from) && (!ask.to || p.year <= ask.to)));
  const harms = await harmful;
  // the trials and reviews the question names come first, whatever their age
  const named = await byName;
  // set in after the named trials, so that both are read
  if (named.length) best = [...named.map((p) => ({ ...p, named: true })), ...best.filter((p) => !named.some((n) => n.url === p.url || (n.doi && n.doi === p.doi)))];
  if (harms.length) best = withHarms(best, harms, ask);
  return { papers: await withDetails(best.slice(0, MAX_SOURCES), ask.details), read, failed };
}
