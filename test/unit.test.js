import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readQuestion } from '../src/question.js';
import { parsePubMed } from '../src/sources/papers.js';
import { mainWordings, rank } from '../src/retrieve.js';
import { checkDraft, findings, keySentence } from '../src/synthesis.js';

const pad = ' This sentence only makes the abstract long enough to be considered by the ranking step in this test, and says nothing else.'.repeat(2);
const P = [
  { title: 'Coffee and mortality: a meta-analysis', year: 2024, kind: 'systematic review or meta-analysis', cites: 10, abstract: `RESULTS: Risk ratio 0.85 (95% CI 0.82 to 0.89) in 1,279,804 people.${pad} CONCLUSION: Coffee was associated with lower mortality.`, url: 'a', doi: '1' },
  { title: 'Caffeine and survival', year: 2020, kind: 'study', cites: 3, abstract: `No clear effect of caffeine on survival was found in 412 patients.${pad}`, url: 'b', doi: '2' },
];

test('questions become topics, without the task words', () => {
  const a = readQuestion("Summarize what the latest studies say about coffee's effect on longevity, across multiple sources.");
  assert.deepEqual(a.terms, ['coffee', 'longevity']);
  assert.equal(a.recent, true);
  assert.ok(a.concepts[1].includes('mortality'));
  assert.deepEqual(readQuestion('What does research say about remote work and employee productivity?').terms, ['remote work', 'employee', 'productivity']);
});

test('a figure that is not in the cited source removes the sentence', () => {
  const r = checkDraft('Coffee was linked to lower mortality, risk ratio 0.85 [1]. It cut deaths by 40% [1]. One study of 412 patients found no clear effect [2].', P);
  assert.equal(r.kept, 2);
  assert.match(r.dropped[0], /40%/);
});

test('a figure credited to the wrong source removes the sentence', () => {
  assert.equal(checkDraft('The risk ratio was 0.85 [2].', P).kept, 0);
  assert.equal(checkDraft('The risk ratio was 0.85 [1][2].', P).kept, 1);
});

test('uncited sentences and citations to sources that do not exist are removed', () => {
  assert.equal(checkDraft('Coffee is good for you. It extends life [7].', P).kept, 0);
});

test('thousands separators and markdown do not break the check', () => {
  assert.equal(checkDraft('**Data covered 1279804 people [1].**', P).kept, 1);
});

test('ranking drops retracted papers, protocols, duplicates and off-topic papers', () => {
  const ask = readQuestion('coffee and longevity');
  const extra = [{ ...P[0] }, { ...P[0], title: 'Coffee and mortality again', doi: '3', kind: 'retracted' }, { ...P[0], title: 'Coffee and mortality: protocol', doi: '4', kind: 'protocol' }, { ...P[0], title: 'Tractor maintenance', abstract: `Tractors.${pad}`, doi: '5' }];
  assert.deepEqual(rank([...P, ...extra], ask).map((p) => p.url), ['a', 'b']);
});

test('the quoted sentence is the conclusion', () => {
  assert.equal(keySentence(P[0], [['coffee'], ['mortality']]), 'Coffee was associated with lower mortality.');
});

test('PubMed records are read with labels, entities and their own DOI', () => {
  const xml = '<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">42</PMID><Article><Journal><JournalIssue><PubDate><Year>2023</Year></PubDate></JournalIssue><Title>J Test</Title></Journal><ArticleTitle>Tea &amp; sleep: H<sub>2</sub>O.</ArticleTitle><ELocationID EIdType="doi" ValidYN="Y">10.1/ABC</ELocationID><Abstract><AbstractText Label="RESULTS" NlmCategory="RESULTS">Rose by 5&#xb7;2 (p&lt;0.05).</AbstractText><AbstractText Label="CONCLUSIONS">It helps.</AbstractText></Abstract><PublicationTypeList><PublicationType UI="x">Meta-Analysis</PublicationType></PublicationTypeList></Article></MedlineCitation><PubmedData><ArticleIdList><ArticleId IdType="doi">10.9/other</ArticleId></ArticleIdList></PubmedData></PubmedArticle></PubmedArticleSet>';
  const [p] = parsePubMed(xml);
  assert.equal(p.title, 'Tea & sleep: H2O'); assert.equal(p.year, 2023); assert.equal(p.doi, '10.1/abc');
  assert.equal(p.abstract, 'RESULTS: Rose by 5·2 (p<0.05). CONCLUSIONS: It helps.'); assert.equal(p.kind, 'systematic review or meta-analysis');
});

test('citation style and unusual characters do not cost a correct sentence', () => {
  const r = checkDraft('Coffee was linked to lower mortality, risk ratio 0.85. [1] Data covered 1\u202f279\u202f804 people【1】. Caffeine showed no clear effect in 412 patients.[2]', P);
  assert.equal(r.dropped.length, 0); assert.equal(r.kept, 3);
  assert.equal(checkDraft('It cut deaths by 40%. [1]', P).kept, 0);
});

import { parseArxiv } from '../src/sources/papers.js';
import { coverage as cov2 } from '../src/retrieve.js';
test('arXiv entries are read with their abstracts', () => {
  const xml = '<feed><entry><id>http://arxiv.org/abs/2401.00001v1</id><published>2024-01-02T00:00:00Z</published><title>Calendar and cycle ageing of LFP cells</title><summary>We study ageing of lithium iron phosphate cells under storage and cycling over two years.</summary></entry></feed>';
  const [p] = parseArxiv(xml);
  assert.equal(p.title, 'Calendar and cycle ageing of LFP cells');
  assert.equal(p.year, 2024);
  assert.equal(p.kind, 'preprint');
  assert.equal(p.url, 'http://arxiv.org/abs/2401.00001v1');
});
test('a phrase also matches when its words appear in another order', () => {
  assert.equal(cov2([['cycle aging']], 'Aging of cells under cycling and storage'), 1);
  assert.equal(cov2([['switching loss']], 'Loss mechanisms during switching transients'), 1);
  assert.equal(cov2([['switching loss']], 'Conduction behaviour of SiC devices'), 0);
});

test('debate wording is not searched for, and a broken search plan still yields its terms', async () => {
  const { readQuestion } = await import('../src/question.js');
  const { planConcepts } = await import('../src/synthesis.js');
  const t = readQuestion('What are the main arguments for and against the use of nuclear energy as a primary power source, considering safety?').terms;
  assert.ok(t.includes('nuclear energy'));
  assert.ok(!t.includes('arguments') && !t.includes('against') && !t.includes('primary'));
  assert.deepEqual(planConcepts('{"concepts":[["heat pumps","heat pump"],["cost" "price"],["emissions"]]}'), [['heat pumps', 'heat pump'], ['emissions']]);
});

test('a drafted synthesis without a certainty statement gets one', async () => {
  const { withCertainty } = await import('../src/synthesis.js');
  const used = [{ kind: 'systematic review or meta-analysis' }, { kind: 'study' }, { kind: 'study' }];
  assert.match(withCertainty('A [1].', used), /How certain: moderate at best, since this rests on 1 review among 3 sources/);
  assert.match(withCertainty('A [1].', [{ kind: 'study' }, { kind: 'study' }]), /2 primary studies and no systematic review/);
  assert.equal(withCertainty('Certainty is low [1].', used), 'Certainty is low [1].');
});

test('a rate-limited model hands over to the fallback model, and stays skipped while limited', async () => {
  process.env.LLM_API_KEY = 'test-only';
  process.env.LLM_MODEL = 'main-model';
  process.env.LLM_BASE_URL = 'https://api.groq.com/openai/v1';
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const { model } = JSON.parse(opts.body);
    asked.push(model);
    if (model === 'main-model') return new Response('{}', { status: 429, headers: { 'retry-after': '30' } });
    return new Response(JSON.stringify({ choices: [{ message: { content: `from ${model}` } }] }), { status: 200 });
  };
  try {
    const { chat, llmModel } = await import('../src/llm.js');
    assert.equal(await chat([{ role: 'user', content: 'x' }]), 'from qwen/qwen3.8-27b');
    assert.equal(llmModel(), 'qwen/qwen3.8-27b');
    assert.equal(await chat([{ role: 'user', content: 'y' }]), 'from qwen/qwen3.8-27b');
    assert.deepEqual(asked, ['main-model', 'qwen/qwen3.8-27b', 'qwen/qwen3.8-27b']);
  } finally {
    globalThis.fetch = real;
    delete process.env.LLM_API_KEY; delete process.env.LLM_MODEL; delete process.env.LLM_BASE_URL;
  }
});

