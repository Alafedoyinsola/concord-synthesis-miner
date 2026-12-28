// "Give the Europe PMC record for DOI X: title, journal, PMID, open-access flag, citation count."
// Databases disagree (citation counts most of all), so a request that names one is answered from that
// one, and anything it does not hold is filled from another only with that said.
import { cached, clip, getJson } from '../http.js';

const text = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const KEY = process.env.OPENALEX_API_KEY?.trim() || null;
const NAMES = [['Europe PMC', /\beurope\s?pmc\b|\bepmc\b/i], ['Crossref', /\bcrossref\b/i], ['OpenAlex', /\bopen\s?alex\b/i], ['PubMed', /\bpubmed\b(?!\s*(?:id\b|identifier))|\bmedline\b/i]];
const FIELDS = {
  title: /\btitles?\b/i, authors: /\bauthors?\b|\bwho wrote\b/i, journal: /\bjournal\b|\bvenue\b|\bpublished in\b/i, year: /\byear\b/i, date: /\b(?:publication|published|print|online|issue) dates?\b|\bdate of publication\b/i,
  volume: /\bvolume\b/i, issue: /\bissue\b(?! date)/i, pages: /\bpages?\b|\bpagination\b/i, doi: /\bDOI\b(?!\s*:?\s*10\.)/i, pmid: /\bPMIDs?\b(?!\s*:?\s*\d)|\bpubmed id/i, pmcid: /\bPMC\s?IDs?\b/i,
  open: /\bopen[- ]access\b|\bOA\b/i, cites: /\bcit(?:ation|ed)[- ]?(?:by )?(?:counts?|numbers?|totals?)\b|\bcitations\b|\btimes cited\b|\bcited[- ]by\b|\bhow (?:many|often)\b[^.?]{0,40}\bcit/i, types: /\b(?:publication|article|record|work) types?\b/i,
  publisher: /\bpublisher\b/i, issn: /\bISSN\b/i, abstract: /\babstract\b/i, license: /\blicen[cs]e\b/i,
};
const LABEL = { title: 'Title', authors: 'Authors', journal: 'Journal', year: 'Publication year', date: 'Publication date', volume: 'Volume', issue: 'Issue', pages: 'Pages', doi: 'DOI', pmid: 'PMID', pmcid: 'PMCID', open: 'Open access', cites: 'Citation count', types: 'Publication type', publisher: 'Publisher', issn: 'ISSN', abstract: 'Abstract', license: 'Licence' };

/** The database, paper and fields a request for one record names, or null when it is another request. */
export function recordAsked(question, { doi = null, pmid = null } = {}) {
  const db = NAMES.filter(([, re]) => re.test(question)).map(([n]) => n);
  const pmcid = question.match(/\bPMC\d{4,9}\b/i)?.[0].toUpperCase() ?? null;
  if (!db.length || !(doi || pmid || pmcid)) return null;
  // papers that cite it, or its notices, are not its own record
  if (/\b(?:papers?|articles?|works?|studies|publications)\s+(?:that\s+|which\s+)?(?:cit(?:e|es|ing)|related|similar)\b|\b(?:similar|related) (?:papers?|articles?|works?|studies)\b|\breference list\b|\bnotices?\b/i.test(question)) return null;
  const plain = doi ? question.replace(doi, ' 10.x ') : question;
  const fields = Object.keys(FIELDS).filter((f) => FIELDS[f].test(plain));
  if (!fields.length && !/\b(?:metadata|record|entry|details|bibliographic)\b/i.test(question)) return null;
  const asOf = plain.match(/\b(?:as of|as at)\s+((?:19|20)\d\d-\d\d-\d\d)\b/i)?.[1] ?? null;
  return { db: db.slice(0, 2), doi, pmid, pmcid, fields: fields.length ? fields : ['title', 'authors', 'journal', 'year', 'doi', 'pmid', 'open', 'cites'], asOf };
}

