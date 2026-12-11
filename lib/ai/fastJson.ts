// Small, fast OpenAI model for quick structured answers (Perfect Match ranking,
// "Was gibts zu tun?"). GPT-5.6 Luna is OpenAI's fastest/cheapest tier.
// Callers must only send minimised, non-identifying data (DSGVO): no names,
// phone numbers, addresses or free-text notes.
export const FAST_AI_MODEL = process.env.OPENAI_FAST_MODEL || "gpt-5.6-luna";

export type FastJsonResult<T> =
  | { ok: true; data: T; model: string }
  | { ok: false; reason: string };

type FastJsonOptions = {
  system: string;
  user: string;
  maxTokens?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
};

async function post(
  fetchImpl: typeof fetch,
  url: string,
  apiKey: string,
  body: Record<string, unknown>,
  timeoutMs: number
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = await response.json().catch(() => null);
    return { status: response.status, json };
  } finally {
    clearTimeout(timer);
  }
}

export async function requestFastJson<T>(options: FastJsonOptions): Promise<FastJsonResult<T>> {
  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey) return { ok: false, reason: "no_api_key" };
  const fetchImpl = options.fetchImpl ?? fetch;
  const model = options.model ?? FAST_AI_MODEL;
  const url = `${(options.baseUrl ?? process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "")}/chat/completions`;
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: options.system },
      { role: "user", content: options.user },
    ],
    response_format: { type: "json_object" },
    reasoning_effort: "low",
    max_completion_tokens: options.maxTokens ?? 1200,
  };

  try {
    let result = await post(fetchImpl, url, apiKey, body, options.timeoutMs ?? 12_000);
    const message = String(result.json?.error?.message || "");
    if (result.status === 400 && /reasoning/i.test(message)) {
      // Some model versions reject reasoning_effort; retry once without it.
      delete body.reasoning_effort;
      result = await post(fetchImpl, url, apiKey, body, options.timeoutMs ?? 12_000);
    }
    if (result.status !== 200) {
      return { ok: false, reason: `http_${result.status}${result.json?.error?.code ? `_${result.json.error.code}` : ""}` };
    }
    const content = result.json?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) return { ok: false, reason: "empty" };
    try {
      return { ok: true, data: JSON.parse(content) as T, model };
    } catch {
      return { ok: false, reason: "bad_json" };
    }
  } catch (error: any) {
    return { ok: false, reason: error?.name === "AbortError" ? "timeout" : "network" };
  }
}
