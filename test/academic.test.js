import test from 'node:test';
import assert from 'node:assert/strict';
import { readAsk } from '../src/academic/ask.js';
import { academicSearch, allowed, merge, order, readPlan, sameTitle, pointOf, sayScope, together, sayChecked, evidenceLimits, withCounts, doiFirst, unreadable } from '../src/academic/search.js';
import { tieNotices } from '../src/academic/status.js';

test('a request for papers is read into its topic and its limits', () => {
  const r = (q) => readAsk(q, 2026);
  let a = r('Find peer-reviewed papers on CRISPR gene editing published in the last two years.');
  assert.deepEqual([a.topic, a.from, a.peerReviewed, a.count], ['CRISPR gene editing', 2024, true, 5]);
  a = r('List three randomized controlled trials of semaglutide for obesity.');
  assert.deepEqual([a.topic, a.kind, a.count], ['semaglutide for obesity', 'randomised trial', 3]);
  a = r('Papers by Geoffrey Hinton on deep learning');
  assert.deepEqual([a.topic, a.author], ['deep learning', 'Geoffrey Hinton']);
  a = r('Find papers in Nature on room-temperature superconductivity since 2020');
  assert.deepEqual([a.topic, a.journal, a.from], ['room-temperature superconductivity', 'Nature', 2020]);
  a = r('Find scholarly articles on the effect of minimum wage on employment between 2010 and 2020');
  assert.deepEqual([a.topic, a.from, a.to], ['minimum wage on employment', 2010, 2020]);
  a = r("Find academic research on sleep deprivation and Alzheimer's disease, with DOIs and citation counts.");
  assert.equal(a.topic, "sleep deprivation and Alzheimer's disease");
  assert.equal(r('Give me the paper with DOI 10.1038/s41586-021-03819-2.').doi, '10.1038/s41586-021-03819-2');
  assert.equal(r('arXiv:1706.03762').arxiv, '1706.03762');
  assert.equal(r('Papers by the World Health Organization on malaria').author, null);
  assert.equal(r('What does the academic literature say about universal basic income?').topic, 'universal basic income');
  a = r('What has Jennifer Doudna published on CRISPR?');
  assert.deepEqual([a.topic, a.author], ['CRISPR', 'Jennifer Doudna']);
  assert.equal(r('Find the original AlexNet paper').topic, 'AlexNet');
  assert.equal(r('Find journal articles that examine how remote work affects productivity, published between 2020 and 2024. Include authors and DOIs.').topic, 'remote work affects productivity');
  a = r('Climate-engineering scholarly query: locate a peer-reviewed article (2023+) studying direct air capture sorbents, including exact DOI, title, first authors, publication year, and journal.');
  assert.deepEqual([a.topic, a.from, a.peerReviewed], ['direct air capture sorbents', 2023, true]);
  assert.equal(r('summarize Eurocode 3 Part 1-8 bolt shear resistance').topic, 'Eurocode 3 Part 1-8 bolt shear resistance');
  assert.equal(r('What does recent research say about the link between sleep and cognitive function?').topic, 'sleep and cognitive function');
  assert.equal(r('Give the reference for "An Integrated Process For Purification Of Lysozyme, Ovalbumin, And Ovomucoid From Hen Egg White."').title, 'An Integrated Process For Purification Of Lysozyme, Ovalbumin, And Ovomucoid From Hen Egg White');
  assert.ok(r('What are the most cited papers on graph neural networks?').cited);
  assert.ok(r('Which paper introduced the transformer architecture?').first);
});

const P = (o) => ({ title: 'A study of coffee and sleep', year: 2024, cites: 10, abstract: 'Coffee and sleep. '.repeat(10), authors: ['Ann B. Lee'], journal: 'Sleep', type: 'article', doi: '10.1/a', url: 'u', via: 'OpenAlex', places: [0], oa: true, ...o });

test('every limit is checked on each record', () => {
  const ask = { from: null, to: null };
  assert.ok(allowed(P({}), ask));
  assert.ok(!allowed(P({ retracted: true }), ask));
  assert.ok(!allowed(P({ title: 'Correction to: A study of coffee' }), ask));
  assert.ok(!allowed(P({}), { from: 2025 }));
  assert.ok(!allowed(P({ year: null }), { from: 2020 }));
  assert.ok(!allowed(P({ journal: 'arXiv (Cornell University)' }), { peerReviewed: true }));
  assert.ok(allowed(P({}), { author: 'Ann Lee' })); assert.ok(!allowed(P({}), { author: 'Tom Lee' }));
  assert.ok(!allowed(P({ journal: 'Sleep Medicine' }), { journal: 'Sleep' }));
  assert.ok(!allowed(P({ oa: null }), { open: true }));
  assert.ok(allowed(P({ title: 'Coffee and sleep: a meta-analysis' }), { kind: 'meta-analysis' })); assert.ok(!allowed(P({}), { kind: 'meta-analysis' }));
  assert.ok(!allowed(P({ title: 'Coffee and sleep: protocol for a randomized trial' }), { kind: 'randomised trial' }));
});

test('one paper from two databases is listed once, the journal version first', () => {
  const m = merge([[P({ doi: '10.48550/arxiv.1', journal: 'arXiv', type: 'preprint' })], [P({ doi: '10.1/j', via: 'PubMed', cites: 0, pmid: '5' })]]);
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].doi, m[0].cites, m[0].pmid], ['10.1/j', 10, '5']);
});