test('models out of daily requests are passed over for the next in the chain', async () => {
  process.env.LLM_API_KEY = 'test-only';
  process.env.LLM_MODEL = 'daily-main';
  process.env.LLM_BASE_URL = 'https://api.groq.com/openai/v1';
  const asked = [];
  const real = globalThis.fetch;
  const dailyOut = '{"error":{"message":"Rate limit reached on requests per day (RPD): Limit 100, Used 100"}}';
  globalThis.fetch = async (url, opts) => {
    const { model } = JSON.parse(opts.body);
    asked.push(model);
    if (model === 'daily-main' || model === 'qwen/qwen3.8-27b') return new Response(dailyOut, { status: 429, headers: { 'retry-after': '2' } });
    return new Response(JSON.stringify({ choices: [{ message: { content: `from ${model}` } }] }), { status: 200 });
  };
  try {
    const { chat } = await import('../src/llm.js');
    assert.equal(await chat([{ role: 'user', content: 'x' }]), 'from openai/gpt-oss-20b');
    // no same-model retry on a daily limit, and both are skipped next time
    assert.deepEqual(asked, ['daily-main', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
    await chat([{ role: 'user', content: 'y' }]);
    assert.equal(asked.at(-1), 'openai/gpt-oss-20b');
    assert.equal(asked.length, 4);
  } finally {
    globalThis.fetch = real;
    delete process.env.LLM_API_KEY; delete process.env.LLM_MODEL; delete process.env.LLM_BASE_URL;
  }
});

test('a question on what drives a topic skips papers on what the topic drives', async () => {
  const { asExposure, rank } = await import('../src/retrieve.js');
  const { readQuestion, CAUSE_Q } = await import('../src/question.js');
  const t = ['climate change', 'global warming'];
  assert.ok(asExposure('Climate change- and environment-related factors and diabetes: an umbrella review', t));
  assert.ok(asExposure("Motivating factors of farmers' adaptation behaviors to climate change in China", t));
  assert.ok(asExposure('Upland Methane Sinks Under Climate Change: Global Patterns', t));
  assert.ok(!asExposure('Climate change: causes, consequences, solutions', t));
  assert.ok(!asExposure('Human influence on climate change', t));
  assert.ok(CAUSE_Q.test('What are the key factors influencing climate change according to recent studies?'));
  assert.ok(!CAUSE_Q.test('Does exercise reduce depression in adults?'));
  const q = readQuestion('What are the key factors influencing climate change according to recent studies?');
  assert.deepEqual(q.terms, ['climate change']);
  assert.equal(q.causeOf, true);
  const ab = 'x'.repeat(250);
  const P = [
    { url: 'a', title: 'Climate change and diabetes risk: a meta-analysis', abstract: ab, kind: 'systematic review or meta-analysis', cites: 9, year: 2025 },
    { url: 'b', title: 'Drivers of climate change: a review', abstract: ab, kind: 'review', cites: 1, year: 2024 },
    { url: 'c', title: 'Attribution of climate change to anthropogenic emissions', abstract: ab, kind: 'study', cites: 1, year: 2023 },
    { url: 'd', title: 'Sources of climate change forcing', abstract: ab, kind: 'study', cites: 1, year: 2023 },
  ];
  const ask = { concepts: [t], causeOf: true };
  assert.deepEqual(rank(P, ask).map((p) => p.url).sort(), ['b', 'c', 'd']);
  assert.ok(rank(P, { concepts: [t] }).some((p) => p.url === 'a'));
});

test('a question that names no topic is recognised, and one that does is not', () => {
  for (const q of ['does the evidence support a positive effect?', 'Is the evidence strong?']) assert.equal(readQuestion(q).noTopic, true, q);
  for (const q of ['Does the evidence support a positive effect of exercise on depression?', 'Do heat pumps work?', 'Is minimum wage good?']) assert.equal(readQuestion(q).noTopic, false, q);
  assert.deepEqual(readQuestion('Does the evidence support a positive effect of exercise on depression?').terms, ['exercise', 'depression']);
});

test('with several concepts, papers titled on the main one come first', () => {
  const p = (title, i) => ({ title, abstract: `${title}. We study test-time compute and chain-of-thought reasoning in language models. ${'More text here. '.repeat(15)}`, year: 2025, cites: 10, kind: 'study', doi: `10.1/${i}` });
  const concepts = [['test-time compute'], ['chain-of-thought'], ['pretraining scale'], ['reasoning']];
  const got = rank([p('Chain-of-Thought Reasoning Prompts and Pretraining Scale', 9), ...['A', 'B', 'C', 'D'].map((x, i) => p(`Scaling Test-Time Compute ${x}`, i))], { concepts, recent: false });
  assert.match(got[0].title, /Test-Time Compute/);
  assert.equal(got.slice(0, 4).filter((x) => /Test-Time/.test(x.title)).length, 4);
});

test('the main concept is also searched by its shorter wording', () => {
  assert.deepEqual(mainWordings(['test-time compute scaling', 'inference compute', 'test-time compute']), ['test-time compute scaling', 'test-time compute']);
  assert.deepEqual(mainWordings(['coffee']), ['coffee']);
});

test('the most cited paper on the main concept keeps a place among the sources', () => {
  const p = (title, i, cites) => ({ title, abstract: `${title}. We study test-time compute, reasoning and chain-of-thought. ${'More text here. '.repeat(15)}`, year: 2025, cites, kind: 'study', doi: `10.1/${i}` });
  const rows = Array.from({ length: 9 }, (_, i) => p(`Chain-of-Thought Reasoning with Test-Time Compute ${i}`, i, 20));
  const got = rank([...rows, p('Test-Time Compute Beats Parameters', 99, 3000)], { concepts: [['test-time compute'], ['chain-of-thought'], ['reasoning']], recent: false });
  assert.ok(got.slice(0, 3).some((x) => x.cites === 3000));
});

test('the second provider answers when the main model is out of requests, and its failure is survived', async () => {
  Object.assign(process.env, { LLM_API_KEY: 'k-one', LLM_MODEL: 'main-x', LLM_BASE_URL: 'https://api.groq.com/openai/v1', LLM2_API_KEY: 'k-two', LLM2_MODEL: 'second-x,second-y' });
  const asked = []; let secondStatus = 200;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    if (String(url).endsWith('/models')) return new Response('{}', { status: secondStatus });
    const { model } = JSON.parse(o.body);
    asked.push([new URL(url).host, model, o.headers.authorization]);
    if (model === 'main-x') return new Response('requests per day (RPD): Limit 100', { status: 429 });
    if (secondStatus === 429 && model === 'second-x') return new Response(`${'x'.repeat(400)} GenerateRequestsPerDayPerProjectPerModel-FreeTier`, { status: 429 });
    if (/^second/.test(model) && secondStatus === 401) return new Response('bad key k-two', { status: 401 });
    return new Response(JSON.stringify({ choices: [{ message: { content: `from ${model}` } }] }));
  };
  try {
    const { chat, checkSecond } = await import('../src/llm.js');
    assert.equal(await chat([{ role: 'user', content: 'x' }]), 'from second-x');
    assert.deepEqual(asked, [['api.groq.com', 'main-x', 'Bearer k-one'], ['generativelanguage.googleapis.com', 'second-x', 'Bearer k-two']]);
    assert.match(await checkSecond(), /key accepted/);
    // Gemini names the daily quota late in a long reply; its next model has a quota of its own
    secondStatus = 429;
    assert.equal(await chat([{ role: 'user', content: 'z' }]), 'from second-y');
    secondStatus = 401;
    assert.match(await chat([{ role: 'user', content: 'y' }]), /^from (?:openai|qwen)/);
    const said = await checkSecond();
    assert.match(said, /HTTP 401/); assert.ok(!said.includes('k-two'));
  } finally {
    globalThis.fetch = real;
    for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM2_API_KEY', 'LLM2_MODEL']) delete process.env[k];
  }
});

test('NIST documents are recognised by number, and make the answer on them certain', async () => {
  const { nistIds } = await import('../src/sources/papers.js');
  const { withCertainty } = await import('../src/synthesis.js');
  assert.deepEqual(nistIds(['Uses FIPS 203, 204, and 205 and SP 800-208.', 'FIPS 203/204 in practice; FIPS 203 again']).map((x) => x.join(' ')), ['FIPS 203', 'FIPS 204', 'FIPS 205', 'SP 800-208']);
  assert.deepEqual(nistIds(['nothing here, 203 people']), []);
  assert.match(withCertainty('A [1].', [{ kind: 'official standard' }, { kind: 'study' }]), /high on what the standards are.*1 other source/);
});

test('limits a question sets on years, peer review and reference details are kept', async () => {
  const { readQuestion, yearLimits } = await import('../src/question.js');
  const { rank } = await import('../src/retrieve.js');
  const { details } = await import('../src/synthesis.js');
  const q = readQuestion('Synthesize peer-reviewed studies published since 2021 on bridge corrosion sensors, citing exact DOIs, venues and citation counts.');
  assert.deepEqual([q.from, q.to, q.peerReviewed, q.details], [2021, null, true, true]);
  assert.ok(!q.terms.some((t) => /doi|venue|citation/.test(t)), q.terms.join());
  assert.deepEqual(yearLimits('research from 2018 to 2020 on sleep'), { from: 2018, to: 2020 });
  assert.deepEqual(yearLimits('papers from the past five years on sleep', 2026), { from: 2021, to: null });
  assert.deepEqual(yearLimits('How has sea level changed since 2005?'), { from: null, to: null });
  const p = (title, year, kind) => ({ title, year, kind, cites: 1, abstract: `${title} `.repeat(12) });
  const got = rank([p('Bridge corrosion sensors A', 2019, 'study'), p('Bridge corrosion sensors B', 2023, 'preprint'), p('Bridge corrosion sensors C', 2023, 'study')], { concepts: [['bridge'], ['corrosion']], from: 2021, peerReviewed: true });
  assert.deepEqual(got.map((x) => x.title), ['Bridge corrosion sensors C']);
  assert.equal(details({ journal: 'Wear', doi: '10.1/x', cites: 0, citesKnown: false }), 'Venue: Wear. DOI: https://doi.org/10.1/x. Cited by: not known.');
});

test('a figure from the question passes the check, and a lost opening sentence is noticed', async () => {
  const { checkDraft } = await import('../src/synthesis.js');
  const papers = [{ title: 'T', abstract: 'Accuracy was 91%.', year: 2024 }];
  const d = 'Since 2022 accuracy reached 91% [1]. It was 44% elsewhere [1].';
  assert.equal(checkDraft(d, papers).lostOpening, true);
  const c = checkDraft(d, papers, 'studies since 2022?');
  assert.deepEqual([c.kept, c.dropped.length, c.lostOpening], [1, 1, false]);
});

test('an abbreviation or an open bracket does not end a sentence', async () => {
  const { sentences } = await import('../src/synthesis.js');
  assert.deepEqual(sentences('Accuracy differed (99.8 % vs. 96.4 % overall) [1]. Smith et al. 2024 agreed [2]. The end [3].'), ['Accuracy differed (99.8 % vs. 96.4 % overall) [1].', 'Smith et al. 2024 agreed [2].', 'The end [3].']);
  assert.deepEqual(sentences('It was seen (A. 5 cases) [1]. Next [2].'), ['It was seen (A. 5 cases) [1].', 'Next [2].']);
  assert.deepEqual(sentences('There is no. 4 results [1].').length, 1);
});

test('aspects a question only lists are not required, and one-country studies rank lower', async () => {
  const { withoutAspects } = await import('../src/question.js');
  const { oneplace } = await import('../src/retrieve.js');
  const cs = [['wind power', 'wind energy'], ['noise'], ['cost', 'economics']];
  assert.deepEqual(withoutAspects('Arguments for wind power, considering noise and cost?', cs), [cs[0]]);
  assert.deepEqual(withoutAspects('Does noise from wind power matter?', cs), cs);
  assert.equal(oneplace('Wind power economics in Kenya', 'arguments for wind power'), true);
  assert.equal(oneplace('Wind power economics in Kenya', 'wind power in Kenya'), false);
  assert.equal(oneplace('Wind power economics: a global review', 'arguments for wind power'), false);
});

test('each listed aspect gets a source about the main topic', async () => {
  const { byAspect } = await import('../src/retrieve.js');
  const p = (title, cites) => ({ title, cites, year: 2024, kind: 'study', abstract: `${title}. `.repeat(12) });
  const out = byAspect([p('Wind power turbine paint', 900), p('Wind power cost trends', 50), p('Wind power safety record', 5), p('Solar cost', 999)], { concepts: [['wind power']], aspects: [['safety'], ['cost']], question: 'wind power?' });
  assert.deepEqual(out.map((x) => x.title), ['Wind power safety record', 'Wind power cost trends']);
});

test('a paper found in two databases keeps the citation count one of them gives', () => {
  const row = (title, doi, cites, url) => ({ title, doi, cites, url, year: 2020, kind: 'study', abstract: `Coffee and mortality.${pad}` });
  const r = rank([row('Coffee and mortality in adults', '9', 0, 'pubmed'), row('Coffee and mortality in adults', '9', 640, 'epmc'), row('Coffee and mortality in Oslo', '8', 0, 'x')], { concepts: [['coffee'], ['mortality']] });
  assert.equal(r.length, 2); assert.equal(r[0].cites, 640);
});

test('phrases are searched in the singular and the plural', async () => {
  const { bothNumbers } = await import('../src/retrieve.js');
  assert.deepEqual(bothNumbers(['sglt2 inhibitor', 'heat pumps', 'therapy', 'mindfulness', 'cbt']), ['sglt2 inhibitor', 'sglt2 inhibitors', 'heat pumps', 'heat pump', 'therapy', 'therapies', 'mindfulness', 'cbt']);
});

test('one member of a class does not crowd out the class', async () => {
  const { varied } = await import('../src/retrieve.js');
  const P2 = ['Atorvastatin A', 'Atorvastatin B', 'Atorvastatin C', 'Statins D', 'Statins E'].map((title, i) => ({ title, score: 10 - i }));
  const c = { concepts: [['statins', 'atorvastatin']], question: 'Do statins prevent stroke?' };
  assert.deepEqual(varied(P2, c).map((p) => p.title.slice(-1)).join(''), 'ABDEC');
  assert.deepEqual(varied(P2, { ...c, question: 'Does atorvastatin prevent stroke?' }), P2);
});

test('a reply cut off mid-sentence goes to the next model, and Gemini gets room to finish', async () => {
  Object.assign(process.env, { LLM_API_KEY: 'k-one', LLM_MODEL: 'main-cut', LLM_BASE_URL: 'https://api.groq.com/openai/v1', LLM2_API_KEY: 'k-two', LLM2_MODEL: 'gemini-cut,gemini-whole' });
  const real = globalThis.fetch; const room = {};
  globalThis.fetch = async (url, o) => {
    const { model, max_tokens } = JSON.parse(o.body); room[model] = max_tokens;
    const cut = /cut/.test(model);
    return new Response(JSON.stringify({ choices: [{ finish_reason: cut ? 'length' : 'stop', message: { content: cut ? 'They reduced the' : 'They reduced deaths.' } }] }));
  };
  try {
    const { chat } = await import('../src/llm.js');
    assert.equal(await chat([{ role: 'user', content: 'x' }], { maxTokens: 900 }), 'They reduced deaths.');
    assert.equal(room['main-cut'], 900); assert.ok(room['gemini-whole'] >= 8000);
  } finally {
    globalThis.fetch = real;
    for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM2_API_KEY', 'LLM2_MODEL']) delete process.env[k];
  }
});

test('a model that hangs leaves time for the next one', async () => {
  Object.assign(process.env, { LLM_API_KEY: 'k-one', LLM_MODEL: 'main-hangs', LLM_BASE_URL: 'https://api.groq.com/openai/v1', LLM2_API_KEY: 'k-two', LLM2_MODEL: 'quick-one' });
  const real = globalThis.fetch;
  globalThis.fetch = (url, o) => (JSON.parse(o.body).model === 'main-hangs'
    ? new Promise((_, no) => { o.signal.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { name: 'AbortError' }))); })
    : Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: 'quick answer' } }] }))));
  try {
    const { chat } = await import('../src/llm.js');
    assert.equal(await chat([{ role: 'user', content: 'x' }], { timeoutMs: 8000 }), 'quick answer');
  } finally {
    globalThis.fetch = real;
    for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM2_API_KEY', 'LLM2_MODEL']) delete process.env[k];
  }
});

test('drug classes named in full are one concept, with their short names', () => {
  const a = readQuestion('Synthesize studies on sodium-glucose cotransporter 2 inhibitors in kidney disease with citations.');
  assert.deepEqual(a.terms, ['sodium-glucose cotransporter 2 inhibitors', 'kidney', 'disease']);
  assert.ok(a.concepts[0].includes('sglt2 inhibitors'));
  assert.equal(readQuestion('Do SGLT2 inhibitors protect the kidneys?').terms[0], 'sglt2 inhibitors');
});

test('a figure whose source spaces its thousands is recognised', () => {
  const p = [{ title: 'T', year: 2021, cites: 0, abstract: 'We pooled 15 trials with 20 241 patients (HR 0·86).' }];
  assert.equal(checkDraft('Across 15 trials, 20241 patients had HR 0.86 [1].', p).kept, 1);
  assert.equal(checkDraft('Across 15 trials, 20,241 patients had HR 0.86 [1].', p).kept, 1);
  assert.equal(checkDraft('Across 15 trials, 20341 patients had HR 0.86 [1].', p).kept, 0);
});

test('a percentage that follows from the ratio beside it is accepted, any other is not', () => {
  const p = [{ title: 'T', year: 2021, cites: 0, abstract: 'Mortality HR 0.86 (95% CI 0.79-0.94) in 20241 patients.' }];
  assert.equal(checkDraft('Deaths fell by 14% (HR 0.86) [1].', p).kept, 1);
  assert.equal(checkDraft('Deaths fell by 24% (HR 0.86) [1].', p).kept, 0);
  assert.equal(checkDraft('Deaths fell by 20% (HR 0.80) [1].', p).kept, 0);
  assert.equal(checkDraft('Deaths fell in 14 trials (HR 0.86) [1].', p).kept, 0);
});

test('a phrase loses broad one-word synonyms, a single word keeps its own', async () => {
  const { withoutBroad } = await import('../src/synthesis.js');
  assert.deepEqual(withoutBroad(['workplace productivity', 'job performance', 'performance', 'efficiency']), ['workplace productivity', 'job performance']);
  assert.deepEqual(withoutBroad(['productivity', 'performance']), ['productivity', 'performance']);
  assert.deepEqual(withoutBroad(['sleep deprivation', 'insomnia']), ['sleep deprivation', 'insomnia']);
});

test('a paper on measuring a quantity is not one on its effect', async () => {
  const { asMeasured } = await import('../src/retrieve.js');
  const c = [['battery cell'], ['cell temperature', 'temperature']];
  assert.equal(asMeasured('Online estimation of cell temperature in packs', c), true);
  assert.equal(asMeasured('Cell temperature monitoring with fibre sensors', c), true);
  assert.equal(asMeasured('Effect of temperature on battery cell ageing', c), false);
  assert.equal(asMeasured('Temperature-dependent ageing for cell temperature estimation', c), false);
});

test("a draft's own inference is cut and its citation kept", async () => {
  const { withoutInference } = await import('../src/synthesis.js');
  assert.equal(withoutInference('Ageing sped up at 45 °C, implying shorter life in hot climates [2]. Cost fell [1].'), 'Ageing sped up at 45 °C [2]. Cost fell [1].');
  assert.equal(withoutInference('Losses rose with load [1].'), 'Losses rose with load [1].');
});

test('test conditions are not search terms', () => {
  assert.deepEqual(readQuestion('How does cooling at 25 degC and 1200 V alter inverter reliability?').terms.filter((t) => /\d|deg/.test(t)), []);
  assert.ok(readQuestion('What followed the 2008 financial crisis in housing?').terms.includes('2008'));
});

test('each part of a question gets a source when one is to be had', async () => {
  const { everyPart } = await import('../src/retrieve.js');
  const mk = (title, i) => ({ title, abstract: `${title}. ${'Measured in the laboratory under controlled conditions. '.repeat(6)}`, year: 2020, cites: 5, kind: 'study', doi: `10.1/${i}`, url: `u${i}` });
  const heat = Array.from({ length: 7 }, (_, i) => mk(`Heat pump noise in houses, part ${'abcdefg'[i]}`, i));
  const cost = mk('Running cost of a heat pump', 9);
  const ask = { concepts: [['heat pump'], ['noise'], ['running cost']], question: 'noise and running cost of heat pumps' };
  const out = everyPart(heat, [...heat, cost], ask);
  assert.ok(out.slice(0, 7).some((p) => p.url === 'u9'));
  assert.equal(out.length, 8);
  assert.equal(everyPart(heat, [...heat, cost], { ...ask, concepts: ask.concepts.slice(0, 2) }), heat);
});

