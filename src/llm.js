// An OpenAI-compatible chat-completions endpoint (Groq, Google AI Studio's OpenAI endpoint, OpenRouter,
// a local server ...), configured only by environment variables. With no key or model set, it is off
// and the miner answers from its rule-based checks alone.
//
//   LLM_API_KEY   the provider's API key (set it in the host's environment, never in the repo)
//   LLM_MODEL     the model id, as the provider names it
//   LLM_BASE_URL  the API root, default https://api.groq.com/openai/v1
//   LLM_FALLBACK_MODEL  used while LLM_MODEL is rate-limited (HTTP 429); on Groq the default is
//                       qwen/qwen3.8-27b, then openai/gpt-oss-20b, each with its own limits. "none" turns it off.
//   LLM2_API_KEY  a second provider's key: asked when the main model fails or is out of requests,
//                 before the main provider's smaller models
//   LLM2_BASE_URL its API root, default Google Gemini's OpenAI-compatible endpoint
//   LLM2_MODEL    its model ids, comma-separated, tried in turn; default gemini-3.5-flash-lite,gemini-3.8-flash
//   LLM3_API_KEY  a third provider's key: the main model again from another host, asked right after the
//                 main provider and before the second one
//   LLM3_BASE_URL its API root, default https://api.cerebras.ai/v1
//   LLM3_MODEL    its model id, default gpt-oss-120b

