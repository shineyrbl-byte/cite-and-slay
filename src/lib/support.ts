// Does the cited work actually back up the sentence that cites it?
// The model may only use the work's abstract, must quote it, and every quote is
// checked against the abstract. A quote that isn't really there is thrown out.

import type { Claim, ScholarWork, SupportResult, SupportVerdict } from "./types";
import { llmJson } from "./llm";
import { keywordOverlap, normalize } from "./text";

export interface SupportJob {
  claim: Claim;
  refId: string;
  work: ScholarWork;
}

const SYSTEM = `You are a meticulous research librarian checking citations.
For each item you get a CLAIM (a sentence from a student's or an AI's text) and the ABSTRACT of the paper it cites.
Decide, using ONLY the abstract, how well the paper backs the claim:
- "supports": the abstract directly states or clearly implies the claim.
- "partial": related and partly backs it, but the claim overstates, generalises, changes the population, or adds causation/numbers the abstract lacks.
- "unrelated": the paper is about something else, or doesn't address the claim.
- "contradicts": the abstract states the opposite.
- "unverifiable": the abstract is too short or vague to judge.
Rules: Be strict about overclaiming (correlation vs causation, "all" vs "some", animals vs humans, numbers). Never use outside knowledge.
"evidence" MUST be an exact, verbatim substring of the abstract (one sentence or clause, under 300 chars), or null if nothing relevant.
"reason" is one plain-English sentence a student would understand, under 200 chars.
Reply with JSON: {"results":[{"i":<item number>,"verdict":"...","evidence":"..."|null,"reason":"..."}]}`;

const VERDICTS: SupportVerdict[] = ["supports", "partial", "unrelated", "contradicts", "unverifiable"];

/** True if `quote` occurs in `text` after normalising whitespace, case and punctuation. */
export function quoteIsGenuine(quote: string, text: string): boolean {
  const q = normalize(quote);
  return q.length >= 12 && normalize(text).includes(q);
}

function stripMarkers(s: string): string {
  return s.replace(/\[[\d,\s–-]+\]/g, "").replace(/\([^()]*\b(1[89]|20)\d{2}[a-z]?[^()]*\)/g, "").replace(/\s+/g, " ").trim();
}

export function heuristicJudge(job: SupportJob): SupportResult {
  const base = { claimId: job.claim.id, refId: job.refId, judge: "heuristic" as const };
  const abstract = job.work.abstract;
  if (!abstract || abstract.length < 80) {
    return { ...base, verdict: "unverifiable", reason: "No abstract is available for this work, so there's nothing to check the claim against." };
  }
  const claim = stripMarkers(job.claim.sentence);
  const { score, shared } = keywordOverlap(claim, abstract + " " + job.work.title);
  // Pick the abstract sentence sharing the most keywords as evidence.
  const sentences = abstract.split(/(?<=[.!?])\s+/);
  let best = "";
  let bestScore = 0;
  for (const s of sentences) {
    const k = keywordOverlap(claim, s).score;
    if (k > bestScore) {
      bestScore = k;
      best = s;
    }
  }
  const verdict: SupportVerdict = score >= 0.5 ? "supports" : score >= 0.25 ? "partial" : "unrelated";
  const reason =
    verdict === "unrelated"
      ? `The abstract shares almost none of the claim's key terms${shared.length ? ` (only "${shared.slice(0, 3).join('", "')}")` : ""}.`
      : `The abstract shares ${Math.round(score * 100)}% of the claim's key terms (${shared.slice(0, 4).join(", ")}). Keyword overlap only; no AI judgement.`;
  return { ...base, verdict, evidence: bestScore > 0 ? best.slice(0, 300) : undefined, reason };
}

/** Judge a batch of claim/work pairs with the LLM, falling back per item to the heuristic. */
export async function judgeSupport(jobs: SupportJob[]): Promise<SupportResult[]> {
  const out: SupportResult[] = [];
  const withAbstract: SupportJob[] = [];
  for (const j of jobs) {
    if (!j.work.abstract || j.work.abstract.length < 80) out.push(heuristicJudge(j));
    else withAbstract.push(j);
  }

  const BATCH = 6;
  for (let b = 0; b < withAbstract.length; b += BATCH) {
    const chunk = withAbstract.slice(b, b + BATCH);
    const user = chunk
      .map(
        (j, i) =>
          `ITEM ${i + 1}\nCLAIM: ${stripMarkers(j.claim.sentence)}\nPAPER: "${j.work.title}" (${j.work.year ?? "n.d."})\nABSTRACT: ${j.work.abstract!.slice(0, 2500)}`
      )
      .join("\n\n");
    const r = await llmJson<{ results?: { i: number; verdict: string; evidence: string | null; reason: string }[] }>(SYSTEM, user);
    chunk.forEach((j, i) => {
      const item = r?.results?.find((x) => Number(x.i) === i + 1);
      if (!item || !VERDICTS.includes(item.verdict as SupportVerdict)) {
        out.push(heuristicJudge(j));
        return;
      }
      let evidence = item.evidence ?? undefined;
      let reason = String(item.reason ?? "").slice(0, 300);
      if (evidence && !quoteIsGenuine(evidence, j.work.abstract!)) {
        evidence = undefined;
        reason += " (The model's quote wasn't found in the abstract, so it was discarded.)";
      }
      out.push({ claimId: j.claim.id, refId: j.refId, verdict: item.verdict as SupportVerdict, evidence, reason, judge: "llm" });
    });
  }
  return out;
}

export { stripMarkers };
