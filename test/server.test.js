// The whole service against stand-in databases and a stand-in language model.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { buildServer } from '../src/server.js';

const real = globalThis.fetch;
let base; let srv; let down = false; let draft = ''; let fixed = ''; let sent = '';
const abs = (x) => `${x} ${'Further background text that makes this abstract long enough to be read by the service. '.repeat(3)}`;
const row = (i, t, a) => ({ id: String(i), source: 'MED', pmid: String(1000 + i), doi: `10.1/${i}`, title: t, pubYear: '2024', citedByCount: 5, abstractText: abs(a), pubTypeList: { pubType: ['Meta-Analysis'] } });
const ROWS = [row(1, 'Turmeric for knee pain: a meta-analysis', 'Pain fell by 1.2 points.'), row(2, 'Turmeric and knee pain in trials', 'No significant difference in 300 people.'), row(3, 'Knee pain and turmeric extract', 'Pain improved at 12 weeks.'), row(4, 'Turmeric versus ibuprofen for knee pain', 'Effects were similar in 139 people.')];
const reply = (o, status = 200) => new Response(JSON.stringify(o), { status });

before(async () => {
  globalThis.fetch = async (url, o) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1')) return real(url, o);
    if (u.includes('/chat/completions')) { const m = JSON.parse(o.body).messages; if (/literature-search/.test(m[0].content)) return reply({ choices: [{ message: { content: '{"concepts":[["turmeric","curcumin"],["knee pain"]]}' } }] }); sent = m[1].content; if (m.length > 2 && fixed) return reply({ choices: [{ message: { content: fixed } }] }); return reply({ choices: [{ message: { content: draft } }] }); }
    if (down) return reply({}, 503);
    if (u.includes('esearch')) return reply({ esearchresult: { idlist: [] } });
    if (u.includes('europepmc')) return reply({ resultList: { result: /zorblax/.test(u) ? [] : ROWS } });
    return reply(u.includes('openalex') ? { results: [] } : { message: { items: [] } });
  };
  srv = buildServer().listen(0, '127.0.0.1'); await new Promise((r) => srv.on('listening', r)); base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { globalThis.fetch = real; srv.close(); });
const ask = async (q) => { const r = await fetch(`${base}/synthesis?question=${encodeURIComponent(q)}`); return { status: r.status, body: await r.json() }; };

test('without a model it quotes conclusions and cites them', async () => {
  delete process.env.LLM_API_KEY; delete process.env.LLM_MODEL;
  const { status, body } = await ask('Does turmeric help knee pain?');
  assert.equal(status, 200); assert.equal(body.method, 'quoted'); assert.equal(body.source_count, 4); assert.equal(body.sources.length, 4);
  assert.ok(body.brief.length <= 80);
});

test('with a model, false sentences are removed and citations renumbered', async () => {
  process.env.LLM_API_KEY = 'test'; process.env.LLM_MODEL = 'stand-in';
  const id = async () => { draft = ''; };
  await id();
  draft = 'Turmeric may ease knee pain [1]. It cured 95% of people [1]. A trial found no difference [3]. Results were similar overall [4].';
  const { body } = await ask('turmeric for knee pain?');
  assert.match(sent, /^Question: turmeric/);
  assert.equal(body.method, 'model'); assert.ok(!/95%/.test(body.answer)); assert.equal(body.source_count, 3);
  assert.match(body.answer, /\[3\]/); assert.ok(!/\[4\]/.test(body.answer)); assert.match(body.answer, /Drafted by stand-in/);
});

test('rejected sentences get one correction, which is checked too', async () => {
  draft = 'Turmeric may ease knee pain. Pain fell by 40% [1]. A trial found no difference [2].';
  fixed = 'Turmeric may ease knee pain [1][3]. Pain fell by 1.2 points [1]. A trial found no difference [2]. It cured 77% [4].';
  const { body } = await ask('is turmeric good for knee pain'); fixed = '';
  assert.equal(body.method, 'model'); assert.match(body.answer, /1\.2 points/); assert.ok(!/40%|77%/.test(body.answer));
});

test('a draft that mostly fails the check is not used', async () => {
  draft = 'It cured 95% of people [1]. Everyone should take it.';
  assert.equal((await ask('turmeric knee pain evidence')).body.method, 'quoted');
  delete process.env.LLM_API_KEY; delete process.env.LLM_MODEL;
});

test('error cases are real HTTP errors', async () => {
  assert.equal((await ask('')).status, 400);
  assert.equal((await ask('x'.repeat(1001))).status, 400);
  const none = await ask('zorblax gribnit'); assert.equal(none.status, 200); assert.equal(none.body.source_count, 0);
  down = true; const r = await ask('beetroot and stamina'); down = false;
  assert.equal(r.status, 502); assert.match(r.body.answer, /not a finding/);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('an outage at one database is named and does not stop the answer', async () => {
  const f = globalThis.fetch;
  globalThis.fetch = async (u, o) => (String(u).includes('esearch') ? reply({}, 503) : f(u, o));
  // the previous test left every database resting; move the clock past that
  const now = Date.now; Date.now = () => now() + 310_000;
  const { status, body } = await ask('turmeric extract and knee pain');
  Date.now = now; globalThis.fetch = f;
  assert.equal(status, 200); assert.equal(body.source_count, 4); assert.match(body.answer, /PubMed could not be read/);
});

test('a question without a topic is answered as such, with what would settle it and no studies', async () => {
  const { status, body } = await ask('does the evidence support a positive effect?');
  assert.equal(status, 200); assert.match(body.answer, /does not name/); assert.match(body.answer, /^Not established/); assert.match(body.answer, /confidence interval that excludes no effect/); assert.deepEqual(body.studies, []); assert.equal(body.sources.length, body.source_count);
});
