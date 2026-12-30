// "Has this paper been retracted or corrected?" The status of one named paper, read from the notices
// tied to its records: PubMed ("Retracted Publication", "Retraction in", "Erratum in") and Crossref
// (publishers' updates and Retraction Watch). A search index can lag these by months, or hold a second
// record of the same paper without the flag, so every record with that title is read.
import { cached, clip, getJson, UpstreamError } from '../http.js';
import { words } from '../question.js';
import { doiIn, pmidIn, quotedSubject, quotedTitle } from './ask.js';

const text = (s) => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const PREFIX = /^\s*(?:retracted(?: article)?|withdrawn|removed|retraction)\s*[:.]\s*/i;
export const plainTitle = (t) => text(t).replace(PREFIX, '').replace(/[.\s]+$/, '');
/** Is this the notice, not the paper ("RETRACTION: ...", "Correction to: ...")? */
export const isNotice = (t) => /^\s*(?:retraction|withdrawal|correction|corrigendum|erratum|expression of concern)(?:\s+(?:note|notice|statement))?(?:\s+(?:to|for|of))?\s*[:.–—-]\s*\S/i.test(text(t));
const norm = (t) => words(plainTitle(t)).join(' ');
// a title cut at its subtitle is still that title, when it is long enough to be no coincidence
const same = (a, b) => { const [x, y] = [norm(a), norm(b)]; return x === y || (Math.min(x.length, y.length) > 40 && (x.startsWith(`${y} `) || y.startsWith(`${x} `))); };

/** The paper whose status is asked about, or null when the request is for something else. */
export function statusAsked(question) {
  const doi = doiIn(question), pmid = pmidIn(question);
  const title = quotedTitle(question);
  if (!doi && !pmid && !title) return null;
  // literature on "X" names a subject in quotes, not a paper
  if (!doi && !pmid && quotedSubject(question)) return null;
  const q = [title, doi].filter(Boolean).reduce((s, x) => { const i = s.toLowerCase().indexOf(x.toLowerCase()); return i < 0 ? s : `${s.slice(0, i)} it ${s.slice(i + x.length)}`; }, question);
  const asks = /\b(?:publication|retraction|editorial|current|correction|integrity|bibliographic) status\b|\bstatus of\b[^?]*\b(?:retract|correct|withdraw)|\b(?:has|have|had|was|were|is|are|been|unchanged|whether|if|or|still)\b[^.?]{0,60}\b(?:retracted|corrected|withdrawn)\b|\bexpressions? of concern\b/i.test(q);
  // "report its journal, DOI and any retraction or correction notice": the paper first, then its status
  if (/\b(?:any|whether|its)\b[^.?]{0,50}\b(?:retractions?|corrections?|errat(?:um|a)|expressions? of concern)\b/i.test(q)) return { doi, pmid, title };
  // asking for the notice itself is another request
  return asks && !/\b(?:find|give|provide|return|identify)\b[^.?]{0,60}\bnotice\b/i.test(q) ? { doi, pmid, title } : null;
}

const day = (u) => (u?.['date-parts']?.[0] ?? []).map((n) => String(n).padStart(2, '0')).join('-');
const issue = (v, i, p) => (v ? `${v}${i ? `(${i})` : ''}${p ? `, ${p}` : ''}` : null);
const sortOf = (s) => (/retract|withdraw|removal/i.test(s) ? 'retraction' : /concern/i.test(s) ? 'expression of concern' : /errat|corrig|correct|republish/i.test(s) ? 'correction' : null);

// every telling word in the title: as one run of words PubMed misses long titles
const LITTLE = new Set('a an the of on in to for from by with and or not is are was were be as at its their this that'.split(' '));
export const titleQuery = (t) => [...new Set(words(plainTitle(t)).flatMap((w) => w.split('-')).filter((w) => w.length > 1 && !LITTLE.has(w)))].slice(0, 14).map((w) => `${w}[ti]`).join(' AND ');

