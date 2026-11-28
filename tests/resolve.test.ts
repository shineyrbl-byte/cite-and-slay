import { describe, it, expect } from "vitest";
import { fieldIssues, scoreCandidate } from "../src/lib/resolve";
import { parseReference } from "../src/lib/parse";
import { titleSimilarity, authorOverlap } from "../src/lib/text";
import type { ScholarWork } from "../src/lib/types";

const real: ScholarWork = {
  id: "W1", source: "openalex", title: "The memory function of sleep",
  authors: ["Susanne Diekelmann", "Jan Born"], year: 2010, venue: "Nature Reviews Neuroscience",
};

describe("similarity", () => {
  it("tolerates case, punctuation and subtitles", () => {
    expect(titleSimilarity("The Memory Function of Sleep.", "The memory function of sleep")).toBeGreaterThan(0.95);
    expect(titleSimilarity("Attention is all you need", "Attention Is All You Need: transformers for NLP")).toBeGreaterThan(0.8);
    expect(titleSimilarity("Blue light damages memory", "The memory function of sleep")).toBeLessThan(0.5);
  });
  it("matches surnames to full names", () => {
    expect(authorOverlap(["Diekelmann", "Born"], real.authors)).toBe(1);
    expect(authorOverlap(["Smith"], real.authors)).toBe(0);
  });
});

describe("fieldIssues", () => {
  it("flags a wrong year only", () => {
    const ref = parseReference("Diekelmann, S., & Born, J. (2015). The memory function of sleep. Nature Reviews Neuroscience.", "1");
    expect(fieldIssues(ref, real).map((i) => i.field)).toEqual(["year"]);
    expect(scoreCandidate(ref, real).score).toBeGreaterThan(0.85);
  });
  it("flags wrong authors", () => {
    const ref = parseReference("Smith, J. (2010). The memory function of sleep. Nature Reviews Neuroscience.", "1");
    expect(fieldIssues(ref, real).map((i) => i.field)).toEqual(["authors"]);
  });
  it("passes a correct reference", () => {
    const ref = parseReference("Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience.", "1");
    expect(fieldIssues(ref, real)).toEqual([]);
  });
});

describe("reprints", () => {
  it("does not blame the writer when only a later reprint is found", () => {
    const ref = parseReference("Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience.", "1");
    expect(fieldIssues(ref, { ...real, year: 2025 })).toEqual([]);
  });
});

describe("fuzzy surnames", () => {
  it("tolerates index typos but not different people", async () => {
    const { sameSurname } = await import("../src/lib/text");
    expect(sameSurname("Wahlstrom", "Kyla Wahistrom")).toBe(true);
    expect(sameSurname("Smith", "Jane Smyth-Jones")).toBe(false);
  });
});
