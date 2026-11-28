// Turn per-reference and per-claim results into a single health score and per-claim status.
import type { Claim, ResolveResult, SupportResult } from "./types";

export type Tone = "ok" | "warn" | "bad" | "neutral";

const REF_POINTS = { verified: 1, mismatch: 0.6, not_found: 0 } as const;
const SUPPORT_POINTS = { supports: 1, partial: 0.6, unverifiable: 0.5, unrelated: 0.1, contradicts: 0 } as const;

export function healthScore(resolved: ResolveResult[], supports: SupportResult[]): number | null {
  if (!resolved.length) return null;
  const refAvg = resolved.reduce((s, r) => s + REF_POINTS[r.verdict], 0) / resolved.length;
  if (!supports.length) return Math.round(refAvg * 100);
  const supAvg = supports.reduce((s, r) => s + SUPPORT_POINTS[r.verdict], 0) / supports.length;
  return Math.round((0.5 * refAvg + 0.5 * supAvg) * 100);
}

/** Status of one claim/reference pair. */
export function pairTone(r?: ResolveResult, s?: SupportResult): Tone {
  if (!r) return "neutral";
  if (r.verdict === "not_found") return "bad";
  if (!s) return "neutral";
  if (s.verdict === "contradicts" || s.verdict === "unrelated") return "bad";
  if (s.verdict === "partial" || s.verdict === "unverifiable" || r.verdict === "mismatch") return "warn";
  return "ok";
}

const RANK: Record<Tone, number> = { bad: 3, warn: 2, neutral: 1, ok: 0 };

/** A claim is only as good as its worst citation. */
export function claimTone(c: Claim, resolved: Record<string, ResolveResult>, supports: SupportResult[]): Tone {
  let worst: Tone = "ok";
  for (const id of c.refIds) {
    const t = pairTone(resolved[id], supports.find((s) => s.claimId === c.id && s.refId === id));
    if (RANK[t] > RANK[worst]) worst = t;
  }
  return worst;
}

export function headline(score: number | null, fake: number, wrong: number): string {
  if (score === null) return "Checking…";
  if (fake > 0) return `${fake} reference${fake > 1 ? "s" : ""} look${fake > 1 ? "" : "s"} made up. Don't submit this yet.`;
  if (score >= 85) return "Slayed. Your citations hold up.";
  if (wrong > 0) return "Real sources, but some details or claims need fixing.";
  return "Some sources don't really back what you wrote.";
}
