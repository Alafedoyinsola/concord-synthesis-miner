import test from 'node:test';
import assert from 'node:assert/strict';
import { answerNational, contrast, readNational, releaseIn } from '../src/national.js';

const Q = 'Synthesize the male and female demographic records for Sao Tome and Principe over 2000 to 2020, with input values and a computed difference-of-differences.';

test('a question on national figures is told from one on studies', () => {
  const r = readNational(Q);
  assert.deepEqual([r.from, r.to, r.split], [2000, 2020, ['m', 'f']]);
  assert.equal(r.series[0].name, 'population');
  assert.deepEqual(readNational('Compute the difference-in-differences in female and male life expectancy in Kenya, 1990 to 2020').split, ['f', 'm']);
  assert.equal(readNational('Compare life expectancy data for Chad and Niger between 2000 and 2020').split, null);
  for (const q of ['What do studies say about male and female life expectancy data in Kenya from 2000 to 2020?', 'What was the effect of the 2003 reform on fertility figures in Niger by 2020?', 'Does exercise reduce depression in adults?', 'Male population data for Kenya 2000 to 2020']) assert.equal(readNational(q), null, q);
});

test('the difference between two changes is exact, over the years both have', () => {
  const c = contrast(new Map([[2000, 59.184], [2020, 64.591]]), new Map([[1999, 60], [2000, 63.295], [2020, 72.049]]), 1999, 2020);
  assert.deepEqual([c.y0, c.y1, c.da, c.db, c.did], [2000, 2020, 5.407, 8.754, -3.347]);
  assert.equal(contrast(new Map([[2000, 1]]), new Map([[2000, 2]]), 2000, 2020), null);
});

test('the answer shows inputs, changes and the result, and names its source', async () => {
  const real = globalThis.fetch;
  const pop = { 'SP.POP.TOTL.MA.IN': [71585, 108302], 'SP.POP.TOTL.FE.IN': [72433, 109133] };
  globalThis.fetch = async (u) => {
    const id = String(u).match(/indicator\/([\w.]+)/)?.[1];
    if (!id) return new Response(JSON.stringify([{}, [{ id: 'STP', name: 'São Tomé and Principe', region: { value: 'Sub-Saharan Africa' } }]]));
    const v = pop[id];
    return new Response(JSON.stringify([{}, v ? [{ date: '2020', value: v[1] }, { date: '2000', value: v[0] }] : null]));
  };
  try {
    const a = await answerNational(Q);
    assert.match(a.answer, /71,585 in 2000 and 108,302 in 2020 \[1\]/);
    assert.match(a.answer, /\(\+36,717\) − \(\+36,700\) = \+17/);
    assert.equal(a.data[0].difference_of_differences, 17);
    assert.equal(a.sources.length, 2);
  } finally { globalThis.fetch = real; }
});

test('other wordings of the same request are understood, and a release date is not a year asked about', () => {
  const r = readNational('Can you summarize the male and female observations for our research table? Summarize what the two WDI longevity series show for Suriname between 2000 and 2020, including the change in their sex gap. Use the World Bank WDI release dated 2026-10-08.');
  assert.deepEqual([r.from, r.to, r.split, r.series[0].name], [2000, 2020, ['m', 'f'], 'life expectancy at birth']);
  for (const [q, name] of [
    ['From the October 2026 release of WDI, how did the gender gap in youth unemployment in Fiji change from 2005 to 2019?', 'youth unemployment (ages 15-24, ILO modelled)'],
    ['Tabulate female and male survival to age 65 in Nepal, 1990 and 2015, with the change in the gap', 'survival to age 65'],
    ['Report the urban and rural open defecation figures for India for 2000 and 2020', 'open defecation'],
  ]) { const x = readNational(q); assert.equal(x?.series[0].name, name, q); assert.ok(x.to <= 2020, q); }
  assert.equal(readNational('What does research say about the gender gap in longevity between 2000 and 2020?'), null);
});

test('a named release is read from the archive', async () => {
  assert.deepEqual(['Use the WDI release dated 2026-10-08.', 'From the October 2026 release of WDI', 'between 2000 and 2020'].map(releaseIn), ['202610', '202610', null]);
  const real = globalThis.fetch, urls = [];
  const point = (y, value) => ({ variable: [{ concept: 'Time', id: `YR${y}`, value: String(y) }], value });
  globalThis.fetch = async (u) => { urls.push(String(u)); return new Response(JSON.stringify(/sources\/57/.test(String(u)) ? { source: { data: /MA/.test(String(u)) ? [point(2000, 60), point(2020, 65)] : [point(2000, 66), point(2020, 73)] } } : [{}, [{ id: 'STP', name: 'Sao Tome and Principe', region: { value: 'Africa' } }]])); };
  try {
    const a = await answerNational('Compare male and female life expectancy figures for Sao Tome and Principe, 2000 to 2020, using the WDI release dated 2026-10-08.');
    assert.match(a.answer, /went from 6 to 8 years, so it widened by 2 years/);
    assert.match(a.answer, /October 2026 release.*the one asked for/);
    assert.ok(urls.some((u) => u.includes('version/202610')));
  } finally { globalThis.fetch = real; }
});

test('a release named in other words neither moves the end year nor is lost', () => {
  for (const q of ['From the October 2026 WDI release, tabulate urban and rural access to electricity in Kenya for 2000 and 2020 and the change in the gap.', 'Using the October 2026 World Bank World Development Indicators update, compare male and female life expectancy figures in Chad, 2000 and 2020', 'Male and female life expectancy series for Chad, 2000 to 2020 (WDI, updated 8 October 2026)']) {
    const x = readNational(q); assert.deepEqual([x.from, x.to], [2000, 2020], q); assert.equal(releaseIn(q), '202610', q);
  }
  assert.equal(releaseIn('Compare male and female literacy figures in Chad from March 2004 to 2020 and give the change'), null);
});
