import { describe, it, expect } from "vitest";
import { heuristicJudge, quoteIsGenuine } from "../src/lib/support";
import { claimQuery } from "../src/lib/suggest";
import type { ScholarWork } from "../src/lib/types";

const work: ScholarWork = {
  id: "W1", source: "openalex", title: "Sleep-dependent learning and memory consolidation",
  authors: ["Matthew P. Walker"],
  abstract: "While the functions of sleep remain largely unknown, one of the most exciting hypotheses is that sleep contributes importantly to processes of memory and brain plasticity. Over the last decade, a large number of studies have begun to offer a substantial body of evidence supporting the role of sleep in what is known as memory consolidation.",
};
const claim = (sentence: string) => ({ id: "c1", sentence, start: 0, end: sentence.length, refIds: ["1"], marker: "[1]" });

describe("quoteIsGenuine", () => {
  it("accepts verbatim quotes despite case/punctuation", () => {
    expect(quoteIsGenuine("sleep contributes importantly to processes of memory and brain plasticity", work.abstract!)).toBe(true);
  });
  it("rejects invented quotes", () => {
    expect(quoteIsGenuine("sleep doubles exam scores in teenagers", work.abstract!)).toBe(false);
  });
});

describe("heuristicJudge", () => {
  it("rates an on-topic claim as supports/partial", () => {
    const r = heuristicJudge({ claim: claim("Sleep plays a role in memory consolidation [1]."), refId: "1", work });
    expect(["supports", "partial"]).toContain(r.verdict);
    expect(r.judge).toBe("heuristic");
  });
  it("rates an off-topic claim as unrelated", () => {
    const r = heuristicJudge({ claim: claim("Electric vehicles reduce urban air pollution [1]."), refId: "1", work });
    expect(r.verdict).toBe("unrelated");
  });
  it("is unverifiable with no abstract", () => {
    const r = heuristicJudge({ claim: claim("Anything [1]."), refId: "1", work: { ...work, abstract: undefined } });
    expect(r.verdict).toBe("unverifiable");
  });
});

describe("claimQuery", () => {
  it("drops markers, stopwords and generic research words", () => {
    expect(claimQuery("Sleep improves the memory of teenagers [3].")).toBe("sleep memory teenagers");
  });
});