async function fromPubMed({ doi, pmid, title, any }) {
  const E = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
  let ids = pmid ? [pmid] : [];
  const terms = [title && titleQuery(title), doi && `${doi}[aid]`, any && any.map((d) => `"${d}"[aid]`).join(' OR ')].filter(Boolean);
  ids.push(...(await Promise.all(terms.map((t) => getJson('PubMed', `${E}/esearch.fcgi?db=pubmed&retmode=json&retmax=20&sort=relevance&term=${encodeURIComponent(t)}`, { timeoutMs: 6000 })))).flatMap((x) => x.esearchresult?.idlist ?? []));
  ids = [...new Set(ids)];
  if (!ids.length) return [];
  const r = (await getJson('PubMed', `${E}/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}`, { timeoutMs: 6000 })).result ?? {};
  return ids.map((id) => r[id]).filter((a) => a?.title).map((a) => ({
    via: 'PubMed', pmid: a.uid, title: text(a.title), journal: a.fulljournalname || a.source, year: Number(a.pubdate?.slice(0, 4)) || null,
    doi: a.articleids?.find((x) => x.idtype === 'doi')?.value?.toLowerCase() ?? null, url: `https://pubmed.ncbi.nlm.nih.gov/${a.uid}/`,
    authors: (a.authors ?? []).filter((x) => x.authtype !== 'CollectiveName' || !(a.authors ?? []).some((y) => y.authtype === 'Author')).map((x) => text(x.name)), place: issue(a.volume, a.issue, a.pages), date: null,
    notices: [...(a.references ?? []).filter((x) => / in$/i.test(x.reftype ?? '')).map((x) => ({ sort: sortOf(x.reftype), doi: x.refsource?.match(/10\.\d{4,9}\/\S+/)?.[0].replace(/[.;,]+$/, '').toLowerCase() ?? null, where: text(x.refsource).replace(/\s*doi:.*$/i, ''), via: 'PubMed' })).filter((x) => x.sort),
      ...((a.pubtype ?? []).includes('Retracted Publication') || PREFIX.test(a.title) ? [{ sort: 'retraction', doi: null, via: 'PubMed' }] : [])],
  }));
}

async function fromCrossref({ doi, title }) {
  const items = [];
  if (doi) { const r = await getJson('Crossref', `https://api.crossref.org/works/${encodeURIComponent(doi)}`, { timeoutMs: 6000, gapMs: 250, attempts: 3 }).catch((e) => { if (/404/.test(e.message)) return null; throw e; }); if (r?.message) items.push(r.message); }
  if (title) items.push(...((await getJson('Crossref', `https://api.crossref.org/works?rows=5&query.bibliographic=${encodeURIComponent(plainTitle(title))}&select=DOI,title,updated-by,container-title,issued,type,author,volume,issue,page,published-online,publisher`, { timeoutMs: 9000, attempts: 1 })).message?.items ?? []));
  return items.filter((m, i) => m.title?.[0] && items.findIndex((x) => x.DOI === m.DOI) === i).map((m) => ({
    via: 'Crossref', doi: m.DOI.toLowerCase(), title: text(m.title[0]), journal: text(m['container-title']?.[0]) || null, year: m.issued?.['date-parts']?.[0]?.[0] ?? null, url: `https://doi.org/${m.DOI.toLowerCase()}`,
    authors: (m.author ?? []).map((x) => text([x.given, x.family].filter(Boolean).join(' ') || x.name)).filter(Boolean), place: issue(m.volume, m.issue, m.page), date: m['published-online'] ?? m.issued ? day(m['published-online'] ?? m.issued) : null, publisher: text(m.publisher) || null,
    notices: [...(m['updated-by'] ?? []).map((u) => ({ sort: sortOf(`${u.type} ${u.label ?? ''}`), doi: u.DOI?.toLowerCase() ?? null, date: day(u.updated), via: u.source === 'retraction-watch' ? 'Retraction Watch, through Crossref' : 'Crossref' })).filter((u) => u.sort),
      ...(PREFIX.test(m.title[0]) ? [{ sort: 'retraction', doi: null, via: 'Crossref' }] : [])],
  }));
}

/**
 * The notices tied to each paper of a list, read by DOI from both PubMed and Crossref. A source that does
 * not answer in time is named as unread for that paper, never taken as "nothing found".
 */
export async function noticesOn(papers, ms = 8000) {
  const dois = [...new Set(papers.map((p) => p.doi).filter(Boolean))];
  const inTime = (run) => { let t; return Promise.race([run(), new Promise((_, no) => { t = setTimeout(() => no(new Error('too slow')), ms); })]).finally(() => clearTimeout(t)); };
  const pm = dois.length ? inTime(() => fromPubMed({ doi: null, any: dois })).catch((e) => { console.error(`PubMed notices failed: ${e.message}`); return null; }) : [];
  const cr = new Map(await Promise.all(dois.map(async (d) => [d, await inTime(() => fromCrossref({ doi: d })).catch((e) => { console.error(`Crossref notices failed: ${e.message}`); return null; })])));
  return tieNotices(papers, await pm, cr);
}

