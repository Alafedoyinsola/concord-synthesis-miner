// Broad questions on what one thing does to another ("summarize the impact of climate change on global
// agriculture"): the papers whose titles put it the same way are the ones on the whole of it.
import { europePmc } from './sources/papers.js';

/** The cause, the thing affected and whether the whole world is meant; null for any other question. */
export function overviewAsked(question) {
  const m = String(question ?? '').match(/\b(?:impacts?|effects?|consequences|influence)\s+of\s+((?:[\w'’-]+\s+){1,5}?)on\s+(?:the\s+)?((?:[\w'’-]+\s*){1,5})[?.!]*\s*$/i);
  if (!m) return null;
  const affected = m[2].trim().toLowerCase();
  const world = /\b(?:global|world(?:wide|['’]s)?|international)\b/;
  return { cause: m[1].trim().toLowerCase(), affected: affected.replace(world, '').replace(/\s+/g, ' ').trim(), world: world.test(affected) };
}

/** The search for titles that say so, on the thing affected as the question and the search plan call it. */
export function overviewQuery({ cause, affected, world }, concepts) {
  const phrases = [...['impact', 'impacts', 'effect', 'effects'].map((w) => `${w} of ${cause}`), `${cause} impacts`, `${cause} effects`];
  const others = concepts.filter((g) => !g.some((t) => t.includes(cause) || cause.includes(t))).flat();
  const names = [...new Set([affected, ...others].filter(Boolean))].slice(0, 12);
  const any = (list) => `(${list.map((t) => `TITLE:"${t.replace(/"/g, '')}"`).join(' OR ')})`;
  return `${any(phrases)} AND ${any(names)}${world ? ` AND ${any(['global', 'worldwide', 'world', 'globally'])}` : ''}`;
}

const plain = (t) => t.toLowerCase().replace(/[^a-z\d]+/g, ' ').trim();
/** Those papers, most cited first and work on data sets left out, ahead of what the ordinary search found. */
export function withOverviews(papers, found) {
  const good = found.filter((p) => p.abstract.length > 200 && !['retracted', 'protocol', 'preprint'].includes(p.kind) && !/\bdata ?set\b|\bmethodolog/i.test(p.title))
    .filter((p, i, all) => all.findIndex((x) => plain(x.title) === plain(p.title)) === i).slice(0, 4);
  return good.length < 2 ? papers : [...good, ...papers.filter((p) => !good.some((g) => (g.doi && g.doi === p.doi) || plain(g.title) === plain(p.title)))];
}
export const overviews = (asked, concepts) => europePmc(overviewQuery(asked, concepts), 12, { cited: true });
