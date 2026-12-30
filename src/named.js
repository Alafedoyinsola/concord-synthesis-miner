// Sources a question names ("What do the Medical Research Council trial and the Cochrane review say?"):
// they are looked up by name and read first, since a search on the topic alone can miss both.
import { getJson } from './http.js';
import { groupOf } from './question.js';
import { europePmc, pubMed } from './sources/papers.js';

const GENERIC = /^(?:summari[sz]e|combin(?:e|es|ing)|integrat(?:e|ing)|contrast(?:ing)?|weigh|pool(?:ed)?|reconcile|using|given|considering|based|with|from|between|both|do|can|could|should|would|if|in|on|for|by|according|to|synthesi[sz]e|compare|review|describe|explain|discuss|evaluate|assess|how|why|when|where|who|did|has|have|was|were|across|mri|pet|ct|eeg|the|a|an|this|that|what|which|does|do|is|are|clinical|controlled|randomi[sz]ed|cohort|phase|landmark|cochrane|recent|major|first|new|and|or|dna|rna|hiv|covid(?:-19)?|usa?|uk|eu|rct|ii|iii|iv|i)$/i;

// capitals that name a method, a disease, a body or a class of drug, not a study
const NOT_STUDY = /^(?:crispr|covid|sars|mers|aids|nafld|nash|masld|mash|copd|adhd|ptsd|stemi|nstemi|hfref|hfpef|pcsk\d?|sglt\d?|mosfets?|igbts?|nist|fips|unesco|unicef|nasa|noaa|ipcc|oecd|prisma|grade|picos?|rcts?|mrna|sirna|lgbtq\w*|chatgpt|bert|llms?|elisa|qpcr|embase|medline|pubmed|nsaids?|ssris?|snris?|doacs?|noacs?|who|cdc|fda|ema|nhs|nice|usa|nato|asean|and|or|not|only|vs|json)$/i;
const POOLED = /\b(?:pooled|meta-?\s?analys\w+|collaboration|individual[- ](?:patient|participant)|combined analysis)\b/i;

/** Trials given by a name in capitals with no "trial" after it: "Combine MR CLEAN with the pooled HERMES analysis". */
export function capitalNames(question) {
  const q = String(question);
  if (!/\b(?:trials?|stud(?:y|ies)|analys[ei]s|pooled|collaboration|registry|results?|findings|evidence|combin(?:e|es|ing)|compar(?:e|es|ing)|synthesi[sz]\w*|reconcile)\b/i.test(q) || q === q.toUpperCase()) return [];
  const out = [];
  for (const m of q.matchAll(/(?<![\p{L}\d-])[A-Z]{2,}[A-Z\d]*(?:[- ](?:[A-Z]{2,}[A-Z\d]*|[IVX]+|\d{1,2}))*(?:-[A-Z][a-z]{3,})?(?![\p{L}\d-])/gu)) {
    const ws = m[0].split(' ');
    while (ws.length && NOT_STUDY.test(ws[0])) ws.shift();
    while (ws.length && NOT_STUDY.test(ws.at(-1))) ws.pop();
    const name = ws.join(' ');
    const parts = name.split(/[- ]/).filter((x) => /^[A-Z]{2}/.test(x));
    const letters = name.replace(/[^A-Z]/g, '').length;
    const next = q.slice(m.index + m[0].length, m.index + m[0].length + 40);
    // a short single word in capitals is as likely an abbreviation, unless a study word follows it
    if (NOT_STUDY.test(name.replace(/[- ]\d+$/, '')) || !(parts.length > 1 ? letters >= 6 : letters >= 5 || (letters >= 4 && /^\s+(?:\w+\s+)?(?:trials?|stud(?:y|ies)|analys[ei]s|collaboration|registry|results)\b/i.test(next)))) continue;
    out.push({ name, pooled: POOLED.test(q.slice(Math.max(0, m.index - 18), m.index)) || POOLED.test(next.slice(0, 32).split(/[,;.]|\b(?:and|with)\b/)[0]) });
  }
  return out;
}

