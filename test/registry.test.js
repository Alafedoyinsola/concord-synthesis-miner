import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { answerRecords, recordIds, stated } from '../src/registry.js';

const real = globalThis.fetch;
const rec = (id, status, count, type, condition, extra = {}) => ({ protocolSection: { identificationModule: { nctId: id, briefTitle: `Study ${id}` }, statusModule: { overallStatus: status, ...extra }, designModule: { studyType: 'INTERVENTIONAL', phases: ['PHASE2'], enrollmentInfo: { count, type } }, conditionsModule: { conditions: [condition] } }, hasResults: false });
const DB = {
  NCT00000001: rec('NCT00000001', 'COMPLETED', 1200, 'ACTUAL', 'Asthma'),
  NCT00000002: rec('NCT00000002', 'TERMINATED', 30, 'ACTUAL', 'Lung Diseases', { whyStopped: 'Slow accrual' }),
  NCT00000003: rec('NCT00000003', 'RECRUITING', 70, 'ESTIMATED', 'Asthma in Children'),
};
before(() => { globalThis.fetch = async (u) => { const id = String(u).match(/NCT\d{8}/)[0]; if (id === 'NCT00000009') return new Response('{}', { status: 503 }); return DB[id] ? new Response(JSON.stringify(DB[id])) : new Response('not found', { status: 404 }); }; });
after(() => { globalThis.fetch = real; });

test('named records are recognised, a passing mention is not', () => {
  assert.equal(recordIds('Compare NCT00000001 and nct00000002').length, 2);
  assert.equal(recordIds('What is the status of NCT00000001?').length, 1);
  assert.equal(recordIds('Does semaglutide help, as in NCT00000001?').length, 0);
});

test('figures the question states are read per record', () => {
  assert.deepEqual(stated('NCT00000001 (NOT_YET_RECRUITING, n=1,200); NCT00000002 (COMPLETED, n=3)', 'NCT00000001'), { n: 1200, status: 'not yet recruiting' });
  assert.deepEqual(stated('NCT00000001; NCT00000002 (COMPLETED, n=3)', 'NCT00000001'), {});
  assert.equal(stated('NCT00000001 (ACTIVE_NOT_RECRUITING, n=1)', 'NCT00000001').status, 'active not recruiting');
});

test('totals, status mix, planned figures and disagreements are reported', async () => {
  const q = 'Status mix and total enrollment for `asthma` records: NCT00000001 (COMPLETED, n=1200); NCT00000002 (TERMINATED, n=31); NCT00000003 (RECRUITING, n=70)';
  const { answer, source_count } = await answerRecords(q, recordIds(q));
  assert.equal(source_count, 3);
  assert.match(answer, /combined enrollment of 1,300 \(1,200 \+ 30 \+ 70\)/);
  assert.match(answer, /1 completed, 1 terminated and 1 recruiting/);
  assert.match(answer, /Only 1,230 of these are people actually enrolled/);
  assert.match(answer, /Slow accrual/);
  assert.match(answer, /NCT00000002 is given as n=31, the registry now says 30/);
  assert.match(answer, /NCT00000002 \(listed for Lung Diseases\) does not list "asthma"/);
});

test('missing and unreadable records are named; a full outage is an error', async () => {
  const { answer } = await answerRecords('x', ['NCT00000001', 'NCT00000008', 'NCT00000009']);
  assert.match(answer, /no record for NCT00000008/); assert.match(answer, /NCT00000009 could not be read/);
  await assert.rejects(answerRecords('x', ['NCT00000009']), /ClinicalTrials\.gov/);
});
