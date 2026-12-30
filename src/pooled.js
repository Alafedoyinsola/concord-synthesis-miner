// Studies given in the question by their numbers alone ("A(Spain 2022 cohort study) n=800 eff +0.51; ..."):
// the total, the sample-weighted effect and its direction are worked out from those figures, by arithmetic.
import { clip } from './http.js';

const SIZE = /(?:\b(?:n|sample(?: size)?|participants)\s*(?:=|:|of)\s*|\bn\s+(?=\d))(\d{1,3}(?:,\d{3})+|\d+)(?![\d.%])/gi;
const EFFECT = /\b(?:(eff(?:ect)?(?:[\s-]+(?:size|estimate))?|es|smd|md|mean difference|(?:cohen['’]?s )?d|(?:hedges['’]? )?g)|(rr|or|hr|(?:odds|risk|hazard) ratio|relative risk))(\s*(?:=|:|of)\s*|\s+)([+−–-]?\s?(?:\d+(?:\.\d+)?|\.\d+))(?!\s*%|\d|,\d)/gi;
const NAME = /((?:\b(?:study|trial|paper|cohort|experiment)\s+)?(?:\b[A-Z][\w'’.-]*|(?<=(?:study|trial|paper|cohort|experiment)\s)\d{1,2})(?:\s+(?:et al\.?|and|&|[A-Z][\w'’.-]*|(?:19|20)\d\d))*)\s*(?:\(([^()]*)\))?[\s:,;(–-]*$/i;
const value = (s) => Number(String(s).replace(/[−–]/g, '-').replace(/[\s,]/g, ''));

/** The studies a question gives as label, sample size and effect; [] unless there are at least two, all complete and of one kind. */
export function numberedStudies(question) {
  const q = String(question).replace(/\s+/g, ' ');
  if (!/\b(?:total (?:n|sample)|weighted|pool(?:ed|ing)?|combin\w+|synthesi[sz]\w*|overall effect|average effect|meta-analy\w+)\b/i.test(q)) return [];
  const at = [...q.matchAll(SIZE)].map((m) => ({ k: 'n', i: m.index, end: m.index + m[0].length, v: value(m[1]) }));
  for (const m of q.matchAll(EFFECT)) {
    // a lone letter or "or" is a measure only with its sign: "d = 0.4", never "trial d 5"
    if (/^(?:d|g|or|es|md)$/i.test(m[1] ?? m[2]) && !/[=:]/.test(m[3])) continue;
    at.push({ k: 'e', ratio: Boolean(m[2]), i: m.index, end: m.index + m[0].length, v: value(m[4]) });
  }
  at.sort((a, b) => a.i - b.i);
  if (at.length < 4 || at.length % 2 || new Set(at.filter((x) => x.k === 'e').map((x) => x.ratio)).size !== 1) return [];
  const out = [];
  for (let x = 0; x < at.length; x += 2) {
    const [a, b] = [at[x], at[x + 1]];
    if (a.k === b.k) return [];
    const [n, e] = a.k === 'n' ? [a, b] : [b, a];
    const before = q.slice(x ? at[x - 1].end : 0, a.i).replace(/^[\s).,;]+(?:and\s+)?/i, '').replace(/^.*(?::|[.;,?]\s+(?:and\s+)?)\s*(?=(?:(?:study|trial|paper|cohort|experiment)\s+)?[A-Z0-9][\w'’.-]*(?:\s+[A-Z][\w'’.-]*|\s+(?:19|20)\d\d|\s+et al\.?)*\s*(?:\([^()]*\))?[\s:,(–-]*$)/i, '');
    const m = before.match(NAME);
    const name = (m?.[1] ?? '').trim().replace(/^and\s+/i, '');
    out.push({ name: !name ? 'Study ' + (out.length + 1) : /^[A-Z]$/.test(name) ? 'Study ' + name : clip(name, 50), about: (m?.[2] ?? '').trim(), n: n.v, effect: e.v, ratio: Boolean(e.ratio) });
  }
  return out.every((s) => s.n > 0 && Number.isFinite(s.effect) && (!s.ratio || s.effect > 0)) ? out : [];
}

