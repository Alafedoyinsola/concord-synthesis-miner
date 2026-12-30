// Finds published studies. PubMed and Europe PMC (which adds PMC and preprints) first; OpenAlex and
// Crossref for subjects they cover thinly. Every record keeps its abstract, because only text read here is cited.
import { cached, getJson, getText } from '../http.js';

const clean = (s) => String(s ?? '').replace(/\b(tons?|tonnes?|Mt|Gt) of \[Formula: see text\]/g, '$1 of CO2').replace(/\[Formula: see text\]/g, '').replace(/(×|\bx)\s*10\s*(?:<sup>|&lt;sup&gt;)?\s*[-−–]\s*(\d+)/g, '$1 10^-$2').replace(/&lt;(\/?(?:sub|sup|i|b|em|h4)\b[^&]*)&gt;/gi, '<$1>').replace(/((?:×|\bx)\s*10)\s*<sup>\s*(\d+)\s*<\/sup>/g, '$1^$2').replace(/([a-z]{4,}|[a-z]\))<sup>\s*\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\s*<\/sup>(?=[\s.,;:)]|$)/g, '$1').replace(/<h4>(.*?)<\/h4>/gi, ' $1: ').replace(/<\/?(?:sub|sup|i|b|em)>/gi, '').replace(/<\/?[a-z][^>]*>/gi, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const kindOf = (types, title) => {
  const t = `${types.join(' ')} ${title}`.toLowerCase();
  if (/retract/.test(types.join(' ').toLowerCase()) || /^\s*(?:retracted|withdrawn)\b/i.test(title)) return 'retracted';
  if (/\bprotocol\b/i.test(title)) return 'protocol';
  if (/meta-analysis|meta-analytic|systematic[- ]review/.test(t)) return 'systematic review or meta-analysis';
  if (/randomi[sz]ed controlled trial|randomi[sz]ed.{0,30}trial/.test(t)) return 'randomised trial';
  if (/preprint|posted-content/.test(t)) return 'preprint';
  if (/\breview\b/.test(t)) return 'review';
  return 'study';
};

/** Records matching `query`, most relevant first, or most cited first. */
export async function europePmc(query, size = 15, { cited = false, attempts = 1, timeoutMs = 6000 } = {}) {
  return cached(`epmc|${size}|${cited}|${query}`, 6 * 3600_000, async () => {
    const r = await getJson('Europe PMC', `https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize=${size}${cited ? '&sort=CITED%20desc' : ''}&query=${encodeURIComponent(query)}`, { timeoutMs, attempts });
    return (r.resultList?.result ?? []).filter((a) => a.abstractText && a.title).map((a) => ({
      title: clean(a.title).replace(/\.$/, ''), year: Number(a.pubYear) || null, cites: a.citedByCount ?? 0, abstract: clean(a.abstractText),
      kind: kindOf(a.pubTypeList?.pubType ?? [], a.title), doi: a.doi?.toLowerCase() ?? null, via: 'Europe PMC',
      journal: a.journalInfo?.journal?.title ?? a.bookOrReportDetails?.publisher ?? null,
      url: a.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${a.pmid}/` : a.doi ? `https://doi.org/${a.doi}` : `https://europepmc.org/article/${a.source}/${a.id}`,
    }));
  });
}

const unInvert = (ix) => { const out = []; for (const [w, ps] of Object.entries(ix ?? {})) for (const p of ps) out[p] = w; return out.filter(Boolean).join(' '); };

// OpenAlex gives keyless callers only a small budget shared by everyone on the same IP address;
// a free key (env OPENALEX_API_KEY) gets this service its own.
const OPENALEX_KEY = process.env.OPENALEX_API_KEY?.trim() || null;

export async function openAlex(terms, from = null, { cited = false, titled = null, reviews = false } = {}) {
  return cached(`oa|${from}|${cited}|${reviews}|${titled ?? ''}|${terms.join(' ')}`, 24 * 3600_000, async () => {
    const r = await getJson('OpenAlex', `https://api.openalex.org/works?per-page=20&filter=has_abstract:true,is_retracted:false${titled ? `,title.search:${encodeURIComponent(titled.map((t) => `"${t.replace(/[",|:]/g, ' ')}"`).join(' OR '))}` : ''}${reviews ? `,title.search:${encodeURIComponent('"meta-analysis" OR "meta-analytic" OR "systematic review"')}` : ''}${from ? `,from_publication_date:${from}-01-01` : ''}&select=id,doi,title,publication_year,type,cited_by_count,abstract_inverted_index,primary_location${cited ? '&sort=cited_by_count:desc' : ''}&search=${encodeURIComponent(terms.join(' '))}${OPENALEX_KEY ? `&api_key=${encodeURIComponent(OPENALEX_KEY)}` : ''}`, { timeoutMs: 6000, attempts: 1 });
    return (r.results ?? []).filter((a) => a.title).map((a) => ({
      title: clean(a.title), year: a.publication_year ?? null, cites: a.cited_by_count ?? 0, abstract: clean(unInvert(a.abstract_inverted_index)),
      kind: kindOf([a.type ?? ''], a.title), doi: a.doi?.replace('https://doi.org/', '').toLowerCase() ?? null, via: 'OpenAlex', journal: clean(a.primary_location?.source?.display_name) || null, repository: a.primary_location?.source?.type === 'repository', url: a.doi ?? a.id,
    }));
  });
}

/** OpenAlex's records for a list of DOIs, open access and abstract included. */
export async function openAlexByDoi(dois) {
  if (!dois.length) return [];
  return cached(`oaw|${dois.join('|')}`, 12 * 3600_000, async () => {
    const r = await getJson('OpenAlex', `https://api.openalex.org/works?per-page=50&select=doi,title,publication_year,cited_by_count,open_access,abstract_inverted_index,primary_location&filter=doi:${dois.map(encodeURIComponent).join('|')}${OPENALEX_KEY ? `&api_key=${encodeURIComponent(OPENALEX_KEY)}` : ''}`, { timeoutMs: 6000, attempts: 2 });
    return (r.results ?? []).filter((a) => a.doi).map((a) => ({ doi: a.doi.replace('https://doi.org/', '').toLowerCase(), title: clean(a.title), year: a.publication_year ?? null, cites: a.cited_by_count ?? null, oa: a.open_access?.is_oa ?? null, abstract: clean(unInvert(a.abstract_inverted_index)), journal: clean(a.primary_location?.source?.display_name) || null }));
  });
}

/** Venue and citation count by DOI, for papers whose own database does not give them. */
export async function publicationDetails(dois) {
  if (!dois.length) return new Map();
  return cached(`oad|${dois.join('|')}`, 24 * 3600_000, async () => {
    const r = await getJson('OpenAlex', `https://api.openalex.org/works?per-page=50&select=doi,cited_by_count,primary_location&filter=doi:${dois.map(encodeURIComponent).join('|')}${OPENALEX_KEY ? `&api_key=${encodeURIComponent(OPENALEX_KEY)}` : ''}`, { timeoutMs: 5000, attempts: 1 });
    return new Map((r.results ?? []).filter((a) => a.doi).map((a) => [a.doi.replace('https://doi.org/', '').toLowerCase(), { cites: a.cited_by_count ?? null, journal: clean(a.primary_location?.source?.display_name) || null }]));
  });
}

export async function crossref(terms, from = null) {
  return cached(`cr|${from}|${terms.join(' ')}`, 24 * 3600_000, async () => {
    const r = await getJson('Crossref', `https://api.crossref.org/works?rows=20&filter=has-abstract:true${from ? `,from-pub-date:${from}` : ''}&select=DOI,title,abstract,author,published,is-referenced-by-count,type,container-title&query=${encodeURIComponent(terms.join(' '))}`, { timeoutMs: 6000, gapMs: 1050 });
    return (r.message?.items ?? []).filter((a) => a.title?.[0]).map((a) => ({
      title: clean(a.title[0]), year: a.published?.['date-parts']?.[0]?.[0] ?? null, cites: a['is-referenced-by-count'] ?? 0, abstract: clean(a.abstract).replace(/^abstract:?\s*/i, ''),
      kind: kindOf([a.type ?? ''], a.title[0]), doi: a.DOI?.toLowerCase() ?? null, via: 'Crossref', journal: a['container-title']?.[0] ?? null, url: `https://doi.org/${a.DOI}`,
      authors: (a.author ?? []).map((x) => clean([x.given, x.family ?? x.name].filter(Boolean).join(' '))).filter(Boolean),
    }));
  });
}

/**
 * NIST documents named in texts ("FIPS 203, 204, and 205", "SP 800-208", "NIST IR 8547"), the most
 * often named first, as [series, number].
 */
export function nistIds(texts, { max = 4, min = 1 } = {}) {
  const n = new Map();
  for (const t of texts) {
    const here = new Set();
    for (const m of String(t).matchAll(/\bFIPS(?:\s+PUBS?)?[\s-]*(\d{3}(?:-\d)?(?:\s*(?:,|\/|and|&|,\s*and)\s*(?:FIPS[\s-]*)?\d{3}(?:-\d)?(?!\d))*)/gi)) for (const x of m[1].match(/\d{3}(?:-\d)?/g)) here.add(`FIPS ${x}`);
    for (const m of String(t).matchAll(/\bSP[\s-]*(800-\d{1,3}[A-Z]?)\b/g)) here.add(`SP ${m[1]}`);
    for (const m of String(t).matchAll(/\b(?:NIST\s*)?IR[\s-]*(8\d{3})\b/g)) here.add(`IR ${m[1]}`);
    for (const x of here) n.set(x, (n.get(x) ?? 0) + 1);
  }
  return [...n].filter(([, k]) => k >= min).sort((a, b) => b[1] - a[1]).slice(0, max).map(([x]) => x.split(' '));
}

const MONTH = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** A NIST document's own publication record (title, date, abstract), or null when there is none. */
export async function nistDocument([series, number]) {
  return cached(`nist|${series}|${number}`, 7 * 24 * 3600_000, async () => {
    const r = await getJson('Crossref', `https://api.crossref.org/works/10.6028/NIST.${series}.${number}`, { timeoutMs: 6000, attempts: 2, gapMs: 600 }).catch((e) => { if (/HTTP 404/.test(e.message)) return null; throw e; });
    const m = r?.message;
    if (!m?.title?.[0]) return null;
    const [y, mo, d] = m.published?.['date-parts']?.[0] ?? [];
    const on = [d, MONTH[mo ?? 0], y].filter(Boolean).join(' ');
    const name = `${series === 'IR' ? 'NIST IR' : series === 'SP' ? 'NIST SP' : 'FIPS'} ${number}`;
    return {
      title: `${name}: ${clean(m.title[0])}`, year: y ?? null, cites: m['is-referenced-by-count'] ?? 0, doi: m.DOI.toLowerCase(), via: 'Crossref', journal: 'NIST',
      kind: 'official standard', abstract: `${clean(m.abstract)} ${name} was published by NIST${on ? ` ${d ? 'on' : 'in'} ${on}` : ''}.`.trim(), url: `https://doi.org/${m.DOI}`,
    };
  });
}

const EU = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const decode = (x) => String(x ?? '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&quot;/g, '"').replace(/&apos;/g, "'");
const tag = (x, name) => x.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? '';

export function parsePubMed(xml) {
  return xml.split(/<PubmedArticle>/).slice(1).map((whole) => {
    const x = whole.split('<PubmedData>')[0]; // what follows holds the reference list, with other papers' ids
    const pmid = clean(tag(x, 'PMID'));
    const title = clean(decode(tag(x, 'ArticleTitle'))).replace(/\.$/, '');
    const parts = [...tag(x, 'Abstract').matchAll(/<AbstractText\b([^>]*)>([\s\S]*?)<\/AbstractText>/g)]
      .map((m) => { const label = m[1].match(/\bLabel="([^"]*)"/)?.[1]; return `${label ? `${label}: ` : ''}${clean(decode(m[2]))}`; });
    const types = [...x.matchAll(/<PublicationType\b[^>]*>([^<]*)</g)].map((m) => m[1]);
    const date = tag(x, 'PubDate');
    return {
      title, year: Number(tag(date, 'Year') || tag(date, 'MedlineDate').slice(0, 4)) || null, cites: 0, abstract: parts.join(' '), kind: kindOf(types, title),
      doi: x.match(/<ELocationID\b[^>]*EIdType="doi"[^>]*>([^<]*)</)?.[1]?.toLowerCase() ?? null, via: 'PubMed', journal: clean(decode(tag(tag(x, 'Journal'), 'Title'))) || null, types, pmid,
      authors: [...tag(x, 'AuthorList').matchAll(/<Author\b[^>]*>([\s\S]*?)<\/Author>/g)].map((m) => clean(decode([tag(m[1], 'ForeName'), tag(m[1], 'LastName')].filter(Boolean).join(' ') || tag(m[1], 'CollectiveName')))).filter(Boolean),
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    };
  }).filter((p) => p.title && p.abstract);
}

/** Runs the searches side by side, then reads every record found in one request (NCBI allows 3 a second). */
export async function pubMed(queries, size = 14) {
  return cached(`pm|${size}|${queries.join('|')}`, 6 * 3600_000, async () => {
    const opts = { timeoutMs: 6000, gapMs: 420, retry400: true, attempts: 3, slowOnce: true };
    const found = await Promise.all(queries.map((q) => getJson('PubMed', `${EU}/esearch.fcgi?db=pubmed&retmode=json&sort=relevance&tool=concord-synthesis&retmax=${size}&term=${encodeURIComponent(q)}`, opts)));
    const ids = [...new Set(found.flatMap((r) => r.esearchresult?.idlist ?? []))];
    return ids.length ? parsePubMed(await getText('PubMed', `${EU}/efetch.fcgi?db=pubmed&retmode=xml&tool=concord-synthesis&id=${ids.join(',')}`, opts)) : [];
  });
}

/** arXiv preprints (physics, engineering, computing): every entry carries its abstract. */
export function parseArxiv(xml) {
  return xml.split('<entry>').slice(1).map((e) => {
    const t = (name) => e.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? '';
    const id = clean(t('id'));
    const doi = clean(t('arxiv:doi')).toLowerCase() || null;
    return {
      title: clean(t('title')), year: Number(t('published').slice(0, 4)) || null, cites: 0, abstract: clean(t('summary')),
      kind: 'preprint', doi, via: 'arXiv', journal: clean(t('arxiv:journal_ref')) || null, authors: [...e.matchAll(/<name>([^<]*)<\/name>/g)].map((m) => clean(m[1])), arxiv: id.match(/(\d{4}\.\d{4,5})/)?.[1] ?? null, url: doi ? `https://doi.org/${doi}` : id,
    };
  }).filter((p) => p.title && p.abstract);
}

export async function arxiv(terms) {
  const q = (join) => terms.slice(0, 4).map((x) => `all:${/\s/.test(x) ? `%22${encodeURIComponent(x)}%22` : encodeURIComponent(x)}`).join(join);
  return cached(`ax|${terms.join(' ')}`, 24 * 3600_000, async () => {
    const get = async (query) => parseArxiv(await getText('arXiv', `https://export.arxiv.org/api/query?max_results=20&sortBy=relevance&search_query=${query}`, { timeoutMs: 7000, attempts: 1, gapMs: 3000 }));
    const all = await get(q('+AND+'));
    return all.length >= 5 ? all : all.concat(await get(q('+OR+')));
  });
}
