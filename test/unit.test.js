import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readQuestion } from '../src/question.js';
import { rank } from '../src/retrieve.js';
import { checkDraft, keySentence } from '../src/synthesis.js';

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