const ymd = (d) => (d?.['date-parts']?.[0] ?? []).filter(Boolean).map((n) => String(n).padStart(2, '0')).join('-') || null;
export const fromEuropePmc = (a) => ({
  title: text(a.title).replace(/\.$/, ''), authors: (a.authorList?.author ?? []).map((x) => text(x.fullName ?? x.collectiveName)).filter(Boolean), journal: text(a.journalInfo?.journal?.title) || null,
  year: a.pubYear ?? null, date: a.firstPublicationDate ? `${a.firstPublicationDate} (first published)${a.journalInfo?.dateOfPublication ? `; issue dated ${a.journalInfo.dateOfPublication}` : ''}` : null,
  volume: a.journalInfo?.volume ?? null, issue: a.journalInfo?.issue ?? null, pages: a.pageInfo ?? null, doi: a.doi?.toLowerCase() ?? null, pmid: a.pmid ?? null, pmcid: a.pmcid ?? null,
  open: a.isOpenAccess === 'Y' ? 'Yes (flag Y)' : a.isOpenAccess === 'N' ? 'No (flag N)' : null, isOpen: a.isOpenAccess ? a.isOpenAccess === 'Y' : null, cites: a.citedByCount ?? null,
  types: (a.pubTypeList?.pubType ?? []).join(', ') || null, issn: [a.journalInfo?.journal?.issn, a.journalInfo?.journal?.essn].filter(Boolean).join(', ') || null, abstract: text(a.abstractText) || null, license: a.license ?? null,
  url: `https://europepmc.org/article/${a.source}/${a.id}`,
});
export const fromCrossref = (m) => ({
  title: text(m.title?.[0]), authors: (m.author ?? []).map((x) => text([x.given, x.family ?? x.name].filter(Boolean).join(' '))).filter(Boolean), journal: text(m['container-title']?.[0]) || null,
  year: (m.published ?? m.issued)?.['date-parts']?.[0]?.[0] ?? null, date: ymd(m.published ?? m.issued), volume: m.volume ?? null, issue: m.issue ?? null, pages: m.page ?? m['article-number'] ?? null, doi: m.DOI?.toLowerCase() ?? null,
  cites: m['is-referenced-by-count'] ?? null, types: m.type ?? null, publisher: m.publisher ?? null, issn: (m.ISSN ?? []).join(', ') || null, abstract: text(m.abstract) || null, license: m.license?.[0]?.URL ?? null, url: `https://doi.org/${m.DOI?.toLowerCase()}`,
});
const fromOpenAlex = (a) => {
  const words = []; for (const [w, ps] of Object.entries(a.abstract_inverted_index ?? {})) for (const p of ps) words[p] = w;
  const src = a.primary_location?.source;
  return {
    title: text(a.title), authors: (a.authorships ?? []).map((x) => text(x.author?.display_name)).filter(Boolean), journal: text(src?.display_name) || null, year: a.publication_year ?? null, date: a.publication_date ?? null,
    volume: a.biblio?.volume ?? null, issue: a.biblio?.issue ?? null, pages: a.biblio?.first_page ? [a.biblio.first_page, a.biblio.last_page].filter(Boolean).join('-') : null,
    doi: a.doi?.replace(/^https?:\/\/doi\.org\//i, '').toLowerCase() ?? null, pmid: a.ids?.pmid?.match(/\d+$/)?.[0] ?? null, pmcid: null, isOpen: a.open_access?.is_oa ?? null,
    open: a.open_access ? `${a.open_access.is_oa ? 'Yes' : 'No'} (is_oa ${a.open_access.is_oa}${a.open_access.oa_status ? `, status ${a.open_access.oa_status}` : ''})` : null, cites: a.cited_by_count ?? null, types: a.type ?? null,
    publisher: text(src?.host_organization_name) || null, issn: (src?.issn ?? []).join(', ') || null, abstract: text(words.filter(Boolean).join(' ')) || null, license: a.primary_location?.license ?? null, url: a.id,
  };
};
const fromPubMed = (a) => {
  const id = (t) => a.articleids?.find((x) => x.idtype === t)?.value ?? null;
  return { title: text(a.title).replace(/\.$/, ''), authors: (a.authors ?? []).map((x) => x.name), journal: text(a.fulljournalname || a.source), year: a.pubdate?.slice(0, 4) ?? null, date: a.pubdate ? `${a.pubdate}${a.epubdate ? ` (online ${a.epubdate})` : ''}` : null,
    volume: a.volume || null, issue: a.issue || null, pages: a.pages || null, doi: id('doi')?.toLowerCase() ?? null, pmid: a.uid, pmcid: id('pmc'), types: (a.pubtype ?? []).join(', ') || null, issn: [a.issn, a.essn].filter(Boolean).join(', ') || null, url: `https://pubmed.ncbi.nlm.nih.gov/${a.uid}/` };
};

const missing = (e) => { if (/HTTP 404/.test(e.message)) return null; throw e; };
const READ = {
  'Europe PMC': async ({ doi, pmid, pmcid }) => {
    const q = doi ? `DOI:"${doi}"` : pmid ? `EXT_ID:${pmid} AND SRC:MED` : `PMCID:${pmcid}`;
    const list = (await getJson('Europe PMC', `https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize=5&query=${encodeURIComponent(q)}`, { timeoutMs: 8000 })).resultList?.result ?? [];
    const a = (doi && list.find((x) => x.doi?.toLowerCase() === doi.toLowerCase() && x.source === 'MED')) || list.find((x) => !doi || x.doi?.toLowerCase() === doi.toLowerCase());
    return a ? fromEuropePmc(a) : null;
  },
  Crossref: async ({ doi }) => {
    if (!doi) return null;
    const m = (await getJson('Crossref', `https://api.crossref.org/works/${encodeURIComponent(doi)}`, { timeoutMs: 8000, gapMs: 250 }).catch(missing))?.message;
    return m ? fromCrossref(m) : null;
  },
  OpenAlex: async ({ doi, pmid }) => {
    if (!doi && !pmid) return null;
    const a = await getJson('OpenAlex', `https://api.openalex.org/works/${doi ? `doi:${encodeURIComponent(doi)}` : `pmid:${pmid}`}${KEY ? `?api_key=${encodeURIComponent(KEY)}` : ''}`, { timeoutMs: 9000 }).catch(missing);
    return a?.id ? fromOpenAlex(a) : null;
  },
  PubMed: async ({ doi, pmid, pmcid }) => {
    const E = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
    const id = pmid ?? (await getJson('PubMed', `${E}/esearch.fcgi?db=pubmed&retmode=json&term=${encodeURIComponent(doi ? `${doi}[aid]` : `${pmcid}[pmc]`)}`, { timeoutMs: 6000, gapMs: 420 })).esearchresult?.idlist?.[0];
    if (!id) return null;
    const a = (await getJson('PubMed', `${E}/esummary.fcgi?db=pubmed&retmode=json&id=${id}`, { timeoutMs: 6000, gapMs: 420 })).result?.[id];
    if (!a?.title) return null;
    const r = fromPubMed(a);
    return doi && r.doi && r.doi !== doi.toLowerCase() ? null : r;
  },
};
const read = (db, id) => cached(`rec|${db}|${id.doi ?? id.pmid ?? id.pmcid}`, 3600_000, () => READ[db](id));
const held = (v) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);
const show = (f, v) => (f === 'cites' ? Number(v).toLocaleString('en-US') : f === 'authors' ? v.slice(0, 30).join(', ') + (v.length > 30 ? ` and ${v.length - 30} more` : '') : f === 'abstract' ? `${clip(v, 420)}` : String(v));