import { answerHits, hitList } from '../src/hits.js';
test('a list of papers in the question is totalled, not searched for', async () => {
  const q = 'Synthesize citation totals, year span and open-access count across these 3 hits for "zinc colds randomized": PMID 1234567 (2001, 1,200 cit, OA=N); PMID 2345678 (2010, 300 cit, OA=Y); PMID 3456789 (2015, 100 cit, OA=Y).';
  const l = hitList(q);
  assert.deepEqual(l.map((x) => [x.id, x.year, x.cites, x.oa]), [['1234567', 2001, 1200, false], ['2345678', 2010, 300, true], ['3456789', 2015, 100, true]]);
  assert.deepEqual(hitList('Synthesize studies on zinc and colds, e.g. PMID 1234567.'), []);
  assert.deepEqual(hitList('Summarize evidence on sleep in 2020 and 2021 across 1000000 people.'), []);
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ resultList: { result: [{ pmid: '1234567', title: 'Zinc for colds.', abstractText: 'Patients were randomly assigned.', pubYear: '2001', citedByCount: 1210, isOpenAccess: 'N' }, { pmid: '2345678', title: 'Iron for anaemia.', abstractText: '', pubYear: '2010', citedByCount: 300, isOpenAccess: 'Y' }] } }));
  try {
    const a = (await answerHits(q, l)).answer;
    assert.match(a, /total 1,600 citations \(1,200 \+ 300 \+ 100\)/); assert.match(a, /2001 to 2015 \(14 years\)/); assert.match(a, /2 of 3 are open access/);
    assert.match(a, /top anchor is PMID 1234567 "Zinc for colds" \(2001\), with 1,200 citations, 75% of the total and 4\.0 times/);
    assert.match(a, /PMID 2345678 "Iron for anaemia" does not mention/); assert.doesNotMatch(a, /PMID 1234567 "Zinc for colds" does not mention/);
  } finally { globalThis.fetch = real; }
});

test('figures stated early in an unlabelled abstract reach the draft', async () => {
  const { findings } = await import('../src/synthesis.js');
  const filler = 'This sentence only sets the scene and says nothing measured at all about anything. ';
  const abstract = `${filler.repeat(16)}The pellet reached an ionic conductivity of 1.04 mS/cm at 25 °C. ${filler.repeat(4)}It is promising.`;
  assert.match(findings({ abstract }), /1\.04 mS\/cm/); assert.ok(findings({ abstract }).length <= 1301);
  assert.equal(findings({ abstract: 'Short. All of it 5 mS.' }), 'Short. All of it 5 mS.');
});

test('"leading studies" puts the field\'s most cited papers first', () => {
  const p = (title, cites) => ({ title, cites, year: 2023, kind: 'study', abstract: `${title} `.repeat(12), url: title });
  const ps = [p('Garnet conductivity one', 1), p('Garnet conductivity two', 900)];
  const q = readQuestion('Synthesize leading peer-reviewed studies on garnet conductivity');
  assert.equal(q.leading, true); assert.equal(rank(ps, { ...q, concepts: [['garnet'], ['conductivity']] })[0].cites, 900);
});

test('a list of titles with DOI links is totalled, and off-topic hits are named', async () => {
  const q = 'Synthesize these 2 OpenAlex hits for "sodium ion battery cathode": "Commentary: The Widget Project" (2013, APL Materials, 1,500 cites, https://doi.org/10.1063/1.111); "Sodium-ion batteries: cathode review" (2017, Chem Rev, 500 cites, https://doi.org/10.1039/c6x). Give total citations, open-access count, anchor paper, and topical relevance caveats.';
  const l = hitList(q);
  assert.deepEqual(l.map((x) => [x.kind, x.id, x.year, x.cites]), [['DOI', '10.1063/1.111', 2013, 1500], ['DOI', '10.1039/c6x', 2017, 500]]);
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ results: [
    { doi: 'https://doi.org/10.1063/1.111', title: 'Commentary: The Widget Project', publication_year: 2013, cited_by_count: 1500, open_access: { is_oa: true }, abstract_inverted_index: { Widgets: [0] } },
    { doi: 'https://doi.org/10.1039/c6x', title: 'Sodium-ion batteries: cathode review', publication_year: 2017, cited_by_count: 500, open_access: { is_oa: false }, abstract_inverted_index: { Cathodes: [0] } }] }));
  try {
    const a = (await answerHits(q, l)).answer;
    assert.match(a, /total 2,000 citations/); assert.match(a, /1 of 2 is open access/); assert.match(a, /"Commentary: The Widget Project" does not mention/);
    assert.doesNotMatch(a, /cathode review" does not mention/); assert.match(a, /from OpenAlex/);
    // neither database replies: the titles given are still judged, and nothing is claimed of abstracts
    globalThis.fetch = async () => new Response('busy', { status: 503 });
    const q2 = q.replace(/10\.1063\/1\.111/, '10.1063/1.222');
    const b = (await answerHits(q2, hitList(q2))).answer;
    assert.match(b, /total 2,000 citations/); assert.match(b, /Widget Project" does not mention .* in its title \(no abstract could be read\)/); assert.doesNotMatch(b, /mention every word/);
  } finally { globalThis.fetch = real; }
});

test('economy questions: the country is a preference, and medical staffing reviews do not lead', async () => {
  const { economyQuestion, withoutPlace, rank } = await import('../src/retrieve.js');
  const question = 'Impact of artificial intelligence on the job market in the United States';
  assert.equal(economyQuestion(question), true);
  assert.equal(economyQuestion('Effect of shift work on employment of nurses in hospitals'), false);
  const ask = { question, concepts: [['artificial intelligence', 'ai'], ['united states', 'usa', 'us'], ['employment', 'jobs', 'workforce']], terms: ['artificial intelligence', 'united states', 'employment'] };
  const wide = withoutPlace(ask);
  assert.deepEqual(wide.terms, ['artificial intelligence', 'employment']);
  assert.deepEqual(wide.place, ['united states', 'usa']);
  const health = { ...ask, question: 'Diabetes prevalence in the United States' };
  assert.equal(withoutPlace(health), health);
  const abstract = 'Artificial intelligence and employment are studied here. '.repeat(5);
  const base = { abstract, year: 2024, via: 'OpenAlex' };
  const out = rank([
    { ...base, title: 'Artificial intelligence and the radiology workforce: a systematic review', kind: 'systematic review or meta-analysis', cites: 9, journal: 'Radiology', doi: 'a' },
    { ...base, title: 'Artificial intelligence and employment', kind: 'study', cites: 0, journal: 'Zenodo', repository: true, doi: 'b' },
    { ...base, title: 'Artificial intelligence and jobs: evidence from online vacancies', kind: 'study', cites: 400, journal: 'Journal of Labor Economics', doi: 'c' },
  ], wide, 2026);
  assert.equal(out[0].doi, 'c');
});

test('when few requests are left today, small jobs spare the main model and answers still get it', async () => {
  const { chat } = await import('../src/llm.js');
  const env = { ...process.env }; const real = globalThis.fetch;
  Object.assign(process.env, { LLM_API_KEY: 'k', LLM_MODEL: 'spare/main', LLM_BASE_URL: 'https://api.groq.com/openai/v1' });
  delete process.env.LLM2_API_KEY; process.env.LLM_FALLBACK_MODEL = 'spare/small'; // other tests leave the usual one resting
  const asked = [];
  let left = '80';
  globalThis.fetch = async (_, o) => { asked.push(JSON.parse(o.body).model); return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { headers: { 'x-ratelimit-remaining-requests': left } }); };
  try {
    await chat([], { light: true });
    left = '12';
    await chat([], { light: true });
    await chat([], { light: true });
    await chat([]);
    assert.deepEqual(asked, ['spare/main', 'spare/main', 'spare/small', 'spare/main']);
  } finally { globalThis.fetch = real; for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM2_API_KEY', 'LLM_FALLBACK_MODEL']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; } }
});

test('a ratio whose interval includes 1 is marked as not significant, others are left alone', async () => {
  const { markInsignificant } = await import('../src/synthesis.js');
  assert.equal(markInsignificant('Risk rose, with a pooled relative risk of 1.09 (95 % CI 0.93\u20131.29) near plants [1]. Work raised it (OR = 1.75; 95 % CI 1.17\u20132.64) [2].'),
    'Risk rose, with a pooled relative risk of 1.09 (95 % CI 0.93\u20131.29, not statistically significant) near plants [1]. Work raised it (OR = 1.75; 95 % CI 1.17\u20132.64) [2].');
  const said = 'The change was not significant (RR = 1.29; 95% CI 0.77-2.16) [1].';
  assert.equal(markInsignificant(said), said);
  const weight = 'Weight fell by 3.59 kg (95% CI -4.59 to -2.59) [1].';
  assert.equal(markInsignificant(weight), weight);
});

test('studies described in the question are the evidence', async () => {
  const { givenStudies, checkGiven } = await import('../src/given.js');
  const q = 'Synthesize comparing sodium-ion (Na-ion) vs LiFePO4 (LFP) cycle life when Study A tests Na-ion at 0.5C/25 C (3000 cycles) and Study B tests LFP at 2C/45 C (2500 cycles).';
  assert.deepEqual(givenStudies(q), [{ label: 'Study A', text: 'tests Na-ion at 0.5C/25 C (3000 cycles)' }, { label: 'Study B', text: 'tests LFP at 2C/45 C (2500 cycles)' }]);
  assert.equal(givenStudies('Trial 1: 12% fewer strokes (n=400). Trial 2: no change (n=90). What do they show together?').length, 2);
  assert.deepEqual(givenStudies('Study a new drug for 12 weeks and study b cells at 30 C'), []);
  assert.deepEqual(givenStudies('Synthesize studies on coffee and mortality since 2020'), []);
  const c = checkGiven('Study A reached 3,000 cycles at 0.5C. LFP usually lasts 6000 cycles. Study B reached 2500 cycles.', q);
  assert.equal(c.kept, 2);
  assert.equal(c.dropped.length, 1);
});

test('a question of fact is answered from the paragraphs that name what it asks about', async () => {
  const { passage, titlesIn } = await import('../src/facts.js');
  const text = ['Hugh Dalton was a British Labour politician who served as Chancellor of the Exchequer.', 'He was born in Neath in 1887 and studied economics at the London School of Economics.', 'He shaped Labour foreign policy in the 1930s, opposing pacifism throughout the decade.', 'The most important bill Dalton passed in the Churchill government was the Distribution of Industry Act, introduced in 1944.'].join('\n');
  const p = passage(text, 'The Distribution of Industry act was passed by a man who was prime minister when?');
  assert.match(p, /^Hugh Dalton was/);
  assert.match(p, /Distribution of Industry Act, introduced in 1944/);
  assert.doesNotMatch(p, /pacifism/);
  assert.deepEqual(titlesIn('Sure: {"titles": ["Hugh Dalton", "Hugh Dalton", "Clement Attlee"]}'), ['Hugh Dalton', 'Clement Attlee']);
  assert.deepEqual(titlesIn('no idea'), []);
});

test('questions of fact are told from questions of research', async () => {
  const { asksFact } = await import('../src/facts.js');
  for (const q of ['The Distribution of Industry act was passed by a man who was prime minister when?', 'Who designed the Sydney Opera House?', 'In which year was the Treaty of Utrecht signed?']) assert.ok(asksFact(q), q);
  for (const q of ['Synthesize the latest research findings on the impact of intermittent fasting on cognitive function.', 'What does research say about remote work and employee productivity?', 'What is the effect of Vitamin D on COVID-19 mortality?', 'Across the studies below, what is the overall picture on whether Mediterranean-style diets reduce cardiovascular events?', 'Is coffee good for longevity?', 'What are the main arguments for and against the use of nuclear energy as a solution to climate change, based on recent reports from organizations like the IPCC and the IEA?', 'What are the advantages of Electronic Health Records?']) assert.ok(!asksFact(q), q);
});

test('a question asking to reconcile differing results reads the landmark trials beside the reviews', async () => {
  const { wantsTrials, withTrials } = await import('../src/retrieve.js');
  const question = 'Do Mediterranean-style diets reduce cardiovascular events? Reconcile any differing results.';
  assert.ok(wantsTrials({ question }));
  assert.ok(!wantsTrials({ question: 'Do Mediterranean-style diets reduce cardiovascular events?' }));
  assert.ok(!wantsTrials({ question: 'Reconcile differing estimates of solar cell efficiency' }));
  const p = (title, kind, cites) => ({ title, kind, cites, year: 2018, doi: null, abstract: 'mediterranean diet cardiovascular events '.repeat(8), url: title });
  const reviews = ['a', 'b', 'c'].map((x) => p(`Mediterranean diet and cardiovascular events ${x}`, 'systematic review or meta-analysis', 50));
  const trials = [p('Primary prevention of cardiovascular events with a Mediterranean diet', 'randomised trial', 5000), p('Mediterranean diet and cardiovascular events, small', 'randomised trial', 3)];
  const out = withTrials(reviews, trials, { question, concepts: [['mediterranean diet'], ['cardiovascular events']] });
  assert.deepEqual(out.map((x) => x.kind[0]), ['s', 's', 'r', 's']);
});

test('a yes-or-no question about two named things is a question of fact', async () => {
  const { asksFact, pairIn, listsMeanings, meanings } = await import('../src/facts.js');
  assert.deepEqual(pairIn('Are Broughtonia and Perilla both types of mint?'), ['Broughtonia', 'Perilla']);
  assert.ok(pairIn("Were Darby O'Gill and the Little People and Dangal only produced by Walt Disney Pictures?").includes('Dangal'));
  assert.ok(asksFact('Are Broughtonia and Perilla both types of mint?'));
  assert.deepEqual(pairIn('Which magazine was started first, National Geographic or Scientific American?'), ['National Geographic', 'Scientific American']);
  assert.ok(!asksFact('Do statins and exercise lower cholesterol?'));
  assert.ok(!asksFact('Does evidence show Aspirin and Warfarin prevent stroke?'));
  assert.ok(listsMeanings('Dangal may refer to: Dangal (film)'));
  assert.deepEqual(meanings({ title: 'Broughtonia', text: 'Broughtonia may refer to:\n\nBroughtonia (bush cricket), a genus of insects\nBroughtonia (plant), a genus of orchids' }, 'types plant'), ['Broughtonia (plant)', 'Broughtonia (bush cricket)']);
  assert.ok(!listsMeanings('Perilla is a genus of plants in the mint family.'));
});