/** Each paper with what the two sources say of it: read is where a record of it was found. */
export function tieNotices(papers, pubmed, crossrefByDoi) {
  return papers.map((p) => {
    const records = [...(pubmed ?? []).filter((r) => (p.doi && r.doi === p.doi) || (p.pmid && r.pmid === p.pmid)), ...(crossrefByDoi.get(p.doi) ?? [])];
    const read = ['PubMed', 'Crossref'].filter((v) => records.some((r) => r.via === v));
    const sorts = [...new Set(records.flatMap((r) => r.notices.map((n) => n.sort)))];
    return { read, status: ['retraction', 'expression of concern', 'correction'].find((s) => sorts.includes(s)) ?? (read.length ? 'none' : 'unread') };
  });
}

/** Is a notice's title about another paper? Publishers do sometimes tie a notice to the wrong DOI. */
export function misfiled(noticeTitle, paperTitle) {
  const about = new Set(words(text(noticeTitle).replace(/^\s*(?:corrigendum|erratum|correction|author correction|retraction(?: note)?)\b\s*(?:to|for|of)?\b/i, '')).filter((w) => w.length > 3));
  if (about.size < 5) return false; // "Correction" alone says nothing either way
  const own = new Set(words(plainTitle(paperTitle)));
  return [...about].filter((w) => own.has(w)).length / about.size < 0.3;
}

/** The records of one paper with the notices tied to them, each notice once. */
export function gather(records, asked) {
  const byId = (r) => (asked.doi && r.doi === asked.doi) || (asked.pmid && r.pmid === asked.pmid);
  const title = asked.title ?? records.find(byId)?.title;
  const all = records.filter((r) => byId(r) || (title && same(r.title, title)));
  // the notice carries the paper's title too, and is not a copy of the paper
  const own = all.some((r) => !isNotice(r.title)) ? all.filter((r) => !isNotice(r.title)) : all;
  const seen = new Map();
  for (const r of own) for (const n of r.notices) {
    const k = `${n.sort}|${n.doi ?? ''}`;
    const old = seen.get(k);
    seen.set(k, old ? { ...n, ...old, date: old.date || n.date, where: old.where || n.where, via: old.via.includes(n.via) ? old.via : `${old.via} and ${n.via}` } : { ...n, on: r });
  }
  // a bare flag says nothing more once the notice itself is known
  const notices = [...seen.values()].filter((n, _, all) => n.doi || !all.some((x) => x !== n && x.sort === n.sort && x.doi));
  // one notice DOI that Crossref alone also files under another label is still one notice
  const once = notices.filter((n, _, all) => !(n.via === 'Crossref' && n.doi && all.some((x) => x !== n && x.doi === n.doi && x.via !== 'Crossref')));
  const papers = [...new Map(own.map((r) => [r.doi ?? r.pmid, { ...r, flagged: own.some((x) => (x.doi ?? x.pmid) === (r.doi ?? r.pmid) && x.notices.some((n) => n.sort === 'retraction')), pmid: r.pmid ?? own.find((x) => x.doi === r.doi && x.pmid)?.pmid ?? null }])).values()];
  return { papers, notices: once, records: own };
}

/** What a retraction notice gives as its grounds: up to two of its own sentences, or null. */
export function groundsOf(notice) {
  const s = String(notice ?? '').replace(/\s+/g, ' ').split(/(?<=[a-z)]\.)\s+(?=[A-Z])/).map((x) => x.trim())
    .filter((x) => x.length > 40 && x.length < 420 && /\b(?:concerns?|unreliable|issues?|implausible|errors?|duplicat\w*|plagiari\w*|overlap\w*|manipulat\w*|fabricat\w*|falsif\w*|irreproducib\w*|similar version|compromised|inconsisten\w*|peer review|ethic\w*)\b/i.test(x));
  return s.length ? s.slice(-2).join(' ') : null;
}
async function reasonIn(doi) {
  const r = await getJson('OpenAlex', `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=abstract_inverted_index`, { timeoutMs: 5000, attempts: 1 });
  const at = [];
  for (const [w, places] of Object.entries(r?.abstract_inverted_index ?? {})) for (const i of places) at[i] = w;
  return groundsOf(at.join(' '));
}