test('off-topic papers are dropped, and most cited is sorted by the count', () => {
  const groups = [['coffee', 'caffeine'], ['sleep']];
  const list = [P({ title: 'Caffeine and sleep', cites: 5 }), P({ title: 'Coffee and sleep loss', cites: 500, places: [9] }), P({ title: 'Tea farming', abstract: 'Tea.', cites: 9000 })];
  assert.deepEqual(order(list, { count: 2, cited: true }, groups, 2026).map((p) => p.cites), [500, 5]);
});

test('a title the model remembers is used only when an index holds it', async () => {
  assert.equal(readPlan('no json'), null);
  assert.deepEqual(readPlan('{"query":"x y","wordings":["a b",["CC","dd"]],"titles":["T one"]}'), { query: 'x y', wordings: [['a b'], ['cc', 'dd']], titles: ['T one'] });
  assert.ok(sameTitle('Attention is all you need', 'Attention Is All You Need.')); assert.ok(!sameTitle('Deep learning', 'Deep learning for AI'));
  Object.assign(process.env, { LLM_API_KEY: 'k', LLM_MODEL: 'm-academic', LLM_BASE_URL: 'https://llm.test/v1' });
  const real = globalThis.fetch;
  const rec = (title, n) => ({ id: `https://openalex.org/W${n}`, doi: `https://doi.org/10.1/${n}`, title, publication_year: 2017, type: 'article', cited_by_count: n, authorships: [{ author: { display_name: 'A Vaswani' } }], primary_location: { source: { display_name: 'NeurIPS' } }, abstract_inverted_index: { Transformer: [0], architecture: [1] } });
  globalThis.fetch = async (u) => {
    u = decodeURIComponent(String(u));
    if (u.includes('llm.test')) return new Response(JSON.stringify({ choices: [{ message: { content: '{"query":"transformer architecture","wordings":[["transformer"]],"titles":["Attention Is All You Need","A Paper That Never Was"]}' } }] }));
    if (u.includes('arxiv')) return new Response('<feed></feed>');
    const t = u.match(/title\.search:([^&,]*)/)?.[1] ?? '';
    return new Response(JSON.stringify({ results: /Attention/.test(t) ? [rec('Attention Is All You Need', 9)] : /Never/.test(t) ? [rec('Something else', 3)] : [rec('A hybrid transformer architecture', 5)] }));
  };
  try {
    const a = await academicSearch({ question: 'Which paper introduced the transformer architecture?' });
    assert.match(a.answer, /^The paper is most likely "Attention Is All You Need" by A Vaswani \(2017, NeurIPS\)/);
    assert.ok(!/Never Was/.test(a.answer));
    assert.equal(a.sources[0], 'https://doi.org/10.1/9');
    assert.equal(a.paper_titles[0], 'Attention Is All You Need'); assert.equal(a.dois[0], '10.1/9'); assert.equal(a.dois.length, a.paper_titles.length);
    assert.ok(a.total_matches >= a.paper_titles.length); assert.ok(a.brief.length <= 80, a.brief);
  } finally { globalThis.fetch = real; delete process.env.LLM_API_KEY; delete process.env.LLM_MODEL; delete process.env.LLM_BASE_URL; }
});

test('a search that did not answer is an error, never "no paper found"', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => (/raw_author_name/.test(String(u)) ? new Response('busy', { status: 500 }) : new Response('{"results":[]}'));
  try { await assert.rejects(academicSearch({ query: 'What papers has Zed Unanswered written since 2020?' }), /did not answer/); } finally { globalThis.fetch = real; }
});

test('a dropped connection is tried again', async () => {
  const real = globalThis.fetch; let n = 0;
  const paper = { id: 'https://openalex.org/W1', title: 'Learning with Retries', publication_year: 2022, type: 'article', cited_by_count: 3, authorships: [{ author: { display_name: 'Zed Dropped' }, raw_author_name: 'Zed Dropped' }] };
  globalThis.fetch = async (u) => { if (!/raw_author_name/.test(String(u))) return new Response('{"results":[]}'); if (!n++) throw new TypeError('fetch failed'); return new Response(JSON.stringify({ meta: { count: 1 }, results: [paper] })); };
  try { assert.deepEqual((await academicSearch({ query: 'What papers has Zed Dropped written since 2020?' })).paper_titles, ['Learning with Retries']); assert.equal(n, 2); } finally { globalThis.fetch = real; }
});

test('the model\'s wording never replaces an author or a full title', async () => {
  const real = globalThis.fetch, was = { ...process.env };
  Object.assign(process.env, { LLM_API_KEY: 'stand-in', LLM_MODEL: 'stand-in', LLM_BASE_URL: 'https://llm.test/v1' });
  const long = 'Operative Risiken und Haftungsgefahren der Endoprothetik des Hüftgelenks Teil Zwei';
  const make = (title, who) => ({ id: `https://openalex.org/${title.length}`, title, publication_year: 2022, type: 'article', cited_by_count: 3, authorships: [{ author: { display_name: who }, raw_author_name: who }] });
  globalThis.fetch = async (u, o) => {
    const url = decodeURIComponent(String(u));
    if (url.includes('llm.test')) { const q = JSON.parse(o.body).messages.at(-1).content; return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(/Quill/.test(q) ? { query: 'Ann Quill', wordings: [['ann quill']], titles: [] } : { query: 'hip replacement liability', wordings: [['hip replacement'], ['liability']], titles: [] }) } }] })); }
    const hits = /title\.search:Operative Risiken und Haftungsgefahren der Endoprothetik des/.test(url) ? [make(long, 'Gunnar M')] : /raw_author_name/.test(url) && !/[?&]search=/.test(url) ? [make('On Something Else Entirely', 'Ann Quill')] : [];
    return new Response(JSON.stringify({ meta: { count: hits.length }, results: hits }));
  };
  try {
    assert.deepEqual((await academicSearch({ query: 'What papers has Ann Quill written since 2020?' })).paper_titles, ['On Something Else Entirely']);
    assert.equal((await academicSearch({ query: long })).paper_titles[0], long);
  } finally { globalThis.fetch = real; for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL']) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; }
});

