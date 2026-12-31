// Shared upstream access: timeouts, one retry on transient failure, a TTL cache.

const UA = 'ConcordSynthesis/1.0 (+https://github.com/Alafedoyinsola/concord-synthesis-miner; Telegraph miner)';

export class UpstreamError extends Error {
  constructor(source, message) {
    super(`${source}: ${message}`);
    this.source = source;
  }
}

export class InputError extends Error {}

async function once(url, { method = 'GET', body, headers = {}, timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method,
      body,
      headers: { 'user-agent': UA, accept: '*/*', ...headers },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

// Sources that allow only so many requests a second get them spaced out, whoever asks.
const next = new Map();
async function turn(source, gapMs) {
  if (!gapMs) return;
  const at = Math.max(Date.now(), next.get(source) ?? 0);
  next.set(source, at + gapMs);
  if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
}

/** Lets go of an answer nobody reads: left open, it can bring Node's own network code down. */
export const release = (res) => res.body?.cancel().catch(() => {});

/** That fault of Node's ends the whole service though no request needs it: it is logged and passed over. Any other still stops the service. */
export const isNetworkFault = (err) => /node:internal\/deps\/undici/.test(err?.stack ?? '') && err?.code === 'ERR_ASSERTION';
export function surviveNetworkFault() {
  process.on('uncaughtException', (err) => {
    console.error(isNetworkFault(err) ? 'network fault passed over:' : 'fatal:', err);
    if (!isNetworkFault(err)) process.exit(1);
  });
}

export async function request(source, url, opts = {}) {
  let lastErr;
  for (let attempt = 0; attempt < (opts.attempts ?? 2); attempt++) {
    try {
      await turn(source, opts.gapMs);
      const res = await once(url, opts);
      if (res.status === 404 && opts.allow404) return res;
      if (res.status >= 500 || res.status === 429 || (res.status === 400 && opts.retry400)) {
        release(res);
        lastErr = new UpstreamError(source, `HTTP ${res.status}`);
        await new Promise((r) => setTimeout(r, res.status === 429 ? 1200 : 600));
        continue;
      }
      if (!res.ok) { release(res); throw new UpstreamError(source, `HTTP ${res.status}`); }
      return res;
    } catch (err) {
      if (err instanceof UpstreamError && !String(err.message).match(/HTTP 5|HTTP 429|HTTP 400/)) throw err;
      lastErr = err instanceof UpstreamError ? err : new UpstreamError(source, err.name === 'AbortError' ? 'timed out' : err.message);
      // a long wait is not worth doubling; a quick failure is
      if (opts.slowOnce && err.name === 'AbortError') throw lastErr;
    }
  }
  throw lastErr;
}

export const getJson = async (source, url, opts) => (await request(source, url, opts)).json();
export const getText = async (source, url, opts) => (await request(source, url, opts)).text();
export const getBytes = async (source, url, opts) => new Uint8Array(await (await request(source, url, opts)).arrayBuffer());

const store = new Map();
const MAX = 2000;

/** Memoise `run` under `key` for `ttlMs`. Concurrent callers share one in-flight promise. */
export function cached(key, ttlMs, run) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = Promise.resolve().then(run);
  store.set(key, { at: Date.now(), value });
  value.catch(() => store.delete(key));
  while (store.size > MAX) store.delete(store.keys().next().value);
  return value;
}

export const clip = (s, n) => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`;
};