export async function readStatus(asked) {
  return cached(`acst|${asked.doi}|${asked.pmid}|${asked.title}`, 3600_000, async () => {
    const failed = [];
    const get = (name, run) => run().catch((e) => { console.error(`${name} status failed: ${e.message}`); failed.push(name); return []; });
    // Crossref answers a DOI at once and a title slowly: when PubMed knows the paper, its DOIs are enough
    let records = await get('PubMed', () => fromPubMed(asked));
    const dois = gather(records, asked).papers.map((p) => p.doi).filter(Boolean).slice(0, 4);
    if (dois.length && !asked.doi) { records = [...records, ...(await Promise.all(dois.map((d) => get('Crossref', () => fromCrossref({ doi: d }))))).flat()]; } else records = [...records, ...(await get('Crossref', () => fromCrossref(asked)))];
    if (new Set(failed).size === 2) throw new UpstreamError('PubMed and Crossref', 'could not be read');
    let r = gather(records, asked);
    // known by its number alone: the title now read may lead to a second record of the paper
    if (!asked.title && r.papers[0] && !r.notices.some((n) => n.sort === 'retraction')) {
      const title = plainTitle(r.papers[0].title);
      records = [...records, ...(await Promise.all([get('PubMed', () => fromPubMed({ title })), ...(r.papers.some((p) => p.via === 'Crossref' || p.doi) ? [] : [get('Crossref', () => fromCrossref({ title }))])])).flat()];
      r = gather(records, { ...asked, title });
    }
    // PubMed's own links are checked by its editors; only Crossref's can sit on the wrong paper
    await Promise.all(r.notices.filter((n) => n.doi && n.sort !== 'retraction' && !/PubMed/.test(n.via)).map(async (n) => {
      const m = await getJson('Crossref', `https://api.crossref.org/works/${encodeURIComponent(n.doi)}`, { timeoutMs: 5000, attempts: 1 }).catch(() => null);
      n.title = text(m?.message?.title?.[0]) || null;
      n.other = Boolean(n.title && misfiled(n.title, r.papers[0].title));
    }));
    const gone = r.notices.find((n) => n.sort === 'retraction' && n.doi && !r.papers.some((p) => p.doi === n.doi));
    if (gone) gone.why = await reasonIn(gone.doi).catch(() => null);
    return { ...r, failed: [...new Set(failed)] };
  });
}

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Who wrote the paper, where and when, from the fullest of its records. */
export function metadata(paper, papers = [paper]) {
  const own = [paper, ...papers.filter((p) => p !== paper && ((p.doi && p.doi === paper.doi) || (p.pmid && p.pmid === paper.pmid)))];
  const full = own.find((p) => p.via === 'Crossref' && p.authors?.length) ?? own.find((p) => p.authors?.length);
  const pick = (k) => own.map((p) => p[k]).find(Boolean) ?? null;
  return { authors: full?.authors ?? [], place: pick('place'), date: pick('date'), publisher: pick('publisher'), journal: pick('journal'), year: pick('year') };
}
export const names = (a, max = 15) => (a.length > max ? `${a.slice(0, max).join(', ')} and ${a.length - max} more` : a.join(', '));

const inWords = (d) => { const [y, m, x] = String(d ?? '').split('-').map(Number); return y ? [x, MONTH[m - 1], y].filter(Boolean).join(' ') : null; };
const NAME = { retraction: 'RETRACTED', 'expression of concern': 'under an expression of concern', correction: 'CORRECTED' };