test('the paper named by its full title stands first, however little known', () => {
  const title = 'Haftung und Risiko bei einem Eingriff am Beispielgelenk';
  const p = (over) => ({ title: 'x', abstract: '', cites: 0, year: 2020, journal: 'J', places: [0], type: 'article', ...over });
  const famous = [1, 2, 3, 4, 5].map((n) => p({ title: `Hip replacement liability ${n}`, abstract: 'hip replacement liability', cites: 5000 }));
  const named = p({ title, exact: true, known: true, year: 2007, places: [4] });
  assert.equal(order([...famous, named], { topic: title, count: 5 }, [['hip replacement'], ['liability']])[0].title, title);
});

test('a paper told by its people, journal and year is read as such, not as a subject', () => {
  const d = readAsk('Find the 1976 IEEE Transactions on Information Theory paper by Whitfield Diffie and Martin Hellman proposing public-key approaches to secure communication. Give the title and DOI.');
  assert.deepEqual([d.author, d.coauthors, d.journal, d.from, d.to, d.placed, d.topic], ['Whitfield Diffie', ['Martin Hellman'], 'IEEE Transactions on Information Theory', 1976, 1976, true, 'public-key approaches to secure communication']);
  const b = readAsk('Find the Reviews of Modern Physics article that Immanuel Bloch et al. published in 2008. Title and DOI?');
  assert.deepEqual([b.author, b.journal, b.from, b.kind, b.topic, b.single], ['Immanuel Bloch', 'Reviews of Modern Physics', 2008, null, '', true]);
  assert.equal(readAsk('Find review papers on ultracold gases').kind, 'review');
  const c = readAsk('Find a 2012 CRISPR paper');
  assert.deepEqual([c.topic, c.from, c.to], ['CRISPR', 2012, 2012]);
  assert.equal(readAsk('Which NeurIPS 2017 paper introduced the Transformer architecture?').from, null);
});

test('the wording round a title is not searched', () => {
  assert.equal(readAsk('A colleague mentioned a 2025 EMNLP paper about Psychology-driven LLM Agents for Panic Prediction. Can you identify it and share the DOI?').topic, 'Psychology-driven LLM Agents for Panic Prediction');
  assert.equal(readAsk("Find the paper titled 'Effects of Alzheimer's disease on choice blindness'.").title, "Effects of Alzheimer's disease on choice blindness");
  assert.equal(readAsk('Can you provide an overview of the contributions of Thomas Kuhn to the philosophy of science?').topic, 'Thomas Kuhn philosophy of science');
  assert.ok(sameTitle('Multi-XScience: A Large-scale Dataset for Extreme Multi-document Summarization of Scientific Articles', 'A Large-scale Dataset for Extreme Multi-document Summarization of Scientific'));
  assert.ok(!sameTitle('Deep learning for sleep', 'Learning for sleep'));
});

test('a request for the correction notice is told from one for the paper', () => {
  assert.ok(readAsk('Find one Crossref correction notice connected by a publisher update-to relation to 10.3389/fnagi.2025.1671477.').notice);
  assert.ok(!readAsk('Who wrote 10.3389/fnagi.2025.1671477?').notice);
});

test('the text under a paper says what it did and found, not its background', () => {
  const g = [['microplastics'], ['blood']];
  const abstract = 'BACKGROUND: Microplastics are ubiquitous in the environment and a growing concern. METHODS: We measured microplastics in the blood of 36 healthy adults. These were kept at low temperature until analysis. RESULTS: A high microplastic load in blood was significantly correlated with clotting time in 12 adults. However, further research on microplastics in blood is needed.';
  assert.equal(pointOf({ title: 't', abstract }, g), 'We measured microplastics in the blood of 36 healthy adults. A high microplastic load in blood was significantly correlated with clotting time in 12 adults.');
  // only background in the abstract: its fullest sentence that stands by itself
  assert.match(pointOf({ title: 't', abstract: 'Smart contracts are programs that run on a blockchain. This risk was illustrated by an attack that moved a large sum of money.' }, [['smart contracts']]), /^Smart contracts are programs/);
  assert.equal(pointOf({ title: 't', abstract: '' }, g), '');
});

test('a title with every word of the subject is not outranked for lacking a wording the model added', () => {
  const p = (title, cites) => ({ title, cites, year: 2023, abstract: 'x'.repeat(90), journal: 'J', doi: title, places: [3], vias: ['OpenAlex'], type: 'article' });
  const out = order([p('Silicon and perovskite solar cell materials: stability and degradation', 100), p('Stability of perovskite solar cells: issues and prospects', 524)], { topic: 'perovskite solar cell stability', count: 5 }, [['perovskite solar cell'], ['degradation', 'operational lifetime']], 2026);
  assert.match(out[0].title, /^Stability of/);
});

