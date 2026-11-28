// Minimal provider-agnostic JSON LLM client. Gemini (free tier) by default, Groq as an
// alternative. Returns null when no key is configured so callers can fall back.

export type Provider = "gemini" | "groq";

export function activeProvider(): Provider | null {
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.GROQ_API_KEY) return "groq";
  return null;
}

async function withTimeout<T>(p: (signal: AbortSignal) => Promise<T>, ms = 25000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await p(ctrl.signal);
  } finally {
    clearTimeout(t);
  }
}

function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error("no JSON in model output");
  return JSON.parse(body.slice(start, Math.max(body.lastIndexOf("}"), body.lastIndexOf("]")) + 1));
}

// Google retires model ids for new accounts over time, so try a short list and remember
// the first one that answers. GEMINI_MODEL, if set, is tried first.
const GEMINI_MODELS = ["gemini-3.8-flash", "gemini-flash-latest", "gemini-2.5-flash"];
let workingGeminiModel: string | null = null;

async function callGeminiModel(model: string, system: string, user: string): Promise<{ status: number; text: string }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  return withTimeout(async (signal) => {
    const res = await fetch(url, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      }),
    });
    if (!res.ok) return { status: res.status, text: (await res.text()).slice(0, 300) };
    const j = await res.json();
    return { status: 200, text: (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("") };
  });
}

async function callGemini(system: string, user: string): Promise<string> {
  const candidates = workingGeminiModel
    ? [workingGeminiModel]
    : [...new Set([process.env.GEMINI_MODEL, ...GEMINI_MODELS].filter(Boolean) as string[])];
  let last = "";
  for (const model of candidates) {
    const r = await callGeminiModel(model, system, user);
    if (r.status === 200) {
      workingGeminiModel = model;
      return r.text;
    }
    last = `Gemini ${model} HTTP ${r.status}: ${r.text}`;
    if (r.status !== 404 && r.status !== 400) break; // only retired/unknown models move on
  }
  throw new Error(last);
}

async function callGroq(system: string, user: string): Promise<string> {
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  return withTimeout(async (signal) => {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Groq HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    return j.choices?.[0]?.message?.content ?? "";
  });
}

/** Ask the configured model for JSON. Retries once on a parse or transient error. */
export async function llmJson<T>(system: string, user: string): Promise<T | null> {
  const provider = activeProvider();
  if (!provider) return null;
  const call = provider === "gemini" ? callGemini : callGroq;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return extractJson(await call(system, user)) as T;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  console.error("LLM failed:", lastErr);
  return null;
}
