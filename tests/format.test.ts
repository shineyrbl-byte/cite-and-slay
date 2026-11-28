import { describe, it, expect } from "vitest";
import { apa, bibtex } from "../src/lib/format";
const w = { id: "W", source: "openalex" as const, title: "The memory function of sleep", authors: ["Susanne Diekelmann", "Jan Born"], year: 2010, venue: "Nature Reviews Neuroscience", doi: "10.1038/nrn2762" };
describe("format", () => {
  it("APA", () => expect(apa(w)).toBe("Diekelmann, S., & Born, J. (2010). The memory function of sleep. Nature Reviews Neuroscience. https://doi.org/10.1038/nrn2762"));
  it("BibTeX", () => { const b = bibtex(w); expect(b).toContain("@article{diekelmann2010memory"); expect(b).toContain("author = {Diekelmann, Susanne and Born, Jan}"); });
});
