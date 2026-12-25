// Questions that hand over their own list of papers ("citation totals, year span and open-access count
// across these 4 hits: PMID 11832527 (2002, 12215 cit, OA=N); ..."): the totals are worked out here from
// the figures given, and Europe PMC (or OpenAlex, for DOIs) supplies titles and anything left out.
import { cached, clip, getJson } from './http.js';
import { stem, words } from './question.js';
import { openAlexByDoi } from './sources/papers.js';

const ASKS = /\b(?:citations?|cited|cites?|year (?:span|range)|open[- ]access|OA|anchor)\b/i;

/** The papers a question lists, with what it states of each: [{ kind, id, year, cites, oa }]. */
export function listed(question) {
  const out = [];
  const read = (kind, id, s, title = null) => {
    if (out.some((x) => x.id.toLowerCase() === id.toLowerCase())) return;
    const c = s.match(/(\d[\d,]*)\s*(?:cit\w*|times cited)\b/i)?.[1] ?? s.match(/\b(?:cit\w*|cited(?: by)?)\s*[=:]?\s*(\d[\d,]*)/i)?.[1];
    const oa = s.match(/\b(?:OA|open[- ]access)\s*[=:]\s*(Y(?:es)?|N(?:o)?|true|false)\b/i)?.[1] ?? (/\b(?:not|non)[- ]?(?:OA|open[- ]access)\b|\bclosed\b/i.test(s) ? 'n' : /\b(?:OA|open[- ]access)\b/i.test(s) ? 'y' : null);
    out.push({ kind, id, year: Number(s.match(/\b(?:19|20)\d\d\b(?!\s*cit)/)?.[0]) || null, cites: c ? Number(c.replace(/,/g, '')) : null, oa: oa ? /^(?:y|t)/i.test(oa) : null, ...(title ? { given: title } : {}) });
  };
  // a title, then its details with the link inside: "Title" (2013, APL Materials, 14,840 cites, https://doi.org/10...)
  for (const m of String(question).matchAll(/["“]([^"“”]{8,300})["”]\s*\(([^()]*?)(?:https?:\/\/(?:dx\.)?doi\.org\/|\bdoi:?\s*)(10\.\d{4,9}\/[^\s()[\],;]+)([^()]*)\)/gi)) read('DOI', m[3].replace(/[.:]+$/, ''), `${m[2]} ${m[4]}`, m[1].trim());
  if (out.length > 1) return out;
  for (const m of String(question).matchAll(/\b(?:(PMID|DOI)[:\s]*|https?:\/\/(?:dx\.)?doi\.org\/|(?=PMC\d))(10\.\d{4,9}\/[^\s()[\],;]+|PMC\d+|\d{5,9})\s*(?:[([:]([^)\]]*?)(?:[)\]]|(?=;|$)))?/gi)) {
    const id = m[2].replace(/[.:]+$/, '');
    read(/^PMC/i.test(id) ? 'PMCID' : /^10\./.test(id) ? 'DOI' : 'PMID', id, m[3] ?? '');
  }
  return out;
}

/** The list, when the question is about it: two or more papers, with figures given or asked for. */
export const hitList = (q) => { const l = listed(q); return l.length > 1 && (l.filter((x) => x.year || x.cites != null).length > 1 || ASKS.test(q)) ? l.slice(0, 25) : []; };

const field = { PMID: (id) => `(EXT_ID:${id} AND SRC:MED)`, PMCID: (id) => `PMCID:${id.toUpperCase()}`, DOI: (id) => `DOI:"${id}"` };
async function lookUp(list) {
  // OpenAlex holds DOIs of every field; Europe PMC only the life sciences
  if (list.every((x) => x.kind === 'DOI')) {
    const ws = await openAlexByDoi(list.map((x) => x.id.toLowerCase())).catch(() => []);
    if (ws.length) return ws.map((w) => ({ via: 'OpenAlex', doi: w.doi, title: w.title, abstractText: w.abstract, pubYear: w.year, citedByCount: w.cites, isOpenAccess: w.oa == null ? null : w.oa ? 'Y' : 'N', journalInfo: { journal: { title: w.journal } } }));
  }
  const q = list.map((x) => field[x.kind](x.id)).join(' OR ');
  return cached(`hits|${q}`, 6 * 3600_000, async () => {
    const r = await getJson('Europe PMC', `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(q)}&format=json&resultType=core&pageSize=50`, { timeoutMs: 12000 });
    return r.resultList?.result ?? [];
  });
}