test('the neighbouring words of a subject count for more when they stay together', () => {
  const t = 'CRISPR base editing off-target effects';
  assert.ok(together(t, 'Off-target effects of cytosine base editing with CRISPR') > together(t, 'Off-target effects in CRISPR genome editing at base resolution'));
  assert.ok(together(t, 'Cas9-independent editing by cytosine base editors') > 0);
  assert.equal(together('semaglutide', 'Semaglutide in obesity'), 0);
});

test('a paper PubMed alone returned gets its real citation count, and never a made-up nought', async () => {
  const [p] = merge([[{ title: 'A paper', doi: '10.1/a', cites: 0, via: 'PubMed' }]]);
  assert.equal(p.cites, null);
  await withCounts([p], async () => new Map());
  assert.equal(p.cites, null);
  await withCounts([p], async () => new Map([['10.1/a', { cites: 356, journal: 'J' }]]));
  assert.equal(p.cites, 356);
  assert.deepEqual(doiFirst([{ doi: null }, { doi: 'x' }], 'Papers with valid DOIs').map((x) => x.doi), ['x', null]);
  assert.match(sayChecked([{ read: ['PubMed', 'Crossref'], status: 'expression of concern' }]), /one is under an expression of concern/);
});

test('a list of papers has each one\'s notices tied to it, and an unread source is never called clean', () => {
  const rec = (via, doi, sorts = []) => ({ via, doi, pmid: null, notices: sorts.map((sort) => ({ sort })) });
  const s = tieNotices([{ doi: 'a' }, { doi: 'b' }, { doi: 'c' }, { doi: null }], [rec('PubMed', 'a'), rec('PubMed', 'b', ['correction'])], new Map([['a', [rec('Crossref', 'a')]], ['b', [rec('Crossref', 'b', ['retraction'])]], ['c', null]]));
  assert.deepEqual(s.map((x) => x.status), ['none', 'retraction', 'unread', 'unread']);
  assert.match(sayChecked(s.slice(0, 1)), /every paper in both PubMed and Crossref; none of those read carries/);
  assert.match(sayChecked(s), /2 in both PubMed and Crossref, 2 in neither; one carries a retraction notice/);
  assert.match(sayChecked(s.slice(2)), /none could be read\. A notice/);
  assert.match(evidenceLimits([{ title: 'X: a review', year: 2015, abstract: 'a' }, { title: 'Y', year: 2015, abstract: '' }]), /one of the 2 is a review.*one had no abstract/);
});

