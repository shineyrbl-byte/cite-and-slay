// Decide whether a written reference points to a real work, and which fields are wrong.

import type { FieldIssue, ParsedReference, ResolveResult, ScholarWork } from "./types";
import { authorOverlap, sameSurname, titleSimilarity } from "./text";
import { lookupDoi, searchWorks } from "./scholar";

export interface ScoredCandidate {
  work: ScholarWork;
  score: number;
  titleSim: number;
  authorSim: number;
  yearOk: boolean;
}

export function scoreCandidate(ref: ParsedReference, w: ScholarWork): ScoredCandidate {
  const titleSim = ref.title ? titleSimilarity(ref.title, w.title) : titleSimilarity(ref.raw, w.title) * 0.9;
  const authorSim = authorOverlap(ref.authors, w.authors);
  const yearOk = !ref.year || !w.year || Math.abs(ref.year - w.year) <= 1;
  const yearScore = !ref.year || !w.year ? 0.5 : ref.year === w.year ? 1 : Math.abs(ref.year - w.year) <= 1 ? 0.7 : 0;
  const hasAuthors = ref.authors.length > 0;
  const score = hasAuthors
    ? 0.65 * titleSim + 0.25 * authorSim + 0.1 * yearScore
    : 0.85 * titleSim + 0.15 * yearScore;
  return { work: w, score, titleSim, authorSim, yearOk };
}

export function fieldIssues(ref: ParsedReference, w: ScholarWork): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (ref.title && titleSimilarity(ref.title, w.title) < 0.8) {
    issues.push({ field: "title", written: ref.title, actual: w.title });
  }
  if (ref.authors.length && w.authors.length) {
    const overlap = authorOverlap(ref.authors, w.authors);
    const firstOk = sameSurname(ref.authors[0], w.authors[0]);
    if (overlap < 0.5 || !firstOk) {
      issues.push({
        field: "authors",
        written: ref.authors.join(", "),
        actual: w.authors.slice(0, 6).join(", ") + (w.authors.length > 6 ? ", et al." : ""),
      });
    }
  }
  // Only flag when the written year is LATER than the real one. An earlier written year
  // means we matched a later reprint/version, which is not the writer's mistake.
  if (ref.year && w.year && ref.year - w.year > 1) {
    issues.push({ field: "year", written: String(ref.year), actual: String(w.year) });
  }
  if (ref.doi && w.doi && ref.doi !== w.doi) {
    issues.push({ field: "doi", written: ref.doi, actual: w.doi });
  }
  return issues;
}

function noteFor(verdict: ResolveResult["verdict"], issues: FieldIssue[], w?: ScholarWork): string {
  if (verdict === "not_found")
    return "No matching work in OpenAlex, Semantic Scholar or Crossref. This reference may be fabricated, or it is too obscure or garbled to find.";
  if (verdict === "verified") return `Found it${w?.venue ? ` in ${w.venue}` : ""}. Details match.`;
  const fields = issues.map((i) => i.field).join(", ");
  return `This is a real work, but the ${fields} ${issues.length > 1 ? "don't" : "doesn't"} match what's written.`;
}

export async function resolveReference(ref: ParsedReference): Promise<ResolveResult> {
  // 1. A DOI is the strongest signal, but AI-invented references often carry a real DOI
  //    that belongs to a completely different paper. So we check the DOI's title too.
  if (ref.doi) {
    const byDoi = await lookupDoi(ref.doi);
    if (byDoi) {
      const s = scoreCandidate(ref, byDoi);
      if (!ref.title || s.titleSim >= 0.6) {
        const issues = fieldIssues(ref, byDoi);
        const verdict = issues.length ? "mismatch" : "verified";
        return { refId: ref.id, verdict, confidence: Math.max(s.score, 0.9), match: byDoi, issues, note: noteFor(verdict, issues, byDoi) };
      }
      // DOI resolves to some other paper. See whether the titled paper exists elsewhere.
      const alt = await bestByTitle(ref);
      if (alt && alt.score >= 0.7) {
        const issues = fieldIssues(ref, alt.work);
        if (!issues.some((i) => i.field === "doi")) issues.push({ field: "doi", written: ref.doi, actual: alt.work.doi ?? "(none)" });
        return { refId: ref.id, verdict: "mismatch", confidence: alt.score, match: alt.work, issues, note: noteFor("mismatch", issues) };
      }
      return {
        refId: ref.id,
        verdict: "not_found",
        confidence: 0.9,
        issues: [{ field: "doi", written: ref.doi, actual: `belongs to "${byDoi.title}"` }],
        note: `The DOI is real but belongs to a different paper ("${byDoi.title}"), and no paper with the written title exists. A classic sign of an AI-invented reference.`,
      };
    }
  }

  // 2. Search by title (or the raw string when the parse found no title).
  const best = await bestByTitle(ref);
  if (!best || best.score < 0.55 || best.titleSim < 0.55) {
    const issues: FieldIssue[] = ref.doi ? [{ field: "doi", written: ref.doi, actual: "does not resolve" }] : [];
    return { refId: ref.id, verdict: "not_found", confidence: best ? 1 - best.score : 1, issues, match: undefined, note: noteFor("not_found", issues) };
  }
  const issues = fieldIssues(ref, best.work);
  if (ref.doi && !best.work.doi) issues.push({ field: "doi", written: ref.doi, actual: "does not resolve" });
  const verdict = issues.length ? "mismatch" : "verified";
  return { refId: ref.id, verdict, confidence: best.score, match: best.work, issues, note: noteFor(verdict, issues, best.work) };
}

async function bestByTitle(ref: ParsedReference): Promise<ScoredCandidate | null> {
  const q = [ref.title ?? ref.raw, ref.authors[0]].filter(Boolean).join(" ");
  let cands = await searchWorks(q, 6, ref.title);
  // A title + author query can miss when the author is wrong (itself a finding), so retry title only.
  if (ref.title && ref.authors.length && !cands.some((c) => titleSimilarity(ref.title!, c.title) > 0.8)) {
    cands = cands.concat(await searchWorks(ref.title));
  }
  if (!cands.length) return null;
  // Near-ties (reprints, preprints) go to the most-cited version, which is usually the original.
  return cands
    .map((c) => scoreCandidate(ref, c))
    .sort((a, b) => b.score - a.score + (Math.abs(b.score - a.score) < 0.02 ? Math.sign((b.work.citedBy ?? 0) - (a.work.citedBy ?? 0)) * 0.001 : 0))[0];
}