const NATION = /^(?:(?:american|u\.?s\.?|british|english|dutch|belgian|german|french|italian|spanish|swedish|danish|norwegian|finnish|swiss|austrian|canadian|australian|chinese|japanese|korean|indian|european|international)-?)+$/i;
/** "American National Lung Screening", "Dutch-Belgian NELSON": where a trial ran is not part of its name, unless the rest names nothing. */
export function withoutNation(ws) {
  const at = ws.findIndex((w) => !NATION.test(w));
  const rest = at > 0 ? ws.slice(at) : ws;
  return rest[0] === 'National' && rest.length > 1 || (rest.length === 1 && /^[A-Z][A-Za-z]*[A-Z\d][A-Za-z\d-]*$/.test(rest[0])) ? rest : ws;
}
/** The acronyms a spelled-out trial name may be registered under: "National Lung Screening" (Trial) is NLST. */
export function initialsOf(name) {
  const ws = name.split(/[\s-]+/).filter((w) => /^\p{Lu}/u.test(w));
  const i = ws.map((w) => w[0]).join('');
  return ws.length >= 3 && ws.every((w) => /\p{Ll}/u.test(w)) ? [`${i}T`, i, `${i}S`] : [];
}

/** { cochrane, trials } named in a question; `trials` holds names such as "Medical Research Council" or "PREDIMED". */
export function namedSources(question) {
  const q = String(question);
  const out = [];
  // "the Women's Health Initiative trial", "the PREDIMED and VITAL studies"
  for (const m of q.matchAll(/((?:\p{Lu}[\p{L}\d'’-]*(?:\s+(?:(?:of|on|for|in|and|&)\s+)?|\s*,\s*))+)(?:randomi[sz]ed\s+|controlled\s+|clinical\s+)*(?:trials?|stud(?:y|ies)|Trials?|Stud(?:y|ies))\b/gu)) {
    for (const part of m[1].trim().split(/\s*,\s*|\s+(?:and|&)\s+/)) {
      let ws = part.trim().split(/\s+/);
      while (ws.length && GENERIC.test(ws[0])) ws.shift();
      while (ws.length && GENERIC.test(ws.at(-1))) ws.pop();
      ws = withoutNation(ws);
      const name = ws.join(' ').replace(/['’]s?$/, '');
      // one ordinary capitalised word ("Mediterranean studies") names no trial; an acronym does
      if (ws.length > 1 || /^[A-Z][A-Za-z]*[A-Z\d][A-Za-z\d-]*$/.test(name)) out.push(name);
    }
  }
  for (const { name } of capitalNames(q)) if (!out.some((x) => x.includes(name) || name.includes(x))) out.push(name);
  return { cochrane: /\bcochrane\b/i.test(q), trials: [...new Set(out)].filter((n) => n.length > 2).slice(0, 3) };
}

const any = (g, f) => `(${g.slice(0, 5).map((t) => `${f}:"${t}"`).join(' OR ')})`;
/** PubMed gives no citation counts; NIH's iCite does, and they tell a trial's chief report from its side papers. */
async function withCites(papers) {
  const id = (p) => p.pmid ?? p.url?.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/)?.[1];
  const ids = papers.map(id).filter(Boolean);
  if (!ids.length) return papers;
  const r = await getJson('iCite', `https://icite.od.nih.gov/api/pubs?pmids=${ids.join(',')}&fl=pmid,citation_count`, { timeoutMs: 5000, attempts: 1 }).catch(() => null);
  const n = new Map((r?.data ?? []).map((x) => [String(x.pmid), x.citation_count]));
  return papers.map((p) => ({ ...p, cites: n.get(String(id(p))) ?? p.cites ?? 0 }));
}
const SIDE = /\b(?:tools?|rationale|design|baseline|protocol|questionnaire|validation|biomarkers?|metabolomic\w*)\b/i; // side papers of a trial
const usable = (p) => !/^(?:withdrawn|retracted)/i.test(p.title) && !['retracted', 'protocol'].includes(p.kind) && p.abstract.length > 200;

/** Whether a trial's paper is on the question's own subject: its title says so, or it is a chief report, much cited, whose abstract does. */
export const aboutSubject = (p, topic, name = '') => {
  const split = (s) => s.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  // most of a phrase's words will do: "intensive systolic blood pressure lowering" is intensive blood pressure control
  const names = (s, g) => { const hay = new Set(split(s)); return (g ?? []).some((t) => { const ws = split(t); return ws.length > 0 && ws.filter((w) => hay.has(w)).length / ws.length > 0.6; }); };
  // a name of two words in capitals belongs to one trial, so its chief report may word the subject its own way
  const loose = /^[A-Z]{2,}[- ][A-Z]{2,}/.test(name) && topic.some((g) => names(`${p.title} ${p.abstract}`, g.flatMap((t) => t.split(/[\s-]+/).filter((w) => w.length > 6))));
  // a trial's own much-cited report may leave a word or two of a long name out of its title
  const half = (s, g) => { const hay = new Set(split(s)); return (g ?? []).some((t) => { const ws = [...new Set(split(t))].filter((w) => w.length > 2); return ws.length > 2 && ws.filter((w) => hay.has(w)).length / ws.length > 0.6; }); };
  if (p.cites >= 1000 && half(p.title, topic[0])) return true;
  return names(p.title, topic[0]) || names(p.title, topic[1]) && names(`${p.title} ${p.abstract}`, (topic[0] ?? []).flatMap((t) => [t, ...t.split(/[\s-]+/).filter((w) => w.length > 7)])) || (p.cites >= 1000 && (loose || names(p.abstract, topic[0])));
};

/** A trial's chief report is much cited, or new; an analysis of some detail years later is not it. */
export const chief = (p, name, now = new Date().getFullYear()) => p.cites >= 300 || (p.year >= now - 2 && p.title.toLowerCase().includes(name.toLowerCase()));

/** Of a trial's papers its chief report; for a trial of the last three years one cited a hundred times will do, when none is cited more. */
export const chiefs = (papers, name, now = new Date().getFullYear()) => { const real = papers.filter((p) => !SIDE.test(p.title)); const strict = real.filter((p) => chief(p, name, now)); const big = strict.filter((p) => p.cites >= 300); if (big.length) return big; const fresh = real.filter((p) => p.year >= now - 3 && p.cites >= 100); return fresh.length ? fresh : strict; };

/** The registry entry a trial's name stands for: that very name, the largest trial when several share it. */
export function trialOf(studies, name) {
  const plain = (x) => String(x ?? '').toLowerCase().replace(/[^a-z\d]/g, '');
  return (studies ?? []).map((x) => x.protocolSection).filter((p) => plain(p?.identificationModule?.acronym) === plain(name))
    .sort((a, b) => (b.designModule?.enrollmentInfo?.count ?? 0) - (a.designModule?.enrollmentInfo?.count ?? 0))[0] ?? null;
}

/** The chief report of a registered trial: of the papers ClinicalTrials.gov ties to it, the most cited on the subject. */
async function fromRegistry(name, topic) {
  const r = await getJson('ClinicalTrials.gov', `https://clinicaltrials.gov/api/v2/studies?pageSize=100&fields=NCTId,Acronym,EnrollmentCount,ReferencePMID&filter.advanced=${encodeURIComponent(`AREA[Acronym]"${name}"`)}`, { timeoutMs: 5000, attempts: 1 });
  const ids = [...new Set((trialOf(r.studies, name)?.referencesModule?.references ?? []).map((x) => x.pmid).filter(Boolean))].slice(0, 200);
  if (!ids.length) return [];
  const papers = ((await getJson('iCite', `https://icite.od.nih.gov/api/pubs?pmids=${ids.join(',')}&fl=pmid,title,year,citation_count`, { timeoutMs: 5000, attempts: 1 })).data ?? [])
    .map((x) => ({ pmid: String(x.pmid), title: x.title ?? '', year: x.year, cites: x.citation_count ?? 0, abstract: '' }));
  const best = chiefs(papers.filter((p) => aboutSubject(p, topic, name)), name).sort((a, b) => b.cites - a.cites)[0];
  if (!best) return [];
  // either database will do: the first that has the abstract, so an outage of one does not lose the trial
  const read = async (get) => { const got = (await get).filter((p) => p.abstract); if (!got.length) throw new Error('no abstract'); return got; };
  const got = await Promise.any([read(pubMed([`${best.pmid}[uid]`], 1)), read(europePmc(`EXT_ID:${best.pmid} AND SRC:MED`, 1, { attempts: 2 }))]).catch((e) => { throw new Error(`report ${best.pmid} of ${name} not read: ${(e.errors ?? [e]).map((x) => x.message).join('; ')}`); });
  return got.map((p) => ({ ...p, cites: best.cites }));
}

/** How many parts of the question a title names, "lung-cancer mortality" being the same as "lung cancer mortality". */
export const partsIn = (title, groups) => { const s = title.toLowerCase().replace(/-/g, ' '); return groups.filter((g) => g.some((t) => s.includes(t.toLowerCase().replace(/-/g, ' ')))).length; };

/** Is this name only the topic itself? A short synonym inside a name does not make it so: "hf" is in RESHAPE-HF2. */
export const isTopic = (t, concepts) => { const n = t.toLowerCase(); return concepts.some((g) => g.some((x) => x.includes(n) || (x.length > 4 ? n.includes(x) : n === x))); };

/** The papers of the named sources, most central first; empty when the question names none. */
export async function namedPapers(question, concepts) {
  const named = namedSources(question);
  const { cochrane } = named;
  // "GLP-1 studies" are studies of the topic, not a study by that name
  const trials = named.trials.filter((t) => !isTopic(t, concepts));
  if (!cochrane && !trials.length) return [];
  const find = async (q, n = 10, backup = null) => {
    const failed = (name) => (e) => { console.error(`named source search in ${name} failed: ${e.message}`); return null; };
    const first = europePmc(q, n, { cited: true, attempts: 2, timeoutMs: 10000 }).catch(failed('Europe PMC'));
    if (!backup) return (await first) ?? [];
    // PubMed is asked at the same time, and used when Europe PMC is slow or down
    const second = pubMed([backup, `${backup} AND clinical trial[pt]`], 30).then(withCites).catch(failed('PubMed'));
    let t;
    const quick = await Promise.race([first, new Promise((r) => { t = setTimeout(() => r(null), 5000); })]);
    clearTimeout(t);
    if (quick?.length) return quick;
    const other = await second;
    return other?.length ? other : (await first) ?? [];
  };
  const pooled = new Set(capitalNames(question).filter((x) => x.pooled).map((x) => x.name));
  const topic = concepts.slice(0, 2).map((g) => [...new Set([g[0], ...groupOf(g[0].replace(/ (?:supplement\w*|therapy|treatment|use|intake)$/, '')), ...g.slice(1)])]);
  const registered = async (t, search) => {
    // the search waits a little for the registry, which mostly settles it: fewer requests in the queue
    let started = null;
    const go = () => (started ??= search());
    const later = setTimeout(go, 2500);
    const ids = pooled.has(t) ? [] : /^[A-Z][A-Za-z]*[A-Z\d][A-Za-z\d -]*$/.test(t) && !initialsOf(t).length ? [t] : initialsOf(t);
    const own = (await Promise.all(ids.map((x) => fromRegistry(x, topic).catch((e) => { console.error(`trial registry lookup failed: ${e.message}`); return []; })))).find((x) => x.length) ?? [];
    clearTimeout(later);
    return own.length ? own.map((p) => ({ ...p, report: true })) : go();
  };
  // one slow trial must not lose the others
  const soon = (p, t) => { let h; return Promise.race([p, new Promise((r) => { h = setTimeout(() => { console.error(`named source ${t} left out: too slow`); r([]); }, 11500); })]).finally(() => clearTimeout(h)); };
  const [reviews, ...found] = await Promise.all([
    cochrane ? find(`${topic.map((g) => any(g, 'TITLE_ABS')).join(' AND ')} AND JOURNAL:"Cochrane Database Syst Rev"`, 25) : [],
    // two words in capitals ("MR CLEAN") are telling enough: its own report may word the topic otherwise
    ...trials.map((t) => soon(registered(t, () => find(`(TITLE:"${t}" OR ABSTRACT:"${t}")${/^[A-Z]{2,}[- ][A-Z]{2,}/.test(t) ? '' : ` AND (${topic.map((g) => any(g, 'TITLE_ABS')).join(' OR ')})`}${pooled.has(t) ? '' : ' NOT PUB_TYPE:"review" NOT PUB_TYPE:"meta-analysis"'}`, 10, `"${t}"[tiab]${/^[A-Z]{2,}[- ][A-Z]{2,}/.test(t) ? '' : ` AND (${topic.flat().slice(0, 6).map((x) => `"${x}"[tiab]`).join(' OR ')})`}${pooled.has(t) ? ' AND meta-analysis[pt]' : ' NOT review[pt] NOT meta-analysis[pt]'}`)), t)),
  ]);
  const inTitle = (p) => topic.filter((g) => g.some((t) => p.title.toLowerCase().includes(t))).length;
  // a name alone can belong to something else: the paper must share a telling word with the question
  const telling = [...new Set([...topic.flat().flatMap((t) => t.toLowerCase().split(/[\s-]+/)), ...String(question).toLowerCase().match(/[a-z]{6,}/g) ?? []])].filter((w) => w.length > 5 && !/^(?:trials?|studies|analys[ei]s|pooled|combine\w*|improve\w*|outcomes?|results?|evidence|compare\w*|effects?|reduce\w*|caused|patients?|treatment|therapy|clinical|clean|synthes\w+|findings|across|between|should|versus|summari\w+)$/.test(w));
  const onTopic = (p) => { const s = `${p.title} ${p.abstract}`.toLowerCase(); return !telling.length || telling.some((w) => s.includes(w)); };
  const out = [];
  // a big trial has side papers on other matters (ACCORD on glucose, for a question on blood pressure)
  const main = (list, name) => (!/^[A-Z\d -]+$/.test(name) ? list : chiefs(list.filter((p) => aboutSubject(p, topic, name)), name));
  for (let i = 0; i < trials.length; i++) {
    const t = trials[i].toLowerCase();
    // its own report names it in the title or is the most cited paper that names it
    const fit = found[i].filter((p) => p.report || usable(p) && (pooled.has(trials[i]) ? /meta/.test(p.kind) || POOLED.test(`${p.title} ${p.abstract}`) : !/review|meta/.test(p.kind)) && onTopic(p));
    const own = (fit.some((p) => p.report) ? fit : main(fit, trials[i])).map((p) => ({ p, v: (p.title.toLowerCase().includes(t) ? 0.7 : 0) + partsIn(p.title, [...topic, ...concepts.slice(2)]) + Math.log10(1 + p.cites) + (p.kind === 'randomised trial' ? 1 : 0) - (SIDE.test(p.title) ? 3 : 0) })).sort((a, b) => b.v - a.v);
    out.push(...own.slice(0, trials.length > 1 ? 1 : 2).map((x) => ({ ...x.p, trial: trials[i] })));
  }
  // a Cochrane review is updated under new authors: the newest on the topic, and the most cited
  // how much a review is about both parts of the question: in its title, then how often its abstract returns to them
  const times = (p, g) => g.reduce((n, t) => n + p.abstract.toLowerCase().split(t).length - 1, 0);
  const good = reviews.filter(usable).map((p) => ({ p, v: inTitle(p) * 2 + Math.min(...topic.map((g) => Math.min(6, times(p, g)))) / 3 + Math.log10(1 + p.cites) * 0.8 })).filter((x) => inTitle(x.p) > 0).sort((a, b) => b.v - a.v);
  // a Cochrane review is updated under the same title: the newest version stands for all of them
  const title = (x) => x.p.title.toLowerCase().replace(/\W+/g, ' ').trim();
  const current = good.filter((x) => !good.some((y) => title(y) === title(x) && (y.p.year ?? 0) > (x.p.year ?? 0)));
  const picked = current.filter((x, i) => i < 2 && x.v >= current[0].v - 1.5).map((x) => x.p);
  // the draft must be able to tell that it is the Cochrane review
  out.push(...picked.map((p) => ({ ...p, kind: 'Cochrane systematic review' })));
  return out.filter((p, i) => out.findIndex((x) => x.url === p.url) === i).slice(0, 4);
}