test('a bare verdict is joined to the sentence that supports it', async () => {
  const { joinVerdict } = await import('../src/facts.js');
  assert.equal(joinVerdict('No. Broughtonia is an orchid genus [1].'), 'No, Broughtonia is an orchid genus [1].');
  assert.equal(joinVerdict('**Yes** – both are herbs [1].'), 'Yes, both are herbs [1].');
  assert.equal(joinVerdict('North America is larger [1].'), 'North America is larger [1].');
});

test('a title holding "and" is kept whole when a page has it', async () => {
  const { pairIn, wholeNames } = await import('../src/facts.js');
  const read = async (t) => (t === "Darby O'Gill and the Little People" ? { title: t, text: 'A 1959 film.' } : null);
  const q = "Were Darby O'Gill and the Little People and Dangal only produced by Walt Disney Pictures?";
  assert.deepEqual(await wholeNames(pairIn(q), q, read), ["Darby O'Gill and the Little People", 'Dangal', 'Walt Disney Pictures']);
  const m = 'Are Broughtonia and Perilla both types of mint?';
  assert.deepEqual(await wholeNames(pairIn(m), m, read), ['Broughtonia', 'Perilla']);
});

test('a yes or no is kept only for a yes-or-no question', async () => {
  const { verdictFor } = await import('../src/facts.js');
  assert.equal(verdictFor('Which magazine was started first, A or B?', 'Yes, B was started first [1].'), 'B was started first [1].');
  assert.equal(verdictFor('Are A and B both mints?', 'No. A is an orchid [1].'), 'No, A is an orchid [1].');
});

test('a sound opening part of a sentence survives a bad clause after it', () => {
  const p = [{ title: 'A', abstract: 'Eight trials, HR 0.86 (0.80-0.93).', year: 2021 }, { title: 'B', abstract: 'Seven trials, HR 0.88.', year: 2019 }];
  const c = checkDraft('The pooled hazard ratio for events was 0.86 (0.80-0.93) in one analysis[1] and 0.88 in a second analysis[2], while a third found 0.55[2].', p);
  assert.equal(c.text, 'The pooled hazard ratio for events was 0.86 (0.80-0.93) in one analysis[1] and 0.88 in a second analysis[2].');
  assert.deepEqual(c.dropped, ['while a third found 0.55[2].']);
  assert.equal(c.lostOpening, false);
  // a clause that only qualifies the next one cannot stand alone
  assert.equal(checkDraft('While the pooled hazard ratio for events was 0.86 in the first analysis[1], a third found 0.55[2].', p).kept, 0);
  assert.equal(checkDraft('Across the pooled analyses of trials (the first with 0.86 overall[1], the second with 0.55[2]) events fell.', p).kept, 0);
});

test('aspects a question lists are read from its own words', async () => {
  const { listedAspects } = await import('../src/question.js');
  assert.deepEqual(listedAspects('What are the arguments for wind power, considering environmental impact, safety, and economic viability based on recent reports?'), [['environmental impact'], ['safety'], ['economic viability']]);
  assert.deepEqual(listedAspects('Is wind power cheap in terms of cost?'), []);
  assert.deepEqual(listedAspects('Does coffee affect sleep?'), []);
});

test('a question that lists aspects is searched on its own topic', async () => {
  const { topicOnly } = await import('../src/question.js');
  const n = ['nuclear energy']; const extra = ['nuclear power adoption'];
  assert.deepEqual(topicOnly('Arguments for and against nuclear energy, considering safety and cost?', [n, ['energy']]), [n]);
  assert.deepEqual(topicOnly('How does nuclear energy fare in Japan, considering safety and cost?', [n, extra, ['japan']]), [n, ['japan']]);
});

test('what kind of answer is wanted is not a concept, and numbers are searched in both spellings', async () => {
  const { withoutTask, spellings } = await import('../src/question.js');
  const w = ['four-day work week'];
  assert.deepEqual(withoutTask([w, ['arguments'], ['economic research'], ['sociological impact']]), [w]);
  assert.deepEqual(withoutTask([['clinical trials']]), [['clinical trials']]);
  assert.deepEqual(spellings(w), ['four-day work week', '4-day work week', '4-day workweek', 'four-day workweek']);
  assert.deepEqual(spellings(['coffee', 'caffeine']), ['coffee', 'caffeine']);
});

test('arguments for and against something are not narrowed to a part the question never names', async () => {
  const { topicOnly } = await import('../src/question.js');
  const w = ['four-day work week'];
  assert.deepEqual(topicOnly('Arguments for and against a four-day work week?', [w, ['employee productivity']], false), [w]);
  assert.deepEqual(topicOnly('Arguments for and against screen limits for children?', [['screen limits'], ['children']], false), [['screen limits'], ['children']]);
});

test('a draft that loses much of its body is corrected, one that loses a sentence is not', async () => {
  const { needsCorrection } = await import('../src/synthesis.js');
  const c = { text: 'A [1]. B [2]. C [1].', kept: 3, lostOpening: false };
  assert.equal(needsCorrection({ ...c, dropped: ['x', 'y'] }), true);
  assert.equal(needsCorrection({ ...c, dropped: ['x'] }), false);
  assert.equal(needsCorrection({ ...c, dropped: [] }), false);
  assert.equal(needsCorrection({ ...c, kept: 6, dropped: ['x', 'y'] }), false);
});

test('the case for and against a remedy is searched by what it remedies, its cost and its safety', async () => {
  const { listedAspects } = await import('../src/question.js');
  assert.deepEqual(listedAspects('What are the main arguments for and against the use of nuclear energy as a solution to climate change, based on recent reports?'), [['climate change'], ['cost'], ['safety']]);
  assert.deepEqual(listedAspects('What are the pros and cons of a carbon tax as a way to reduce emissions?'), [['emissions'], ['cost'], ['safety']]);
  assert.deepEqual(listedAspects('Is nuclear energy a solution to climate change?'), []);
  assert.deepEqual(listedAspects('What are the main arguments for and against implementing a four-day work week, based on recent research?'), []);
});

test('the trials and reviews a question names are read from it', async () => {
  const { namedSources } = await import('../src/named.js');
  assert.deepEqual(namedSources('What do the Medical Research Council trial and the Cochrane review say?'), { cochrane: true, trials: ['Medical Research Council'] });
  assert.deepEqual(namedSources('What do the PREDIMED and Lyon Diet Heart studies show?').trials, ['PREDIMED', 'Lyon Diet Heart']);
  assert.deepEqual(namedSources("What does the Women's Health Initiative trial say about hormones?").trials, ["Women's Health Initiative"]);
  for (const q of ['What do European studies say about SGLT2 inhibitors?', 'Synthesize recent studies on Vitamin D and COVID-19 mortality.', 'Across the studies below, what is the picture?']) assert.deepEqual(namedSources(q), { cochrane: false, trials: [] }, q);
});

test('a change in a quantity is searched under the quantity', async () => {
  const { withQuantity } = await import('../src/question.js');
  assert.deepEqual(withQuantity(['emission reduction', 'reducing emissions'])[0], 'emissions');
  assert.deepEqual(withQuantity(['blood pressure reduction']), ['blood pressure', 'blood pressure reduction']);
  assert.deepEqual(withQuantity(['risk reduction']), ['risk reduction']);
  assert.deepEqual(withQuantity(['mortality', 'death']), ['mortality', 'death']);
});

test('a removed sentence on a named source asks for a rewrite', async () => {
  const { lostNamed } = await import('../src/synthesis.js');
  const papers = [{ named: true }, {}];
  assert.equal(lostNamed({ dropped: ['The review found 0.31 [1].'] }, papers), true);
  assert.equal(lostNamed({ dropped: ['Another found 0.31 [2].'] }, papers), false);
});

test('trivia about a singer, a team or a quoted work is told from research at once', async () => {
  const { asksFact } = await import('../src/facts.js');
  for (const q of ['OU812 was the second album to feature a vocalist that also played what instrument in "Finish What Ya Started"?', 'The director of Testing Ground was born in what city?', 'The director of the film Jaws was born in what city?', 'The river that flows through Prague empties into which river?', 'What role did the lead of "Example Street" play in Other Avenue?', 'Example United signed a player who had won what award in 1998?']) assert.ok(asksFact(q), q);
  for (const q of ['What causes "long COVID"?', 'What treatments work for "brain fog"?', 'Does exercise reduce depression in adults?', 'What interventions reduce hospital readmission after heart failure?', 'What is known about "long COVID" and which treatments are effective?', 'Which antihypertensive drugs lower stroke incidence, and in what dose?', 'Is remote work linked to productivity, and in what sectors?', 'What do we know about how sleep and memory interact?']) assert.ok(!asksFact(q), q);
});

test('a time unit the cited study never gives is not passed on', async () => {
  const { ownUnits } = await import('../src/units.js');
  const ev = [{ title: 'A', text: 'The time for amelioration (MD = -15.84, 95% CI (-17.02, -14.66)) was better.' }, { title: 'B', text: 'Colds were 1.3 days shorter. Mean age was 61.4.' }];
  assert.equal(ownUnits('Symptoms eased –15.84 days sooner [1]. Colds were 1.3 days shorter, at a mean age of 61.4 years [2].\nIt took 12 weeks [1].', ev), 'Symptoms eased –15.84 (unit not stated) sooner [1]. Colds were 1.3 days shorter, at a mean age of 61.4 years [2].\nIt took 12 weeks [1].');
});

test('an answer missing a database is kept for minutes, not hours', async () => {
  const { keepFor } = await import('../src/synthesis.js');
  assert.equal(keepFor('X. PubMed could not be read, so studies found only there are missing.'), 300_000);
  assert.equal(keepFor('X.'), 12 * 3600_000);
});

test('a condition and what is measured about it are searched as two things', async () => {
  const { splitMeasure } = await import('../src/synthesis.js');
  assert.deepEqual(splitMeasure('Does vitamin C shorten the common cold?', [['vitamin c'], ['common cold duration', 'duration of common cold', 'cold duration']]), [['vitamin c'], ['common cold', 'cold'], ['duration', 'shorten', 'length', 'days']]);
  // asked about in those words, or not naming the condition: left as planned
  assert.deepEqual(splitMeasure('Does sleep duration affect obesity?', [['sleep duration'], ['obesity']]), [['sleep duration'], ['obesity']]);
  assert.deepEqual(splitMeasure('Does zinc help with sniffles?', [['zinc'], ['common cold duration']]), [['zinc'], ['common cold duration']]);
  assert.deepEqual(splitMeasure('Do triptans ease migraine?', [['triptans'], ['migraine severity', 'headache pain'], ['severity']]), [['triptans'], ['migraine', 'headache pain'], ['severity']]);
});

test('a condition the plan names only beside its measure is searched too', async () => {
  const { splitMeasure } = await import('../src/synthesis.js');
  assert.deepEqual(splitMeasure('Do triptans make migraine attacks less severe?', [['triptans'], ['severity', 'migraine severity', 'pain intensity']]), [['triptans'], ['migraine'], ['severity', 'migraine severity', 'pain intensity']]);
  assert.deepEqual(splitMeasure('Do triptans ease migraine?', [['triptans'], ['migraine'], ['severity', 'migraine severity']]).length, 3);
});

test('an opening without a citation rests on what follows it, unless it has a figure of its own', async () => {
  const { withOpening } = await import('../src/synthesis.js');
  const c = { text: 'One review found more [2]. Another did not [1].', kept: 2, dropped: ['Short sleep is linked to a modestly higher risk of obesity.'], lostOpening: true };
  assert.equal(withOpening(c).text, 'Short sleep is linked to a modestly higher risk of obesity [1][2]. One review found more [2]. Another did not [1].');
  const f = { ...c, dropped: ['Short sleep raises the risk of obesity by 40% in every group studied.'] };
  assert.equal(withOpening(f), f);
  const same = { ...c, lostOpening: false };
  assert.equal(withOpening(same), same);
});

test('results headed "Data synthesis" and conclusions headed "and relevance" are both read', () => {
  const pad = 'Trials were sought in three databases and read by two people. '.repeat(26);
  const old = findings({ abstract: `Context: ${pad} Data Synthesis: Among 51342 women, aspirin lowered events (OR 0.88). Conclusions: Aspirin lowered events.` });
  assert.match(old, /OR 0\.88/); assert.match(old, /Conclusion: Aspirin lowered events/);
  const now = findings({ abstract: `Importance: ${pad} Results: Bleeding rose (HR 1.43). Conclusions and Relevance: Aspirin raised bleeding.` });
  assert.match(now, /HR 1\.43/); assert.match(now, /Conclusion: Aspirin raised bleeding\.$/);
});

test('symbols are searched by name, a varied temperature by its effect', async () => {
  const { inWords } = await import('../src/synthesis.js');
  const g = inWords('how junction temperature affects R_DS(on)', [['sic mosfet'], ['junction temperature'], ['r_ds on']]);
  assert.deepEqual(g[0], ['sic mosfet']);
  assert.ok(g[1].includes('temperature-dependent'));
  assert.equal(g[2][0], 'on-resistance');
  assert.deepEqual(inWords('x', [['1200 v sic mosfet', 'sic mosfet'], ['on\u2011resistance']]), [['sic mosfet'], ['on-resistance']]);
  assert.deepEqual(inWords('estimate the junction temperature', [['igbt'], ['junction temperature']])[1], ['junction temperature']);
});

test('a voltage class is read in either unit', async () => {
  const { ratingIn } = await import('../src/retrieve.js');
  const r = ratingIn('losses of `1200 V` SiC MOSFETs').re;
  for (const t of ['A 1200-V, 60-A module', '1.2 kV MOSFETs', '1200 V 14 mOhm']) assert.ok(r.test(t), t);
  for (const t of ['a 6.5 kV module', '11200 V', '3-kV']) assert.ok(!r.test(t), t);
  assert.equal(ratingIn('a 5 V supply'), null);
  assert.equal(ratingIn('green tea and vitamin V'), null);
});

test('predicting or calculating a quantity is not its effect', async () => {
  const { asMeasured } = await import('../src/retrieve.js');
  const c = [['sic mosfet'], ['junction temperature']];
  assert.ok(asMeasured('Support Vector Regressor-Based SiC MOSFET Junction Temperature Prediction', c));
  assert.ok(!asMeasured('Temperature-dependent switching loss of 1200 V SiC MOSFETs', c));
});