test('a question on whether a paper was retracted is answered from the notices tied to it', async () => {
  const { statusAsked, gather, sayStatus, misfiled } = await import('../src/academic/status.js');
  const T = 'Effects of resistance training on microcirculation of bone tissue in postmenopausal women: A systematic review';
  assert.equal(statusAsked(`What is the publication status of "${T}" (2025): unchanged, corrected or retracted?`).title, T);
  assert.equal(statusAsked('Is 10.1056/NEJMoa1200303 retracted?')?.doi, '10.1056/nejmoa1200303');
  assert.equal(statusAsked('Find papers about retracted studies in oncology'), null);
  assert.equal(statusAsked('Search peer-reviewed literature published since 2022 on "gut microbiome immune checkpoint inhibitor response": provide titles, DOIs and retraction status.'), null);
  assert.ok(statusAsked(`Has the paper "${T}" been retracted?`));
  assert.equal(statusAsked(`Find "${T}" and give the DOI`), null);
  const asked = { title: T, doi: null, pmid: null };
  const twin = { via: 'PubMed', pmid: '1', doi: '10.1/a', title: `${T}.`, journal: 'J', year: 2025, url: 'https://pubmed.ncbi.nlm.nih.gov/1/', notices: [] };
  const flagged = { via: 'Crossref', doi: '10.1/b', title: `RETRACTED: ${T}`, journal: 'J', year: 2025, url: 'https://doi.org/10.1/b', notices: [{ sort: 'retraction', doi: '10.1/n', date: '2025-11-23', via: 'Retraction Watch, through Crossref' }, { sort: 'retraction', doi: null, via: 'Crossref' }, { sort: 'correction', doi: '10.1/x', via: 'Crossref', other: true, title: 'Corrigendum to another' }] };
  const other = { ...twin, doi: '10.1/z', title: 'Something else entirely', notices: [{ sort: 'retraction', doi: '10.1/q', via: 'PubMed' }] };
  const s = sayStatus({ ...gather([twin, flagged, other], asked), failed: [] });
  assert.equal(s.status, 'retraction');
  assert.match(s.text, /^RETRACTED: "Effects of resistance/);
  assert.match(s.text, /23 November 2025/);
  assert.match(s.text, /second record without the flag \(DOI 10\.1\/a, PMID 1\)/);
  assert.match(s.text, /appears to concern a different paper/);
  assert.doesNotMatch(s.text, /10\.1\/q/);
  const clean = sayStatus({ ...gather([twin], asked), failed: ['Crossref'] });
  assert.equal(clean.status, 'unchanged');
  assert.match(clean.text, /Crossref could not be read/);
  assert.equal(sayStatus({ ...gather([other], asked), failed: [] }), null);
  assert.ok(misfiled('Corrigendum to “Pharmacological Evolution of Indigofera oblongifolia for Anti-Inflammatory Impacts on the Infected Lung”', T));
  assert.ok(!misfiled('Correction', T) && !misfiled(`Erratum to: ${T}`, T));
});

test('a record asked for from a named database is told in that database\'s own figures', async () => {
  const { recordAsked, fromEuropePmc, sayRecord } = await import('../src/academic/record.js');
  const read = (q) => recordAsked(q, readAsk(q));
  const a = read('Locate bibliographic metadata in Europe PMC as of 2026-12-19 for DOI 10.1002/anie.201711060: title, journal, publication year, PMID, open-access flag, and citation count.');
  assert.deepEqual([a.db, a.doi, a.asOf, a.fields], [['Europe PMC'], '10.1002/anie.201711060', '2026-12-19', ['title', 'journal', 'year', 'pmid', 'open', 'cites']]);
  assert.equal(read('Who wrote 10.1002/anie.201711060?'), null); // no database named
  assert.equal(read('Find Europe PMC papers on electrosynthesis with their PMIDs'), null); // no paper named
  assert.equal(read('Which papers citing 10.1002/anie.201711060 are in Europe PMC? Give titles.'), null);
  assert.equal(read('Give the PubMed ID and title of 10.1002/anie.201711060'), null);
  const rec = fromEuropePmc({ id: '29292849', source: 'MED', title: 'Electrifying Organic Synthesis.', pubYear: '2018', pmid: '29292849', doi: '10.1002/anie.201711060', isOpenAccess: 'Y', citedByCount: 702 });
  const { text } = sayRecord(a, [['Europe PMC', rec], ['PubMed', { journal: 'Angewandte Chemie', url: 'u' }]], '2026-12-28');
  assert.match(text, /Citation count: 702 \(Europe PMC\)/);
  assert.match(text, /PMID: 29292849\n- Open access: Yes \(flag Y\)/);
  assert.match(text, /Journal: Angewandte Chemie \(from PubMed; the Europe PMC record does not give it\)/);
  assert.match(text, /not the one of 2026-12-19/);
});

test('a status answer also gives the authors, venue and date of the paper, and each notice once', async () => {
  const { gather, sayStatus, names } = await import('../src/academic/status.js');
  const pm = { via: 'PubMed', pmid: '7', doi: '10.1/p', title: 'A paper on hydrides', journal: 'Nature', year: 2023, url: 'u', authors: ['Doe J', 'Roe A'], place: '615(7951), 244-250', date: null, notices: [{ sort: 'retraction', doi: '10.1/n', via: 'PubMed' }] };
  const cr = { via: 'Crossref', doi: '10.1/p', title: 'A paper on hydrides', journal: 'Nature', year: 2023, url: 'v', authors: ['Jane Doe', 'Ann Roe'], place: '615(7951), 244-250', date: '2023-03-08', publisher: 'Springer', notices: [{ sort: 'correction', doi: '10.1/n', via: 'Crossref' }, { sort: 'correction', doi: '10.1/p', date: '2023-03-24', via: 'Retraction Watch, through Crossref' }] };
  const asked = { doi: '10.1/p', title: null, pmid: null };
  const s = sayStatus({ ...gather([pm, cr], asked), failed: [] });
  assert.match(s.text, /2 authors: Jane Doe, Ann Roe\. Venue: Nature 615\(7951\), 244-250\. Published 8 March 2023 by Springer\./);
  assert.equal(s.text.match(/10\.1\/n/g).length, 1);
  assert.match(s.text, /no separate notice DOI/);
  // PubMed's record, merged with Crossref's, is not denied
  assert.doesNotMatch(sayStatus({ ...gather([{ ...pm, notices: [] }, { ...cr, notices: [] }], asked), failed: [] }).text, /holds no record/);
  assert.equal(names(['a', 'b', 'c'], 2), 'a, b and 1 more');
});

test('a paper told by its people, venue and year is looked up by those, not by a subject', async () => {
  const { introducedAsked, rankIntroduced } = await import('../src/academic/introduced.js');
  const a = introducedAsked('What did Castro and Liskov introduce at OSDI 1999?');
  assert.deepEqual([a.people, a.year, a.venue, a.words], [['Castro', 'Liskov'], 1999, 'OSDI', []]);
  assert.deepEqual(introducedAsked('Which algorithm did Rivest, Shamir and Adleman publish in 1978?').people, ['Rivest', 'Shamir', 'Adleman']);
  assert.deepEqual(introducedAsked('What was proposed by Diffie and Hellman in 1976?').people, ['Diffie', 'Hellman']);
  for (const q of ['What did studies published in 2020 show about vitamin D?', 'What did Geoffrey Hinton publish in 2012?', 'What did Castro and Liskov introduce?']) assert.equal(introducedAsked(q), null, q);
  const p = (title, year, cites, authors) => ({ title, year, cites, authors, abstract: '' });
  const both = ['Miguel Castro', 'Barbara H. Liskov'];
  const got = rankIntroduced([p('Weak Consistency', 1999, 9000, ['Atul Adya', 'Barbara H. Liskov']), p('A Correctness Proof', 1999, 63, both), p('Practical Byzantine fault tolerance', 1999, 6061, both), p('Proactive recovery', 2002, 9999, both)], a);
  assert.deepEqual(got.map((x) => x.title), ['Practical Byzantine fault tolerance', 'A Correctness Proof']);
  // one surname and a year fit many people
  const one = introducedAsked('What did Shor introduce in 1994?');
  assert.equal(rankIntroduced([p('Sutures in surgery', 1994, 500, ['A. Shor'])], one).length, 0);
  assert.equal(rankIntroduced([p('Algorithms for quantum computation', 1994, 500, ['Peter W. Shor'])], one, ['Algorithms for Quantum Computation']).length, 1);
});

test('a line announcing the task is no part of the topic', async () => {
  const { readAsk } = await import('../src/academic/ask.js');
  const a = readAsk('Electrochemistry bibliography check: cite a peer-reviewed 2023-2025 study on low-iridium PEM water electrolysis catalysts with exact DOI, full title, lead authors, year, and journal.');
  assert.equal(a.topic, 'low-iridium PEM water electrolysis catalysts');
  assert.deepEqual([a.from, a.to], [2023, 2025]);
});

test('a meeting abstract is no peer-reviewed study', async () => {
  const { allowed } = await import('../src/academic/search.js');
  const p = { title: 'Low iridium loadings', type: 'article', year: 2024, journal: 'ECS Meeting Abstracts' };
  assert.equal(allowed(p, { peerReviewed: true }), false);
  assert.equal(allowed({ ...p, journal: 'Journal of The Electrochemical Society' }, { peerReviewed: true }), true);
  assert.equal(allowed(p, {}), true);
});

test('the quote under a paper is its own finding, not an earlier study', async () => {
  const { pointOf } = await import('../src/academic/search.js');
  const abstract = 'Our previous study has demonstrated that a novel antagonist, LJ-1888, ameliorates fibrosis in the obstructed kidney. The present study examined the protective effects of LJ-2698 on diabetic kidney disease. LJ-2698 effectively prevented kidney injuries such as albuminuria and fibrosis in diabetic mice as much as losartan.';
  const said = pointOf({ abstract });
  assert.match(said, /LJ-2698 effectively prevented/); assert.match(said, /present study examined/); assert.doesNotMatch(said, /LJ-1888/);
});

test('scattered words of a subject do not make a paper on it', async () => {
  const { withPair } = await import('../src/academic/search.js');
  const a = { title: 'Residual chars as sorbents for flue gas mercury capture', abstract: 'A direct sorbent. Char is cooled in air. Carbon content was high.' };
  const b = { title: 'Solid sorbents for direct air capture', abstract: '' };
  assert.deepEqual(withPair([a, b], 'direct air carbon capture sorbent energetics'), [b]);
  assert.deepEqual(withPair([a], 'direct air carbon capture sorbent energetics'), [a]);
  assert.deepEqual(withPair([a, b], 'mercury sorbents'), [a, b]);
});

test('a quoted subject is searched as a subject, and instructions are not part of it', () => {
  const a = readAsk('Search peer-reviewed scholarly literature for "AlphaFold protein structure prediction accuracy" and provide verifiable paper titles, DOIs, publication years, and match scope.');
  assert.equal(a.title, null);
  assert.equal(a.topic, 'AlphaFold protein structure prediction accuracy');
  assert.equal(readAsk('Who wrote the paper "Attention Is All You Need"?').title, 'Attention Is All You Need');
  assert.equal(readAsk('Identify peer-reviewed literature on gene therapy from 2023 to 2024 and list the first results.').topic, 'gene therapy');
});

test('the match scope says how each paper met the subject', () => {
  assert.match(sayScope([{ title: 'AlphaFold accuracy', abstract: '' }, { title: 'AlphaFold', abstract: 'its accuracy' }, { title: 'Proteins', abstract: '' }], 'AlphaFold accuracy'), /one has every word of it in the title, one in the title and abstract together, one matches by related wording/);
});

test('the DOI and first author are said outright when asked for', async () => {
  const { askedFacts } = await import('../src/academic/search.js');
  const p = { doi: '10.1/x', authors: ['Ann Bee', 'Cy Dee'] };
  assert.equal(askedFacts(p, 'Which DOI and first author belong to "T"?'), 'DOI is 10.1/x and its first author is Ann Bee');
  assert.equal(askedFacts(p, 'What is the DOI of "T"?'), 'DOI is 10.1/x');
  assert.equal(askedFacts(p, 'Who is the first author of "T"?'), 'first author is Ann Bee');
  assert.equal(askedFacts(p, 'Find papers on T'), '');
  assert.equal(askedFacts({ authors: [] }, 'DOI and first author of T'), '');
});

test('what is asked about a paper is not its subject', async () => {
  const { withoutFacts, readAsk } = await import('../src/academic/ask.js');
  const q = 'Who is the first author of the 1953 Nature paper on the structure of DNA, and what is its DOI?';
  assert.equal(withoutFacts(q), 'the 1953 Nature paper on the structure of DNA?');
  const a = readAsk(q);
  assert.equal(a.topic, 'structure of DNA'); assert.equal(a.journal, 'Nature'); assert.equal(a.from, 1953);
  assert.equal(withoutFacts('What is the DOI of the paper on penicillin by Fleming?'), 'the paper on penicillin by Fleming?');
  assert.equal(withoutFacts('Find papers on authorship and DOI use'), 'Find papers on authorship and DOI use');
});

test('the model is asked for the paper, not for its DOI', async () => {
  const { plainAsk, askedFacts } = await import('../src/academic/search.js');
  assert.equal(plainAsk('What is the DOI of the paper that introduced CRISPR-Cas9 genome editing?'), 'Find the paper that introduced CRISPR-Cas9 genome editing');
  assert.equal(plainAsk('Who are the authors of the paper that introduced BERT, and in what year was it published?'), 'Find the paper that introduced BERT');
  assert.equal(plainAsk('Find papers on BERT'), 'Find papers on BERT');
  assert.equal(askedFacts({ authors: ['A', 'B', 'C', 'D'] }, 'Who are the authors of the paper that introduced BERT?'), 'authors are A, B, C, D');
});

test('of two named papers a year apart, the earlier one introduced the thing', async () => {
  const { earliestFirst } = await import('../src/academic/search.js');
  const mali = { title: 'Mali', known: true, year: 2013, cites: 10000 }, jinek = { title: 'Jinek', known: true, year: 2012, cites: 20000 }, old = { title: 'Old', known: true, year: 2009, cites: 20000 }, small = { title: 'Small', known: true, year: 2012, cites: 1200 };
  assert.equal(earliestFirst([mali, jinek], { first: true })[0].title, 'Jinek');
  assert.equal(earliestFirst([mali, old, small], { first: true })[0].title, 'Mali');
  assert.equal(earliestFirst([mali, jinek], { first: false })[0].title, 'Mali');
});

test('a title matches whichever dash it is written with', async () => {
  const { sameTitle } = await import('../src/academic/search.js');
  assert.ok(sameTitle('A Programmable Dual-RNA–Guided DNA Endonuclease in Adaptive Bacterial Immunity', 'A programmable dual-RNA-guided DNA endonuclease in adaptive bacterial immunity'));
  assert.ok(!sameTitle('Cas9-guided editing', 'Cas12-guided editing'));
});

test('of one author and year, the far better known paper is the one meant', async () => {
  const { earliestFirst } = await import('../src/academic/search.js');
  const a = { title: 'Genetical implications', known: true, year: 1953, cites: 3170, authors: ['Watson'] }, b = { title: 'Molecular structure', year: 1953, cites: 20188, authors: ['Watson'] }, c = { ...b, title: 'Other', authors: ['Else'] };
  const r = earliestFirst([a, c, b], { single: true });
  assert.equal(r[0].title, 'Molecular structure'); assert.ok(r[0].known); assert.equal(r.length, 3);
  assert.equal(earliestFirst([a, c], { single: true })[0].title, 'Genetical implications');
});

test('a paper is reported before the notice that retracts it', async () => {
  const { statusAsked, isNotice, gather, groundsOf } = await import('../src/academic/status.js');
  const { earliestFirst } = await import('../src/academic/search.js');
  const t = 'Amelioration of Conditions and Symptoms Through Spiritual Energy Therapy: Randomized Controlled Trial';
  assert.equal(statusAsked(`Find "${t}" by Trivedi and colleagues (2025) and report its journal, DOI and any retraction or correction notice.`)?.title, t);
  assert.equal(statusAsked(`Find the retraction notice for "${t}"`), null);
  assert.equal(statusAsked(`Find "${t}" and report its journal and DOI`), null);
  assert.ok(isNotice(`RETRACTION: ${t}`)); assert.ok(isNotice('Correction to: A study of cells')); assert.ok(!isNotice(`RETRACTED: ${t}`)); assert.ok(!isNotice('Correction of anaemia in kidney disease'));
  const g = gather([{ via: 'Crossref', doi: '10.1/n', title: `RETRACTION: ${t}`, notices: [{ sort: 'retraction', doi: null, via: 'Crossref' }] }, { via: 'Crossref', doi: '10.1/p', title: `RETRACTED: ${t}`, notices: [{ sort: 'retraction', doi: '10.1/n', via: 'Crossref' }] }], { title: t });
  assert.deepEqual(g.papers.map((p) => p.doi), ['10.1/p']); assert.equal(g.notices[0].doi, '10.1/n');
  assert.equal(earliestFirst([{ title: `RETRACTION: ${t}`, year: 2026 }, { title: t, year: 2025 }], {})[0].title, t);
  assert.match(groundsOf('The article has been retracted by agreement. Issues regarding the control group remain unresolved. The conclusions are unreliable. The authors disagree with the retraction.'), /control group remain/);
});

test('the record of one titled paper comes alone, with the details asked for', async () => {
  const { askedList, recordOnly } = await import('../src/academic/search.js');
  const title = 'Night storage of tram current in rooftop flywheels';
  const list = [P({ title, exact: true, known: true, doi: '10.1/t' }), P({ title: 'Flywheels in trams' }), P({ title, exact: true, known: true, journal: null, doi: '10.2/pre' })];
  list.splice(1, 0, P({ title: `${title} in Oslo`, exact: true, known: true, doi: '10.3/longer' }));
  const q = `Pull up the record for '${title}' — I need the DOI, year, journal name, and lead author.`;
  assert.deepEqual(recordOnly(list, readAsk(q), q).map((p) => p.doi), ['10.1/t', '10.2/pre']);
  assert.equal(askedList(list[0], q, title), '- DOI: 10.1/t\n- Year: 2024\n- Journal: Sleep\n- Lead author: Ann B. Lee');
  for (const other of [`Find papers similar to "${title}" with DOI and year.`, `List 3 papers citing "${title}" with their DOI.`, `"${title}"`]) assert.equal(recordOnly(list, readAsk(other), other), null, other);
  assert.equal(recordOnly([list[2]], readAsk(q), q), null);
});

test('a journal named by one everyday word, and "and co-authors", are limits and not part of the subject', () => {
  const a = readAsk('Look for the 2005 Immunity paper by Katalin Karik\u00f3, Drew Weissman and co-authors about how modifying RNA nucleosides changes recognition by Toll-like receptors. What are the title and DOI?');
  assert.equal(a.author, 'Katalin Karik\u00f3'); assert.deepEqual(a.coauthors, ['Drew Weissman']);
  assert.equal(a.journal, 'Immunity'); assert.equal(a.from, 2005); assert.equal(a.to, 2005); assert.equal(a.placed, true);
  assert.doesNotMatch(a.topic, /immunity|co-authors|2005/i);
  // the same words as a subject are not a journal
  for (const q of ['Find 5 papers on Pain management in Diabetes', 'papers on Brain imaging and Stroke']) assert.equal(readAsk(q).journal, null, q);
});

test('a "too busy" reply is asked again, and is never taken for "nothing found"', async () => {
  const { steady } = await import('../src/facts.js');
  const busy = { error: { code: 'cirrussearch-too-busy-error' } }, good = { query: { search: [{ title: 'Canberra' }] } };
  let n = 0;
  assert.equal(await steady(async () => (++n < 3 ? busy : good), [1, 1]), good); assert.equal(n, 3);
  await assert.rejects(steady(async () => busy, [1, 1]), /too-busy/);
  // any other reply, a missing page included, is handed on as it is
  const missing = { error: { code: 'missingtitle' } };
  assert.equal(await steady(async () => missing, [1]), missing);
});

test('"focusing on research published between ..." and years said twice are not part of the subject', () => {
  const r = readAsk('recent academic articles discussing the impact of climate change on Arctic sea ice extent, focusing on research published between 2022 and 2023. 2022 2023', 2027);
  assert.equal(r.topic, 'climate change on Arctic sea ice extent');
  assert.deepEqual([r.from, r.to], [2022, 2023]);
  assert.equal(readAsk('Find papers on urban heat islands with a focus on recent studies.', 2027).topic, 'urban heat islands');
  // a year or a focus that is the subject stays
  assert.equal(readAsk('Find papers on the Paris Olympics 2024', 2027).topic, 'Paris Olympics 2024');
  assert.equal(readAsk('Find papers on cover crops, focusing on soil carbon, published in 2021', 2027).topic, 'cover crops, soil carbon');
});

test('a paper whose abstract is in another alphabet does not lead an English question', () => {
  const mk = (title, abstract, cites) => ({ title, abstract, cites, year: 2022, journal: 'J', places: [0], type: 'article' });
  const greek = mk('Climate change and Arctic sea ice extent', 'Η κλιματική αλλαγή είναι ένα φαινόμενο που απασχολεί τις τελευταίες δεκαετίες ολοένα και περισσότερο την ανθρωπότητα. Arctic sea ice extent, climate change.', 0);
  const english = mk('Arctic sea ice extent under climate change', 'We measure Arctic sea ice extent and how climate change alters it over four decades of records.', 3);
  const groups = [['Arctic sea ice'], ['climate change']];
  assert.equal(order([greek, english], { topic: 'climate change on Arctic sea ice extent', count: 5 }, groups, 2027)[0], english);
  // still listed, and asked for in Greek it loses nothing
  assert.equal(order([greek, english], { topic: 'climate change on Arctic sea ice extent', count: 5 }, groups, 2027).length, 2);
  assert.equal(unreadable(greek.abstract, 'κλιματική αλλαγή'), false);
});

test('a database to query, the number of records and what to report are no part of the subject', () => {
  const a = readAsk('Bibliography verification: Query Europe PMC for top-cited journal papers covering JAK STAT signaling between 2022 and 2023 and list the first three records. Report DOI, lead author, publication year and title for each.', 2027);
  assert.equal(a.topic, 'JAK STAT signaling');
  assert.equal(a.count, 3);
  assert.deepEqual([a.from, a.to, a.cited], [2022, 2023, true]);
  const b = readAsk('Query PubMed for papers on coral bleaching and list the top two papers.', 2027);
  assert.equal(b.topic, 'coral bleaching');
  assert.equal(b.count, 2);
  assert.match(readAsk('Find papers on query optimisation and list the first three papers on join ordering', 2027).topic, /join ordering/);
  assert.match(readAsk('Papers on gender bias in school report cards').topic, /report cards/);
});

test('asked for recent papers, those of the last five years come before much-cited old ones', () => {
  const a = readAsk('Find 3 recent papers on coral bleaching', 2027);
  assert.equal(a.recent, true);
  for (const q of ['Find papers on coral bleaching', 'recent papers on coral bleaching since 2010', 'Which paper first described recent coral bleaching in Fiji?', 'papers on coral bleaching from the last 20 years']) assert.equal(readAsk(q, 2027).recent, false, q);
  const p = (title, year, cites) => ({ title, year, cites, abstract: 'We studied coral bleaching.', journal: 'J', places: [0] });
  const list = [p('Coral bleaching and reefs', 1999, 4678), p('Coral bleaching in 2024', 2024, 90)];
  const groups = [['coral'], ['bleaching']];
  const years = (ask) => order(list, ask, groups, 2027).map((x) => (x.p ?? x).year);
  assert.deepEqual(years(a), [2024, 1999]);
  assert.deepEqual(years(readAsk('most cited recent papers on coral bleaching', 2027)), [2024, 1999]);
  assert.deepEqual(years(readAsk('papers on coral bleaching', 2027)), [1999, 2024]);
});