const env = () => ({
  key: process.env.LLM_API_KEY?.trim(),
  model: process.env.LLM_MODEL?.trim(),
  base: (process.env.LLM_BASE_URL?.trim() || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
});

const second = () => {
  const key = process.env.LLM2_API_KEY?.trim();
  if (!key) return [];
  const base = (process.env.LLM2_BASE_URL?.trim() || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/+$/, '');
  return (process.env.LLM2_MODEL?.trim() || 'gemini-3.5-flash-lite,gemini-3.8-flash').split(',').map((x) => x.trim()).filter(Boolean).map((model) => ({ key, model, base }));
};

const third = () => {
  const key = process.env.LLM3_API_KEY?.trim();
  if (!key) return [];
  return [{ key, model: process.env.LLM3_MODEL?.trim() || 'gpt-oss-120b', base: (process.env.LLM3_BASE_URL?.trim() || 'https://api.cerebras.ai/v1').replace(/\/+$/, '') }];
};

/** Startup check of the other providers' keys: lists their models, which uses no request allowance. */
export async function checkSecond() {
  const more = third();
  const reports = await Promise.all([checkProvider('second', second()), ...(more.length ? [checkProvider('third', more)] : [])]);
  return reports.join('; ');
}

async function checkProvider(name, all) {
  const [s] = all;
  if (!s) return `${name} AI provider: not set`;
  const host = new URL(s.base).host;
  try {
    const r = await fetch(`${s.base}/models`, { headers: { authorization: `Bearer ${s.key}` }, signal: AbortSignal.timeout(15000) });
    return `${name} AI provider: ${host} ${all.map((x) => x.model).join(', ')}, ${r.ok ? 'key accepted' : `key check failed with HTTP ${r.status}`}`;
  } catch (err) { return `${name} AI provider: ${host} ${s.model}, not reached (${err.name})`; }
}

export const llmEnabled = () => Boolean(env().key && env().model);
let lastModel = null;
/** The model that wrote the most recent reply (the fallback one while the main model is rate-limited). */
export const llmModel = () => lastModel ?? env().model;

// Groq's free tier limits requests per model per day (100 for some models), so one fallback is not
// enough: these are tried in turn, each with its own daily budget.
const GROQ_CHAIN = ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
const fallbackModels = (base, model) => {
  const f = process.env.LLM_FALLBACK_MODEL?.trim();
  const list = f ? (f === 'none' ? [] : f.split(',').map((x) => x.trim()).filter(Boolean)) : /groq\.com/.test(base) ? GROQ_CHAIN : [];
  return list.filter((m) => m !== model);
};
// model -> time until which it answered HTTP 429 (or does not exist), so later calls skip it
const limited = new Map();
// model -> requests left today, as Groq reports with each reply; when few are left, small jobs
// (light: true) go to the other models first and the main one is kept for writing answers
const remaining = new Map();
const LOW = 40;
const skip = (m) => (limited.get(m) ?? 0) > Date.now();
// model -> its tokens-per-minute allowance as last reported; it refills evenly, so a request that would
// not fit yet can be sent elsewhere at once instead of being refused first
const minute = new Map();
const span = (x) => [...String(x ?? '').matchAll(/([\d.]+)(ms|s|m|h)/g)].reduce((n, [, v, u]) => n + v * { ms: 1, s: 1000, m: 60_000, h: 3600_000 }[u], 0);
/** Milliseconds until a request of this size fits the model's per-minute allowance (0 when it fits or is not known). */
export function waitFor(model, need, now = Date.now()) {
  const r = minute.get(model);
  if (!r) return 0;
  const has = Math.min(r.limit, r.left + ((now - r.at) * r.limit) / 60_000);
  return need <= has ? 0 : need > r.limit ? Infinity : Math.ceil(((need - has) * 60_000) / r.limit);
}
// what the provider counts: the prompt (about four characters a token) and the room kept for the reply
const size = (messages, maxTokens) => Math.ceil(messages.reduce((n, x) => n + String(x.content ?? '').length, 0) / 4) + maxTokens;

/** One chat completion; returns the reply text. Throws on any failure (the caller falls back). */
// maxTokens is generous: on reasoning models (gpt-oss, qwen3) hidden reasoning counts against it
export async function chat(messages, { timeoutMs = 30000, maxTokens = 3000, light = false } = {}) {
  const { key, model, base } = env();
  if (!key || !model) throw new Error('LLM not configured');
  const t0 = Date.now();
  const left = () => timeoutMs - (Date.now() - t0);
  const main = { key, model, base };
  const same = third();
  const other = [...same, ...second()];
  const chain = [main, ...other, ...fallbackModels(base, model).map((m) => ({ ...main, model: m }))];
  const ready = chain.filter((p) => !skip(p.model));
  // (the third provider allows few requests a minute, so small jobs leave it alone too)
  if (light && ready.length > 1 && (same.includes(ready[0]) || (ready[0] === main && (remaining.get(model) ?? Infinity) < LOW))) {
    // Groq's own smallest model is the quickest stand-in; the larger one is kept for writing answers too
    ready.push(ready.shift());
    const quick = ready.findLastIndex((p) => p.key === key && p.base === base && p.model !== model);
    if (quick > 0) ready.unshift(...ready.splice(quick, 1));
  }
  const wait = ready.includes(main) ? waitFor(model, size(messages, maxTokens)) : 0;
  if (wait && ready.length > 1) {
    // the same model elsewhere is as good as waiting; without it a short wait beats a smaller model
    if (ready[0] === main && wait <= 6000 && left() > wait + 5000 && !same.some((p) => ready.includes(p))) await new Promise((r) => setTimeout(r, wait));
    else ready.splice(ready.indexOf(main), 1);
  }
  let last = null;
  for (const p of ready.length ? ready : [main]) {
    const m = p.model;
    if (last && left() < 3000) break;
    try {
      // a model that hangs may use half the time left, so that the next one still gets its turn
      return await complete(p, messages, { timeoutMs: p === (ready.at(-1) ?? main) ? left() : Math.min(left(), other.includes(p) ? 10_000 : Infinity, Math.max(4000, left() / 2)), maxTokens });
    } catch (err) {
      last = err;
      if (p !== ready.at(-1)) {
        // a used-up allowance is expected on a free plan, and is no fault
        if (err.retryAfterMs) console.log(`model ${m} is at its ${err.daily ? 'daily' : 'per-minute'} limit, using the next`);
        else console.error(`model ${m} failed, trying the next: ${err.message}`);
      };
      if (err.cut) { if (p === ready.at(-1)) throw err; continue; } // the reply ran out of room: the model itself is fine
      if (err.missing) { limited.set(m, Date.now() + 6 * 3600_000); continue; }
      if (!err.retryAfterMs) {
        // the second provider refusing or failing must not stop the models after it; nor the main one's failure the second
        if (other.includes(p)) {
          limited.set(m, Date.now() + (/timed out|HTTP 503/.test(err.message) ? 2 : 10) * 60_000); // busy passes sooner than refused
          // a slow or busy provider is likely slow for its other models too: the other provider goes first
          if (/timed out|HTTP 503/.test(err.message)) { const k = ready.indexOf(p) + 1; const rest = ready.splice(k); ready.push(...rest.filter((x) => !other.includes(x)), ...rest.filter((x) => other.includes(x))); }
          continue;
        }
        if ((other.length || light) && p !== ready.at(-1)) continue;
        throw err;
      }
      // a short wait (a per-minute burst): one retry on the same model if time allows
      if (!err.daily && err.retryAfterMs <= 6000 && left() > err.retryAfterMs + 5000) {
        await new Promise((r) => setTimeout(r, err.retryAfterMs));
        try { return await complete(p, messages, { timeoutMs: left(), maxTokens }); } catch (again) { if (!again.retryAfterMs) throw again; last = again; }
      }
      limited.set(m, Date.now() + (err.daily ? 3600_000 : err.retryAfterMs));
    }
  }
  throw last;
}

// reasoning models: little hidden reasoning, so the answer comes quickly and is not cut short
// (qwen would otherwise put its reasoning into the answer)
const effort = (model) => (/gpt-oss|gemini/.test(model) ? { reasoning_effort: 'low' } : /qwen3\.8/.test(model) ? { reasoning_effort: 'low', reasoning_format: 'hidden' } : {});

// Gemini's hidden reasoning counts too and can use up a short allowance before the answer is written.
// Groq holds the allowance against its per-minute limit, so there it stays as asked.
const room = (model, n) => (/gemini/.test(model) ? Math.max(n, 8000) : n);

async function complete({ model, key, base }, messages, { timeoutMs, maxTokens }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature: 0, [/cerebras/.test(base) ? 'max_completion_tokens' : 'max_tokens']: room(model, maxTokens), ...effort(model) }),
      signal: ctrl.signal,
    });
    const left = res.headers?.get?.('x-ratelimit-remaining-requests');
    if (left != null && left !== '' && Number.isFinite(Number(left))) remaining.set(model, Number(left));
    // the last request of the day: the next would only be refused
    if (left === '0') limited.set(model, Date.now() + Math.min(3600_000, span(res.headers.get('x-ratelimit-reset-requests')) || 3600_000));
    const [cap, tokens] = ['limit', 'remaining'].map((k) => Number(res.headers?.get?.(`x-ratelimit-${k}-tokens`) || NaN));
    if (cap > 0 && tokens >= 0) minute.set(model, { limit: cap, left: tokens, at: Date.now() });
    if (!res.ok) {
      // the provider's own reason (which limit, per minute or per day) helps tell a burst from a used-up quota
      const full = await res.text().catch(() => '');
      const why = full.replace(/\s+/g, ' ').replaceAll(key, '[redacted]').replace(/(?:sk|gsk)_[A-Za-z0-9]+/g, '[redacted]').slice(0, 220);
      const err = new Error(`LLM: HTTP ${res.status}${model !== env().model ? ` (${model})` : ''}${why ? `: ${why}` : ''}`);
      // rate-limited: how long to leave this model alone (Retry-After, else a minute)
      if (res.status === 429) err.retryAfterMs = Math.min(15 * 60_000, (Number(res.headers.get('retry-after')) || 60) * 1000);
      // a used-up daily allowance ("requests per day", "tokens per day"): leave the model for an hour
      if (res.status === 429 && /per ?day|\bRPD\b|\bTPD\b/i.test(full)) err.daily = true;
      // a model the provider does not offer: try the next one
      if (res.status === 404 || (res.status === 400 && /model.*(?:not found|does not exist|decommissioned)/i.test(why))) err.missing = true;
      throw err;
    }
    const j = await res.json();
    const text = j.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('LLM: empty reply');
    if (j.choices[0].finish_reason === 'length') throw Object.assign(new Error(`LLM: reply cut off (${model})`), { cut: true });
    lastModel = model;
    return text;
  } catch (err) {
    throw err.name === 'AbortError' ? new Error('LLM: timed out') : err;
  } finally {
    clearTimeout(timer);
  }
}
