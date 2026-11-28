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
// Lite models first: fast, and much larger free quotas. Judging an abstract is an easy task.
const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-3.8-flash", "gemini-flash-latest"];
let workingGeminiModel: string | null = null;
const deadModels = new Set<string>();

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
  const all = [...new Set([process.env.GEMINI_MODEL, ...GEMINI_MODELS].filter(Boolean) as string[])];
  // Start from the model that last worked, but keep the others as fallbacks.
  const candidates = workingGeminiModel ? [workingGeminiModel, ...all.filter((m) => m !== workingGeminiModel)] : all;
  let last = "";
  for (const model of candidates) {
    if (deadModels.has(model)) continue;
    const r = await callGeminiModel(model, system, user);
    if (r.status === 200) {
      workingGeminiModel = model;
      return r.text;
    }
    last = `Gemini ${model} HTTP ${r.status}: ${r.text}`;
    console.error(`Gemini ${model} -> HTTP ${r.status}`);
    if (r.status === 404) deadModels.add(model); // retired for this key: never try again
    else if (r.status === 401 || r.status === 403) break; // bad key: no model will work
    // 429 quota / 503 overload / 400: try the next model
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

// Circuit breaker: after an AI failure (quota, overload), stop calling the model for a
// minute and let the keyword judge answer, so a check never hangs past the time limit.
let breakerUntil = 0;
let listedModels = false;

async function logAvailableGeminiModels() {
  if (listedModels || !process.env.GEMINI_API_KEY) return;
  listedModels = true;
  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY },
    });
    const j = await res.json();
    const names = (j.models ?? [])
      .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m: { name: string }) => m.name.replace("models/", ""));
    console.error("Gemini models available to this key:", names.join(", "));
  } catch {
    /* diagnostics only */
  }
}

/** Ask the configured model for JSON. One retry; returns null on failure so callers fall back. */
export async function llmJson<T>(system: string, user: string): Promise<T | null> {
  const provider = activeProvider();
  if (!provider || Date.now() < breakerUntil) return null;
  const call = provider === "gemini" ? callGemini : callGroq;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return extractJson(await call(system, user)) as T;
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 1500));
    }
  }
  console.error("LLM failed:", lastErr);
  breakerUntil = Date.now() + 60_000;
  if (provider === "gemini") await logAvailableGeminiModels();
  return null;
}