/** The answer in words, or null when no record of the paper was found. */
export function sayStatus({ papers, notices, failed, records }) {
  if (!papers.length) return null;
  const real = notices.filter((n) => !n.other);
  const main = ['retraction', 'expression of concern', 'correction'].find((s) => real.some((n) => n.sort === s));
  const paper = papers.find((p) => p.flagged) ?? papers.find((p) => real.some((n) => n.on.doi === p.doi)) ?? papers[0];
  const title = plainTitle(paper.title);
  const where = [paper.journal, paper.year].filter(Boolean).join(', ');
  const tell = (n) => `${n.sort[0].toUpperCase()}${n.sort.slice(1)}${n.doi && n.doi !== paper.doi ? ` notice DOI ${n.doi}` : n.doi ? ' (tied to the paper\'s own DOI, no separate notice DOI)' : ''}${n.date ? `, dated ${inWords(n.date)}` : ''}${n.where ? ` (${n.where.replace(/[.\s]+$/, '')})` : ''}, recorded by ${n.via}.`;
  const missing = failed.length ? ` ${failed.join(' and ')} could not be read, so a notice listed only there would be missing.` : '';
  const out = [main
    ? `${NAME[main]}: "${title}" (${where}) ${main === 'retraction' ? 'has been retracted' : main === 'correction' ? 'has a published correction and is not retracted' : 'carries an expression of concern and is not retracted'}, according to the notices tied to its record${paper.doi ? ` (DOI ${paper.doi}${paper.pmid ? `, PMID ${paper.pmid}` : ''})` : ''}.`
    : `UNCHANGED as far as recorded: no retraction, correction or expression of concern is tied to "${title}" (${where}${paper.doi ? `, DOI ${paper.doi}` : ''}${paper.pmid ? `, PMID ${paper.pmid}` : ''}) in ${['PubMed', 'Crossref'].filter((x) => !failed.includes(x)).join(' or ')}.${papers.length === 1 && paper.via === 'Crossref' && !paper.pmid && !failed.includes('PubMed') ? ' PubMed holds no record of it.' : ''}`];
  const m = metadata(paper, records ?? papers);
  const date = String(m.date ?? '').split('-').length === 3 ? inWords(m.date) : null;
  if (m.authors.length) out.push(`Publication record: ${m.authors.length === 1 ? 'author' : `${m.authors.length} authors`}: ${names(m.authors)}. Venue: ${[m.journal, m.place].filter(Boolean).join(' ') || 'not stated'}. ${date ? `Published ${date}` : `Published in ${m.year ?? 'a year not stated'}`}${m.publisher ? ` by ${m.publisher}` : ''}.`);
  if (real.length) out.push([...real].sort((a, b) => Number(b.sort === main) - Number(a.sort === main)).map(tell).join(' '));
  const why = real.find((n) => n.why)?.why;
  if (why) out.push(`The retraction notice gives as grounds: "${clip(why, 520)}"`);
  if (main === 'retraction') out.push('For a review, it should be excluded or reported as retracted, not counted as evidence.');
  for (const n of notices.filter((x) => x.other)) out.push(`Crossref also ties a ${n.sort} (DOI ${n.doi}) to it, but that notice is titled "${clip(n.title, 170)}", so it appears to concern a different paper.`);
  const twins = papers.filter((p) => p !== paper && p.doi !== paper.doi && !p.flagged);
  if (main === 'retraction' && twins.length) out.push(`The same title also has a second record without the flag (${twins.map((p) => [p.doi && `DOI ${p.doi}`, p.pmid && `PMID ${p.pmid}`].filter(Boolean).join(', ')).join('; ')}); an index that holds only that one will not show the retraction.`);
  out.push(`Read live from ${['PubMed', 'Crossref'].filter((x) => !failed.includes(x)).join(' and ')} on ${new Date().toISOString().slice(0, 10)}.${missing}`);
  return { status: main ?? 'unchanged', paper, title, meta: m, notices: real, text: out.join('\n\n') };
}

export async function answerStatus(asked) {
  const s = sayStatus(await readStatus(asked));
  if (!s) return null;
  const urls = [s.paper.url, ...s.notices.map((n) => n.doi && `https://doi.org/${n.doi}`), s.paper.pmid && `https://pubmed.ncbi.nlm.nih.gov/${s.paper.pmid}/`].filter(Boolean);
  const sources = [...new Set(urls)];
  return {
    answer: s.text, source_count: sources.length, sources, brief: clip(`Status: ${s.status}${s.notices[0]?.date ? ` (${s.notices.find((n) => n.sort === s.status)?.date ?? ''})` : ''}: ${s.title}`, 80),
    paper_titles: [s.title], dois: [s.paper.doi ?? ''], total_matches: 1,
    papers: [{ title: s.title, authors: s.meta.authors, year: s.paper.year, venue: s.paper.journal, doi: s.paper.doi, pmid: s.paper.pmid ?? null, cited_by: null, open_access: null, url: s.paper.url, status: s.status }],
  };
}