test('studies named in capitals are found without the word trial after them', async () => {
  const { capitalNames, namedSources } = await import('../src/named.js');
  assert.deepEqual(capitalNames('Does thrombectomy help after a stroke? Combine MR CLEAN with the pooled HERMES analysis of five trials.'), [{ name: 'MR CLEAN', pooled: false }, { name: 'HERMES', pooled: true }]);
  assert.deepEqual(namedSources('Compare SPRINT with ACCORD results on blood pressure').trials, ['SPRINT', 'ACCORD']);
  assert.deepEqual(namedSources('Combine DAPA-HF and EMPEROR-Reduced trials.').trials, ['DAPA-HF', 'EMPEROR-Reduced']);
  // abbreviations of methods, diseases and bodies are not studies
  for (const q of ['Is CRISPR-Cas9 safe in clinical trials of SCD?', 'What do studies say about NAFLD and COPD?', 'What do NIST FIPS 203 standards and studies say about ML-KEM?', 'DO STATINS HELP? STUDIES']) assert.deepEqual(namedSources(q).trials, [], q);
});

test('a claim about what the abstracts leave out is taken out of the draft', async () => {
  const { withoutInference } = await import('../src/synthesis.js');
  assert.equal(withoutInference('The effect in both strengthens confidence in the benefit, although longer-term outcomes and sub-populations were not addressed in these abstracts [1][2].'), 'The effect in both strengthens confidence in the benefit [1][2].');
  assert.equal(withoutInference('Pain fell, although mortality was not reduced [1].'), 'Pain fell, although mortality was not reduced [1].');
});

test('a side paper of a named trial on another matter is not its report', async () => {
  const { aboutSubject } = await import('../src/named.js');
  const bp = [['blood pressure', 'hypertension'], ['cardiovascular events']];
  assert.ok(!aboutSubject({ title: 'Effects of intensive glucose lowering on brain structure and function in type 2 diabetes (ACCORD MIND)', abstract: 'Blood pressure was also recorded.', cites: 500 }, bp));
  assert.ok(aboutSubject({ title: 'Effects of Intensive Blood-Pressure Control in Type 2 Diabetes Mellitus', abstract: '', cites: 0 }, bp));
  assert.ok(aboutSubject({ title: 'A randomized trial of intraarterial treatment for acute ischemic stroke', abstract: 'patients with a proximal arterial occlusion', cites: 5248 }, [['mechanical thrombectomy'], ['large-vessel occlusion']], 'MR CLEAN'));
});

test('most words of a subject in a title are enough to be on it', async () => {
  const { aboutSubject } = await import('../src/named.js');
  const bp = [['intensive blood pressure control'], ['cardiovascular events']];
  assert.ok(aboutSubject({ title: 'Effects of Intensive Systolic Blood Pressure Lowering on Cardiovascular Events: Reconciling Results From ACCORD BP and SPRINT', abstract: '', cites: 89 }, bp));
  assert.ok(!aboutSubject({ title: 'Effects of intensive glucose lowering on brain structure (ACCORD MIND)', abstract: '', cites: 500 }, bp));
});

test("a trial's chief report is told from its side papers, and its registry entry from namesakes", async () => {
  const { chief, trialOf } = await import('../src/named.js');
  assert.ok(chief({ title: 'A Randomized Trial of Intensive versus Standard Blood-Pressure Control', year: 2015, cites: 5000 }, 'SPRINT', 2026));
  assert.ok(!chief({ title: 'Orthostatic Hypotension in the ACCORD Blood Pressure Trial', year: 2016, cites: 80 }, 'ACCORD', 2026));
  assert.ok(chief({ title: 'Main results of the NEWTRIAL study', year: 2026, cites: 1 }, 'NEWTRIAL', 2026));
  const s = (acronym, count) => ({ protocolSection: { identificationModule: { acronym }, designModule: { enrollmentInfo: { count } } } });
  assert.equal(trialOf([s('MI-SPRINT', 9999), s('SPRINT', 30), s('SPRINT', 9361)], 'SPRINT').designModule.enrollmentInfo.count, 9361);
  assert.equal(trialOf([s('MI-SPRINT', 10)], 'SPRINT'), null);
});

test('a chief report that words the treatment its own way still counts', async () => {
  const { aboutSubject } = await import('../src/named.js');
  assert.ok(aboutSubject({ title: 'Endovascular thrombectomy after large-vessel ischaemic stroke: a meta-analysis of individual patient data from five randomised trials', abstract: '', cites: 6499 }, [['mechanical thrombectomy'], ['large-vessel occlusion']], 'HERMES'));
});

test('a question on a treatment that names its trials is research, not trivia', async () => {
  const { asksFact } = await import('../src/facts.js');
  const { namedSources } = await import('../src/named.js');
  const q = 'Do SGLT2 inhibitors reduce hospitalisation in heart failure? Combine DAPA-HF and EMPEROR-Reduced.';
  assert.ok(!asksFact(q));
  assert.deepEqual(namedSources(q).trials, ['DAPA-HF', 'EMPEROR-Reduced']);
  assert.ok(asksFact('Are Broughtonia and Perilla both types of mint?'));
});

test('a preprint is known by its DOI, and an answer never claims to have left out one it read', async () => {
  const { isPreprint } = await import('../src/retrieve.js');
  const { peerNote } = await import('../src/synthesis.js');
  const ax = { title: 'x', kind: 'study', doi: '10.48550/arxiv.2502.03373', cites: 5 };
  assert.ok(isPreprint(ax));
  assert.ok(!isPreprint({ kind: 'study', doi: '10.1038/s41586-020-2801-z', journal: 'Nature' }));
  assert.match(peerNote([{ kind: 'study', doi: '10.1/a' }, ax]), /but \[2\] was read from a preprint record/);
  assert.equal(peerNote([{ kind: 'study', doi: '10.1/a' }]), 'preprints and repository items left out');
  const ask = { concepts: [['coffee']], peerReviewed: true };
  const mk = (title, cites, doi) => ({ title, year: 2024, kind: 'study', cites, abstract: `Coffee.${pad}`, url: doi, doi });
  assert.deepEqual(rank([mk('Coffee one', 3, '10.48550/arxiv.1'), mk('Coffee two', 300, '10.48550/arxiv.2'), mk('Coffee three', 1, '10.1/b')], ask).map((p) => p.title).sort(), ['Coffee three', 'Coffee two']);
});

test('well-known papers the plan remembers are read only when real, cited and on the question', async () => {
  const { withLandmarks } = await import('../src/retrieve.js');
  const { planConcepts, planPapers } = await import('../src/synthesis.js');
  const reply = '{"concepts":[["test-time compute","inference scaling"],["reasoning"]],"papers":["Scaling LLM Test-Time Compute Optimally can be More Effective than Scaling Model Parameters"]}';
  assert.deepEqual(planConcepts(reply), [['test-time compute', 'inference scaling'], ['reasoning']]);
  assert.equal(planConcepts(reply.replace('"],["reasoning', '",["reasoning')).flat().some((t) => /Optimally/.test(t)), false);
  assert.equal(planPapers(reply).length, 1);
  assert.deepEqual(planPapers('{"concepts":[["a"]]}'), []);
  const mk = (title, cites, extra = {}) => ({ title, year: 2024, kind: 'study', cites, abstract: `Test-time compute for reasoning.${pad}`, url: title, doi: `10.1/${title.length}`, ...extra });
  const base = ['one a', 'two bb', 'three ccc'].map((t) => mk(t, 1));
  const ask = { concepts: [['test-time compute'], ['reasoning']] };
  assert.deepEqual(withLandmarks(base, [mk('landmark dddd', 900)], ask).map((p) => p.title), ['one a', 'two bb', 'landmark dddd', 'three ccc']);
  assert.equal(withLandmarks(base, [mk('retracted eeeee', 900, { kind: 'retracted' }), mk('uncited ffffff', 2), mk('off topic ggggggg', 900, { abstract: pad.repeat(2) })], ask), base);
});

test('one thing planned twice, once with a loose adjective, is one concept', async () => {
  const { withoutTwins } = await import('../src/synthesis.js');
  assert.deepEqual(withoutTwins([['intermittent fasting'], ['metabolic insulin sensitivity', 'homa-ir'], ['insulin sensitivity', 'insulin resistance']]), [['intermittent fasting'], ['insulin sensitivity', 'insulin resistance', 'homa-ir']]);
  // a real narrowing, or one with no twin, stays
  const kept = [['breast cancer screening'], ['breast cancer'], ['childhood obesity'], ['obesity'], ['metabolic syndrome']];
  assert.deepEqual(withoutTwins(kept), kept);
});

test('a much-cited meta-analysis outside life science is read first', async () => {
  const { withReviews } = await import('../src/retrieve.js');
  const mk = (title, cites, kind, over = {}) => ({ title, cites, kind, year: 2015, url: title, doi: null, abstract: 'Social media use and political participation were studied. '.repeat(6), ...over });
  const ask = { concepts: [['social media'], ['political engagement', 'political participation']], question: 'How does social media influence political engagement?' };
  const base = [mk('Social media and political engagement in Chile', 40, 'study'), mk('Social media and political participation in Jordan', 30, 'study')];
  const meta = mk('Social media use and participation: a meta-analysis of current research', 2061, 'systematic review or meta-analysis');
  assert.equal(withReviews(base, [meta], ask)[0].title, meta.title);
  assert.equal(withReviews(base, [mk('Social media and sleep: a meta-analysis', 900, 'systematic review or meta-analysis', { abstract: 'Sleep was worse. '.repeat(20) })], ask), base);
  assert.equal(withReviews(base, [{ ...meta, cites: 1 }], ask), base);
});

test('non-drug treatment as a whole is read kind by kind', async () => {
  const { treatmentFamily } = await import('../src/question.js');
  const groups = [['non-drug therapies', 'nonpharmacological'], ['chronic pain'], ['pain relief']];
  const f = treatmentFamily('Across the studies below, do non-drug therapies help chronic pain?', groups);
  assert.equal(f.condition[0], 'chronic pain'); assert.ok(f.kinds.length >= 5);
  assert.equal(treatmentFamily('Does acupuncture, a non-drug therapy, help chronic pain?', groups), null);
  assert.equal(treatmentFamily('Do opioids help chronic pain?', groups), null);
});

test('laboratory pain tests are left out of a treatment family', async () => {
  const { byAspect } = await import('../src/retrieve.js');
  const paper = (title) => ({ title, abstract: `${title}. `.repeat(6), cites: 50, year: 2020, kind: 'systematic review or meta-analysis' });
  const got = byAspect([paper('Spinal manipulation and pressure pain thresholds in asymptomatic and chronic pain populations'), paper('Spinal manipulation for chronic pain: a meta-analysis')], { question: 'q', family: true, aspects: [['spinal manipulation']], concepts: [['chronic pain']], terms: ['chronic pain'] });
  assert.deepEqual(got.map((p) => p.title), ['Spinal manipulation for chronic pain: a meta-analysis']);
});

test('two separate things asked about together are each read on their own', async () => {
  const { pairAsked } = await import('../src/question.js');
  const g = [['fluoride toothpaste'], ['powered toothbrushes', 'electric toothbrush'], ['oral health']];
  assert.deepEqual(pairAsked('what do they jointly show about whether fluoride toothpaste and powered toothbrushes improve oral health, and where do they diverge?', g), [g[0], g[1]]);
  assert.equal(pairAsked('Does the combination of fluoride toothpaste and powered toothbrushes improve oral health?', g), null);
  assert.equal(pairAsked('Does fluoride toothpaste improve oral health and quality of life?', g), null);
  const { eachSide } = await import('../src/retrieve.js');
  const p = (title, cites) => ({ title, abstract: `${title}. `.repeat(8), cites, year: 2015, kind: 'systematic review or meta-analysis' });
  const out = eachSide([[p('Fluoride toothpaste for caries', 900), p('Fluoride toothpaste dose and oral health', 100), p('Fluoride toothpaste for road paint', 90)], [p('Powered toothbrushes for plaque', 500)]], [p('A brush with a paste', 1)], { concepts: g, pair: [g[0], g[1]], question: 'q' });
  assert.deepEqual(out.slice(0, 2).map((x) => x.title), ['Fluoride toothpaste for caries', 'Powered toothbrushes for plaque']); assert.equal(out.length, 4);
});

test('an unsupported superlative is toned down, a sourced one is kept', async () => {
  const { noSuperlative } = await import('../src/synthesis.js');
  assert.equal(noSuperlative('The largest pooled analysis found X [1].', [{ title: 'a', abstract: 'b' }]), 'A large pooled analysis found X [1].');
  assert.equal(noSuperlative('The largest trial found X [1].', [{ title: 'a', abstract: 'the largest trial to date' }]), 'The largest trial found X [1].');
});

test('the review most cited per year now leads an older one', async () => {
  const { withCurrent } = await import('../src/retrieve.js');
  const r = (title, year, cites) => ({ title, year, cites, doi: title, kind: 'systematic review or meta-analysis', abstract: 'glp-1 receptor agonists cardiovascular outcomes '.repeat(8), journal: 'J', url: title });
  const old = r('GLP-1 receptor agonists and cardiovascular outcomes: review one', 2019, 900), mid = r('GLP-1 receptor agonists and cardiovascular outcomes: review two', 2021, 1349), fresh = r('GLP-1 receptor agonists and cardiovascular outcomes: review three', 2025, 360);
  const out = withCurrent([old], [old, mid, fresh], { concepts: [['glp-1 receptor agonists'], ['cardiovascular outcomes']], question: 'GLP-1 receptor agonists cardiovascular outcomes' }, 2026);
  assert.deepEqual(out.map((p) => p.year), [2021, 2025, 2019]);
});

test('one search that fails does not lose the others, and counts come from elsewhere', async () => {
  const { anyOf, countCites } = await import('../src/retrieve.js');
  assert.deepEqual(await anyOf([Promise.resolve([1]), Promise.reject(new Error('timed out'))]), [[1]]);
  await assert.rejects(anyOf([Promise.reject(new Error('timed out'))]), /timed out/);
  const [a, b] = await countCites([{ doi: '10.1/a', cites: 0 }, { doi: '10.1/b', cites: 7 }], async () => new Map([['10.1/a', { cites: 90 }]]));
  assert.deepEqual([a.cites, b.cites], [90, 7]);
});

