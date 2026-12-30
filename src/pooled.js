// Studies given in the question by their numbers alone ("A(Spain 2022 cohort study) n=800 eff +0.51; ..."):
// the total, the sample-weighted effect and its direction are worked out from those figures, by arithmetic.
import { clip } from './http.js';

const NUM = '[+\\-−–]?\\s?\\d+(?:\\.\\d+)?|[+\\-−–]?\\s?\\.\\d+';
const SIZE = /(?:^|[\s,(])(?:n|N|sample(?: size)?|participants)\s*(?:=|:|of)?\s*(\d{1,3}(?:,\d{3})+|\d+)\b/;
const EFFECT = new RegExp(`\\b(?:eff(?:ect)?(?:\\s+size)?|es|smd|cohen['’]?s d|hedges['’]? g|d|g|md|mean difference)\\s*(?:=|:|of)?\\s*(${NUM})(?![\\d.]*\\s*%)`, 'i');
const value = (s) => Number(String(s).replace(/[−–]/g, '-').replace(/[\s,]/g, ''));

/** The studies a question gives as label, sample size and effect; [] unless there are at least two, all complete. */
export function numberedStudies(question) {
  const q = String(question).replace(/\s+/g, ' ');
  // ratios are pooled on another scale, and need their intervals
  if (/\b(?:RR|OR|HR|odds ratio|risk ratio|relative risk|hazard ratio)\s*[=:]?\s*\d/i.test(q)) return [];
  const parts = q.split(/\s*;\s*|\s*\|\s*|(?<=\d)\s*[.,]\s+(?=(?:and\s+)?(?:study\s+)?[A-Z]\w{0,20}\s*[(:])/).filter((p) => SIZE.test(` ${p}`) && EFFECT.test(p));
  if (parts.length < 2) return [];
  return parts.map((p, i) => {
    const before = p.slice(0, Math.min(...[p.search(SIZE), p.search(EFFECT)].filter((x) => x >= 0))).replace(/^.*\b(?:studies|trials|data|results|inputs?)\s*:\s*/i, '').replace(/^\s*and\s+/i, '');
    const m = before.match(/([A-Za-z][\w .&-]{0,40}?)\s*\(([^)]*)\)\s*[:,-]?\s*$/);
    const name = (m ? m[1] : before).replace(/[\s:,(-]+$/, '').trim() || `Study ${i + 1}`;
    return { name: name.length === 1 ? `Study ${name}` : clip(name, 50), about: m?.[2].trim() ?? '', n: value(p.match(SIZE)[1]), effect: value(p.match(EFFECT)[1]) };
  }).filter((s) => s.n > 0 && Number.isFinite(s.effect));
}

const signed = (x, d) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}`;
const plain = (x) => `${x < 0 ? '−' : ''}${Number(Math.abs(x).toFixed(4))}`;

export function answerNumbered(question, studies) {
  const N = studies.reduce((a, s) => a + s.n, 0), sum = studies.reduce((a, s) => a + s.n * s.effect, 0);
  const mean = sum / N, simple = studies.reduce((a, s) => a + s.effect, 0) / studies.length;
  const outcome = question.match(/\beffect\s*(?:=|:|is(?: the)?|means)\s*([^).;,]{3,60})/i)?.[1].trim() ?? null;
  const way = Math.abs(mean) < 0.005 ? 'null' : mean > 0 ? 'positive' : 'negative';
  const signs = new Set(studies.map((s) => Math.sign(s.effect)));
  const least = [...studies].sort((a, b) => a.effect - b.effect);
  const big = [...studies].sort((a, b) => b.n - a.n)[0];
  const trial = studies.filter((s) => /\brandomi[sz]ed|\bRCT\b/i.test(s.about)), other = studies.filter((s) => s.about && !trial.includes(s));
  const share = (list) => Math.round((100 * list.reduce((a, s) => a + s.n, 0)) / N);
  const reads = way === 'null' ? 'the figures show no net effect' : outcome
    ? `the figures point to ${way === 'positive' ? 'a higher' : 'a lower'} ${outcome}${/\b(?:burnout|depress|anxi|pain|mortality|stress|symptom|risk|fatigue|insomnia|error|absence|turnover)/i.test(outcome) ? `, which for this outcome is ${way === 'positive' ? 'worse, not better' : 'an improvement'}, provided a plus sign means more of it` : ''}` : `an effect in the ${way} sense of the scale used`;
  const answer = [
    `Total N = ${N.toLocaleString('en-US')}; sample-weighted effect = ${signed(mean, 3)}; direction: ${way}${signs.size === 1 && way !== 'null' ? `, and the same in all ${studies.length} studies` : signs.size > 1 ? ', but the studies disagree in sign' : ''}. ${reads[0].toUpperCase()}${reads.slice(1)}.`,
    `Working: (${studies.map((s) => `${s.n} × ${plain(s.effect)}`).join(' + ')}) / ${N} = ${Number(sum.toFixed(4))} / ${N} = ${mean.toFixed(4)}.`,
    `Studies as given: ${studies.map((s) => `${s.name}${s.about ? ` (${s.about})` : ''}, n = ${s.n.toLocaleString('en-US')}, effect ${plain(s.effect)}, weight ${((100 * s.n) / N).toFixed(1)}%`).join('; ')}.`,
    `Reading it: the effects run from ${signed(least[0].effect, 2)} (${least[0].name}) to ${signed(least.at(-1).effect, 2)} (${least.at(-1).name}); the unweighted mean is ${signed(simple, 2)}. ${big.name} carries ${share([big])}% of the weight, so the result mostly reflects it.${trial.length && other.length ? ` The randomised evidence is ${share(trial)}% of the sample and gives ${signed(trial.reduce((a, s) => a + s.n * s.effect, 0) / trial.reduce((a, s) => a + s.n, 0), 2)}, against ${signed(other.reduce((a, s) => a + s.n * s.effect, 0) / other.reduce((a, s) => a + s.n, 0), 2)} in the ${other.length === 1 ? 'other study' : 'others'}, where confounding is possible.` : ''}`,
    'Limits: no standard errors or intervals were given, so a confidence interval, a significance test and heterogeneity (I²) cannot be worked out, and a formal meta-analysis would weight by inverse variance rather than by sample size. The figures are taken as stated in the question; they were not matched to published studies.',
  ].join('\n\n');
  return { answer, source_count: 0, sources: [], brief: clip(`N=${N}, weighted effect ${signed(mean, 3)}, ${way}`, 80), method: 'calculated', studies: studies.map((s) => ({ title: [s.name, s.about].filter(Boolean).join(', '), sample_size: s.n, effect: s.effect })) };
}
