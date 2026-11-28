// Orchestrates the full check and emits events as each piece finishes.

import type { ResolveResult, StreamEvent, SupportResult } from "./types";
import { parseDocument } from "./parse";
import { resolveReference } from "./resolve";
import { enrichAbstract } from "./scholar";
import { judgeSupport, type SupportJob } from "./support";
import { suggestFor } from "./suggest";

export const LIMITS = { chars: 30000, refs: 40, suggestClaims: 6 };

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    })
  );
  return out;
}

export async function runCheck(text: string, emit: (e: StreamEvent) => void): Promise<void> {
  const t0 = Date.now();
  const doc = parseDocument(text.slice(0, LIMITS.chars));
  doc.references = doc.references.slice(0, LIMITS.refs);
  emit({ type: "parsed", doc });
  if (!doc.references.length) {
    emit({ type: "error", message: "I couldn't find a reference list. Add a \"References\" heading above your sources, one per line." });
    return;
  }

  emit({ type: "status", message: `Looking up ${doc.references.length} references…` });
  const resolved = new Map<string, ResolveResult>();
  await pool(doc.references, 4, async (ref) => {
    let r: ResolveResult;
    try {
      r = await resolveReference(ref);
    } catch {
      r = { refId: ref.id, verdict: "not_found", confidence: 0, issues: [], note: "Lookup failed (the scholarly index didn't respond). Try again." };
    }
    if (r.match) r.match = await enrichAbstract(r.match);
    resolved.set(ref.id, r);
    emit({ type: "resolved", result: { ...r, match: r.match ? { ...r.match, abstract: r.match.abstract?.slice(0, 1200) } : undefined } });
  });

  const jobs: SupportJob[] = [];
  for (const c of doc.claims)
    for (const id of c.refIds) {
      const m = resolved.get(id)?.match;
      if (m) jobs.push({ claim: c, refId: id, work: m });
    }
  const supports: SupportResult[] = [];
  if (jobs.length) {
    emit({ type: "status", message: `Reading abstracts for ${jobs.length} claim–source pairs…` });
    for (const s of await judgeSupport(jobs)) {
      supports.push(s);
      emit({ type: "support", result: s });
    }
  }

  const bad = doc.claims.filter((c) =>
    c.refIds.some((id) => {
      if (resolved.get(id)?.verdict === "not_found") return true;
      const s = supports.find((x) => x.claimId === c.id && x.refId === id);
      return s?.verdict === "unrelated" || s?.verdict === "contradicts";
    })
  );
  if (bad.length) {
    emit({ type: "status", message: `Finding real sources for ${Math.min(bad.length, LIMITS.suggestClaims)} weak claims…` });
    const exclude = new Set<string>();
    for (const r of resolved.values()) if (r.match) exclude.add(r.match.doi ?? r.match.id);
    // One at a time: free AI tiers allow only a few requests per minute.
    await pool(bad.slice(0, LIMITS.suggestClaims), 1, async (c) => {
      try {
        emit({ type: "suggestions", result: await suggestFor(c, exclude) });
      } catch {
        /* suggestions are best-effort */
      }
    });
  }
  // Report what actually happened, not what was configured: if every AI call failed, say so.
  const usedLlm = supports.some((s) => s.judge === "llm");
  emit({ type: "done", ms: Date.now() - t0, aiMode: usedLlm ? "llm" : "heuristic" });
}
