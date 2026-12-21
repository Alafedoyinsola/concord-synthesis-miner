// Finds published studies. Europe PMC (PubMed, PMC and preprints) first; OpenAlex, then Crossref, for
// subjects it covers thinly. Every record keeps its abstract, because only text read here is cited.
import { cached, getJson } from '../http.js';

const clean = (s) => String(s ?? '').replace(/&lt;(\/?(?:sub|sup|i|b|em|h4)\b[^&]*)&gt;/gi, '<$1>').replace(/<h4>(.*?)<\/h4>/gi, ' $1: ').replace(/<\/?(?:sub|sup|i|b|em)>/gi, '').replace(/<\/?[a-z][^>]*>/gi, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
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

export async function europePmc(query, size = 15) {
  return cached(`epmc|${size}|${query}`, 6 * 3600_000, async () => {
    const r = await getJson('Europe PMC', `https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize=${size}&query=${encodeURIComponent(query)}`, { timeoutMs: 12000 });
    return (r.resultList?.result ?? []).filter((a) => a.abstractText && a.title).map((a) => ({
      title: clean(a.title).replace(/\.$/, ''), year: Number(a.pubYear) || null, cites: a.citedByCount ?? 0, abstract: clean(a.abstractText),
      kind: kindOf(a.pubTypeList?.pubType ?? [], a.title), doi: a.doi?.toLowerCase() ?? null, via: 'Europe PMC',
      journal: a.journalInfo?.journal?.title ?? a.bookOrReportDetails?.publisher ?? null,
      url: a.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${a.pmid}/` : a.doi ? `https://doi.org/${a.doi}` : `https://europepmc.org/article/${a.source}/${a.id}`,
    }));
  });
}

const unInvert = (ix) => { const out = []; for (const [w, ps] of Object.entries(ix ?? {})) for (const p of ps) out[p] = w; return out.filter(Boolean).join(' '); };

export async function openAlex(terms) {
  return cached(`oa|${terms.join(' ')}`, 24 * 3600_000, async () => {
    const r = await getJson('OpenAlex', `https://api.openalex.org/works?per-page=20&filter=has_abstract:true,is_retracted:false&select=id,doi,title,publication_year,type,cited_by_count,abstract_inverted_index&search=${encodeURIComponent(terms.join(' '))}`, { timeoutMs: 12000 });
    return (r.results ?? []).filter((a) => a.title).map((a) => ({
      title: clean(a.title), year: a.publication_year ?? null, cites: a.cited_by_count ?? 0, abstract: clean(unInvert(a.abstract_inverted_index)),
      kind: kindOf([a.type ?? ''], a.title), doi: a.doi?.replace('https://doi.org/', '').toLowerCase() ?? null, via: 'OpenAlex', journal: null, url: a.doi ?? a.id,
    }));
  });
}

export async function crossref(terms) {
  return cached(`cr|${terms.join(' ')}`, 24 * 3600_000, async () => {
    const r = await getJson('Crossref', `https://api.crossref.org/works?rows=20&filter=has-abstract:true&select=DOI,title,abstract,published,is-referenced-by-count,type,container-title&query=${encodeURIComponent(terms.join(' '))}`, { timeoutMs: 12000 });
    return (r.message?.items ?? []).filter((a) => a.title?.[0]).map((a) => ({
      title: clean(a.title[0]), year: a.published?.['date-parts']?.[0]?.[0] ?? null, cites: a['is-referenced-by-count'] ?? 0, abstract: clean(a.abstract).replace(/^abstract:?\s*/i, ''),
      kind: kindOf([a.type ?? ''], a.title[0]), doi: a.DOI?.toLowerCase() ?? null, via: 'Crossref', journal: a['container-title']?.[0] ?? null, url: `https://doi.org/${a.DOI}`,
    }));
  });
}
