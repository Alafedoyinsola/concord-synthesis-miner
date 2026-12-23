// An OpenAI-compatible chat-completions endpoint (Groq, Google AI Studio's OpenAI endpoint, OpenRouter,
// a local server ...), configured only by environment variables. With no key or model set, it is off
// and the miner answers from its rule-based checks alone.
//
//   LLM_API_KEY   the provider's API key (set it in the host's environment, never in the repo)
//   LLM_MODEL     the model id, as the provider names it
//   LLM_BASE_URL  the API root, default https://api.groq.com/openai/v1
//   LLM_FALLBACK_MODEL  used while LLM_MODEL is rate-limited (HTTP 429); on Groq the default is
//                       openai/gpt-oss-20b, which has its own limits. "none" turns it off.

const env = () => ({
  key: process.env.LLM_API_KEY?.trim(),
  model: process.env.LLM_MODEL?.trim(),
  base: (process.env.LLM_BASE_URL?.trim() || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
});

export const llmEnabled = () => Boolean(env().key && env().model);
let lastModel = null;
/** The model that wrote the most recent reply (the fallback one while the main model is rate-limited). */
export const llmModel = () => lastModel ?? env().model;

const fallbackModel = (base) => {
  const f = process.env.LLM_FALLBACK_MODEL?.trim();
  if (f) return f === 'none' ? null : f;
  return /groq\.com/.test(base) ? 'openai/gpt-oss-20b' : null;
};
// model -> time until which it answered HTTP 429, so later calls go straight to the fallback
const limited = new Map();

/** One chat completion; returns the reply text. Throws on any failure (the caller falls back). */
// maxTokens is generous: on reasoning models (gpt-oss, qwen3) hidden reasoning counts against it
export async function chat(messages, { timeoutMs = 30000, maxTokens = 3000 } = {}) {
  const { key, model, base } = env();
  if (!key || !model) throw new Error('LLM not configured');
  const fb = fallbackModel(base);
  const t0 = Date.now();
  if (fb && fb !== model && (limited.get(model) ?? 0) > Date.now()) return complete(fb, messages, { timeoutMs, maxTokens });
  try {
    return await complete(model, messages, { timeoutMs, maxTokens });
  } catch (err) {
    if (!fb || fb === model || !err.retryAfterMs) throw err;
    limited.set(model, Date.now() + err.retryAfterMs);
    const left = timeoutMs - (Date.now() - t0);
    if (left < 3000) throw err;
    return complete(fb, messages, { timeoutMs: left, maxTokens });
  }
}

async function complete(model, messages, { timeoutMs, maxTokens }) {
  const { key, base } = env();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature: 0, max_tokens: maxTokens, ...(/gpt-oss/.test(model) ? { reasoning_effort: 'low' } : {}) }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const err = new Error(`LLM: HTTP ${res.status}${model !== env().model ? ` (${model})` : ''}`);
      // rate-limited: how long to leave this model alone (Retry-After, else a minute)
      if (res.status === 429) err.retryAfterMs = Math.min(15 * 60_000, (Number(res.headers.get('retry-after')) || 60) * 1000);
      throw err;
    }
    const j = await res.json();
    const text = j.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('LLM: empty reply');
    lastModel = model;
    return text;
  } catch (err) {
    throw err.name === 'AbortError' ? new Error('LLM: timed out') : err;
  } finally {
    clearTimeout(timer);
  }
}
