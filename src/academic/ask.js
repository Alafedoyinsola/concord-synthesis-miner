// Reads a request for papers ("Find 5 recent peer-reviewed papers on X since 2022, most cited first")
// into its topic and its limits. The topic is what is searched; every limit is checked on each result.
import { words, stem } from '../question.js';

const NUMBER = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };
const N = `(\\d{1,2}|${Object.keys(NUMBER).join('|')})`;
const num = (s) => Number(s) || NUMBER[String(s).toLowerCase()] || null;
const PAPER = '(?:papers?|articles?|stud(?:y|ies)|publications?|preprints?|reviews?|meta-?\\s?analys[ei]s|trials?|works?|literature|research|references|sources|citations)';
const YEAR = '((?:19|20)\\d\\d)';

export const doiIn = (q) => q.match(/\b10\.\d{4,9}\/[^\s"'<>]+/)?.[0].replace(/[).,;:?!\]]+$/, '').toLowerCase() ?? null;
export const pmidIn = (q) => q.match(/\bPMID:?\s*(\d{4,9})\b/i)?.[1] ?? q.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{4,9})/i)?.[1] ?? null;
export const arxivIn = (q) => q.match(/\barxiv(?:\.org\/(?:abs|pdf)\/|:|\s+(?:id\s+|preprint\s+)?)\s*(\d{4}\.\d{4,5})(?:v\d+)?/i)?.[1] ?? null;

// conferences, whose name and year say where a paper appeared and not what it is about
export const VENUE = '(?:EMNLP|ACL|NAACL|EACL|COLING|NeurIPS|NIPS|ICML|ICLR|CVPR|ICCV|ECCV|AAAI|IJCAI|KDD|SIGIR|SIGCOMM|SIGMOD|SIGGRAPH|VLDB|ICRA|IROS|INTERSPEECH|Interspeech|ICASSP|CoRL|AISTATS|WACV|MICCAI|CIKM|WSDM|RecSys|OSDI|SOSP|NSDI|NDSS|EuroSys|USENIX(?: (?:ATC|Security))?|PODC|STOC|FOCS|SODA|CRYPTO|EUROCRYPT|ASIACRYPT|PLDI|POPL|OOPSLA|ISCA|ASPLOS|HPCA|PODS|ICDE|ICSE|INFOCOM|UIST)';

/** The publication years asked for. */
export function years(asked, now = new Date().getFullYear()) {
  // a conference's year may not be the year the index holds, so it is no limit
  const q = asked.replace(new RegExp(`\\b${VENUE}\\s*'?${YEAR}\\b|\\b${YEAR}\\s+${VENUE}\\b`, 'g'), ' ');
  const ok = (y) => y >= 1800 && y <= now;
  let m = q.match(new RegExp(`\\b(?:between|from)\\s+${YEAR}\\s*(?:and|to|-|–|until|through)\\s*${YEAR}\\b`, 'i')) ?? q.match(new RegExp(`\\b${YEAR}\\s*[-–]\\s*${YEAR}\\b`));
  if (m && ok(+m[1]) && +m[2] >= +m[1]) return { from: +m[1], to: Math.min(+m[2], now) };
  m = q.match(new RegExp(`\\b(since|after|from|starting(?: in)?)\\s+(?:the\\s+year\\s+)?${YEAR}(?:\\s*(?:onwards?|or later|and later))?\\b`, 'i')) ?? q.match(new RegExp(`\\b()${YEAR}\\s+(?:onwards?|or later|and later)\\b`, 'i'));
  if (m && ok(+m[2])) return { from: +m[2] + (/after/i.test(m[1]) && +m[2] < now ? 1 : 0), to: null };
  m = q.match(new RegExp(`\\b${YEAR}\\s*\\+`)) ?? q.match(new RegExp(`(?:>=|≥)\\s*${YEAR}\\b`));
  if (m && ok(+m[1])) return { from: +m[1], to: null };
  m = q.match(new RegExp(`\\b(before|until|up to|prior to)\\s+${YEAR}\\b`, 'i'));
  if (m && ok(+m[2])) return { from: null, to: +m[2] - (/before|prior/i.test(m[1]) ? 1 : 0) };
  m = q.match(new RegExp(`\\b(?:last|past|previous|recent)\\s+${N}\\s+years?\\b`, 'i'));
  if (m) return { from: now - num(m[1]), to: null };
  if (/\b(?:last|past) (?:few|couple(?: of)?|several) years\b/i.test(q)) return { from: now - 3, to: null };
  if (/\b(?:last|past) decade\b/i.test(q)) return { from: now - 10, to: null };
  if (/\bthis year\b/i.test(q)) return { from: now, to: null };
  if (/\b(?:last|past) year\b/i.test(q)) return { from: now - 1, to: null };
  m = q.match(new RegExp(`\\b(?:in|published|from|year|of)\\s+${YEAR}\\b`, 'i')) ?? q.match(new RegExp(`\\b${YEAR}\\s+${PAPER}\\b`, 'i'));
  m ??= q.match(new RegExp(`\\b${YEAR}\\s+(?:${JOURNALS}|${ONE_WORD})\\s+(?:paper|article|study)\\b`));
  m ??= q.match(new RegExp(`\\ban?\\s+${YEAR}\\s+(?:[\\w-]+\\s+){1,3}(?:paper|article|study)\\b`, 'i'));
  if (m && ok(+m[1])) return { from: +m[1], to: +m[1] };
  return { from: null, to: null };
}

