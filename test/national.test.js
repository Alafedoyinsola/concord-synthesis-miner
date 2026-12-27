import test from 'node:test';
import assert from 'node:assert/strict';
import { answerNational, contrast, readNational } from '../src/national.js';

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