test('where a trial ran is dropped from its name, and a spelled-out name is looked up by its initials', async () => {
  const { initialsOf, namedSources: sources } = await import('../src/named.js');
  assert.deepEqual(sources('Pull together the American National Lung Screening Trial and the Dutch-Belgian NELSON trial, including the downsides.').trials, ['National Lung Screening', 'NELSON']);
  assert.deepEqual(sources('What did the Scandinavian Simvastatin Survival Study and the Swedish Mammography trial find?').trials[0], 'Scandinavian Simvastatin Survival');
  assert.equal(initialsOf('National Lung Screening')[0], 'NLST');
  assert.deepEqual(initialsOf('NELSON'), []);
});

test('a named harm needs a cited source that speaks of it, and harm studies are pointed out', async () => {
  const { checkDraft: check, harmsNote } = await import('../src/synthesis.js');
  const ps = [{ title: 'Volume CT screening', abstract: 'Deaths fell. The rate ratio was 0.76.', year: 2020 }, { title: 'Overdiagnosis in CT screening', abstract: 'Some 18% of cancers were overdiagnosed.', year: 2014 }];
  const c = check('Deaths fell with a rate ratio of 0.76 [1]. Overdiagnosis was noted in the trial [1]. Overdiagnosis was 18% [2].', ps);
  assert.equal(c.dropped.length, 1);
  assert.match(c.text, /18% \[2\]/);
  assert.match(harmsNote('Does it work, including the downsides?', ps), /\[2\] is about them/);
  assert.equal(harmsNote('Does it work?', ps), '');
});

test('a first heart attack is primary prevention, and harms are looked for on their own', async () => {
  const { asStudied } = await import('../src/question.js');
  const { withHarms } = await import('../src/retrieve.js');
  const q = 'Do statins help prevent a first heart attack, and what are the side effects?';
  assert.deepEqual(asStudied(q, [['statins'], ['myocardial infarction'], ['adverse effects']]).map((g) => g[0]), ['statins', 'primary prevention']);
  assert.deepEqual(asStudied('Do statins lower mortality?', [['statins'], ['mortality']]).map((g) => g[0]), ['statins', 'mortality']);
  const p = (title, cites) => ({ title, cites, year: 2022, abstract: 'a'.repeat(300), kind: 'systematic review or meta-analysis' });
  const out = withHarms([p('Statins one', 9), p('Statins two', 9)], [p('Adverse events of statins', 300), p('Safety of aspirin', 900)], { concepts: [['statins']] }, 2026);
  assert.deepEqual(out.map((x) => x.title), ['Statins one', 'Statins two', 'Adverse events of statins']);
});

test('a hyphen in a title does not hide a part of the question', async () => {
  const { partsIn } = await import('../src/named.js');
  assert.equal(partsIn('Reduced Lung-Cancer Mortality with Volume CT Screening in a Randomized Trial', [['ct screening'], ['smokers'], ['lung cancer mortality']]), 2);
});

test('a stock verdict does not open the answer to a question that is not yes or no', async () => {
  const { plainOpening } = await import('../src/synthesis.js');
  assert.equal(plainOpening('Not for most people: the PREDIMED trial found less [1].', 'What do the PREDIMED trials say about diet?'), 'The PREDIMED trial found less [1].');
  assert.equal(plainOpening('Not for most people: harms offset it [1].', 'Should adults take aspirin?'), 'Not for most people: harms offset it [1].');
});

test('a named trial left without its main result has it quoted from its abstract', async () => {
  const { withNamedResults } = await import('../src/synthesis.js');
  const p = { named: true, kind: 'randomised trial', year: 2011, title: 'T', abstract: 'There were more cancers (rate ratio, 1.13; 95% confidence interval [CI], 1.03 to 1.23). There were 247 deaths from lung cancer in one group and 309 in the other, a relative reduction of 20.0% (95% CI, 6.8 to 26.7; P=0.004). Screening helps.' };
  const c = [['ct screening'], ['smokers'], ['lung cancer mortality']];
  const out = withNamedResults('Screening lowers deaths [1]. Positive tests were 24.2% [1].', [p], c);
  assert.match(out, /^Screening lowers deaths \[1\]\. The 2011 trial report states: "There were 247 deaths .*20\.0%.*" \[1\]\. Positive tests/);
  assert.equal(withNamedResults('Deaths fell 20.0% [1].', [p], c), 'Deaths fell 20.0% [1].');
});

test('whether an effect exists is not answered with whether it is worth doing', async () => {
  const { openingNote } = await import('../src/synthesis.js');
  assert.match(openingNote('Does CT screening of heavy smokers reduce deaths from lung cancer?'), /whether an effect exists/);
  assert.match(openingNote('What do the SPRINT and ACCORD trials show about blood pressure?'), /not a yes-or-no/);
  assert.equal(openingNote('Should healthy adults take aspirin to prevent heart attacks?'), '');
});

test('the main trial goes ahead of small papers, and an opening keeps its claim without the unproven figure', async () => {
  const { mainTrialFirst } = await import('../src/retrieve.js');
  const { withOpening } = await import('../src/synthesis.js');
  const p = (title, kind, cites, year) => ({ title, kind, cites, year, abstract: title });
  const ask = { question: 'Does aspirin prevent a first heart attack in elderly?', concepts: [['aspirin'], ['elderly']] };
  const small = p('Aspirin in the elderly: a note', 'review', 20, 2022), big = p('Aspirin in the healthy elderly', 'randomised trial', 1258, 2018), rev = p('Aspirin elderly review', 'systematic review or meta-analysis', 900, 2022);
  assert.deepEqual(mainTrialFirst([small, big], ask).map((x) => x.cites), [1258, 20]);
  assert.deepEqual(mainTrialFirst([rev, small, big], ask).map((x) => x.cites), [900, 1258, 20]);
  const c = withOpening({ text: 'One study found this [1]. Another did not [2].', kept: 2, lostOpening: true, dropped: ['No, aspirin does not prevent a first heart attack in older adults (HR 0.91, 0.8 to 1.1) [1].'] });
  assert.match(c.text, /^No, aspirin does not prevent a first heart attack in older adults \[1\]\[2\]\. One study/);
});

test('an opening that denies the effect does not begin with Yes', async () => {
  const { agreeingOpening } = await import('../src/synthesis.js');
  const q = 'Does aspirin prevent a first heart attack in older adults?';
  assert.match(agreeingOpening('Yes, the evidence does not show a clear preventive effect [1].', q), /^No, the evidence does not show/);
  assert.match(agreeingOpening('Yes, it reduces events but does not lower mortality [1].', q), /^Yes, it reduces/);
  assert.match(agreeingOpening('Yes, the drug works [1].', q), /^Yes/);
  assert.match(agreeingOpening('Yes, it does not work [1].', 'Does aspirin not work?'), /^Yes/);
});

test('studies given by their numbers are combined by arithmetic', async () => {
  const { numberedStudies, answerNumbered } = await import('../src/pooled.js');
  const q = 'Synthesise evidence on four-day work weeks and burnout (effect = burnout score). Studies: A(Brazil 2021 randomised trial) n=180 eff +0.34; B(Spain 2022 cohort study) n=800 eff +0.51; C(Spain 2018 cohort study) n=180 eff +0.64. Total N, sample-weighted effect, direction?';
  const s = numberedStudies(q);
  assert.deepEqual(s.map((x) => [x.name, x.n, x.effect]), [['Study A', 180, 0.34], ['Study B', 800, 0.51], ['Study C', 180, 0.64]]);
  assert.equal(s[0].about, 'Brazil 2021 randomised trial');
  const r = answerNumbered(q, s);
  assert.match(r.answer, /^Total N = 1,160; sample-weighted effect = \+0\.504; direction: positive, and the same in all 3/);
  assert.match(r.answer, /a higher burnout score, which for this outcome is worse/);
  const m = numberedStudies('Pool these. Studies: Lee 2019 (RCT): N=1,200, d = -0.20; Kim 2020 (cohort): N=300, d = 0.10. What is the weighted effect?');
  assert.deepEqual(m.map((x) => [x.n, x.effect]), [[1200, -0.2], [300, 0.1]]);
  assert.match(answerNumbered('', m).answer, /effect = −0\.140; direction: negative, but the studies disagree in sign/);
  assert.deepEqual(numberedStudies('Does a trial with n=500 and another with n=600 show that aspirin works?'), []);
  const v = (x) => numberedStudies(x).map((s) => [s.name, s.n, s.effect]);
  assert.deepEqual(v('Synthesize: Study A (n=120, effect size 0.30), Study B (n=300, effect size 0.10) and Study C (n=80, effect size -0.20). What is the sample-weighted mean effect?'), [['Study A', 120, 0.3], ['Study B', 300, 0.1], ['Study C', 80, -0.2]]);
  assert.deepEqual(v('Three trials of drug X: Trial 1: n = 50, SMD = 0.8. Trial 2: n = 150, SMD = 0.4. Give the pooled effect and total sample.'), [['Trial 1', 50, 0.8], ['Trial 2', 150, 0.4]]);
  assert.deepEqual(v('Combine these findings on remote work and productivity: A n=100 eff +0.2, B n=200 eff +0.4, C n=300 eff -0.1. Total N and weighted effect?'), [['Study A', 100, 0.2], ['Study B', 200, 0.4], ['Study C', 300, -0.1]]);
  const rr = numberedStudies('Studies: A(UK 2020 randomised trial) n=400 RR 0.80; B(US 2021 cohort study) n=600 RR 0.90. Total N, sample-weighted effect, direction?');
  assert.match(answerNumbered('', rr).answer, /^Total N = 1,000; sample-weighted ratio = 0\.860 \(0\.859 .*below 1, a lower risk, the same in both studies/);
  assert.deepEqual(numberedStudies('Combine the evidence: does n=500 or n=600 with d = 0.4 and a cohort with effect 0.3 of 20% matter?').length % 2, 0);
  assert.deepEqual(numberedStudies('Synthesise evidence: A n=100 RR 0.8; B n=200 eff 0.3. Total N?'), []);
});

test('participants of the main trials are added up from their own abstracts', async () => {
  const { totalAsked, enrolledIn, sayTotal } = await import('../src/totals.js');
  const { planTrials } = await import('../src/synthesis.js');
  const { chief } = await import('../src/named.js');
  assert.ok(totalAsked('noting the total participant count and effect sizes')); assert.ok(totalAsked('Include summed N and note scope')); assert.ok(!totalAsked('Does aspirin reduce total mortality?'));
  const coapt = 'Of the 614 patients who were enrolled in the trial, 302 were assigned to the device group and 312 to the control group.';
  const fr = 'We randomly assigned patients who had severe regurgitation to undergo repair (intervention group; 152 patients) or to receive medical therapy alone (control group; 152 patients).';
  const re = 'A total of 505 patients underwent randomization: 250 were assigned to the device group and 255 to the control group.';
  assert.deepEqual([coapt, fr, re, 'we randomly assigned 4744 patients with heart failure', 'We review the field.'].map(enrolledIn), [614, 304, 505, 4744, null]);
  const p = (trial, abstract) => ({ trial, abstract, kind: 'randomised trial' });
  const t = sayTotal([p('COAPT', coapt), { kind: 'systematic review or meta-analysis', abstract: 'A total of 1423 patients were included' }, p('MITRA-FR', fr), p('RESHAPE-HF2', re)]);
  assert.match(t, /COAPT 614 \[1\] \+ MITRA-FR 304 \[3\] \+ RESHAPE-HF2 505 \[4\] = 1,423 participants/); assert.match(t, /Reviews \[2\] are not added/);
  assert.equal(sayTotal([p('COAPT', coapt)]), '');
  assert.deepEqual(planTrials('{"concepts":[],"trials":["COAPT","MITRA-FR","the big one","RESHAPE-HF2"]}'), ['COAPT', 'MITRA-FR', 'RESHAPE-HF2']);
  const { chiefs } = await import('../src/named.js');
  const { shortNames } = await import('../src/totals.js');
  const main = { title: 'Transcatheter Repair', year: 2018, cites: 2466 }, late = { title: 'Five-Year Follow-up', year: 2023, cites: 220 }, fresh = { title: 'Transcatheter Valve Repair in Heart Failure', year: 2024, cites: 255 };
  assert.deepEqual(chiefs([late, main], 'COAPT', 2026), [main]); assert.deepEqual(chiefs([fresh], 'RESHAPE-HF2', 2026), [fresh]);
  const st = (acronym, count, refs) => ({ protocolSection: { identificationModule: { acronym }, designModule: { enrollmentInfo: { count } }, referencesModule: { references: Array(refs).fill({}) } } });
  assert.deepEqual(shortNames({ totalCount: 26, studies: [st('CLASP IID/IIF', 1247, 4), st('MITAVI', 1162, 0), st('Reshape-HF2', 505, 4)] }), ['RESHAPE-HF2']); assert.deepEqual(shortNames({ totalCount: 900, studies: [st('ABCD', 900, 9)] }), []);
});

test('trials that the sources name are found', async () => {
  const { trialsNamedIn } = await import('../src/totals.js');
  const papers = [{ title: 'Repair versus medical therapy: a meta-analysis', abstract: 'Three trials (COAPT, MITRA-FR and RESHAPE-HF2) with NT-proBNP and SGLT2 data in HFrEF were pooled.' }, { title: 'Reconciling the COAPT and RESHAPE-HF2 trials', abstract: '' }];
  assert.deepEqual(trialsNamedIn(papers, ['COAPT', 'MITRA-FR']), ['RESHAPE-HF2']);
  assert.deepEqual(trialsNamedIn([{ title: 'Hospitalization of Patients Treated With MitraClip: Insights From RESHAPE-HF2', abstract: '' }], []), ['RESHAPE-HF2']);
  assert.deepEqual(trialsNamedIn([{ title: 'Exercise for depression', abstract: 'Trials used the PHQ-9 and HAM-D.' }], []).includes('PHQ-9'), false);
});

test('a design paper or a follow-up does not stand for the main report of a trial', async () => {
  const { chiefs, aboutSubject } = await import('../src/named.js');
  const design = { title: 'Randomized investigation of the MitraClip device: Design and rationale of the RESHAPE-HF2 trial', year: 2024, cites: 14 };
  const result = { title: 'Transcatheter Valve Repair in Heart Failure with Moderate to Severe Mitral Regurgitation', year: 2024, cites: 255 };
  assert.deepEqual(chiefs([design, result], 'RESHAPE-HF2', 2026), [result]);
  assert.deepEqual(chiefs([design], 'RESHAPE-HF2', 2026), []);
  const topic = [['transcatheter edge-to-edge mitral-valve repair'], ['secondary mitral regurgitation']];
  assert.ok(aboutSubject({ title: 'Transcatheter Mitral-Valve Repair in Patients with Heart Failure', cites: 2466, abstract: '' }, topic, 'COAPT'));
  assert.ok(!aboutSubject({ title: 'Effects of Intensive Glucose Lowering in Type 2 Diabetes', cites: 5000, abstract: '' }, [['intensive blood pressure control'], ['cardiovascular events']], 'ACCORD'));
});

test('a trial is matched to the subject in its own wording', async () => {
  const { onSubject, wider } = await import('../src/totals.js');
  assert.ok(wider(['transcatheter edge-to-edge mitral valve repair']).includes('transcatheter mitral valve repair'));
  assert.ok(onSubject(['secondary mitral regurgitation'], 'patients with heart failure and functional mitral regurgitation'));
  assert.ok(!onSubject(['secondary mitral regurgitation'], 'patients with aortic stenosis'));
});

test('an uncited named trial is restored even when it shares a figure with the text', async () => {
  const { withNamedResults } = await import('../src/synthesis.js');
  const p = (trial, year, abstract) => ({ trial, year, abstract, named: true, kind: 'randomised trial', title: trial });
  const papers = [p('COAPT', 2018, 'Hospitalization for heart failure was lower (hazard ratio, 0.53; 95% confidence interval [CI], 0.40 to 0.70).'), p('RESHAPE-HF2', 2024, 'Hospitalization for heart failure was lower with the device (rate ratio, 0.64; 95% confidence interval [CI], 0.48 to 0.85).')];
  const out = withNamedResults('COAPT found fewer admissions (0.53, 95% CI 0.40-0.70) [1]. A review gave 0.62 (0.48-0.79) [1].', papers, [['repair'], ['heart failure']]);
  assert.match(out, /RESHAPE-HF2 report \(2024\) states: "[^"]*0\.64/); assert.ok(!/COAPT report/.test(out));
});