/** The answer in words. `records` holds [database, record] pairs, those the request names first. */
export function sayRecord(asked, records, today = new Date().toISOString().slice(0, 10)) {
  const [db, main] = records[0];
  const used = new Set([db]);
  const order = ['title', ...asked.fields.filter((f) => f !== 'title')];
  const lines = order.map((f) => {
    if (held(main[f])) {
      const also = f === 'cites' ? records.slice(1).filter(([d, r]) => asked.db.includes(d) && held(r.cites)) : [];
      also.forEach(([d]) => used.add(d));
      return `${LABEL[f]}: ${show(f, main[f])}${f === 'cites' ? ` (${db})` : ''}${also.map(([d, r]) => `; ${show(f, r.cites)} (${d})`).join('')}`;
    }
    const other = records.slice(1).find(([, r]) => held(r[f]));
    if (!other) return `${LABEL[f]}: not given in the ${db} record`;
    used.add(other[0]);
    return `${LABEL[f]}: ${show(f, other[1][f])} (from ${other[0]}; the ${db} record does not give it)`;
  });
  const old = asked.asOf && asked.asOf !== today;
  const note = [`Read live from ${[...used].join(' and ')} on ${today}.`,
    old && `${db} serves only its current record, not the one of ${asked.asOf}${asked.fields.includes('cites') ? ', so the citation count may have moved slightly since then; the other fields rarely change' : ''}.`,
    asked.fields.includes('cites') && 'Citation counts differ between databases, because each counts only the citing papers it holds.'].filter(Boolean).join(' ');
  return { text: `${db} record for ${asked.doi ? `DOI ${asked.doi}` : asked.pmid ? `PMID ${asked.pmid}` : asked.pmcid}:\n\n${lines.map((l) => `- ${l}`).join('\n')}\n\nSource: ${main.url}\n${note}`, used: [...used] };
}