const NAME = "\\p{Lu}[\\p{L}'’.-]*(?:\\s+(?:(?:van|von|de|der|den|da|di|la|le|bin|al)\\s+)*\\p{Lu}[\\p{L}'’.-]*){0,3}";
/** The author named, when one is: "papers by Geoffrey Hinton", "authored by J. Doudna", "Doudna's papers". */
export function authorIn(asked) {
  const q = asked.replace(/^\p{Lu}(?=\p{Ll}+\s+(?:\p{Ll}+\s+)*by\b)/u, (c) => c.toLowerCase());
  const m = q.match(new RegExp(`\\b(?:${PAPER}|written|authored|co-?authored|published|work)\\s+(?:written\\s+|authored\\s+|published\\s+)?by\\s+(?:(?:dr|prof|professor|author)\\.?\\s+)?(${NAME})`, 'u'))
    ?? q.match(new RegExp(`\\b(?:has|have|did|does)\\s+(?:(?:dr|prof|professor)\\.?\\s+)?(${NAME})\\s+(?:publish|published|write|written|author|authored|co-?authored)\\b`, 'u'))
    ?? q.match(new RegExp(`\\b(?:that|which)\\s+(${NAME})(?:\\s+et al\\.?|\\s+and (?:colleagues|co-?workers|${NAME}))?\\s+(?:published|wrote|authored)\\b`, 'u'))
    ?? q.match(new RegExp(`\\bauthor:?\\s+(${NAME})`, 'u')) ?? q.match(new RegExp(`(${NAME})['’]s\\s+(?:\\w+\\s+){0,2}(?:papers|publications|articles|work)\\b`, 'u'));
  const n = m?.[1].replace(/['’]s$/, '').replace(/[.]$/, '').trim();
  // an organisation or a single common capital word is not a person's name
  return n && /\s/.test(n) && !/\b(?:University|Institute|Organi[sz]ation|Agency|Nature|Science|Lancet|Journal|IEEE|Springer|Elsevier|WHO|NIH|Google|Microsoft|OpenAI|DeepMind|Department|Center|Centre|College)\b/.test(n) ? n : null;
}

/** Those named with the author: "by Whitfield Diffie and Martin Hellman". */
export function coauthorsIn(q, author) {
  const out = [];
  let rest = author ? q.slice(q.indexOf(author) + author.length) : '';
  for (let m; out.length < 5 && (m = rest.match(new RegExp(`^\\s*(?:,\\s*(?:and\\s+)?|and\\s+|&\\s*)(${NAME})`, 'u'))) && /\s/.test(m[1].trim());) { out.push(m[1].replace(/[.]$/, '').trim()); rest = rest.slice(m[0].length); }
  return out;
}

const JOURNALS = 'Reviews of Modern Physics|Nature(?: [A-Z][a-z]+){0,2}|Science(?: Advances| Translational Medicine)?|Cell(?: [A-Z][a-z]+)?|(?:The )?Lancet(?: (?:(?:&|and) )?[A-Z][a-z]+){0,4}|(?:The )?New England Journal of Medicine|NEJM|JAMA(?: [A-Z][a-z]+){0,2}|(?:The )?BMJ|PNAS|PLOS (?:ONE|Medicine|Biology|Genetics)|Physical Review(?: Letters| [A-EX])?|(?:The )?Journal of [A-Z][\\w ,&-]*?|IEEE Transactions on [A-Z][\\w ,&-]*?|Annals of [A-Z][\\w -]*?';
// journals named by an everyday word: read as one only where a journal's name stands ("the 2005 Immunity paper", "in the journal Blood")
const ONE_WORD = 'Immunity|Neuron|Circulation|Gut|Blood|Brain|Pain|Chest|Stroke|Thorax|Heart|Hypertension|Diabetes(?: Care)?|Gastroenterology|Hepatology|Radiology|Neurology|Pediatrics|Genetics|Evolution|Ecology|Development|Oncogene|Bioinformatics|Biometrika|Econometrica|Cognition|eLife|Nucleic Acids Research|Molecular Cell|Cancer (?:Cell|Research|Discovery)|Chemical Reviews|Angewandte Chemie|Advanced Materials|ACS Nano|Nano Letters|Physics Letters [AB]';
const SEARCHED = new RegExp(`\\b(?:[Ss]earch|[Bb]rowse|[Cc]heck|[Ss]can|[Ll]ook (?:in|through))\\s+(?:the\\s+journal\\s+)?["“]?(${JOURNALS})["”]?\\s+for\\s+`);
export function journalIn(q) {
  const m = q.match(new RegExp(`\\b(?:in|from)\\s+(?:the\\s+journal\\s+)?["“]?(${JOURNALS})["”]?(?=\\s*(?:[,.?;]|$|\\b(?:on|about|since|from|between|after|before|published|in|that|over|during|by)\\b))`));
  // "Search The Lancet Gastroenterology & Hepatology for trials on ..."
  const searched = m ? null : q.match(SEARCHED);
  if (searched) return searched[1].trim();
  // "the 1976 IEEE Transactions on Information Theory paper"
  const before = m ? null : q.match(new RegExp(`\\b(?:the|a|an|this|that)\\s+(?:${YEAR}\\s+)?(${JOURNALS})\\s+(?:paper|article|study)\\b`, 'i'));
  const word = m || before ? null : q.match(new RegExp(`\\b${YEAR}\\s+(${ONE_WORD})\\s+(?:paper|article|study)\\b`))?.[2] ?? q.match(new RegExp(`\\bjournal\\s+["“]?(${ONE_WORD})\\b`))?.[1];
  const n = (word ?? m?.[1] ?? (before && /^[A-Z]/.test(before[2]) ? before[2] : null))?.trim() ?? null;
  return n === 'NEJM' ? 'New England Journal of Medicine' : n === 'PNAS' ? 'Proceedings of the National Academy of Sciences' : n;
}

/** The kind of paper asked for, or null for any. */
export function kindIn(asked) {
  // journals with the word in their name are not a kind of paper
  const q = asked.replace(/\b(?:(?:Annual|Nature|Physical|Chemical|Psychological) )?Reviews? (?:of|in) (?=[A-Z])|\b(?:Nature|Chemical|Physiological) Reviews\b/g, ' ');
  if (/\bmeta-?\s?analy(?:sis|ses|tic)\b/i.test(q) && !/\bsystematic reviews?\b/i.test(q)) return 'meta-analysis';
  if (/\bsystematic reviews?\b/i.test(q)) return 'systematic review';
  if (/\b(?:randomi[sz]ed(?: controlled| clinical)*(?: trials?)?|RCTs?)\b/i.test(q)) return 'randomised trial';
  if (/\bpreprints?\b/i.test(q) && !/\b(?:no|not|without|excluding|exclude)\b[^.?]{0,12}\bpreprints?\b/i.test(q)) return 'preprint';
  if (/\b(?:review (?:papers?|articles?)|reviews|survey (?:papers?|articles?)|surveys (?:on|of|about))\b/i.test(q) && !/\bpeer[- ]review/i.test(q)) return 'review';
  return null;
}

const STRIP = [
  new RegExp(`,?\\s*\\(?\\b(?:(?:in|at)\\s+)?${VENUE}\\s*'?${YEAR}\\)?`, 'g'), new RegExp(`\\b${YEAR}\\s+${VENUE}(?=\\s+${PAPER}\\b)`, 'g'), new RegExp(`\\b${VENUE}(?=\\s+(?:paper|article)\\b)`, 'g'),
  new RegExp(`\\(?\\s*(?:(?:>=|≥)\\s*${YEAR}|\\b${YEAR}\\s*\\+)\\s*\\)?`, 'g'),
  /https?:\/\/\S+/gi, /\b10\.\d{4,9}\/\S+/g,
  new RegExp(`\\b(?:published|released|written|dated|appearing)?\\s*(?:between|from)\\s+${YEAR}\\s*(?:and|to|-|–|until|through)\\s*${YEAR}`, 'gi'),
  new RegExp(`\\b(?:published|released|written|dated)?\\s*(?:since|after|before|until|up to|prior to|from|in|starting in|starting)\\s+(?:the\\s+year\\s+)?${YEAR}(?:\\s*(?:onwards?|or later|and later))?`, 'gi'),
  new RegExp(`\\b${YEAR}\\s*[-–]\\s*${YEAR}\\b`, 'g'), new RegExp(`\\b${YEAR}(?=\\s+${PAPER}\\b)`, 'gi'),
  new RegExp(`\\b(?:published|released|written)?\\s*(?:in|within|over|during|from)?\\s*(?:the\\s+)?(?:last|past|previous)\\s+(?:${N}\\s+|few\\s+|couple of\\s+|several\\s+)?(?:years?|decade|months?)\\b`, 'gi'),
  /\bpublished\s+(?:this|last)\s+year\b|\bthis year\b/gi,
  // what to report on each paper, or how to order them
  /[,;]?\s*\b(?:and\s+)?(?:please\s+)?(?:with|including|include|showing|show|listing|list|give|giving|provide|return|also give|along with)\s+(?:(?:me|their|the|its|each|full|exact|complete|first|a|an|any)\s+)*(?:dois?|titles?|authors?|abstracts?|links?|urls?|citations?(?: counts?)?|venues?|journals?|publication (?:years?|dates?)|years?|summar(?:y|ies)|references)\b[^.?;]*/gi,
  /\b(?:sorted|ordered|ranked|sort|order|rank)\s+(?:them\s+)?by\b[^.?;,]*/gi, /\b(?:most|highly|top|widely|heavily)[- ]?cited(?:\s+first)?\b/gi, /\bwith (?:the )?(?:most|highest|more than \d+|at least \d+) citations?\b/gi, /\bnewest first\b|\bmost recent first\b/gi,
];
const LEAD = [
  /^\s*(?:a|my|one of my|our)\s+(?:\w+\s+)?(?:colleague|friend|supervisor|advisor|professor|student|co-?worker|teacher)s?\s+(?:has\s+)?(?:mentioned|told me about|cited|recommended|referred to|talked about|described)\s+/i,
  /^\s*i\s+(?:(?:vaguely|once|recently)\s+)?(?:remember|recall|heard about|heard of|read|saw|came across)\s+(?:reading\s+|seeing\s+)?/i,
  // "Climate-engineering scholarly query: locate ...": a heading says what follows is a search
  /^\s*[^:.?!]{0,60}\b(?:query|request|search|task|question|lookup)\s*:\s*/i,
  /^\s*(?:please\s+)?(?:summari[sz]e|review|describe|explain|discuss|outline|explore|investigate|research|compare)\b\s*(?:the\s+)?(?:(?:current|latest|recent|key|main|academic|scholarly|scientific|available|published)\s+)*(?:(?:literature|research|evidence|findings|studies|papers|work)\s+(?:on|about|regarding|for)\s+)?/i,
  /^\s*(?:hi|hello|hey|please|kindly|ok|so)[,!\s]+/i,
  /^\s*(?:can|could|would|will)\s+you\s+(?:please\s+)?/i, /^\s*(?:i\s*(?:am|'m|’m)\s+(?:looking|searching)\s+for|i\s+(?:need|want|would like|'d like)(?:\s+to\s+(?:find|see|read|get))?|help me\s+(?:to\s+)?(?:find|locate)?)\s*/i,
  /^\s*(?:find|search(?:\s+for)?|look(?:ing)?\s+(?:up|for)|locate|list|show|track\s+down|give|get|fetch|retrieve|identify|recommend|suggest|provide|return|name|cite|pull|discover)\b\s*(?:me\s+|us\s+)?/i,
  // "Query Europe PMC for ..."
  /^\s*(?:query|consult|check|browse|use)\s+(?=(?:the\s+)?(?:arxiv|pubmed|google scholar|semantic scholar|openalex|crossref|europe pmc|biorxiv|medrxiv|ssrn|scopus|web of science)\b[^.?]{0,80}\sfor\s)/i,
  /^\s*(?:the\s+)?(?:arxiv|pubmed|google scholar|semantic scholar|openalex|crossref|europe pmc|biorxiv|medrxiv|ssrn|scopus|web of science)(?:\s*(?:,|and|or)\s*(?:arxiv|pubmed|google scholar|semantic scholar|openalex|crossref|scopus))*\s+for\s+/i,
  /^\s*(?:what\s+)?(?:do|does)\s+(?:the\s+)?(?:(?:current|latest|recent|academic|scholarly|scientific|published|peer[- ]reviewed)\s+)*(?:literature|research|stud(?:y|ies)|papers|evidence)\s+(?:say|show|suggest|tell us|report|conclude|find)\s+(?:about|on|regarding)\s+/i,
  /^\s*(?:are there|is there|do you know(?: of)?|what are|what is|which are|which|what|where can i find|who (?:wrote|published|authored))\b\s*(?:any\s+|some\s+)?/i,
];
const WHAT = new RegExp(`^\\s*(?:(?:the|a|an|some|any|all|me|at least|up to|about|top|around|${N}|key|main|major|leading|seminal|landmark|foundational|influential|important|notable|famous|well-known|original|first|best|good|relevant|recent|latest|newest|new|current|peer[- ]reviewed|scholarly|scientific|academic|empirical|published|open[- ]access|free|high[- ]quality|english|different|few|several|randomi[sz]ed|controlled|clinical|systematic|review|survey|journal|conference|research|google scholar|pubmed|arxiv)\\s+)*(?:(?:and|or|,|/|databases?|engines?)\\s*)*${PAPER}(?:\\s*(?:,|and|or|&|/)\\s*(?:(?:systematic|peer[- ]reviewed|journal|research|conference|randomi[sz]ed|controlled|clinical|review|academic)\\s+)*${PAPER})*\\s*(?:databases?\\s+)?`, 'i');
const LINK = /^\s*(?:(?:that|which|who|have|has|been|are|were|is|was|there|published|written|available|done|out there|exist)\s+)*(?:on the (?:topics?|subjects?|question|effects?|impacts?|use|role|relationship) (?:of|between|that)|on|about|regarding|concerning|covering|related to|relating to|relevant to|dealing with|discuss(?:es|ing)?|address(?:es|ing)?|examin(?:es|ed|ing|e)|investigat(?:es|ed|ing|e)|explor(?:es|ed|ing|e)|stud(?:ies|ied|ying|y)|analy[sz](?:es|ed|ing|e)|describ(?:es|ed|ing|e)|report(?:s|ed|ing)?|show(?:s|ed|ing)?|compar(?:es|ed|ing|e)|introduc(?:es|ed|ing|e)|propos(?:es|ed|ing|e)|present(?:s|ed|ing)?|for|of|into|in|:)\s+/i;

/** The subject of the request, in the asker's own words, without the wording of the request. */
export function topicOf(question, { author = null, journal = null, coauthors = [] } = {}) {
  let t = ` ${String(question).replace(/\s+/g, ' ').trim()} `;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const c of coauthors) t = t.replace(new RegExp(`\\s*(?:,\\s*(?:and\\s+)?|and\\s+|&\\s*)${esc(c)}`), ' ');
  if (author) t = t.replace(new RegExp(`\\b(?:that|which)\\s+${esc(author)}(?:\\s+et al\\.?|\\s+and (?:colleagues|co-?workers|co-?authors))?\\s+(?:published|wrote|authored)\\b`), ' ').replace(new RegExp(`(by ${esc(author)})\\s*,?\\s+(?:et al\\.?|(?:and|with) (?:(?:his|her|their|other|several)\\s+)?(?:colleagues|co-?workers|co-?authors|collaborators|others|team)\\b)`, 'i'), '$1');
  if (journal) t = t.replace(new RegExp(`\\b(?:${YEAR}\\s+)?${esc(journal)}(?=\\s+(?:paper|article|study)\\b)`), ' ');
  if (author) t = t.replace(new RegExp(`\\b(?:written |authored |co-?authored |published )?by (?:(?:dr|prof|professor)\\.? )?${author.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), ' ').replace(`${author}'s`, ' ').replace(`${author}’s`, ' ');
  if (author) t = t.replace(new RegExp(`\\b(?:what|which)\\b[^.?]{0,30}?\\b(?:has|have|did|does)\\s+(?:(?:dr|prof|professor)\\.? )?${author.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+(?:publish|published|write|written|author|authored|co-?authored)\\b\\s*(?:on|about|regarding)?`, 'i'), ' ');
  if (journal && SEARCHED.test(t)) t = t.replace(SEARCHED, 'Find ');
  if (journal) t = t.replace(new RegExp(`\\b(?:published )?(?:in|from) (?:the journal )?["“]?${journal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["”]?`, 'i'), ' ');
  // years said again at the end ("... published between 2022 and 2023. 2022 2023") only repeat the limit
  for (let m; (m = t.match(/[\s.,;]+((?:19|20)\d{2})[\s.,;]*$/)) && t.slice(0, m.index).includes(m[1]);) t = `${t.slice(0, m.index)} `;
  for (const re of STRIP) t = t.replace(re, ' ');
  // "..., focusing on research [published between ...]" names no subject once the years are out
  t = t.replace(/[,;]?\s*\b(?:(?:with\s+)?(?:a\s+|an\s+|the\s+)?(?:particular\s+|special\s+)?focus(?:ing|ed)?|concentrating)\s+on\s+(?:(?:the|only|recent|latest|new|current|academic|scholarly|scientific|peer[- ]reviewed)\s+)*(?:research|studies|papers|articles|publications|literature|work|works)\s*(?=[.,;?!]|$)/gi, ' ')
    .replace(/,\s*(?:focus(?:ing|ed)|with (?:a|the) focus|concentrating)\s+on\s+/gi, ', ');
  // a second sentence that only gives instructions
  t = t.split(/(?<=[.?!])\s+(?=[A-Z])/).filter((s, i) => i === 0 || !/^\s*(?:(?:can|could|would|will) you\b|(?:what|which) (?:is|are|was) (?:it|its|the) ?(?:exact |full |correct )?(?:title|doi|paper|name|authors?)|(?:full |exact )?(?:title|doi|authors?)\b[^.?]{0,40}[.?]?\s*$|please|include|give|list|provide|return|report(?= (?:the |each |its |their |full |exact )*(?:dois?|titles?|(?:\w+ )?authors?|publication|years?|journals?|citations?)\b)|only|exclude|focus|limit|sort|cite|prefer|use|do not|don['’]t|i need|each|for each)\b/i.test(s)).join(' ');
  for (let i = 0; i < 3; i++) for (const re of LEAD) t = t.replace(re, ' ');
  const cut = t.replace(WHAT, ' ');
  if (cut !== t) { t = cut; for (let i = 0; i < 2; i++) t = t.replace(LINK, ' '); } else t = t.replace(/^\s*(?:academic|scholarly|scientific|research)\s+(?:literature|databases?|sources|papers?)\s+(?:on|for|about)\s+/i, ' ');
  t = t.replace(/[,;]?\s*\b(?:only\s+)?(?:meta-?\s?analys[ei]s|systematic reviews?|peer[- ]reviewed(?: (?:papers?|articles?|journals?|sources?|only))?|open[- ]access|preprints?|randomi[sz]ed (?:controlled )?trials?|reviews?)\s+only\b/gi, ' ')
    .replace(/\bin\s+(?:the\s+)?(?:peer[- ]reviewed|scholarly|academic|scientific)\s+(?:literature|journals?|databases?)\b|\bin (?:peer[- ]reviewed )?journals\b/gi, ' ').replace(/\bpeer[- ]reviewed\b|\bopen[- ]access\b/gi, ' ')
    .replace(/["“”?!]/g, ' ').replace(/\s+([,.;:])/g, '$1').replace(/\s+/g, ' ').trim().replace(/^[\s,.;:–-]+|[\s,.;:–-]+$/g, '').replace(/\s+(?:published|available|exist|and|or|in|from|by|that|which|are|were)$/i, '')
    .replace(new RegExp(`(?<=\\S\\s+\\S+)\\s+(?:research\\s+)?(?:papers|articles|publications|studies|literature)$`, 'i'), '').replace(/^(?:(?:an?|the)\s+)?(?:\w+\s+)?(?:overview|summary|introduction|explanation|discussion)\s+(?:of|to|on)\s+/i, '').replace(/^(?:the\s+)?(?:\w+\s+)?contributions?\s+of\s+(.+?)\s+to\s+(?:the\s+)?/i, '$1 ').replace(/^(?:the\s+)?(?:effects?|impacts?|role|influence)\s+of\s+|^(?:the\s+)?(?:link|relationship|association|connection|correlation)s?\s+between\s+/i, '').replace(/^(?:the|how|whether|why)\s+(?=\S+\s*)/, '').replace(/^(?:the\s+)?(?:original|seminal|first|landmark|foundational|classic)\s+(.+?)\s+(?:research\s+)?(?:paper|article|publication|study)$/i, '$1').trim();
  t = t.replace(new RegExp(`^(?:an?|the)\\s+${YEAR}\\s+(\\S.*?)\\s+(?:paper|article|study)$`, 'i'), '$2');
  return /^(?:(?:the|full|exact|title|doi|dois|authors?|and|paper|article|its?)\b[\s,.]*)+$/i.test(t) ? '' : t;
}

const EMPTY = new Set('a an the of on in to for from by with and or not is are was were be how what which who when where why do does did can could has have had that this these those its it their between among about into using use used via as at than vs versus effect effects impact impacts role influence relationship association based new study studies paper papers article articles research any some more most latest recent'.split(' '));
/** The words of the topic that a paper on it has to share. */
export const keyWords = (topic) => { const seen = new Set(); return words(topic).filter((w) => !EMPTY.has(w) && (w.length > 1 || /\d/.test(w)) && !seen.has(stem(w)) && seen.add(stem(w))).slice(0, 10); };

/** A title given in quotation marks: "An Integrated Process For Purification Of Lysozyme". */
export const quotedTitle = (q) => [...q.matchAll(/["“]([^"”]{12,300})["”]/g), ...q.matchAll(/(?<=^|[\s(:])['‘]((?:[^'’]|['’](?=\p{L})){12,300})['’](?!\p{L})/gu)].map((m) => m[1].replace(/[.,;:]+$/, '').trim()).filter((t) => t.split(/\s+/).length >= 4).sort((a, b) => b.length - a.length)[0] ?? null;

/** "literature for "X"", "papers on "X"": the quotation marks hold a subject, not one paper's title. */
export const quotedSubject = (q) => /\b(?:literature|papers|articles|studies|publications|research|works)\b[^"“”.?]{0,60}\b(?:on|about|regarding|concerning|covering|for|into)\s+["“]/i.test(q);

/** "Who is the first author of the 1953 Nature paper on X, and what is its DOI?" -> "the 1953 Nature paper on X": what is asked about it is not its subject. */
export const withoutFacts = (q) => {
  const FACT = '(?:(?:first|lead|senior|last|corresponding|main)\\s+)?(?:authors?|dois?|title|journal|venue|year|publication (?:year|date)|citation counts?)';
  const cut = q.replace(new RegExp(`^\\s*(?:who|what|which)\\s+(?:is|are|was|were)\\s+(?:the\\s+)?${FACT}(?:\\s*(?:,|and|,\\s*and)\\s*(?:the\\s+)?${FACT})*\\s+(?:of|for)\\s+(?=\\S+\\s+\\S+\\s+\\S)`, 'i'), '');
  return cut === q ? q : cut.replace(/,?\s+and\s+(?:who|what|which|when|where|in (?:what|which))\b[^.?]{0,60}\b(?:its|it|the (?:doi|title|authors?|journal|year))\b[^.?]{0,30}(?=[.?]?\s*$)/i, '');
};

export function readAsk(question, now = new Date().getFullYear()) {
  const q = String(question).replace(/\s+/g, ' ').trim();
  const author = authorIn(q), journal = journalIn(q);
  const coauthors = coauthorsIn(q, author);
  const quoted = quotedTitle(q);
  const title = quoted && quotedSubject(q) && words(quoted).length < 9 ? null : quoted;
  // "Electrochemistry bibliography check: cite ..." announces the task
  const bare = q.replace(/^(?:[\w-]+\s+){0,4}(?:bibliography|citation|reference|literature|source)s?\s+(?:check|request|task|query|lookup|search|verification)\s*:\s*(?=\S+\s+\S)/i, '');
  const topic = quoted ?? topicOf(withoutFacts(bare).replace(/,?\s+(?:and|then)\s+(?:list|show|give|return|provide|report|present|summari[sz]e)\s+(?:me\s+)?(?:the\s+)?(?:first|top|main|key|best|resulting)?\s*(?:\w+\s+)?(?:results?|hits|matches|ones|findings|(?:records|entries|items|papers|articles|publications)(?!\s+(?:on|about|of|for|that|which|covering|regarding|in|by|from)\b))\b/i, ' '), { author, journal, coauthors });
  const span = years(q, now);
  const n = q.match(new RegExp(`\\b(?:top|find|list|give(?: me)?|show(?: me)?|name|cite|least|to|recommend|suggest|the|provide|return|identify|need|want|for)?\\s*${N}\\s+(?:(?!years?|months?|decades?)[\\w-]+\\s+){0,5}?${PAPER}\\b`, 'i'))
    ?? q.match(new RegExp(`\\b(?:first|top|best|leading)\\s+${N}\\s+(?:\\w+\\s+)?(?:records|results|entries|hits|matches|items)\\b`, 'i'));
  // an author with the journal or the one year points at one paper
  const placed = !n && Boolean(author && (journal || (span.from && span.from === span.to))) && /\b(?:paper|article|publication|study|preprint)\b(?!s)/i.test(q);
  const single = placed || !n && /\b(?:the|which|what|a|an)\s+(?:\w+\s+){0,3}(?:paper|article|publication|study|preprint)\b(?!s)/i.test(q);
  return {
    question: q, title, topic, words: keyWords(topic), author, coauthors, journal, placed, ...span, kind: kindIn(q),
    notice: Boolean(doiIn(q)) && /\b(?:correction|corrigendum|erratum|retraction|update)[- ](?:notice|note|statement|to)\b|\b(?:corrigendum|erratum|correction|notice)\b[^.?]{0,60}\b(?:to|for|of)\b/i.test(q),
    doi: doiIn(q), pmid: pmidIn(q), arxiv: arxivIn(q),
    count: Math.min(Math.max(n ? num(n[1]) ?? 5 : 5, 1), 10), asked: n ? num(n[1]) : null, single,
    // the paper that began something is old and much cited; "most cited" asks for the count alone
    first: /\b(?:introduc(?:ed|ing)|first (?:described|proposed|reported|paper)|original(?:ly)?|seminal|landmark|foundational|proposed|pioneer\w*|classic)\b/i.test(q),
    cited: /\b(?:(?:most|highly|top|widely|heavily)[- ]cited|(?:most|highest)(?: number of)? citations?|by citations?(?: counts?)?|influential)\b/i.test(q),
    latest: /\b(?:latest|newest|most recent|recent(?:ly)?|up[- ]to[- ]date|state[- ]of[- ]the[- ]art|current)\b/i.test(q),
    // "recent papers" with no years given: the last five years come first
    recent: !title && !span.from && !span.to && new RegExp(`\\b(?:latest|newest|(?:most )?recent)\\s+(?:(?!years?|months?|decades?)[\\w-]+,?\\s+){0,5}?${PAPER}\\b|\\b(?:published|released) recently\\b|\\brecently published\\b|\\bmost recent first\\b|\\bnewest first\\b`, 'i').test(q),
    peerReviewed: /\bpeer[- ]review/i.test(q) || /\b(?:no|not|without|excluding|exclude)\b[^.?]{0,12}\bpreprints?\b/i.test(q),
    open: /\b(?:open[- ]access|free(?:ly)? (?:available|full text|to read)|free full[- ]text)\b/i.test(q),
  };
}
