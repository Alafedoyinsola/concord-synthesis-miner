// Sources a question names ("What do the Medical Research Council trial and the Cochrane review say?"):
// they are looked up by name and read first, since a search on the topic alone can miss both.
import { groupOf } from './question.js';
import { europePmc } from './sources/papers.js';

const GENERIC = /^(?:summari[sz]e|synthesi[sz]e|compare|review|describe|explain|discuss|evaluate|assess|how|why|when|where|who|did|has|have|was|were|across|mri|pet|ct|eeg|the|a|an|this|that|what|which|does|do|is|are|clinical|controlled|randomi[sz]ed|cohort|phase|landmark|cochrane|recent|major|first|new|and|or|dna|rna|hiv|covid(?:-19)?|usa?|uk|eu|rct|ii|iii|iv|i)$/i;

/** { cochrane, trials } named in a question; `trials` holds names such as "Medical Research Council" or "PREDIMED". */
export function namedSources(question) {
  const q = String(question);
  const out = [];
  // "the Women's Health Initiative trial", "the PREDIMED and VITAL studies"
  for (const m of q.matchAll(/((?:\p{Lu}[\p{L}\d'’-]*(?:\s+(?:(?:of|on|for|in|and|&)\s+)?|\s*,\s*))+)(?:randomi[sz]ed\s+|controlled\s+|clinical\s+)*(?:trials?|stud(?:y|ies)|Trials?|Stud(?:y|ies))\b/gu)) {
    for (const part of m[1].trim().split(/\s*,\s*|\s+(?:and|&)\s+/)) {
      const ws = part.trim().split(/\s+/);
      while (ws.length && GENERIC.test(ws[0])) ws.shift();
      while (ws.length && GENERIC.test(ws.at(-1))) ws.pop();
      const name = ws.join(' ').replace(/['’]s?$/, '');
      // one ordinary capitalised word ("Mediterranean studies") names no trial; an acronym does
      if (ws.length > 1 || /^[A-Z][A-Za-z]*[A-Z\d][A-Za-z\d-]*$/.test(name)) out.push(name);
    }
  }
  return { cochrane: /\bcochrane\b/i.test(q), trials: [...new Set(out)].filter((n) => n.length > 2).slice(0, 3) };
}

const any = (g, f) => `(${g.slice(0, 5).map((t) => `${f}:"${t}"`).join(' OR ')})`;
const SIDE = /\b(?:tools?|rationale|design|baseline|protocol|questionnaire|validation|biomarkers?|metabolomic\w*)\b/i; // side papers of a trial
const usable = (p) => !/^(?:withdrawn|retracted)/i.test(p.title) && !['retracted', 'protocol'].includes(p.kind) && p.abstract.length > 200;

/** The papers of the named sources, most central first; empty when the question names none. */
export async function namedPapers(question, concepts) {
  const named = namedSources(question);
  const { cochrane } = named;
  // "GLP-1 studies" are studies of the topic, not a study by that name
  const trials = named.trials.filter((t) => !concepts.some((g) => g.some((x) => x.includes(t.toLowerCase()) || t.toLowerCase().includes(x))));
  if (!cochrane && !trials.length) return [];
  const find = (q, n = 10) => europePmc(q, n, { cited: true }).catch((e) => { console.error(`named source search failed: ${e.message}`); return []; });
  const topic = concepts.slice(0, 2).map((g) => [...new Set([g[0], ...groupOf(g[0].replace(/ (?:supplement\w*|therapy|treatment|use|intake)$/, '')), ...g.slice(1)])]);
  const [reviews, ...found] = await Promise.all([
    cochrane ? find(`${topic.map((g) => any(g, 'TITLE_ABS')).join(' AND ')} AND JOURNAL:"Cochrane Database Syst Rev"`, 25) : [],
    ...trials.map((t) => find(`(TITLE:"${t}" OR ABSTRACT:"${t}") AND (${topic.map((g) => any(g, 'TITLE_ABS')).join(' OR ')}) NOT PUB_TYPE:"review" NOT PUB_TYPE:"meta-analysis"`)),
  ]);
  const inTitle = (p) => topic.filter((g) => g.some((t) => p.title.toLowerCase().includes(t))).length;
  const out = [];
  for (let i = 0; i < trials.length; i++) {
    const t = trials[i].toLowerCase();
    // its own report names it in the title or is the most cited paper that names it
    const own = found[i].filter((p) => usable(p) && !/review|meta/.test(p.kind)).map((p) => ({ p, v: (p.title.toLowerCase().includes(t) ? 1 : 0) + inTitle(p) + Math.log10(1 + p.cites) + (p.kind === 'randomised trial' ? 1 : 0) - (SIDE.test(p.title) ? 3 : 0) })).sort((a, b) => b.v - a.v);
    out.push(...own.slice(0, trials.length > 1 ? 1 : 2).map((x) => x.p));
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
