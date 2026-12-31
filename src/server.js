/**
 * Concord: a Telegraph miner that synthesises findings across published studies.
 *   GET|POST /synthesis?question=...   RESEARCH_SYNTHESIS_GENERAL
 *   GET|POST /papers?question=...      ACADEMIC_SEARCH_GENERAL (Paperfind, a miner of its own)
 *   GET      /health, /ping, /miner.yaml, /academic/miner.yaml
 * Errors: 400 bad input, 502 no study database could be read (never reported as "no evidence").
 */
import { surviveNetworkFault } from './http.js';
import { readFile } from 'node:fs/promises';
import { checkSecond } from './llm.js';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { InputError, UpstreamError } from './http.js';
import { synthesise } from './synthesis.js';
import { academicSearch } from './academic/search.js';

surviveNetworkFault();

const send = (res, status, body) => { const json = JSON.stringify(body); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(json) }); res.end(json); };

async function readInput(req, url) {
  const input = Object.fromEntries(url.searchParams);
  if (req.method !== 'POST') return input;
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 16384) throw new InputError('request body is larger than 16 KB'); }
  if (!raw.trim()) return input;
  let body;
  try { body = JSON.parse(raw); } catch { throw new InputError('request body is not JSON'); }
  const flat = body?.params ?? body?.input ?? body;
  return { ...input, ...(typeof flat === 'object' && flat ? flat : {}) };
}

export const buildServer = () => createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let input = null;
  try {
    if (url.pathname === '/ping') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
    if (url.pathname === '/' || url.pathname === '/health') return send(res, 200, { ok: true, name: 'Concord', intents: { '/synthesis': 'RESEARCH_SYNTHESIS_GENERAL', '/papers': 'ACADEMIC_SEARCH_GENERAL' }, sources: ['PubMed', 'Europe PMC', 'OpenAlex', 'Crossref', 'ClinicalTrials.gov', 'Wikipedia', 'World Bank'] });
    if (url.pathname === '/miner.yaml') { const b = await readFile(new URL('../telegraph/miner.yaml', import.meta.url)); res.writeHead(200, { 'content-type': 'application/yaml; charset=utf-8', 'content-length': b.length }); return res.end(b); }
    // the paper search is a miner of its own, served from the same host
    if (url.pathname === '/academic/miner.yaml') { const b = await readFile(new URL('../telegraph/academic.yaml', import.meta.url)); res.writeHead(200, { 'content-type': 'application/yaml; charset=utf-8', 'content-length': b.length }); return res.end(b); }
    if (url.pathname !== '/synthesis' && url.pathname !== '/papers') return send(res, 404, { error: 'NO_ROUTE', message: `no endpoint ${url.pathname}` });
    if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'METHOD', message: 'use GET or POST' });
    input = await readInput(req, url);
    return send(res, 200, await (url.pathname === '/papers' ? academicSearch : synthesise)(input));
  } catch (err) {
    // a question left unanswered must show in the log, or its score cannot be explained
    console.log(JSON.stringify({ [url.pathname === '/papers' ? 'as' : 'rs']: String(input?.question ?? input?.query ?? '').slice(0, 1000), by: 'refused', why: String(err.message).slice(0, 200) }));
    if (err instanceof InputError) return send(res, 400, { answer: `Not answered: ${err.message}.`, error: 'INVALID_INPUT', message: err.message });
    if (err instanceof UpstreamError) return send(res, 502, { answer: `Not answered: ${err.message}. This is not a finding about the question.`, error: 'UPSTREAM_UNAVAILABLE', message: err.message });
    console.error(err);
    return send(res, 500, { answer: 'Not answered: internal error.', error: 'INTERNAL', message: 'internal error' });
  }
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8788);
  buildServer().listen(port, '0.0.0.0', () => console.log(`Concord listening on ${port}`));
  checkSecond().then((x) => console.log(x));
  // A free host puts an idle service to sleep, and the next caller waits for it to wake. Render sets
  // RENDER_EXTERNAL_URL; KEEP_WARM=0 turns this off (it uses up the plan's free hours).
  const self = process.env.RENDER_EXTERNAL_URL;
  if (self && process.env.KEEP_WARM !== '0') setInterval(() => fetch(`${self}/ping`, { signal: AbortSignal.timeout(30000) }).catch((err) => console.error('keep-warm failed:', err.message)), 10 * 60_000).unref();
}
