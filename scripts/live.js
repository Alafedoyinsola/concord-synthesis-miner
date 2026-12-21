// Real questions against the real databases: node scripts/live.js ["question"]
import { synthesise } from '../src/synthesis.js';
const qs = process.argv[2] ? process.argv.slice(2) : [
  "Summarize what the latest studies say about coffee's effect on longevity, across multiple sources.",
  'Synthesise the evidence on GLP-1 receptor agonists for heart failure with preserved ejection fraction',
  'What does research across multiple studies say about remote work and employee productivity?',
  'Summarize recent findings on perovskite solar cell stability',
  'Do microplastics harm human health? Combine findings from several reviews.',
  'Compare evidence on cognitive behavioural therapy versus medication for insomnia',
  'What is the consensus on minimum wage increases and employment?',
  'Synthesize studies on zorblax fluid and quantum toenails',
];
const out = await Promise.all(qs.map(async (q) => { const t = Date.now(); try { return { q, ms: Date.now() - t, r: await synthesise({ question: q }), t: Date.now() - t }; } catch (e) { return { q, e: e.message }; } }));
for (const { q, r, e, t } of out) console.log(`\n### ${q}\n${e ?? `${t} ms | ${r.source_count} sources | ${r.answer.slice(0, 1500)}\n${r.studies.map((s) => `   - ${s.year} ${s.kind} | ${s.title.slice(0, 110)}`).join('\n')}`}`);