test('a short synonym inside a trial name does not hide the trial', async () => {
  const { isTopic } = await import('../src/named.js');
  assert.ok(!isTopic('RESHAPE-HF2', [['heart failure', 'hf']])); assert.ok(!isTopic('DAPA-HF', [['heart failure', 'hf']]));
  assert.ok(isTopic('GLP-1', [['glp-1 receptor agonists']])); assert.ok(isTopic('HF', [['heart failure', 'hf']]));
});

test('a number of studies asked for is read, and the plan adds no concept of its own', async () => {
  const { studiesAsked, ownConcepts } = await import('../src/synthesis.js');
  assert.equal(studiesAsked('Synthesize three desalination brine-management studies'), 3); assert.equal(studiesAsked('Compare 2 randomized trials of zinc'), 2);
  assert.equal(studiesAsked('Synthesize the evidence on vitamin D'), null); assert.equal(studiesAsked('What do studies show about three meals a day?'), null);
  assert.deepEqual(ownConcepts('Synthesize three desalination brine-management studies', [['desalination brine', 'brine disposal'], ['environmental impact']]), [['desalination brine', 'brine disposal']]);
});
test('"Search <journal> for ..." names the journal, not the topic', async () => {
  const m = await import('../src/academic/ask.js');
  const q = "Search The Lancet Gastroenterology & Hepatology for randomized controlled trials on Crohn's disease with publication year 2020 and list them.";
  assert.equal(m.journalIn(q), 'The Lancet Gastroenterology & Hepatology');
  assert.equal(m.journalIn('Find papers on asthma in The Lancet Respiratory Medicine since 2020'), 'The Lancet Respiratory Medicine');
  assert.match(m.topicOf(q, { journal: m.journalIn(q) }), /^crohn['’]s disease$/i);
});

test('a request too big for what is left of the minute goes to the next model without being refused first', async () => {
  const { chat, waitFor } = await import('../src/llm.js');
  const env = { ...process.env }; const real = globalThis.fetch;
  Object.assign(process.env, { LLM_API_KEY: 'k', LLM_MODEL: 'tpm/main', LLM_BASE_URL: 'https://api.groq.com/openai/v1', LLM_FALLBACK_MODEL: 'tpm/small' });
  for (const k of ['LLM2_API_KEY', 'LLM3_API_KEY']) delete process.env[k];
  const asked = []; let more = {};
  globalThis.fetch = async (_, o) => { asked.push(JSON.parse(o.body).model); return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { headers: { 'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '3000', ...more } }); };
  try {
    await chat([{ role: 'user', content: 'x' }], { maxTokens: 1600 });
    await chat([{ role: 'user', content: 'x'.repeat(12000) }], { maxTokens: 1600 }); // 4,600 needed: 12 s away
    await chat([{ role: 'user', content: 'x' }], { maxTokens: 1000 });
    assert.deepEqual(asked, ['tpm/main', 'tpm/small', 'tpm/main']);
    assert.equal(waitFor('tpm/main', 8000, Date.now() + 60_000), 0); assert.equal(waitFor('tpm/main', 9000), Infinity); assert.equal(waitFor('unknown', 9000), 0);
    more = { 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '14m24s' };
    await chat([{ role: 'user', content: 'x' }], { maxTokens: 1000 });
    await chat([{ role: 'user', content: 'x' }], { maxTokens: 1000 });
    assert.deepEqual(asked.slice(3), ['tpm/main', 'tpm/small']);
  } finally { globalThis.fetch = real; for (const k of ['LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM_FALLBACK_MODEL', 'LLM2_API_KEY', 'LLM3_API_KEY']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; } }
});

test('an invented meaning, scale or gap does not survive the check against the abstracts', async () => {
  const { sourceAbbreviations, gapClaims, checkDraft } = await import('../src/synthesis.js');
  const papers = [{ title: 'Brine treatment', abstract: 'Electrolysis of brine lowered salinity, giving an economically viable process with little environmental impact.', year: 2024 },
    { title: 'Hybrid design', abstract: 'Scenarios use multistage freeze desalination (FD) and direct contact membrane distillation (DCMD).', year: 2024 },
    { title: 'EDR', abstract: 'A bench-scale unit cut dissolved solids from 29,000 to 1,716 mg/L.', year: 2022 }];
  assert.equal(sourceAbbreviations('It used an indirect flash-driven (FD) process and direct contact membrane distillation (DCMD) [2].', papers), 'It used an indirect freeze desalination (FD) process and direct contact membrane distillation (DCMD) [2].');
  assert.equal(gapClaims('They agree [1]. None of the three studies evaluates economic or environmental impacts [1][2].', papers), 'They agree [1].');
  assert.equal(gapClaims('None of the three studies assessed groundwater contamination or seabird mortality [1].', papers), 'None of the three abstracts assessed groundwater contamination or seabird mortality [1].');
  const kept = 'None of the trials reported a difference in mortality [1].'; assert.equal(gapClaims(kept, papers), kept);
  const c = checkDraft('They differ in scale (pilot-plant versus bench-scale) and technology (electrolysis, distillation) [1][3]. The first was a pilot plant [1]. The unit was bench-scale [3].', papers);
  assert.equal(c.text, 'They differ in scale and technology (electrolysis, distillation) [1][3]. The unit was bench-scale [3].');
});

test('studies set side by side are primary ones on the whole subject, when there are enough', async () => {
  const { mostDirect } = await import('../src/synthesis.js');
  const p = (title, kind = 'study') => ({ title, kind, abstract: '' });
  const [a, b, c] = ['Desalination brine electrolysis', 'Brine from desalination plants', 'Hybrid desalination for brine'].map((t) => p(t));
  const mill = p('Cold-rolling wastewater brine'); const rev = p('Desalination brine: a review', 'review');
  const q = 'Synthesize three desalination brine-management studies';
  assert.deepEqual(mostDirect(q, [rev, a, mill, b, c], 3), [a, b, c]);
  assert.deepEqual(mostDirect(q, [rev, a, mill, b], 3), [rev, a, b]);
  assert.deepEqual(mostDirect(q, [a, mill], 3), [a, mill]);
  assert.deepEqual(mostDirect('Compare two randomized trials', [mill, rev], 2), [mill, rev]);
});

test('an excerpt carries the meaning of abbreviations explained only elsewhere in the abstract', async () => {
  const { meanings } = await import('../src/synthesis.js');
  const abstract = 'Scenarios use multistage freeze desalination (FD) with membrane distillation (MD). The indirect FD process and MD were tested by the EPA.';
  assert.equal(meanings('The indirect FD process and MD were tested by the EPA.', abstract), ' [Abbreviations: FD = freeze desalination; MD = membrane distillation]');
  assert.equal(meanings(abstract, abstract), '');
});

test('a raised exponent in a source is read as one, and the draft may write it either way', async () => {
  const { europePmc } = await import('../src/sources/papers.js'); const { checkDraft } = await import('../src/synthesis.js');
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ resultList: { result: [{ title: 'Exponent paper', pubYear: '2025', abstractText: 'It threatens food systems<sup>1</sup>, damages are small<sup>3,4</sup>. Production declines 5.5 × 10<sup>14</sup> kcal per 1 °C on 3 m<sup>2</sup> at p = 2 × 10<sup>-5</sup>.' }] } }));
  let p; try { [p] = await europePmc('exponent test'); } finally { globalThis.fetch = real; }
  assert.equal(p.abstract, 'It threatens food systems, damages are small. Production declines 5.5 × 10^14 kcal per 1 °C on 3 m2 at p = 2 × 10^-5.');
  for (const n of ['10¹⁴', '10^14']) assert.equal(checkDraft(`Production declines 5.5 × ${n} kcal per 1 °C [1].`, [p]).kept, 1);
  assert.equal(checkDraft('Production declines 5.5 × 10¹² kcal per 1 °C [1].', [p]).kept, 0);
});
test('a broad question on an impact is met with papers titled for the whole of it', async () => {
  const { overviewAsked, overviewQuery, withOverviews } = await import('../src/overview.js');
  const asked = overviewAsked('Can you summarize the impact of climate change on global agriculture?');
  assert.deepEqual(asked, { cause: 'climate change', affected: 'agriculture', world: true });
  assert.equal(overviewAsked('What are the effects of noise on birds?').world, false); assert.equal(overviewAsked('Does zinc shorten colds?'), null);
  const q = overviewQuery(asked, [['climate change', 'global warming'], ['global agriculture', 'crop yields']]);
  assert.match(q, /TITLE:"impacts of climate change"/); assert.match(q, /TITLE:"agriculture" OR .*TITLE:"crop yields"/); assert.match(q, /AND \(TITLE:"global"/); assert.ok(!/"global warming"/.test(q));
  const p = (title, kind = 'study') => ({ title, kind, abstract: 'x'.repeat(300) });
  const [a, b, c] = [p('Impacts on agriculture'), p('Impacts on crops'), p('Biochar')];
  assert.deepEqual(withOverviews([c, b], [a, p('A global dataset of impacts'), p('Impacts on crops', 'preprint'), b]), [a, b, c]);
  assert.deepEqual(withOverviews([c], [a]), [c]);
});

test('papers on a subject are not taken for a paper of that name, and a question on what a paper says gets its whole abstract', async () => {
  const { titleMeant, insideAsked, wholeAbstract, sayInside } = await import('../src/academic/search.js');
  const topic = 'coral bleaching in the Great Barrier Reef', ask = { topic, question: `Find academic papers on ${topic}` };
  assert.equal(titleMeant({ title: 'Coral bleaching in the Great Barrier Reef', cites: 4 }, ask), false);
  assert.equal(titleMeant({ title: 'Coral bleaching in the Great Barrier Reef', cites: 400 }, ask), true);
  assert.equal(titleMeant({ title: 'Coral bleaching in the Great Barrier Reef', cites: 4 }, { topic, question: topic }), true);
  assert.equal(insideAsked('For DOI 10.1/x, give the exposure and compare the limits'), true);
  assert.equal(insideAsked('Who wrote DOI 10.1/x?'), false);
  const abstract = 'One sentence here. '.repeat(200);
  assert.ok(wholeAbstract({ abstract }).length <= 2000 && wholeAbstract({ abstract }).endsWith('.'));
  assert.match(sayInside({ abstract, oaUrl: 'https://a.org/x.pdf' }), /not given here.*https:\/\/a\.org\/x\.pdf/);
});

test('a paper is read in full only where its site allows it, and a figure beside an unreadable character is not quoted', async () => {
  const { robotsAllow, publicUrl, xmlText, passages, checkedText, unsure } = await import('../src/academic/fulltext.js');
  const { LOST, pdfText } = await import('../src/pdf.js');
  const rules = 'User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /cache/\nDisallow: */article/view/*/0\nDisallow: /pdf\nAllow: /pdf/free';
  assert.equal(robotsAllow(rules, '/tr/article/download/7109/6229'), true);
  assert.equal(robotsAllow(rules, '/tr/article/view/12/0'), false);
  assert.equal(robotsAllow(rules, '/pdf/paid.pdf'), false);
  assert.equal(robotsAllow(rules, '/pdf/free/a.pdf'), true);
  assert.equal(robotsAllow('User-agent: *\nDisallow: /', '/x'), false);
  assert.equal(robotsAllow('User-agent: *\nDisallow:', '/x'), true);
  for (const u of ['http://a.org/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://db.internal/x', 'https://a.org:8080/x']) assert.equal(publicUrl(new URL(u)), false);
  assert.equal(publicUrl(new URL('https://pp.bme.hu/a.pdf')), true);
  assert.equal(xmlText('<article><body><p>At 10<sup>9</sup> cycles &lt; 5<xref ref-type="bibr" rid="b1">[4]</xref></p></body></article>'), 'At 10^9 cycles < 5');
  const abstract = `Tests used a 5% FeCl3 solution at 50°C for 24 hours with R = −1. The fatigue limit at 10^9 cycles was 250 MPa and fell to 65 MPa after corrosion. The slope was ${LOST}7.3 units.`;
  const p = { title: 'Fatigue of steel', year: 2013, abstract };
  const c = checkedText('Specimens were held in 5% FeCl3 at 50 °C for 24 hours [1]. The limit at 10^9 cycles fell from 250 MPa to 65 MPa [1]. It was 180 MPa in air [1]. The slope was 7.3 units [1].', 'Give the exposure and compare the limits at 10^9 cycles', p);
  assert.match(c.text, /24 hours.*250 MPa to 65 MPa/);
  assert.doesNotMatch(c.text, /180|7\.3/);
  assert.equal(unsure('It was 65 MPa [1].', abstract), false);
  assert.ok(passages('Filler words here. '.repeat(900) + abstract, 'fatigue limit after corrosion').includes('65 MPa'));
  assert.equal(pdfText(Buffer.from('not a pdf')), null);
});

test('only the known fault in the network code is passed over', async () => {
  const { isNetworkFault } = await import('../src/http.js');
  const err = Object.assign(new Error('The expression evaluated to a falsy value'), { code: 'ERR_ASSERTION', stack: 'at Parser.finish (node:internal/deps/undici/undici:7433:9)' });
  assert.equal(isNetworkFault(err), true);
  assert.equal(isNetworkFault(new TypeError('x is not a function')), false);
});

test('a field named in brackets after a quoted subject is not a wording of the subject, and publisher notes are not studies', async () => {
  const { withoutField, onQuoted, isNote } = await import('../src/retrieve.js');
  const q = 'Synthesize studies on "quantum error correction surface code threshold" (quantum computing)';
  assert.deepEqual(withoutField([['surface code threshold', 'quantum computing'], ['quantum computing']], q), [['surface code threshold']]);
  assert.deepEqual(withoutField([['quantum computing']], q), [['quantum computing']]);
  assert.deepEqual(withoutField([['sleep', 'quantum computing']], 'Does sleep help?'), [['sleep', 'quantum computing']]);
  const on = { title: 'Quantum error correction below the surface code threshold', abstract: '' }, off = { title: 'Quantum computing in medicine', abstract: 'A review.' };
  assert.deepEqual(onQuoted([on, off, on, on, on], q), [on, on, on, on]);
  assert.equal(onQuoted([on, off], q).length, 2);
  assert.equal(isNote('Author Correction: Quantum error correction below the surface code threshold'), true);
  assert.equal(isNote('Correction of refractive error in children'), false);
});

test('a bare measurement is not searched for as a subject', async () => {
  const { withoutMeasures } = await import('../src/retrieve.js');
  assert.deepEqual(withoutMeasures([['sic mosfet'], ['25 degc', '150 °C'], ['1200 V', 'switching loss']]), [['sic mosfet'], ['switching loss']]);
  for (const keep of [['5g'], ['vitamin d'], ['3d printing'], ['2 degrees warming'], ['type 2 diabetes']]) { const c = [keep, ['x']]; assert.equal(withoutMeasures(c), c); }
});

test('papers that only share a word with a made-up subject are not given as sources', async () => {
  const { offSubject } = await import('../src/synthesis.js');
  const papers = [{ title: 'Quantum algorithms for fluid dynamics', abstract: 'We simulate a classical fluid on a quantum computer.' }];
  const draft = 'The available literature does not discuss "zorblax fluid" or "quantum toenails" [1]. The studies are on fluid dynamics [1].';
  assert.equal(offSubject(draft, 'zorblax fluid and quantum toenails', papers), true);
  assert.equal(offSubject('The sources do not mention costs, but quantum algorithms speed up fluid simulation [1].', 'Do quantum algorithms speed up fluid dynamics?', papers), false);
  assert.equal(offSubject('Quantum algorithms simulate fluids [1].', 'zorblax fluid and quantum toenails', papers), false);
  // judged from the papers alone, whatever the model writes
  const { noneOnSubject } = await import('../src/synthesis.js');
  const made = ['zorblax', 'fluid', 'quantum', 'toenails'];
  assert.equal(noneOnSubject('zorblax fluid and quantum toenails', made, ['zorblax fluid', 'quantum fluid', 'quantum'], papers), true);
  assert.equal(noneOnSubject('Do quantum algorithms speed up fluid dynamics?', ['quantum', 'algorithms', 'speed', 'fluid', 'dynamics'], [], papers), false);
  const evid = [{ title: 'Evidence on quantum fluid simulation', abstract: 'We review the evidence.' }];
  assert.equal(noneOnSubject('Is there evidence on quantum toenails and zorblax fluid?', made, [], evid), true, 'task words do not count as covered');
  assert.equal(offSubject('None of the listed studies mention these terms [1].', 'Is there evidence on quantum toenails and zorblax fluid?', evid), true);
  const stones = [{ title: 'Nephrolithiasis and hydration', abstract: 'Water intake prevents nephrolithiasis.' }];
  assert.equal(noneOnSubject('kidney stones and drinking', ['kidney', 'stones', 'drinking'], ['kidney stones', 'nephrolithiasis'], stones), false, 'another name counts');
});

test('"with the key numbers" says how to answer, and is not searched for', async () => {
  const { withoutTask } = await import('../src/question.js');
  assert.deepEqual(withoutTask([['cover crops'], ['soil erosion'], ['key numbers']]), [['cover crops'], ['soil erosion']]);
  assert.deepEqual(withoutTask([['key findings'], ['urban trees']]), [['urban trees']]);
  assert.deepEqual(withoutTask([['prime numbers']]), [['prime numbers']]);
});

test('"A versus B": every point compared gets its plain word and a source on each side', async () => {
  const { pointWords } = await import('../src/question.js');
  const { comparedSides } = await import('../src/retrieve.js');
  assert.deepEqual(pointWords(['finality model']), ['finality model', 'finality']);
  assert.deepEqual(pointWords(['attack economics']), ['attack economics', 'attack']);
  assert.deepEqual(pointWords(['proving cost']), ['proving cost']);
  const g = [['proof-of-work'], ['proof-of-stake']];
  const p = (title, abstract, cites) => ({ title, abstract: `${abstract} ${'We describe the design of the network and report what was measured on it. '.repeat(4)}`, cites, year: 2022, kind: 'study', url: title });
  const papers = [p('Proof-of-work versus proof-of-stake', 'Energy of proof-of-work and proof-of-stake blockchain consensus.', 90), p('Comparing proof-of-work with proof-of-stake', 'Energy use of proof-of-work and proof-of-stake blockchain consensus.', 80),
    p('Proof-of-stake energy use', 'Energy of proof-of-stake blockchain consensus.', 900), p('Proof-of-stake energy demand', 'Energy of proof-of-stake blockchain consensus.', 800), p('A finality layer for proof-of-stake', 'Finality in blockchain consensus.', 5),
    p('Proof-of-work energy use', 'Energy of proof-of-work blockchain consensus.', 900), p('Proof-of-work energy demand', 'Energy of proof-of-work blockchain consensus.', 800), p('Cost of an attack on proof-of-work', 'Attack on blockchain consensus.', 5)];
  const out = comparedSides(papers, { concepts: g, versus: g, on: [['energy'], ['finality'], ['attack']], question: 'proof-of-work vs proof-of-stake across energy, finality and attack' }).slice(0, 7).map((x) => x.title);
  assert.ok(out.includes('A finality layer for proof-of-stake') && out.includes('Cost of an attack on proof-of-work'), out.join(' | '));
});

test('"A versus B": the two sides, the points compared, and sources for both', async () => {
  const { comparedOn, versusAsked } = await import('../src/question.js');
  const { comparedSides, sharedKind } = await import('../src/retrieve.js');
  const g = [['optimistic rollups'], ['zk rollups', 'zero-knowledge rollups'], ['proving cost']];
  const q = 'Synthesize `Optimistic Rollups` vs `ZK Rollups` on Ethereum scaling across proving cost, finality latency, and EVM equivalence.';
  assert.deepEqual(versusAsked(q, g), [g[0], g[1]]);
  assert.deepEqual(versusAsked('Compare zk rollups with optimistic rollups on cost', g), [g[1], g[0]]);
  assert.equal(versusAsked('How do zk rollups lower proving cost?', g), null);
  // both sides taken for one subject by the plan, or one of them left out
  const one = [['optimistic rollups', 'zk rollups', 'layer 2 rollups'], ['proving cost']];
  assert.deepEqual(versusAsked('Compare Optimistic Rollups versus ZK Rollups on Ethereum across proving cost, finality latency and EVM equivalence.', one), [['optimistic rollups'], ['zk rollups']]);
  assert.deepEqual(versusAsked('Optimistic Rollups vs ZK Rollups?', [['optimistic rollups']]), [['optimistic rollups'], ['zk rollups']]);
  assert.equal(versusAsked('Compare the cost of zk rollups in 2023 with 2024', g), null);
  assert.equal(versusAsked('Effect of temperature (25 degC vs 150 degC) on zk rollups', g), null);
  assert.deepEqual(comparedOn(q), ['proving cost', 'finality latency', 'evm equivalence']);
  assert.deepEqual(comparedOn('Compare zk rollups with optimistic rollups'), []);
  assert.equal(sharedKind([g[0], g[1]]), 'rollups');
  assert.equal(sharedKind([['timber'], ['concrete']]), null);
  const filler = ' Blockchain layer scaling moves transactions off the ethereum chain, which raises throughput and lowers fees for users and operators of the network. '.repeat(2);
  const p = (title, abstract, cites = 5) => ({ title, abstract: abstract + filler, cites, kind: 'study', year: 2024, url: title, doi: null });
  const papers = [
    ...[1, 2, 3, 4, 5].map((i) => p(`Optimistic rollups design ${i}`, 'Optimistic rollups use fraud proofs.', 50)),
    p('Proving infrastructure for zk rollups', 'We model the proving cost of zk rollups.'),
    p('A survey of rollups', 'We compare optimistic rollups and zk rollups.', 300),
    p('TeeChain: efficient rollups with trusted hardware', 'It beats optimistic rollups and zk rollups on proving cost.', 900),
  ];
  const out = comparedSides(papers, { concepts: g, versus: [g[0], g[1]], on: [['proving cost']], question: q });
  assert.ok(out.slice(0, 3).some((x) => /Proving infrastructure/.test(x.title)) && out.slice(0, 3).some((x) => /survey/.test(x.title)) && out.slice(0, 3).some((x) => /Optimistic/.test(x.title)));
  assert.ok(!out.some((x) => /TeeChain/.test(x.title)));
});

test('a comparison keeps no direction that its source does not state', async () => {
  const { withoutInventedDirection } = await import('../src/synthesis.js');
  const papers = [{ title: 'Optimism and StarkNet', abstract: 'Finally, the two solutions are compared on withdrawal time and on compatibility with Ethereum.' }, { title: 'TeeRollup', abstract: 'It outperforms ZK-rollups, reducing on-chain verification costs by approximately 86%.' }];
  const c = { text: 'ZK rollups have longer withdrawal delays than optimistic rollups [1]. TeeRollup has lower verification costs than ZK rollups, by about 86% [2]. The two were compared on withdrawal time [1].', kept: 3, dropped: [], lostOpening: false };
  const out = withoutInventedDirection(c, papers, [['optimistic rollups'], ['zk rollups']]);
  assert.equal(out.text, 'TeeRollup has lower verification costs than ZK rollups, by about 86% [2]. The two were compared on withdrawal time [1].');
  assert.deepEqual([out.kept, out.lostOpening, out.dropped.length], [2, true, 1]);
  assert.equal(withoutInventedDirection(c, papers, null), c);
});

test('a case for and against is searched and written on both sides', async () => {
  const { BOTH_SIDES } = await import('../src/question.js');
  const { sidesNote } = await import('../src/synthesis.js');
  const { byAspect } = await import('../src/retrieve.js');
  assert.match(sidesNote('What are the main arguments for and against a four-day work week?'), /main arguments for.*main arguments against/s);
  assert.equal(sidesNote('Does a four-day work week raise productivity?'), '');
  const p = (title, cites) => ({ title, abstract: title + '. ' + 'Text on the subject. '.repeat(12), year: 2024, cites, kind: 'study', url: title });
  const out = byAspect([p('Four-day work week impact on staff', 90), p('Four-day work week outcomes in firms', 80), p('Barriers to the four-day work week', 1), p('Four-day work week: a systematic review', 3), p('Solar power barriers', 999)], { concepts: [['four-day work week']], aspects: BOTH_SIDES, question: 'arguments for and against a four-day work week' });
  assert.ok(out.slice(0, 3).some((x) => /Barriers to the four/.test(x.title)), 'the other side is among the first sources');
  assert.ok(!out.some((x) => /Solar/.test(x.title)));
});

test('a search plan keeps to what the question asks', async () => {
  const { withoutUnasked } = await import('../src/synthesis.js');
  const lead = (q, g) => withoutUnasked(q, g).map((x) => x[0]);
  const trees = [['urban trees', 'street trees'], ['heat mortality', 'heat-related deaths'], ['temperature-dependent', 'high temperature']];
  assert.deepEqual(lead('Synthesize findings on urban trees and heat mortality with citations.', trees), ['urban trees', 'heat mortality']);
  assert.deepEqual(lead('Synthesize findings on cover crops and soil erosion.', [['cover crops'], ['soil erosion'], ['erosion rate']]), ['cover crops', 'soil erosion']);
  // asked for, so kept
  const sic = [['sic mosfet'], ['on-resistance'], ['temperature-dependent', 'high temperature']];
  assert.equal(lead('How does junction temperature affect SiC MOSFET on-resistance?', sic).length, 3);
  assert.equal(lead('Does no-till farming change the erosion rate and soil erosion?', [['no-till'], ['soil erosion'], ['erosion rate']]).length, 3);
  assert.equal(lead('Do minimum wages affect jobs?', [['minimum wage'], ['employment rate']]).length, 2);
  assert.equal(lead('Work on growth', [['high temperature'], ['growth']]).length, 2);
});

test('what stands in brackets beside one side of a comparison is names for that side', async () => {
  const { versusAsked, pointWords } = await import('../src/question.js');
  const q = 'Synthesize `Open-Weight LLMs` (Llama/Qwen/Mistral) vs `Proprietary API LLMs` for privacy-regulated enterprise deployments.';
  const [a, b] = versusAsked(q, [['open-weight llms', 'open-source llms'], ['proprietary llms', 'closed-source llms'], ['privacy compliance', 'data privacy']]);
  assert.equal(a[0], 'open-weight llms');
  for (const t of ['llama', 'qwen', 'mistral', 'open-source llms']) assert.ok(a.includes(t), t);
  assert.equal(b[0], 'proprietary api llms');
  for (const t of ['proprietary llms', 'closed-source llms']) assert.ok(b.includes(t), t);
  assert.ok(![...a, ...b].some((t) => /[()/‹›]/.test(t)));
  const g = [['heat pumps'], ['gas boilers']];
  const same = versusAsked('heat pumps (n=40) vs gas boilers in old houses (2010-2020)', g);
  assert.deepEqual(same, g);
  assert.ok(pointWords(['privacy-regulated enterprise deployments']).includes('privacy'));
  assert.deepEqual(pointWords(['finality latency']), ['finality latency']);
});
