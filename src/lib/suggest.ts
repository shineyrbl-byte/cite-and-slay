// For a claim whose citation failed, find real papers that might actually back it.

import type { Claim, ScholarWork, Suggestion } from "./types";
import { searchForClaim } from "./scholar";
import { llmJson } from "./llm";
import { isGeneric, keywordOverlap, tokens } from "./text";
import { stripMarkers } from "./support";

/** Turn a sentence into a compact keyword query. */
export function claimQuery(sentence: string): string {
  const t = tokens(stripMarkers(sentence)).filter((w) => w.length > 2 && !/^\d+$/.test(w) && !isGeneric(w));
  return [...new Set(t)].slice(0, 10).join(" ");
}

const SYSTEM = `You help a student replace a bad citation. You get a CLAIM and candidate PAPERS (title + abstract).
Pick up to 3 papers whose abstract genuinely backs the claim (or the closest honest version of it). Skip papers that don't.
For each, write "why": one sentence under 160 chars saying what the paper found that is relevant. Be honest if it only backs a weaker version of the claim.
Reply with JSON: {"picks":[{"n":<paper number>,"why":"..."}]}. Return {"picks":[]} if none fit.`;

export async function suggestFor(claim: Claim, exclude: Set<string>): Promise<Suggestion> {
  const raw = await searchForClaim(claimQuery(claim.sentence), 10);
  const cands = raw.filter((w) => w.title && !(w.doi && exclude.has(w.doi)) && !exclude.has(w.id)).slice(0, 8);
  if (!cands.length) return { claimId: claim.id, works: [] };

  const user =
    `CLAIM: ${stripMarkers(claim.sentence)}\n\n` +
    cands
      .map((w, i) => `PAPER ${i + 1}: "${w.title}" (${w.year ?? "n.d."}, cited ${w.citedBy ?? 0}x)\n${(w.abstract ?? "(no abstract)").slice(0, 900)}`)
      .join("\n\n");
  const r = await llmJson<{ picks?: { n: number; why: string }[] }>(SYSTEM, user);
  if (r?.picks) {
    const works = r.picks
      .map((p) => ({ w: cands[Number(p.n) - 1], why: String(p.why ?? "").slice(0, 200) }))
      .filter((x): x is { w: ScholarWork; why: string } => Boolean(x.w))
      .slice(0, 3)
      .map(({ w, why }) => ({ ...w, abstract: undefined, why }));
    return { claimId: claim.id, works };
  }

  // Heuristic: rank by keyword overlap, nudged by citation count.
  const claimText = stripMarkers(claim.sentence);
  const ranked = cands
    .map((w) => {
      const k = keywordOverlap(claimText, `${w.title} ${w.abstract ?? ""}`);
      return { w, k, s: k.score + Math.min(0.15, Math.log10((w.citedBy ?? 0) + 1) / 30) };
    })
    .filter((x) => x.k.score >= 0.5 && x.k.shared.length >= 2)
    .sort((a, b) => b.s - a.s)
    .slice(0, 3);
  return {
    claimId: claim.id,
    works: ranked.map(({ w, k }) => ({
      ...w,
      abstract: undefined,
      why: `Shares key terms with your claim: ${k.shared.slice(0, 5).join(", ")}.`,
    })),
  };
}