const num = (n) => n.toLocaleString('en-US');
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export async function answerHits(question, list) {
  let unread = false;
  const found = await lookUp(list).catch(() => { unread = true; return []; });
  const db = found[0]?.via ?? 'Europe PMC';
  const rs = list.map((x) => {
    const e = found.find((r) => (x.kind === 'PMID' ? r.pmid : x.kind === 'PMCID' ? r.pmcid : r.doi)?.toLowerCase() === x.id.toLowerCase());
    return { ...x, name: `${x.kind} ${x.id}`, title: e?.title?.replace(/<[^>]+>/g, '').replace(/\.$/, '') ?? x.given ?? null, bare: !e?.abstractText, text: e ? `${e.title} ${e.abstractText ?? ''} ${(e.meshHeadingList?.meshHeading ?? []).map((h) => h.descriptorName).join(' ')}`.replace(/<[^>]+>/g, ' ') : x.given ?? null,
      journal: e?.journalInfo?.journal?.title ?? null, type: (e?.pubTypeList?.pubType ?? []).join('; ').toLowerCase(), now: e?.citedByCount ?? null,
      y: x.year ?? (Number(e?.pubYear) || null), c: x.cites ?? e?.citedByCount ?? null, o: x.oa ?? (e?.isOpenAccess ? e.isOpenAccess === 'Y' : null), filled: Boolean(e) && ((x.year == null) || (x.cites == null) || (x.oa == null)),
      url: x.kind === 'DOI' ? `https://doi.org/${x.id}` : x.kind === 'PMCID' ? `https://europepmc.org/article/PMC/${x.id.toUpperCase()}` : `https://europepmc.org/article/MED/${x.id}` };
  });
  const ref = (r) => `[${rs.indexOf(r) + 1}]`;
  const refs = (xs) => xs.map(ref).join('');
  const cited = rs.filter((r) => r.c != null).sort((a, b) => b.c - a.c);
  const total = cited.reduce((t, r) => t + r.c, 0);
  const years = rs.filter((r) => r.y).sort((a, b) => a.y - b.y);
  const oa = rs.filter((r) => r.o === true);
  const oaKnown = rs.filter((r) => r.o !== null);
  const title = (r) => (r.title ? ` "${clip(r.title, 140)}"` : '');
  const out = [];
  if (cited.length) out.push(`The ${rs.length} papers total ${num(total)} citations (${cited.map((r) => num(r.c)).join(' + ')}) ${refs(rs)}.`);
  if (years.length) { const [a, b] = [years[0], years[years.length - 1]]; out.push(a.y === b.y ? `All were published in ${a.y}.` : `They span ${a.y} to ${b.y} (${b.y - a.y} years), from ${a.name} ${ref(a)} to ${b.name} ${ref(b)}.`); }
  if (oaKnown.length) out.push(`${oa.length} of ${oaKnown.length} ${oa.length === 1 ? 'is' : 'are'} open access${oa.length ? ` (${and(oa.map((r) => r.name))}) ${refs(oa)}` : ''}.`);
  if (cited.length > 1) {
    const [t, s] = cited;
    out.push(`The top anchor is ${t.name}${title(t)}${t.y ? ` (${t.y})` : ''}, with ${num(t.c)} citations, ${total ? `${Math.round((t.c / total) * 1000) / 10}% of the total` : 'level with the rest'}${s.c && t.c / s.c >= 1.5 ? ` and ${(t.c / s.c).toFixed(1)} times the next, ${s.name} (${num(s.c)})` : `; next is ${s.name} (${num(s.c)})`} ${ref(t)}${ref(s)}.`);
    if (total && t.c / total >= 0.5) out.push('The total therefore mostly reflects that one paper, not the group.');
  }
  // the search that found them, in quotes: which of its words each record does not have
  const quote = question.match(/["“`]([^"”`]{4,120})["”`]/)?.[1];
  const topic = list.some((x) => x.given === quote?.trim()) ? null : quote;
  if (topic && rs.some((r) => r.text)) {
    const need = words(topic).filter((w) => w.length > 2);
    const off = rs.filter((r) => r.text).map((r) => { const bag = new Set(words(r.text).flatMap((w) => [w, ...w.split('-')]).map(stem)); return { r, miss: need.filter((w) => !bag.has(stem(w)) && !(/^randomi[sz]/.test(w) && /\brandom(?:i[sz]|ly)/i.test(r.text))) }; }).filter((x) => x.miss.length);
    if (off.length) out.push(`Keyword matching is broad: ${off.map(({ r, miss }) => `${r.name}${title(r)} does not mention ${and(miss.map((w) => `"${w}"`))} in its ${r.bare ? 'title (no abstract could be read)' : db === 'OpenAlex' ? 'title or abstract' : 'title, abstract or subject headings'} ${ref(r)}`).join('; ')}.${rs.filter((r) => r.text).length > off.length ? ` Only ${and(rs.filter((r) => r.text && !off.some((x) => x.r === r)).map((r) => `${r.name}${title(r)} ${ref(r)}`))} ${rs.filter((r) => r.text).length - off.length > 1 ? 'match' : 'matches'} the whole topic, so the totals say little about "${topic}" itself.` : ` None matches the whole topic, so the totals say little about "${topic}" itself.`}`);
    else if (rs.every((r) => r.text)) out.push(`Each record's title, abstract or subject headings mention every word of "${topic}", though that does not make each one a study of it.`);
  }
  const drift = rs.filter((r) => r.cites != null && r.now != null && Math.abs(r.now - r.cites) > Math.max(5, r.cites * 0.02));
  if (drift.length) out.push(`${db}'s count today differs for ${and(drift.map((r) => `${r.name} (${num(r.now)}, given as ${num(r.cites)})`))}; the totals above use the figures given.`);
  const wrongYear = rs.filter((r) => r.year && found.length && r.title && Number(found.find((e) => e.pmid === r.id || e.doi?.toLowerCase() === r.id.toLowerCase() || e.pmcid === r.id)?.pubYear || r.year) !== r.year);
  if (wrongYear.length) out.push(`${db} gives another publication year for ${and(wrongYear.map((r) => r.name))}.`);
  const gaps = rs.filter((r) => r.c == null || !r.y);
  if (gaps.length) out.push(`Year or citation count is not known for ${and(gaps.map((r) => r.name))}, so the totals leave ${gaps.length > 1 ? 'them' : 'it'} out where missing.`);
  const said = Number(question.match(/\b(?:these|the|following)\s+(\d{1,2})\b/i)?.[1]) || null;
  if (said && said !== rs.length && said < 30) out.push(`The question speaks of ${said} but lists ${rs.length}.`);
  out.push('Citation counts measure attention, not quality or effect, and favour older papers; no findings are pooled here.');
  const how = `Basis: ${rs.some((r) => r.year || r.cites != null) ? 'the figures given in the question' : `${db} records read today`}${unread ? '; Europe PMC could not be read just now, so titles are missing' : rs.some((r) => r.filled) ? `, with missing ones from ${db}` : `, with titles from ${db}`}. Sums are calculated, not estimated.`;
  return {
    answer: `${out.join(' ')}\n\n${how}\n\n${rs.map((r, i) => `[${i + 1}] ${r.title ? `${clip(r.title, 140)}. ` : ''}${r.journal ? `${r.journal}. ` : ''}${r.name}; ${r.y ?? 'year not known'}; ${r.c != null ? `${num(r.c)} citations` : 'citations not known'}; ${r.o === null ? 'open access not known' : r.o ? 'open access' : 'not open access'}. ${r.url}`).join('\n')}`,
    source_count: rs.length, sources: rs.map((r) => r.url), brief: clip(`${rs.length} papers, ${total} citations${years.length ? `, ${years[0].y}-${years[years.length - 1].y}` : ''}, ${oa.length} open access`, 80), method: 'records',
    studies: rs.map((r) => ({ title: r.title, id: r.name, year: r.y, cited_by: r.c, open_access: r.o, url: r.url })),
  };
}