/** Ratios: the plain weighted mean asked for, and the one on the log scale, on which ratios are properly combined. */
function answerRatios(studies) {
  const N = studies.reduce((a, s) => a + s.n, 0), sum = studies.reduce((a, s) => a + s.n * s.effect, 0), mean = sum / N;
  const log = Math.exp(studies.reduce((a, s) => a + s.n * Math.log(s.effect), 0) / N);
  const way = Math.abs(log - 1) < 0.005 ? 'no difference (about 1)' : log < 1 ? 'below 1, a lower risk' : 'above 1, a higher risk';
  const same = new Set(studies.map((s) => Math.sign(s.effect - 1))).size === 1;
  return {
    text: [
      `Total N = ${N.toLocaleString('en-US')}; sample-weighted ratio = ${mean.toFixed(3)} (${log.toFixed(3)} when weighted on the log scale, the proper scale for ratios); direction: ${way}${same ? `, the same in ${studies.length === 2 ? 'both' : `all ${studies.length}`} studies` : ', but the studies disagree in direction'}.`,
      `Working: (${studies.map((s) => `${s.n} × ${s.effect}`).join(' + ')}) / ${N} = ${Number(sum.toFixed(4))} / ${N} = ${mean.toFixed(4)}; on the log scale, exp of the weighted mean of the logarithms = ${log.toFixed(4)}.`,
      `Studies as given: ${studies.map((s) => `${s.name}${s.about ? ` (${s.about})` : ''}, n = ${s.n.toLocaleString('en-US')}, ratio ${s.effect}, weight ${((100 * s.n) / N).toFixed(1)}%`).join('; ')}.`,
      'Limits: no intervals or event counts were given, so a confidence interval, a significance test and heterogeneity (I²) cannot be worked out, and a formal meta-analysis would weight by inverse variance rather than by sample size. The figures are taken as stated in the question; they were not matched to published studies.',
    ].join('\n\n'), N, mean, way: log < 1 ? 'below 1' : 'above 1',
  };
}

const signed = (x, d) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}`;
const plain = (x) => `${x < 0 ? '−' : ''}${Number(Math.abs(x).toFixed(4))}`;

export function answerNumbered(question, studies) {
  const listed = studies.map((s) => ({ title: [s.name, s.about].filter(Boolean).join(', '), sample_size: s.n, effect: s.effect }));
  if (studies[0].ratio) {
    const r = answerRatios(studies);
    return { answer: r.text, source_count: 0, sources: [], brief: clip(`N=${r.N}, weighted ratio ${r.mean.toFixed(3)}, ${r.way}`, 80), method: 'calculated', studies: listed };
  }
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
    `Total N = ${N.toLocaleString('en-US')}; sample-weighted effect = ${signed(mean, 3)}; direction: ${way}${signs.size === 1 && way !== 'null' ? `, and the same in ${studies.length === 2 ? "both" : `all ${studies.length}`} studies` : signs.size > 1 ? ', but the studies disagree in sign' : ''}. ${reads[0].toUpperCase()}${reads.slice(1)}.`,
    `Working: (${studies.map((s) => `${s.n} × ${plain(s.effect)}`).join(' + ')}) / ${N} = ${Number(sum.toFixed(4))} / ${N} = ${mean.toFixed(4)}.`,
    `Studies as given: ${studies.map((s) => `${s.name}${s.about ? ` (${s.about})` : ''}, n = ${s.n.toLocaleString('en-US')}, effect ${plain(s.effect)}, weight ${((100 * s.n) / N).toFixed(1)}%`).join('; ')}.`,
    `Reading it: the effects run from ${signed(least[0].effect, 2)} (${least[0].name}) to ${signed(least.at(-1).effect, 2)} (${least.at(-1).name}); the unweighted mean is ${signed(simple, 2)}. ${big.name} carries ${share([big])}% of the weight, so the result mostly reflects it.${trial.length && other.length ? ` The randomised evidence is ${share(trial)}% of the sample and gives ${signed(trial.reduce((a, s) => a + s.n * s.effect, 0) / trial.reduce((a, s) => a + s.n, 0), 2)}, against ${signed(other.reduce((a, s) => a + s.n * s.effect, 0) / other.reduce((a, s) => a + s.n, 0), 2)} in the ${other.length === 1 ? 'other study' : 'others'}, where confounding is possible.` : ''}`,
    'Limits: no standard errors or intervals were given, so a confidence interval, a significance test and heterogeneity (I²) cannot be worked out, and a formal meta-analysis would weight by inverse variance rather than by sample size. The figures are taken as stated in the question; they were not matched to published studies.',
  ].join('\n\n');
  return { answer, source_count: 0, sources: [], brief: clip(`N=${N}, weighted effect ${signed(mean, 3)}, ${way}`, 80), method: 'calculated', studies: listed };
}
