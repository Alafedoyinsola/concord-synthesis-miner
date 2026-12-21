// An OpenAI-compatible chat-completions endpoint (Groq, Google AI Studio's OpenAI endpoint, OpenRouter,
// a local server ...), configured only by environment variables. With no key or model set, it is off
// and the miner answers from its rule-based checks alone.
//
//   LLM_API_KEY   the provider's API key (set it in the host's environment, never in the repo)
//   LLM_MODEL     the model id, as the provider names it
//   LLM_BASE_URL  the API root, default https://api.groq.com/openai/v1

const env = () => ({
  key: process.env.LLM_API_KEY?.trim(),
  model: process.env.LLM_MODEL?.trim(),
  base: (process.env.LLM_BASE_URL?.trim() || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
});

export const llmEnabled = () => Boolean(env().key && env().model);
export const llmModel = () => env().model;

/** One chat completion; returns the reply text. Throws on any failure (the caller falls back). */
// maxTokens is generous: on reasoning models (gpt-oss, qwen3) hidden reasoning counts against it
export async function chat(messages, { timeoutMs = 30000, maxTokens = 3000 } = {}) {
  const { key, model, base } = env();
  if (!key || !model) throw new Error('LLM not configured');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature: 0, max_tokens: maxTokens, ...(/gpt-oss/.test(model) ? { reasoning_effort: 'low' } : {}) }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`LLM: HTTP ${res.status}`);
    const j = await res.json();
    const text = j.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('LLM: empty reply');
    return text;
  } catch (err) {
    throw err.name === 'AbortError' ? new Error('LLM: timed out') : err;
  } finally {
    clearTimeout(timer);
  }
}