/** Null when no named database could give the record: the ordinary search then answers. */
export async function answerRecord(asked) {
  // Europe PMC fills PMID and open access where the named one has neither
  const dbs = [...new Set([...asked.db, 'Europe PMC', ...(asked.db.includes('PubMed') ? [] : ['PubMed'])])];
  const need = (r) => !r || asked.fields.some((f) => !held(r[f]));
  const got = await Promise.all(asked.db.map((d) => read(d, asked).catch((e) => { console.error(`record: ${d} failed:`, e.message); return null; })));
  let records = asked.db.map((d, i) => [d, got[i]]).filter(([, r]) => r);
  if (!records.length) return null;
  if (need(records[0][1])) {
    const rest = dbs.filter((d) => !asked.db.includes(d));
    // the first record's own ids let the others be asked
    const id = { doi: asked.doi ?? records[0][1].doi, pmid: asked.pmid ?? records[0][1].pmid, pmcid: asked.pmcid };
    const more = await Promise.all(rest.map((d) => read(d, id).catch(() => null)));
    records = [...records, ...rest.map((d, i) => [d, more[i]]).filter(([, r]) => r)];
  }
  const { text: answer, used } = sayRecord(asked, records);
  const [db, m] = records[0];
  const any = (f) => records.find(([, r]) => held(r[f]))?.[1][f] ?? null;
  const doi = m.doi ?? asked.doi, url = doi ? `https://doi.org/${doi}` : m.url;
  const sources = [...new Set([m.url, url, ...records.filter(([d]) => used.includes(d)).map(([, r]) => r.url)])];
  return {
    answer, source_count: sources.length, sources, brief: clip(`${db}: "${m.title}" (${m.year ?? 'no year'})`, 80), paper_titles: [m.title], dois: [doi ?? ''], total_matches: 1,
    papers: [{ title: m.title, authors: m.authors ?? [], year: Number(m.year) || null, venue: m.journal ?? null, doi, pmid: any('pmid'), cited_by: any('cites'), open_access: any('isOpen'), url }],
  };
}
