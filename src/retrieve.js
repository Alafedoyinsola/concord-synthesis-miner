// Chooses which studies to read: on topic first, then stronger designs, then citations and recency.
import { UpstreamError } from './http.js';
import { stem, words } from './question.js';
import { crossref, europePmc, openAlex } from './sources/papers.js';

const DESIGN = { 'systematic review or meta-analysis': 3, 'randomised trial': 2, review: 1.5, study: 1, preprint: 0.5 };
export const MAX_SOURCES = 7;

const squash = (text) => ` ${words(text).flatMap((w) => (w.includes('-') ? [w, ...w.split('-')] : [w])).map(stem).join(' ')} `;
const phrase = (t) => ` ${words(t).map(stem).join(' ')} `;

/** Share of the question's concepts that `text` names, by any of each concept's synonyms. */
export function coverage(concepts, text) {
  const hay = squash(text);
  const plain = ` ${words(text).map(stem).join(' ')} `;
  return concepts.filter((c) => c.some((t) => hay.includes(phrase(t)) || plain.includes(phrase(t)))).length / concepts.length;
}

export function rank(papers, { concepts, recent }, now = new Date().getFullYear()) {
  const seen = new Set();
  const scored = papers
    .filter((p) => !['retracted', 'protocol'].includes(p.kind) && p.abstract.length > 200)
    .filter((p) => { const k = words(p.title).join(' '); const dup = seen.has(k) || (p.doi && seen.has(p.doi)); seen.add(k); if (p.doi) seen.add(p.doi); return !dup; })
    .map((p) => {
      const inTitle = coverage(concepts, p.title);
      const inAll = coverage(concepts, `${p.title} ${p.abstract}`);
      const age = p.year ? Math.max(0, now - p.year) : 15;
      const score = inTitle * 7 + inAll * 5 + (DESIGN[p.kind] ?? 1) * 0.9 + Math.min(2.4, Math.log10(1 + p.cites) * 0.8) - Math.min(recent ? 4 : 2, age * (recent ? 0.35 : 0.12));
      return { ...p, inTitle, inAll, score };
    })
    .sort((a, b) => b.score - a.score);
  // a title naming the topic marks a paper about it; looser matches are used only when those are few
  const strict = scored.filter((p) => p.inAll >= 0.8 && p.inTitle >= (concepts.length <= 2 ? 1 : 0.6));
  if (strict.length >= 3) return strict;
  return scored.filter((p) => p.inAll >= (concepts.length <= 2 ? 1 : 0.66) && p.inTitle >= (concepts.length <= 2 ? 0.5 : 0.33));
}

const esc = (t) => (/^[a-z0-9]+$/i.test(t) ? t : `"${t}"`);
const field = (cs, f) => cs.map((c) => `(${c.slice(0, 7).map((t) => `${f}:${esc(t)}`).join(' OR ')})`).join(' AND ');
const REVIEWS = '(PUB_TYPE:"meta-analysis" OR PUB_TYPE:"systematic review" OR TITLE:"meta-analysis" OR TITLE:"systematic review")';

export async function retrieve(ask) {
  const { terms, concepts } = ask;
  const failed = [];
  const read = [];
  const get = async (name, run) => { try { const r = await run(); if (!read.includes(name)) read.push(name); return r; } catch { if (!failed.includes(name)) failed.push(name); return []; } };
  let pool = (await Promise.all([
    get('Europe PMC', () => europePmc(`${field(concepts, 'TITLE')} AND ${REVIEWS}`)),
    get('Europe PMC', () => europePmc(`${field(concepts.slice(0, 2), 'TITLE')} AND ${field(concepts, 'TITLE_ABS')}`)),
    get('Europe PMC', () => europePmc(`${field(concepts, 'TITLE_ABS')} AND ${REVIEWS}`)),
  ])).flat();
  let best = rank(pool, ask);
  // few well-matched reviews usually means the subject is outside life science
  if (best.filter((p) => /review/.test(p.kind) && p.inTitle >= 0.6).length < 4) {
    const wide = await Promise.all([get('OpenAlex', () => openAlex(terms)), get('Crossref', () => crossref(terms))]);
    best = rank(pool.concat(...wide), ask);
  }
  if (!read.length) throw new UpstreamError(failed.join(', '), 'no study database could be read');
  return { papers: best.slice(0, MAX_SOURCES), read, failed };
}
